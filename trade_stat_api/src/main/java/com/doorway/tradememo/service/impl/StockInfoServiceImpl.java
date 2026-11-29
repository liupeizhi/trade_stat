package com.doorway.tradememo.service.impl;

/**
 * Note
 * Author:liupz
 * Date:2022/4/3
 */

import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.cache.LocalCache;
import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.mapper.StockHistoryPositionMapper;
import com.doorway.tradememo.mapper.StockInfoMapper;
import com.doorway.tradememo.service.IStockInfoService;
import com.doorway.tradememo.utils.DateUtils;
import com.doorway.tradememo.utils.OkHttp3Sample;
import com.doorway.tradememo.utils.UnicodeUtils;
import lombok.extern.slf4j.Slf4j;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.select.Elements;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.io.IOException;
import java.text.DecimalFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

@Service("stockInfo")
@Slf4j
public class StockInfoServiceImpl implements IStockInfoService {
    @Autowired
    private StockInfoMapper stockInfoMapper;


    @Autowired
    private StockHistoryPositionMapper stockHistoryPositionMapper;

    @Override
    public List<StockInfo> getStockInfos() {
        if (LocalCache.STOCK_INFO_CACHE.size() == 0) {
            List<StockInfo> stockInfos = stockInfoMapper.getStocks();
            stockInfos.forEach(s -> LocalCache.STOCK_INFO_CACHE.put(s.getCode(), s));
        } else {
            return new ArrayList<>(LocalCache.STOCK_INFO_CACHE.asMap().values());
        }
        return new ArrayList<>(LocalCache.STOCK_INFO_CACHE.asMap().values());

    }

    @Override
    public List<StockInfo> historyStocks() {
        if(stockHistoryPositionMapper.getCodes()!=null&&stockHistoryPositionMapper.getCodes().size()>0) {
            return stockInfoMapper.getByCodes(stockHistoryPositionMapper.getCodes());
        }else{
            return new ArrayList<>();
        }
    }

    @Override
    public List<StockInfo> getStockInfos(List<String> codes) {

        return stockInfoMapper.getByIds(codes);
    }

    @Override
    public List<StockInfo> suggestStock(String codeName) {
        return suggestStock(codeName, 20, null);
    }

    /**
     * 按关键字搜索标的 —— 分层匹配，参考 tick-stock-panel 的实现思路。
     *
     * 匹配优先级（高分在前）：
     *   1. 代码前缀      0022   → 002275 / 002298
     *   2. 拼音首字母前缀 payh   → 平安银行
     *   3. 名称前缀      平安   → 平安银行
     *   4. 包含匹配      银行   → 平安银行 / 招商银行 ...
     *
     * 分层的意义：直接 contains 会让「0022」先命中 300022（吉峰科技，因为代码里含 0022），
     * 而真正以 0022 开头的票排在后面。前缀优先能显著提升相关性。
     *
     * @param keyword 关键字（代码 / 名称 / 拼音首字母）
     * @param limit   返回条数上限（1~50）
     * @param types   可选的类型过滤，逗号分隔（如 "GP-A,GP-A-KCB,ETF"）；为空则不过滤
     */
    @Override
    public List<StockInfo> suggestStock(String keyword, int limit, String types) {
        if (keyword == null || keyword.trim().isEmpty()) {
            return new ArrayList<>();
        }
        int max = Math.min(50, Math.max(1, limit));
        String kw = keyword.trim();
        String kwUpper = kw.toUpperCase();
        String kwLower = kw.toLowerCase();
        // 纯 ASCII 字母才走拼音匹配（中文/代码输入跳过，省开销）
        boolean pinyinQuery = kw.matches("[A-Za-z]+");

        Set<String> typeFilter = null;
        if (types != null && !types.trim().isEmpty()) {
            typeFilter = Arrays.stream(types.split(","))
                    .map(String::trim)
                    .filter(s -> !s.isEmpty())
                    .collect(Collectors.toSet());
        }

        ensureKeywordCache();
        Collection<StockInfo> all = LocalCache.STOCK_KEYWORD_CACHE.asMap().values();

        // 分桶收集，最后按优先级拼接
        List<StockInfo> codePrefix = new ArrayList<>();
        List<StockInfo> pinyinPrefix = new ArrayList<>();
        List<StockInfo> namePrefix = new ArrayList<>();
        List<StockInfo> contains = new ArrayList<>();

        for (StockInfo s : all) {
            if (typeFilter != null && !typeFilter.contains(s.getType())) {
                continue;
            }
            String code = s.getCode() == null ? "" : s.getCode();
            String name = s.getName() == null ? "" : s.getName();
            String spelling = s.getSpelling() == null ? "" : s.getSpelling().toLowerCase();

            if (code.startsWith(kw)) {
                codePrefix.add(s);
            } else if (pinyinQuery && spelling.startsWith(kwLower)) {
                pinyinPrefix.add(s);
            } else if (name.startsWith(kw)) {
                namePrefix.add(s);
            } else if (code.contains(kw) || name.contains(kw) || spelling.contains(kwLower)) {
                contains.add(s);
            }
        }

        // 同一层内：股票类优先（GP-A/GP-A-KCB/GP-B），其次按代码排序，保证结果稳定
        Comparator<StockInfo> byRelevance = Comparator
                .comparingInt((StockInfo s) -> stockTypeRank(s.getType()))
                .thenComparing(s -> s.getCode() == null ? "" : s.getCode());

        codePrefix.sort(byRelevance);
        pinyinPrefix.sort(byRelevance);
        namePrefix.sort(byRelevance);
        contains.sort(byRelevance);

        List<StockInfo> result = new ArrayList<>(max);
        for (List<StockInfo> bucket : Arrays.asList(codePrefix, pinyinPrefix, namePrefix, contains)) {
            for (StockInfo s : bucket) {
                if (result.size() >= max) {
                    return result;
                }
                result.add(s);
            }
        }
        return result;
    }

