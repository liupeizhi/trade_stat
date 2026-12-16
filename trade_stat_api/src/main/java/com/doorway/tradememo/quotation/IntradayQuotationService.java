package com.doorway.tradememo.quotation;

import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.utils.EastMoneyHttpUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 当日分时行情（分钟级）。
 *
 * 数据源：
 *   1. 东方财富 trends2（1 分钟粒度，自带 preClose）—— 主源
 *   2. 新浪 5 分钟 K 线 —— 备源（昨收从本地日 K 缓存取）
 *
 * 每个代码缓存 {@value #CACHE_TTL_MS} 毫秒，避免前端轮询把行情源打挂。
 */
@Service
@Slf4j
public class IntradayQuotationService {

    /** 单只股票缓存时长（毫秒） */
    private static final long CACHE_TTL_MS = 20_000L;

    private static final String EM_URL =
            "http://push2his.eastmoney.com/api/qt/stock/trends2/get"
                    + "?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13"
                    + "&ut=fa5fd1943c7b386f172d6893dbfba10b&secid=%s"
                    + "&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=5&iscr=0&iscca=0&cb="
                    + EastMoneyHttpUtil.TRENDS_CB;

    private static final String SINA_URL =
            "https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData"
                    + "?symbol=%s&scale=5&ma=no&datalen=240";

    @Autowired
    private StockConditionMapper stockConditionMapper;

    @Autowired
    private com.doorway.tradememo.service.impl.DataSourceService dataSourceService;

    @Autowired
    private QuotationChainService quotationChainService;

    private final Map<String, Cached> cache = new ConcurrentHashMap<>();

    private static class Cached {
        IntradaySeries series;
        long at;
    }

    /** 多日分时缓存 */
    private static class CachedDays {
        List<IntradaySeries> days;
        long at;
    }

    private final Map<String, CachedDays> daysCache = new ConcurrentHashMap<>();

    /**
     * 取某只股票最近一个交易日的分时。
     */
    public IntradaySeries fetch(String code) {
        return fetch(code, null);
    }

    /**
     * 取最近 N 个交易日的分时（用于「5 日」连续走势图）。
     *
     * 东财 trends2 本来一次就返回 5 天的分钟线（ndays=5），这里把每天拆开返回。
     * 每只股票缓存 {@value #CACHE_TTL_MS} 毫秒。
     *
     * @param maxDays 最多返回几个交易日（按时间升序）
     */
    public List<IntradaySeries> fetchDays(String code, int maxDays) {
        CachedDays cached = daysCache.get(code);
        if (cached != null && System.currentTimeMillis() - cached.at < CACHE_TTL_MS) {
            return cached.days;
        }
        List<IntradaySeries> days = new ArrayList<>();
        try {
            days = fetchDaysFromEastMoney(code);
        } catch (Exception e) {
            log.warn("[分时] 多日取数失败 code={}: {}", code, e.getMessage());
        }
        if (days.isEmpty()) {
            // 东财 trends2 不可用 → 用新浪 5 分钟 K 线拼最近 5 个交易日
            try {
                days = fetchDaysFromSina(code);
            } catch (Exception e) {
                log.warn("[分时] 新浪多日取数失败 code={}: {}", code, e.getMessage());
            }
        }
        if (days.isEmpty()) {
            // 再退一步：至少还有今天
            IntradaySeries today = fetch(code);
            if (today != null && today.isAvailable()) {
                days.add(today);
            }
        }
        if (maxDays > 0 && days.size() > maxDays) {
            days = new ArrayList<>(days.subList(days.size() - maxDays, days.size()));
        }
        CachedDays c = new CachedDays();
        c.days = days;
        c.at = System.currentTimeMillis();
        daysCache.put(code, c);
        return days;
    }

    /** 东财 trends2（ndays=5）：按日期拆成多条分时，升序返回 */
    private List<IntradaySeries> fetchDaysFromEastMoney(String code) {
        String secid = QuotationSupport.eastMoneySecid(code);
        JSONObject root = EastMoneyHttpUtil.getJson(String.format(EM_URL, secid));
        List<IntradaySeries> result = new ArrayList<>();
        if (root == null) {
            return result;
        }
        JSONObject data = root.getJSONObject("data");
        if (data == null) {
            return result;
        }
        JSONArray trends = data.getJSONArray("trends");
        if (CollectionUtils.isEmpty(trends)) {
            return result;
        }
        Map<String, List<String[]>> byDay = new LinkedHashMap<>();
        for (int i = 0; i < trends.size(); i++) {
            String row = trends.getString(i);
            if (row == null) {
                continue;
            }
            String[] f = row.split(",");
            if (f.length < 3) {
                continue;
            }
            String stamp = f[0];
            int sp = stamp.indexOf(' ');
            if (sp <= 0) {
                continue;
            }
            byDay.computeIfAbsent(stamp.substring(0, sp), k -> new ArrayList<>()).add(f);
        }
        List<String> dayKeys = new ArrayList<>(byDay.keySet());
        java.util.Collections.sort(dayKeys);

        double lastCloseOfPrevDay = 0;
        for (String day : dayKeys) {
            IntradaySeries series = new IntradaySeries();
            series.setCode(code);
            series.setDay(day);
            series.setSource("东方财富");
            // 昨收：优先用前一天的最后一分钟价，没有就查本地日K缓存
            double preClose = lastCloseOfPrevDay > 0 ? lastCloseOfPrevDay : prevCloseFromCache(code, day);
            series.setPreClose(preClose);

            List<String[]> rows = byDay.get(day);
            for (String[] f : rows) {
                String stamp = f[0];
                int sp = stamp.indexOf(' ');
                String time = sp > 0 ? stamp.substring(sp + 1) : stamp;
                try {
                    double price = Double.parseDouble(f[2]);
                    if (price <= 0) {
                        continue;
                    }
                    double vol = 0;
                    if (f.length > 5) {
                        try {
                            vol = Double.parseDouble(f[5]);
                        } catch (NumberFormatException ignore) {
                            // 量缺失不影响价格
                        }
                    }
                    series.add(time, price, vol);
                } catch (NumberFormatException ignore) {
                    // 单条脏数据跳过
                }
            }
            series.setAvailable(series.size() > 0);
            if (series.size() > 0) {
                lastCloseOfPrevDay = series.latestPrice();
                result.add(series);
            }
        }
        return result;
    }

    /**
     * 取分时。
     *
     * @param preferBeforeDay 非空时取「该日期之前」的最近交易日（不开盘时用），
     *                        null 表示取最新一天（盘中/收盘后）
     */
    public IntradaySeries fetch(String code, String preferBeforeDay) {
        String cacheKey = code + "|" + (preferBeforeDay == null ? "latest" : preferBeforeDay);
        Cached cached = cache.get(cacheKey);
        if (cached != null && System.currentTimeMillis() - cached.at < CACHE_TTL_MS) {
            return cached.series;
        }
        IntradaySeries em = null;
        try {
            if (dataSourceService.isEnabled("eastmoney")) {
                em = fetchFromEastMoney(code, preferBeforeDay);
            }
        } catch (Exception e) {
            log.warn("[分时] 东财失败 code={}: {}", code, e.getMessage());
        }
        IntradaySeries series = em;
        if (series == null || !series.isAvailable()) {
            // 东财没有当日数据（未开盘，或接口偶发 502）→ 试新浪
            try {
                IntradaySeries sina = dataSourceService.isEnabled("sina")
                        ? fetchFromSina(code, preferBeforeDay) : null;
                if (sina != null && sina.isAvailable()) {
                    series = sina;
                    if (em != null && em.getPreClose() > 0) {
                        series.setPreClose(em.getPreClose());
                    }
                }
            } catch (Exception e) {
                log.warn("[分时] 新浪失败 code={}: {}", code, e.getMessage());
            }
        }
        if (series == null) {
            series = new IntradaySeries();
            series.setCode(code);
            // 完全取不到分时：至少给出昨收，页面仍能算出「当前市值/当前盈亏」
            series.setPreClose(prevCloseFromCache(code));
            series.setAvailable(false);
        }
        Cached c = new Cached();
        c.series = series;
        c.at = System.currentTimeMillis();
        cache.put(cacheKey, c);
        return series;
    }

    /** 东方财富：trends 每条形如 "2026-11-30 09:31,7.70,7.72,7.73,7.69,1234,950000.00,7.71" */
    private IntradaySeries fetchFromEastMoney(String code, String preferBeforeDay) {
        String secid = QuotationSupport.eastMoneySecid(code);
        JSONObject root = EastMoneyHttpUtil.getJson(String.format(EM_URL, secid));
        if (root == null) {
            return null;
        }
        JSONObject data = root.getJSONObject("data");
        if (data == null) {
            return null;
        }

        IntradaySeries series = new IntradaySeries();
        series.setCode(code);
        series.setSource("东方财富");
        series.setPreClose(data.getDoubleValue("preClose"));
        if (series.getPreClose() <= 0) {
            series.setPreClose(prevCloseFromCache(code));
        }

        JSONArray trends = data.getJSONArray("trends");
        if (CollectionUtils.isEmpty(trends)) {
            series.setAvailable(false);
            return series;
        }

        // 接口返回最近 N 个交易日的分钟线（含今天，若已开盘）：
        // 按日期分组，取最后一个有数据的交易日——今天有数据就是今天，
        // 未开盘/休市则自动退到上一个交易日
        Map<String, List<String[]>> byDay = new LinkedHashMap<>();
        for (int i = 0; i < trends.size(); i++) {
            String row = trends.getString(i);
            if (row == null) {
                continue;
            }
            String[] f = row.split(",");
            if (f.length < 3) {
                continue;
            }
            String stamp = f[0];
            int sp = stamp.indexOf(' ');
            if (sp <= 0) {
                continue;
            }
            byDay.computeIfAbsent(stamp.substring(0, sp), k -> new ArrayList<>()).add(f);
        }
        if (byDay.isEmpty()) {
            series.setAvailable(false);
            return series;
        }
        List<String> dayKeys = new ArrayList<>(byDay.keySet());
        String targetDay = dayKeys.get(dayKeys.size() - 1);
        if (preferBeforeDay != null) {
            targetDay = null;
            for (String d : dayKeys) {
                if (d.compareTo(preferBeforeDay) < 0) {
                    targetDay = d;
                }
            }
            if (targetDay == null) {
                series.setAvailable(false);
                return series;
            }
        }
        List<String[]> rows = byDay.get(targetDay);

        // data.preClose 对应的是「最后一个交易日」的昨收；
        // 若我们展示的是更早的交易日，昨收取它前一个交易日的最后一根分钟线
        int dayIdx = dayKeys.indexOf(targetDay);
        double preClose = data.getDoubleValue("preClose");
        if (dayIdx > 0) {
            List<String[]> prev = byDay.get(dayKeys.get(dayIdx - 1));
            if (prev != null && !prev.isEmpty()) {
                try {
                    preClose = Double.parseDouble(prev.get(prev.size() - 1)[2]);
                } catch (NumberFormatException ignore) {
                }
            }
        }
        series.setPreClose(preClose);
        for (String[] f : rows) {
            String stamp = f[0];
            int sp = stamp.indexOf(' ');
            String time = sp > 0 ? stamp.substring(sp + 1) : stamp;
            try {
                double price = Double.parseDouble(f[2]);
                if (price > 0) {
                    // f[5] = 成交量（手）
                    double vol = 0;
                    if (f.length > 5) {
                        try {
                            vol = Double.parseDouble(f[5]);
                        } catch (NumberFormatException ignore) {
                            // 成交量缺失不影响价格
                        }
                    }
                    series.add(time, price, vol);
                }
            } catch (NumberFormatException ignore) {
                // 单条脏数据跳过
            }
        }
        series.setDay(targetDay);
        series.setAvailable(series.size() > 0);
        return series;
    }

    /** 新浪 5 分钟 K 线原始行（datalen=240 ≈ 最近 5 个交易日，升序） */
    private JSONArray fetchSinaRows(String code) {
        String symbol = QuotationSupport.marketPrefix(code) + code;
        // 新浪返回的是 JSON 数组（不是对象），不能用 getJson 解析
        String body = EastMoneyHttpUtil.getBody(String.format(SINA_URL, symbol));
        if (body == null || body.trim().isEmpty()) {
            return null;
        }
        try {
            return JSONArray.parseArray(body.trim());
        } catch (Exception e) {
            log.debug("[分时] 新浪返回非数组 code={}", code);
            return null;
        }
    }

    /** 新浪：5 分钟 K 线，昨收从日 K 缓存/降级链补齐（单日） */
    private IntradaySeries fetchFromSina(String code, String preferBeforeDay) {
        JSONArray rows = fetchSinaRows(code);
        if (rows == null || rows.isEmpty()) {
            return null;
        }
        IntradaySeries series = new IntradaySeries();
        series.setCode(code);
        series.setSource("新浪");
        // 先确定最后一个有数据的日期，只保留那一天
        String lastDay = null;
        for (int i = 0; i < rows.size(); i++) {
            String d = rows.getJSONObject(i) == null ? null : rows.getJSONObject(i).getString("day");
            if (d != null && d.length() >= 10) {
                String dd = d.substring(0, 10);
                if (preferBeforeDay != null && dd.compareTo(preferBeforeDay) >= 0) {
                    continue;
                }
                lastDay = dd;
            }
        }
        series.setDay(lastDay);
        for (int i = 0; i < rows.size(); i++) {
            JSONObject r = rows.getJSONObject(i);
            if (r == null) {
                continue;
            }
            String day = r.getString("day");
            if (day == null || day.length() < 16) {
                continue;
            }
            if (lastDay != null && !day.startsWith(lastDay)) {
                continue;
            }
            try {
                double price = r.getDoubleValue("close");
                if (price > 0) {
                    // 新浪 volume 单位是股，统一成手
                    double vol = r.getDoubleValue("volume") / 100.0;
                    series.add(day.substring(11, 16), price, vol);
                }
            } catch (Exception ignore) {
            }
        }
        series.setAvailable(series.size() > 0);
        if (lastDay != null) {
            series.setPreClose(prevCloseFromCache(code, lastDay));
        }
        return series;
    }

    /** 新浪：把最近 5 个交易日的 5 分钟 K 线按日期拆成多条分时（升序），首日昨收用日K补 */
    private List<IntradaySeries> fetchDaysFromSina(String code) {
        List<IntradaySeries> result = new ArrayList<>();
        JSONArray rows = fetchSinaRows(code);
        if (rows == null || rows.isEmpty()) {
            return result;
        }
        Map<String, List<JSONObject>> byDay = new LinkedHashMap<>();
        for (int i = 0; i < rows.size(); i++) {
            JSONObject r = rows.getJSONObject(i);
            if (r == null) {
                continue;
            }
            String day = r.getString("day");
            if (day == null || day.length() < 16) {
                continue;
            }
            byDay.computeIfAbsent(day.substring(0, 10), k -> new ArrayList<>()).add(r);
        }
        List<String> dayKeys = new ArrayList<>(byDay.keySet());
        java.util.Collections.sort(dayKeys);
        double prevDayLast = 0;
        for (String day : dayKeys) {
            IntradaySeries series = new IntradaySeries();
            series.setCode(code);
            series.setDay(day);
            series.setSource("新浪");
            double preClose = prevDayLast > 0 ? prevDayLast : prevCloseFromCache(code, day);
            series.setPreClose(preClose);
            for (JSONObject r : byDay.get(day)) {
                try {
                    double price = r.getDoubleValue("close");
                    if (price > 0) {
                        String stamp = r.getString("day");
                        String time = stamp.substring(11, 16);
                        double vol = r.getDoubleValue("volume") / 100.0;
                        series.add(time, price, vol);
                    }
                } catch (Exception ignore) {
                }
            }
            series.setAvailable(series.size() > 0);
            if (series.size() > 0) {
                prevDayLast = series.latestPrice();
                result.add(series);
            }
        }
        return result;
    }

    /**
     * 昨收：从本地日 K 缓存（stock_condition）取今天之前最近一个交易日的收盘价。
     * 只查库、不联网，取不到返回 0。
     */
    /** 供外部使用：取 day 之前最近一个交易日的收盘价（只查本地日 K 缓存） */
    public double previousTradingClose(String code, String day) {
        return prevCloseFromCache(code, day);
    }

    private double prevCloseFromCache(String code) {
        return prevCloseFromCache(code, LocalDate.now().toString());
    }

    /** 取 day 之前最近一个交易日的收盘价（先查本地日 K 缓存，缺失走日K降级链补一次） */
    private double prevCloseFromCache(String code, String day) {
        try {
            LocalDate d = LocalDate.parse(day);
            String from = d.minusDays(40).toString();
            String to = d.minusDays(1).toString();
            double close = latestCloseUntil(stockConditionMapper.getByStartEndFqt(code, from, to, 0));
            if (close > 0) {
                return close;
            }
            // 本地没缓存（例如选股器里第一次查看的股票）：走日K降级链（东财→腾讯→新浪→同花顺）补一次并落库
            List<StockQuotation> remote = quotationChainService.getKline(code, from, to, 0);
            close = latestCloseUntil(remote);
            return close > 0 ? close : 0;
        } catch (Exception e) {
            log.debug("[分时] 昨收补齐失败 code={} day={} {}", code, day, e.getMessage());
            return 0;
        }
    }

    private static double latestCloseUntil(List<StockQuotation> rows) {
        if (CollectionUtils.isEmpty(rows)) {
            return 0;
        }
        double close = 0;
        String maxDay = null;
        for (StockQuotation q : rows) {
            if (q.getDay() == null || q.getClose() == null) {
                continue;
            }
            if (maxDay == null || q.getDay().compareTo(maxDay) > 0) {
                maxDay = q.getDay();
                close = q.getClose().doubleValue();
            }
        }
        return close > 0 ? close : 0;
    }

    /**
     * 交易时段判断（A 股：09:30-11:30、13:00-15:00）。
     *
     * 开发调试用：加 JVM 参数 -Dintraday.status.override=PRE_OPEN 可强制指定状态，
     * 便于在盘中验证「不开盘」时的页面表现。不设置时行为不变。
     */
    public static String marketStatus() {
        String forced = System.getProperty("intraday.status.override");
        if (forced != null && !forced.trim().isEmpty()) {
            return forced.trim();
        }
        LocalDateTime now = LocalDateTime.now();
        LocalTime t = now.toLocalTime();
        boolean weekday = now.getDayOfWeek().getValue() <= 5;
        if (!weekday) {
            return "CLOSED";
        }
        if (t.isBefore(LocalTime.of(9, 30))) {
            return "PRE_OPEN";
        }
        if (!t.isAfter(LocalTime.of(11, 30)) || (!t.isBefore(LocalTime.of(13, 0)) && !t.isAfter(LocalTime.of(15, 0)))) {
            return "TRADING";
        }
        if (t.isAfter(LocalTime.of(11, 30)) && t.isBefore(LocalTime.of(13, 0))) {
            return "BREAK";
        }
        return "CLOSED";
    }

    /** 今天（yyyy-MM-dd） */
    public static String today() {
        return LocalDate.now().toString();
    }

    /** 生成标准交易日时间轴（08:xx 无数据时前端也能画坐标轴） */
    public static List<String> sessionTimes() {
        List<String> times = new ArrayList<>(240);
        LocalTime t = LocalTime.of(9, 30);
        while (!t.isAfter(LocalTime.of(11, 30))) {
            times.add(t.toString());
            t = t.plusMinutes(1);
        }
        t = LocalTime.of(13, 0);
        while (!t.isAfter(LocalTime.of(15, 0))) {
            times.add(t.toString());
            t = t.plusMinutes(1);
        }
        return times;
    }
}
