package com.doorway.tradememo.quotation;

import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.utils.EastMoneyHttpUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

/**
 * 东方财富行情（主数据源）。
 *
 * - 日 K：push2his.eastmoney.com/api/qt/stock/kline/get
 *   每条 klines = 日期,开,收,高,低,成交量,成交额,振幅,涨跌幅,涨跌额,换手率
 * - 交易日历：上证指数(1.000001)的日 K 日期序列
 *
 * 能力最完整（支持三种复权），但限流较严，作为链首、失败后切备用源。
 */
@Component
@Slf4j
public class EastMoneyQuotationProvider implements QuotationProvider {

    private static final String KLINE_URL =
            "http://push2his.eastmoney.com/api/qt/stock/kline/get"
                    + "?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13"
                    + "&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"
                    + "&beg=%s&end=%s&ut=fa5fd1943c7b386f172d6893dbfba10b"
                    + "&rtntype=6&secid=%s&klt=101&fqt=%d&cb=" + EastMoneyHttpUtil.KLINE_CB;

    /** 上证指数 secid，用于取交易日历 */
    private static final String SH_INDEX_SECID = "1.000001";

    @Override
    public String name() {
        return "东方财富";
    }

    @Override
    public boolean supports(int fqt) {
        return fqt == 0 || fqt == 1 || fqt == 2;
    }

    @Override
    public List<StockQuotation> fetchKline(String code, String start, String end, int fqt) {
        List<StockQuotation> result = new ArrayList<>();
        if (!supports(fqt)) {
            return result;
        }
        String url = String.format(KLINE_URL,
                QuotationSupport.compact(start),
                QuotationSupport.compact(end),
                QuotationSupport.eastMoneySecid(code),
                fqt);

        JSONObject object = EastMoneyHttpUtil.getJson(url);
        if (object == null) {
            log.warn("[东方财富] 无响应 code={}", code);
            return result;
        }
        JSONObject data = object.getJSONObject("data");
        if (data == null) {
            return result;
        }
        JSONArray klines = data.getJSONArray("klines");
        if (klines == null) {
            return result;
        }
        for (int i = 0; i < klines.size(); i++) {
            String record = klines.getString(i);
            if (record == null) {
                continue;
            }
            String[] r = record.split(",");
            if (r.length < 11) {
                continue;
            }
            StockQuotation q = QuotationSupport.build(
                    code, r[0],
                    QuotationSupport.dec(r[1]),    // open
                    QuotationSupport.dec(r[3]),    // high
                    QuotationSupport.dec(r[4]),    // low
                    QuotationSupport.dec(r[2]),    // close
                    QuotationSupport.sharesFromLots(QuotationSupport.dec(r[5]))  // 手 → 股
            );
            q.setTurnoverValue(QuotationSupport.dec(r[6]));      // 成交额
            q.setOffsetRate(QuotationSupport.dec(r[8]));         // 涨跌幅
            q.setOffsetValue(QuotationSupport.dec(r[9]));        // 涨跌额
            q.setTurnoverRate(QuotationSupport.dec(r[10]));      // 换手率
            result.add(q);
        }
        return result;
    }

    @Override
    public List<String> fetchTradeDays() {
        List<String> days = new ArrayList<>();
        // 交易日历：取上证指数全部日K，只要日期
        String url = "http://push2his.eastmoney.com/api/qt/stock/kline/get"
                + "?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13"
                + "&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"
                + "&beg=0&end=" + QuotationSupport.compact(QuotationSupport.today())
                + "&ut=fa5fd1943c7b386f172d6893dbfba10b&rtntype=6"
                + "&secid=" + SH_INDEX_SECID + "&klt=101&fqt=1&cb=" + EastMoneyHttpUtil.KLINE_CB;

        JSONObject object = EastMoneyHttpUtil.getJson(url);
        if (object == null) {
            return days;
        }
        JSONObject data = object.getJSONObject("data");
        if (data == null) {
            return days;
        }
        JSONArray klines = data.getJSONArray("klines");
        if (klines == null) {
            return days;
        }
        for (int i = 0; i < klines.size(); i++) {
            String record = klines.getString(i);
            if (record != null && record.length() >= 10) {
                days.add(record.substring(0, 10));
            }
        }
        return days;
    }
}