    /** 类型相关度：股票 > ETF/指数 > 其他基金债券 */
    private int stockTypeRank(String type) {
        if (type == null) {
            return 9;
        }
        switch (type) {
            case "GP-A":
            case "GP-A-KCB":
                return 0;
            case "GP-B":
                return 1;
            case "ETF":
            case "ZS":
                return 2;
            default:
                return 5;
        }
    }

    /**
     * 懒加载关键字缓存。
     *
     * ⚠️ stock_info 的 code **不唯一**（000001 同时是上证指数、平安银行、以及一只基金），
     * 必须用 code|type|name 组合键，否则同代码的不同标的会互相覆盖（实测会丢 1766 条）。
     */
    private void ensureKeywordCache() {
        if (LocalCache.STOCK_KEYWORD_CACHE.size() > 0) {
            return;
        }
        synchronized (StockInfoServiceImpl.class) {
            if (LocalCache.STOCK_KEYWORD_CACHE.size() > 0) {
                return;
            }
            List<StockInfo> stockInfos = stockInfoMapper.getAll();
            stockInfos.forEach(s -> LocalCache.STOCK_KEYWORD_CACHE.put(cacheKey(s), s));
            log.info("标的搜索缓存已加载 {} 条", LocalCache.STOCK_KEYWORD_CACHE.size());
        }
    }

    private String cacheKey(StockInfo s) {
        return s.getCode() + "|" + s.getType() + "|" + s.getName();
    }

    @Override
    public List<String> getNewStocks(String day) throws IOException {
        Document document = Jsoup.connect("https://stock.sohu.com/upload/ipo/new_stock_calendar.shtml").get();
        Elements codes = document.select("tr td:nth-child(2)");
        Elements days = document.select("tr td:nth-child(3)");
        List<String> newStocks = new ArrayList<>();
        for (int i = 1; i < codes.size(); i++) {
            String d = days.get(i).text();
            String code = codes.get(i).text();
            if (d.equals(day)) {
                newStocks.add(code);
            }
        }
        return newStocks;
    }

    @Override
    public StockInfo getStockInfo(String code) {
        return stockInfoMapper.getByCode(code);
    }

    @Override
    public void sync() {
        for (int i = 0; i < 999999; i++) {
            String code = new DecimalFormat("000000").format(i);
            //005023
            List<StockInfo> stockInfos = getStockInfosRemote(code);

            if (!CollectionUtils.isEmpty(stockInfos)) {
                stockInfoMapper.saveBatch(stockInfos);
            } else {
                log.info("没有找到行情：" + code);
            }
        }


    }

    @Override
    public void sync(String code) {
        List<StockInfo> stockInfos = getStockInfosRemote(code);
        if (!CollectionUtils.isEmpty(stockInfos)) {
            stockInfoMapper.saveBatch(stockInfos);
        } else {
            log.info("没有找到行情：" + code);
        }
    }

    private List<StockInfo> getStockInfosRemote(String code) {
        String response = UnicodeUtils.unicodeStr2String(OkHttp3Sample.HTTP_CLIENT.get("https://smartbox.gtimg.cn/s3/?q=" + code + "&t=all"));
        String stock = response.substring("v_hint=\"".length(), response.length() - 1);
        log.info(stock);
        String[] stocks = stock.split("\\^");
        List<StockInfo> stockInfos = new ArrayList<>();
        for (String s : stocks) {
            String[] fields = s.split("~");
            if (fields.length != 5) {
                continue;
            }
            StockInfo stockInfo = new StockInfo();
            stockInfo.setMarket(fields[0]);
            stockInfo.setCode(fields[1]);
            stockInfo.setName(fields[2]);
            stockInfo.setSpelling(fields[3]);
            stockInfo.setType(fields[4]);
            List<StockInfo> existing = stockInfoMapper.getByPojo(stockInfo);
            if (!CollectionUtils.isEmpty(existing)) {
                log.info("存在相同记录：" + JSONObject.toJSONString(stockInfo));
            } else {
                stockInfos.add(stockInfo);
            }
        }
        return stockInfos;
    }

    @Override
    public void syncNewStocks() throws IOException {
        List<String> stocks = getNewStocks(DateUtils.parseDateToStr(new Date(), DateUtils.DATE_FORMAT_YYYY_MM_DD));
        if (!CollectionUtils.isEmpty(stocks)) {
            for (String code : stocks) {
                List<StockInfo> stockInfos = getStockInfosRemote(code);
                if (!CollectionUtils.isEmpty(stockInfos)) {
                    stockInfoMapper.saveBatch(stockInfos);
                } else {
                    log.info("没有找到行情：" + code);
                }
            }

        }
    }

    @Override
    public String getStockInfoJS() {
        List<StockInfo> stockInfos = stockInfoMapper.getAll();
        StringBuilder stockJs = new StringBuilder();
        stockJs.append("var stockInfos=\"");
        for (StockInfo stockInfo : stockInfos) {
            stockJs.append("$" + stockInfo.getCode());
            stockJs.append("," + stockInfo.getName());
            stockJs.append("," + stockInfo.getSpelling());
            stockJs.append("," + stockInfo.getMarket());
            stockJs.append("," + stockInfo.getType());
        }
        stockJs.append("\"");
        return stockJs.toString();
    }

    public static void main(String[] args) {


        log.info(UnicodeUtils.unicodeStr2String(OkHttp3Sample.HTTP_CLIENT.get("https://smartbox.gtimg.cn/s3/?q=513530&t=all")));
        ;
    }

}
