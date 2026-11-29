package com.doorway.tradememo.service.impl;

import cn.hutool.http.HttpUtil;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.DividendInfo;
import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.service.IStockInfoService;
import com.doorway.tradememo.service.IStockQuotationService;
import com.doorway.tradememo.utils.DateUtils;
import com.doorway.tradememo.quotation.QuotationChainService;
import com.doorway.tradememo.utils.EastMoneyHttpUtil;
import lombok.extern.slf4j.Slf4j;
import org.apache.poi.ss.usermodel.DateUtil;
import org.springframework.beans.BeanUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.math.BigDecimal;
import java.text.MessageFormat;
import java.util.*;

import static com.doorway.tradememo.utils.DateUtils.DATE_FORMAT_YYYY_MM_DD;

/**
 * Note
 * Author:liupz
 * Date:2022/4/3
 */
@Service("StockConditionService")
@Slf4j
public class StockQuotationServiceImpl implements IStockQuotationService {


    @Autowired
    private StockConditionMapper stockConditionMapper;

    @Autowired
    private IStockInfoService stockInfoService;

    @Autowired
    private QuotationChainService quotationChainService;

    private static Map<String,Map<String, DividendInfo>> DVID_MAP = new HashMap<>();
    private static Map<String,StockQuotation> QUOTA_MAP = new HashMap<>();
    private static Map<String,Double> PRICE_MAP = new HashMap<>();

    /** 交易日历缓存：变化频率极低（一天最多一次），避免每次请求都远程拉取 */
    private static volatile List<String> TRADE_DAYS_CACHE = null;
    private static volatile long TRADE_DAYS_CACHE_AT = 0L;
    private static final long TRADE_DAYS_TTL_MS = 6 * 60 * 60 * 1000L; // 6 小时

    /**
     * 应用启动后在后台预热交易日历缓存。
     *
     * 东财接口偶尔限流，冷启动的第一次请求可能等几秒到几十秒；
     * 这里提前拉一次，用户首次访问就是命中缓存（约 10ms）。
     */
    @javax.annotation.PostConstruct
    public void warmUpTradeDays() {
        Thread t = new Thread(() -> {
            try {
                List<String> days = getTradeDays();
                log.info("交易日历预热完成，共 {} 个交易日", days.size());
            } catch (Exception e) {
                log.warn("交易日历预热失败（不影响启动，首次请求会重试）: {}", e.getMessage());
            }
        }, "trade-days-warmup");
        t.setDaemon(true);
        t.start();
    }
    @Override
    public List<StockQuotation> getStockDayKlineByRange(String code, String start, String end,Integer fqt) {

//        List<StockQuotation> stockQuotations = stockConditionMapper.getByStartEnd(code,start,end);
//        if(!CollectionUtils.isEmpty(stockQuotations)){
//            return stockQuotations;
//        }else{
            return syncQuotations(code,start,end,fqt);
//        }
    }

    @Override
    public StockQuotation getStockQuotationAtDay(String code, String day) {
        if (QUOTA_MAP.containsKey(code + day)) {
            return QUOTA_MAP.get(code + day);
        }
        // 单日行情固定用不复权(fqt=0)：
        // stock_condition 现在按 code+day+fqt 存多份，getByPojo 会匹配到任意复权类型的行
        StockQuotation cached = stockConditionMapper.getByCodeDayFqt(code, day, 0);
        if (cached != null) {
            QUOTA_MAP.put(code + day, cached);
            return cached;
        }
        log.info("没有找到行情信息,远程爬取行情：" + code + ",day=" + day);
        List<StockQuotation> stockQuotations = syncQuotations(code, day, day, 0);
        if (!CollectionUtils.isEmpty(stockQuotations)) {
            StockQuotation hit = stockConditionMapper.getByCodeDayFqt(code, day, 0);
            StockQuotation result = hit != null ? hit : stockQuotations.get(0);
            QUOTA_MAP.put(code + day, result);
            log.info("远程爬取行情成功：" + code + ",day=" + day);
            return result;
        }
        log.info("远程爬取行情失败：" + code + ",day=" + day);
        return null;
    }

