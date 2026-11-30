package com.doorway.tradememo.quotation;

import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.utils.EastMoneyHttpUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 基准指数（沪深300）日线，用于计算「超额收益」。
 *
 * 注意：指数不能用 {@link QuotationSupport#marketPrefix(String)} 推导市场前缀
 * （000300 会算成深市 0.000300，那是另一只股票），所以这里写死 secid = 1.000300，
 * 并且不写入 stock_condition（避免污染股票行情缓存）。
 */
@Service
@Slf4j
public class BenchmarkService {

    /** 沪深300 */
    private static final String SECID = "1.000300";

    private static final String URL =
            "http://push2his.eastmoney.com/api/qt/stock/kline/get"
                    + "?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13"
                    + "&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"
                    + "&ut=fa5fd1943c7b386f172d6893dbfba10b&rtntype=6"
                    + "&secid=" + SECID + "&klt=101&fqt=0&beg=0&end=%s&cb=" + EastMoneyHttpUtil.KLINE_CB;

    private static final long TTL_MS = 6 * 60 * 60 * 1000L;

    /** 交易日 → 收盘价（升序） */
    private volatile Map<String, Double> closes = new LinkedHashMap<>();
    private volatile long loadedAt = 0;

    /**
     * 区间涨幅：从 startDay 到 endDay（取各自最近的一个交易日收盘）。
     * 数据不可用时返回 null。
     */
    public Double returnBetween(String startDay, String endDay) {
        Map<String, Double> data = load();
        if (data.isEmpty()) {
            return null;
        }
        Double from = closeOnOrBefore(data, startDay);
        Double to = closeOnOrBefore(data, endDay);
        if (from == null || to == null || from <= 0) {
            return null;
        }
        return to / from - 1;
    }

    private Double closeOnOrBefore(Map<String, Double> data, String day) {
        Double last = null;
        for (Map.Entry<String, Double> e : data.entrySet()) {
            if (e.getKey().compareTo(day) > 0) {
                break;
            }
            last = e.getValue();
        }
        // 区间起点早于数据起点时，用最早一条
        if (last == null) {
            for (Double v : data.values()) {
                return v;
            }
        }
        return last;
    }

    private Map<String, Double> load() {
        long now = System.currentTimeMillis();
        if (!closes.isEmpty() && now - loadedAt < TTL_MS) {
            return closes;
        }
        synchronized (this) {
            if (!closes.isEmpty() && System.currentTimeMillis() - loadedAt < TTL_MS) {
                return closes;
            }
            try {
                String url = String.format(URL, LocalDate.now().toString().replace("-", ""));
                JSONObject root = EastMoneyHttpUtil.getJson(url);
                JSONObject data = root == null ? null : root.getJSONObject("data");
                JSONArray klines = data == null ? null : data.getJSONArray("klines");
                if (klines != null && !klines.isEmpty()) {
                    Map<String, Double> map = new LinkedHashMap<>();
                    for (int i = 0; i < klines.size(); i++) {
                        String row = klines.getString(i);
                        if (row == null) {
                            continue;
                        }
                        String[] f = row.split(",");
                        if (f.length < 3) {
                            continue;
                        }
                        try {
                            map.put(f[0], Double.parseDouble(f[2]));
                        } catch (NumberFormatException ignore) {
                            // 单条脏数据跳过
                        }
                    }
                    if (!map.isEmpty()) {
                        closes = map;
                        loadedAt = System.currentTimeMillis();
                        log.info("[基准] 沪深300 日线已加载 {} 条", map.size());
                    }
                }
            } catch (Exception e) {
                log.warn("[基准] 沪深300 日线加载失败: {}", e.getMessage());
            }
            return closes;
        }
    }
}