    @Override
    public Map<String, DividendInfo> getDividendInfo(String code) {
        if(DVID_MAP.containsKey(code)){
            return DVID_MAP.get(code);
        }else {
            Map<String, DividendInfo> result = new HashMap<>();
            StockInfo stockInfo = stockInfoService.getStockInfo(code);
            if (stockInfo == null) {
                return new HashMap<>();
            }

            code = stockInfo.getMarket().equals("sz") ? "SZ" + code : "SH" + code;

            String raw = "http://push2.eastmoney.com/api/qt/stock/cqcx/get?id=" + code + "&ut=e1e6871893c6386c5ff6967026016627";


            String urlPath = raw;

            log.info("远程获取除权数据：" + urlPath);

            JSONObject object = EastMoneyHttpUtil.getJson(urlPath);
            if (object == null) {
                log.error("获取除权数据失败：东方财富接口无有效响应, code=" + code);
                return result;
            }
            if (object.containsKey("data") && object.getJSONObject("data") != null && object.getJSONObject("data").containsKey("records")) {
                JSONArray records = object.getJSONObject("data").getJSONArray("records");
                for (Object record : records) {
                    DividendInfo dividendInfo = new DividendInfo();
                    BeanUtils.copyProperties(record, dividendInfo);
                    JSONObject r = (JSONObject) record;
                    dividendInfo.setDate(r.getString("date"));
                    dividendInfo.setCxbl(r.getDoubleValue("cxbl"));
                    dividendInfo.setGgflag(r.getInteger("ggflag"));
                    dividendInfo.setPgbl(r.getDoubleValue("pgbl"));
                    dividendInfo.setPghg(r.getDoubleValue("pghg"));
                    dividendInfo.setPgjg(r.getDoubleValue("pgjg"));
                    dividendInfo.setPxbl(r.getDoubleValue("pxbl"));
                    dividendInfo.setSgbl(r.getDoubleValue("sgbl"));
                    dividendInfo.setType(r.getInteger("type"));
                    dividendInfo.setZfbl(r.getDoubleValue("zfbl"));
                    dividendInfo.setZfgs(r.getDoubleValue("zfgs"));
                    dividendInfo.setZfjg(r.getDoubleValue("zfjg"));
                    dividendInfo.setZzbl(r.getDoubleValue("zzbl"));
                    result.put(dividendInfo.getDate(), dividendInfo);
                }
            }
            DVID_MAP.put(code,result);
            return result;
        }

    }

    @Override
    public List<String> getTradeDays() {
        long now = System.currentTimeMillis();
        List<String> cached = TRADE_DAYS_CACHE;
        if (cached != null && !cached.isEmpty() && now - TRADE_DAYS_CACHE_AT < TRADE_DAYS_TTL_MS) {
            return cached;
        }

        List<String> days = fetchTradeDaysRemote();
        if (!days.isEmpty()) {
            TRADE_DAYS_CACHE = days;
            TRADE_DAYS_CACHE_AT = now;
            log.info("交易日历已刷新，共 {} 个交易日", days.size());
            return days;
        }

        // 远程失败：沿用旧缓存（即使已过期），避免调用方拿到空列表导致数据被全部过滤
        if (cached != null && !cached.isEmpty()) {
            log.warn("交易日历刷新失败，沿用 {} 条旧缓存", cached.size());
            return cached;
        }
        log.error("获取交易日历失败，且无可用缓存");
        return days;
    }

    /** 从东财拉取全量交易日历（上证指数日K的日期序列） */
    private List<String> fetchTradeDaysRemote() {        List<String> days = new ArrayList<>();
        String raw = "http://push2his.eastmoney.com/api/qt/stock/kline/get?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&beg=0&end="+DateUtils.parseDateToStr(new Date(), DateUtils.DATE_FORMAT_YYYYMMDD)+"&ut=fa5fd1943c7b386f172d6893dbfba10b&rtntype=6&secid=1.000001&klt=101&fqt=1&cb="+EastMoneyHttpUtil.KLINE_CB;
        JSONObject object = EastMoneyHttpUtil.getJson(raw);
        if (object == null) {
            log.error("获取交易日历失败：东方财富接口无有效响应");
            return days;
        }

        if (object.containsKey("data") && object.getJSONObject("data")!=null&&object.getJSONObject("data").containsKey("klines")) {
            JSONArray klines = object.getJSONObject("data").getJSONArray("klines");
            for (Object k : klines) {
                String record = (String) k;
                String[] records = record.split(",");
                days.add(records[0]);
            }
        }

        return days;
    }

    @Override
    public Double getLatestPrice(String code){
        StockInfo stockInfo = stockInfoService.getStockInfo(code);
        if (stockInfo == null) {
            return 0.0;
        }

        String secid = stockInfo.getMarket().equals("sz") ? "0." + code : "1." + code;

        String rurl = "http://push2his.eastmoney.com/api/qt/stock/trends2/get?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&ut=fa5fd1943c7b386f172d6893dbfba10b&secid=" + secid + "&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=1&iscr=0&iscca=0";
        JSONObject object = EastMoneyHttpUtil.getJson(rurl);
        if (object != null && object.containsKey("data") && object.getJSONObject("data") != null && object.getJSONObject("data").containsKey("trends")) {
            JSONArray jsonArray = object.getJSONObject("data").getJSONArray("trends");
            if (jsonArray == null || jsonArray.isEmpty()) {
                log.warn("获取最新价格失败，trends为空，尝试获取前一天收盘价：code={}", code);
                return getPreviousDayClosePrice(code);
            }
            String latest = (String) jsonArray.get(jsonArray.size() - 1);
            String priceStr = latest.split(",")[2];
            try {
                return Double.parseDouble(priceStr);
            } catch (NumberFormatException e) {
                log.warn("解析最新价格失败：{}，code={}", priceStr, code);
                return getPreviousDayClosePrice(code);
            }
        }

        log.warn("获取最新价格失败，API返回为空，尝试获取前一天收盘价：code={}", code);
        return getPreviousDayClosePrice(code);
    }

    private Double getPreviousDayClosePrice(String code) {
        int maxRetries = 10;
        String day = DateUtils.parseDateToStr(new Date(), DateUtils.DATE_FORMAT_YYYY_MM_DD);

        for (int i = 0; i < maxRetries; i++) {
            day = DateUtils.preDay(day);
            try {
                List<StockQuotation> klines = syncQuotations(code, day, day, 1);
                if (klines != null && !klines.isEmpty()) {
                    StockQuotation lastKline = klines.get(klines.size() - 1);
                    double closePrice = lastKline.getClose().doubleValue();
                    if (closePrice > 0) {
                        log.info("使用前{}个交易日的收盘价：{}，code={}", i + 1, closePrice, code);
                        return closePrice;
                    }
                }
            } catch (Exception e) {
                log.warn("获取{}收盘价失败，继续尝试：code={}", day, code);
            }
        }

        log.error("无法获取有效收盘价，前向查找{}天均失败：code={}", maxRetries, code);
        return 0.0;
    }


    /**
     * 取日 K 线 —— 委托给 QuotationChainService：
     * 先查本地 stock_condition 缓存，未命中再走「东方财富 → 腾讯 → 新浪 → 同花顺」降级链，
     * 拉到后自动落库，下次同区间直接命中缓存。
     */
    @Override
    public List<StockQuotation> syncQuotations(String code, String start, String end, Integer fqt) {
        if (code == null || code.isEmpty()) {
            return new ArrayList<>();
        }
        // 股票不存在时直接返回（保持原有行为）
        StockInfo stockInfo = stockInfoService.getStockInfo(code);
        if (stockInfo == null) {
            return new ArrayList<>();
        }
        int adjust = fqt == null ? 0 : fqt;
        try {
            List<StockQuotation> list = quotationChainService.getKline(code, start, end, adjust);
            log.info("获取K线 code={} {}~{} fqt={} 条数={}", code, start, end, adjust, list.size());
            return list;
        } catch (Exception e) {
            log.error("获取K线失败 code=" + code + " " + start + "~" + end, e);
            return new ArrayList<>();
        }
    }


    public static void main(String[] args) {

//        String raw = "http://push2his.eastmoney.com/api/qt/stock/kline/get?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&beg=0&end=20500101&ut=fa5fd1943c7b386f172d6893dbfba10b&rtntype=6&secid=1.000001&klt=101&fqt=1&cb=jsonp1648970963130";
//        Object[] arr = {"0688118", "20220401", "20220402"};
//        String urlPath = MessageFormat.format(raw, arr);

        String code = "688118";
        String start = "2022-04-01";
        String end = "2022-04-02";
        String raw = "http://push2his.eastmoney.com/api/qt/stock/kline/get?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&beg={0}&end={1}&ut=fa5fd1943c7b386f172d6893dbfba10b&rtntype=6&secid={2}&klt=101&fqt=1&cb=jsonp1648970963130";
        code = code.startsWith("6") ? "1." + code : "0." + code;
        start = DateUtils.parseDateToStr(DateUtils.parseStrToDate(start, DATE_FORMAT_YYYY_MM_DD), DateUtils.DATE_FORMAT_YYYYMMDD);
        end = DateUtils.parseDateToStr(DateUtils.parseStrToDate(end, DATE_FORMAT_YYYY_MM_DD), DateUtils.DATE_FORMAT_YYYYMMDD);
        Object[] arr = {start, end, code};
        String urlPath = "http://push2his.eastmoney.com/api/qt/stock/trends2/get?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&ut=fa5fd1943c7b386f172d6893dbfba10b&secid=1.600588&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=1&iscr=0&iscca=0";
        JSONObject object = EastMoneyHttpUtil.getJson(urlPath);
        if (object == null) {
            log.error("获取分时数据失败：东方财富接口无有效响应");
            return;
        }
        log.info(object.toJSONString());
    }
}
