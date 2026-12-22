package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.ConceptDaily;
import com.doorway.tradememo.domain.ConceptMember;
import com.doorway.tradememo.domain.IndustryMember;
import com.doorway.tradememo.domain.MarketUniverseRow;
import com.doorway.tradememo.domain.StockDailyKline;
import com.doorway.tradememo.domain.StockDailyMetric;
import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.domain.StockWatchlist;
import com.doorway.tradememo.mapper.ConceptDailyMapper;
import com.doorway.tradememo.mapper.ConceptMemberMapper;
import com.doorway.tradememo.mapper.DashboardSettingMapper;
import com.doorway.tradememo.mapper.IndustryMemberMapper;
import com.doorway.tradememo.mapper.MarketDashboardMapper;
import com.doorway.tradememo.mapper.MarketUniverseMapper;
import com.doorway.tradememo.mapper.StockDailyKlineMapper;
import com.doorway.tradememo.mapper.StockDailyMetricMapper;
import com.doorway.tradememo.mapper.StockInfoMapper;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.mapper.StockWatchlistMapper;
import lombok.extern.slf4j.Slf4j;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * 市场看板：指数、涨跌分布、情绪雷达、趋势强度、涨跌停/连板、四榜单、概念/行业热度、自选持仓异动。
 *
 * 数据源：
 * - 同花顺官方：指数快照 + 全市场快照（约 5600 只）+ 涨停/炸板/跌停池 + 行业目录/成分
 * - 东财 ulist（经 QuoteBatchService）：换手率、量比、流通市值（腾讯/同花顺兜底）
 * - 本地：concept_daily / concept_member（概念热度）、stock_daily_kline（MA/新高新低）、
 *   industry_member（行业热度）、stock_watchlist / stock_position（异动）
 *
 * 每个交易日一条快照（market_dashboard_daily），页面默认读最新一条；refresh=1 才重新计算。
 */
@Slf4j
@Service
public class MarketDashboardService {

    private static final String[][] INDICES = {
            {"000001.SH", "上证指数"},
            {"399001.SZ", "深证成指"},
            {"399006.SZ", "创业板指"},
            {"000688.SH", "科创50"}
    };

    /** 涨跌分布桶：与参考实现一致（8 桶，无单独「0」） */
    private static final String[] BANDS = {"<-5%", "-5~-3%", "-3~-1%", "-1~0%", "0~1%", "1~3%", "3~5%", ">5%"};

    private static final String DEFAULT_LAYOUT =
            "[{\"i\":\"indices\",\"w\":12},{\"i\":\"kpi\",\"w\":12},"
                    + "{\"i\":\"distribution\",\"w\":3},{\"i\":\"radar\",\"w\":3},"
                    + "{\"i\":\"trend\",\"w\":3},{\"i\":\"ladder\",\"w\":3},{\"i\":\"cap-breadth\",\"w\":6},{\"i\":\"holder-breadth\",\"w\":6},"
                    + "{\"i\":\"concept-rank\",\"w\":4},{\"i\":\"industry-rank\",\"w\":4},"
                    + "{\"i\":\"monitor\",\"w\":4},{\"i\":\"gainers\",\"w\":2},"
                    + "{\"i\":\"losers\",\"w\":2},{\"i\":\"turnover\",\"w\":2},"
                    + "{\"i\":\"activity\",\"w\":2}]";

    @Autowired
    private HithinkClient hithinkClient;

    @Autowired
    private MarketDashboardMapper mapper;

    @Autowired
    private ConceptDailyMapper conceptDailyMapper;

    @Autowired
    private ConceptMemberMapper conceptMemberMapper;

    @Autowired
    private StockDailyKlineMapper klineMapper;

    @Autowired
    private MarketUniverseMapper universeMapper;

    @Autowired
    private StockDailyMetricMapper metricMapper;

    @Autowired
    private IndustryMemberMapper industryMemberMapper;

    @Autowired
    private QuoteBatchService quoteBatchService;

    @Autowired
    private StockInfoMapper stockInfoMapper;

    @Autowired
    private DashboardSettingMapper settingMapper;

    @Autowired
    private StockWatchlistMapper watchlistMapper;

    @Autowired
    private StockPositionMapper positionMapper;

    private volatile long nameCacheAt = 0;
    private volatile Map<String, String> nameCache = new HashMap<>();

    private final OkHttpClient http = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build();

    /** 盘中实时缓存：交易时段页面轮询时复用 30 秒内的计算结果，避免每次轮询都全市重算 */
    private static final long LIVE_TTL_MS = 30_000L;
    private final Object computeLock = new Object();
    private volatile Map<String, Object> liveCache;
    private volatile long liveCacheAt = 0;
    private volatile String liveCacheDay;

    /** 最新股东户数全市场接口缓存（6 小时内复用，跨日重新拉取） */
    private static final long HOLDER_TTL_MS = 6 * 3600_000L;
    private final Object holderLock = new Object();
    private volatile Map<String, Double> holderCache;
    private volatile long holderCacheAt = 0;
    private volatile String holderCacheDay;

    // ================================================================
    // 查询 / 计算
    // ================================================================

    public Map<String, Object> get(String dateParam, boolean refresh) {
        String date = normalizeDate(dateParam);
        if (date != null) {
            String json = mapper.get(date);
            if (json == null) {
                Map<String, Object> empty = new LinkedHashMap<>();
                empty.put("date", date);
                empty.put("empty", true);
                empty.put("message", "该日期暂无市场看板快照");
                return empty;
            }
            Map<String, Object> data = JSON.parseObject(json, Map.class);
            data.put("empty", false);
            data.put("availableDates", mapper.recentDays(120));
            return data;
        }

        String expected = dataDay();
        boolean trading = isTradingSession();
        if (!refresh && trading && liveCache != null && expected.equals(liveCacheDay)
                && System.currentTimeMillis() - liveCacheAt < LIVE_TTL_MS) {
            return response(liveCache, trading);
        }
        String latest = mapper.latestDay();
        if (!refresh && !trading && latest != null && latest.equals(expected)) {
            String json = mapper.get(latest);
            if (json != null) {
                return response(JSON.parseObject(json, Map.class), false);
            }
        }
        synchronized (computeLock) {
            if (!refresh && trading && liveCache != null && expected.equals(liveCacheDay)
                    && System.currentTimeMillis() - liveCacheAt < LIVE_TTL_MS) {
                return response(liveCache, true);
            }
            Map<String, Object> data = compute(expected);
            mapper.save(expected, JSON.toJSONString(data));
            if (trading) {
                liveCache = data;
                liveCacheAt = System.currentTimeMillis();
                liveCacheDay = expected;
            } else {
                liveCache = null;
                liveCacheDay = null;
            }
            return response(data, trading);
        }
    }

    private Map<String, Object> response(Map<String, Object> data, boolean realtime) {
        Map<String, Object> out = new LinkedHashMap<>(data);
        out.put("empty", false);
        out.put("realtime", realtime);
        out.put("availableDates", mapper.recentDays(120));
        return out;
    }

    /** A 股交易时段：工作日 09:30-11:30、13:00-15:00 */
    public static boolean isTradingSession() {
        LocalDateTime now = LocalDateTime.now();
        if (now.getDayOfWeek() == DayOfWeek.SATURDAY || now.getDayOfWeek() == DayOfWeek.SUNDAY) {
            return false;
        }
        LocalTime t = now.toLocalTime();
        return (!t.isBefore(LocalTime.of(9, 30)) && !t.isAfter(LocalTime.of(11, 30)))
                || (!t.isBefore(LocalTime.of(13, 0)) && !t.isAfter(LocalTime.of(15, 0)));
    }

    public List<String> dates(int limit) {
        return mapper.recentDays(Math.min(Math.max(limit, 1), 250));
    }

    public Map<String, Object> compute(String day) {
        if (!hithinkClient.enabled()) {
            throw new IllegalArgumentException("同花顺官方数据源未启用或未配置 Key，无法计算市场看板");
        }
        long t0 = System.currentTimeMillis();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", day);
        out.put("time", LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));

        // ===== 指数 =====
        out.put("indices", indices());

        log.info("[看板] 指数耗时 {}ms", System.currentTimeMillis() - t0);
        // ===== 全市场快照 → 基础行 =====
        long t1 = System.currentTimeMillis();
        List<JSONObject> all = hithinkClient.allMarketSnapshot();
        log.info("[看板] 全市场快照 {} 只，耗时 {}ms", all.size(), System.currentTimeMillis() - t1);
        Map<String, String> names = nameMap();
        Map<String, Map<String, Object>> stocks = new LinkedHashMap<>();
        List<Double> pctList = new ArrayList<>();
        double amountSum = 0;
        int up = 0;
        int down = 0;
        int flat = 0;
        for (JSONObject o : all) {
            String code = o.getString("ticker");
            if (code == null) {
                continue;
            }
            double pct = o.getDoubleValue("price_change_ratio_pct");
            double amount = o.getDoubleValue("turnover");
            Map<String, Object> s = new LinkedHashMap<>();
            s.put("code", code);
            s.put("name", names.getOrDefault(code, code));
            s.put("price", round(o.getDoubleValue("last_price"), 2));
            s.put("pct", round(pct, 2));
            s.put("amount", amount);
            s.put("volume", o.getDoubleValue("volume"));
            s.put("open", o.getDoubleValue("open_price"));
            s.put("high", o.getDoubleValue("high_price"));
            s.put("low", o.getDoubleValue("low_price"));
            stocks.put(code, s);
            pctList.add(pct);
            amountSum += amount;
            if (pct > 0.0001) {
                up++;
            } else if (pct < -0.0001) {
                down++;
            } else {
                flat++;
            }
        }

        // 落库：当日日 K + 股票池（趋势/量比的历史基础）
        if (!stocks.isEmpty()) {
            try {
                saveDailyBars(day, stocks);
            } catch (Exception e) {
                log.warn("[市场看板] 日K落库失败 {}", e.getMessage());
            }
        }

        log.info("[看板] 基础行/落库耗时 {}ms", System.currentTimeMillis() - t1);
        // ===== 东财换手率 / 量比（东财 → 腾讯 → 同花顺兜底）=====
        long t2 = System.currentTimeMillis();
        Map<String, Map<String, Object>> quotes = new LinkedHashMap<>();
        try {
            quotes = quoteBatchService.fetch(new ArrayList<>(stocks.keySet()));
        } catch (Exception e) {
            log.warn("[市场看板] 换手/量比获取失败 {}", e.getMessage());
        }
        log.info("[看板] 换手/量比 {} 只，耗时 {}ms", quotes.size(), System.currentTimeMillis() - t2);
        for (Map.Entry<String, Map<String, Object>> e : quotes.entrySet()) {
            Map<String, Object> s = stocks.get(e.getKey());
            if (s == null) {
                continue;
            }
            Map<String, Object> q = e.getValue();
            Object name = q.get("quoteName");
            if (name != null && !String.valueOf(name).isEmpty()) {
                s.put("name", name);
            }
            s.put("turnoverRate", num(q.get("turnoverRate")));
            Double volRatio = num(q.get("volRatio"));
            s.put("volRatio", volRatio != null && volRatio > 0 ? volRatio : null);
            s.put("floatCap", num(q.get("floatCap")));
            s.put("marketCap", num(q.get("marketCap")));
        }
        try {
            saveMetrics(day, stocks);
            saveUniverse(day, stocks);
        } catch (Exception e) {
            log.warn("[看板] 个股指标落库失败 {}", e.getMessage());
        }

        int total = stocks.size();
        double upPct = total == 0 ? 0 : up * 100.0 / total;
        double downPct = total == 0 ? 0 : down * 100.0 / total;
        int strongUp = 0;
        int strongDown = 0;
        for (double p : pctList) {
            if (p >= 3) {
                strongUp++;
            }
            if (p <= -3) {
                strongDown++;
            }
        }
        pctList.sort(Double::compare);
        double medianPct = pctList.isEmpty() ? 0 : pctList.get(pctList.size() / 2);
        double avgPct = pctList.stream().mapToDouble(Double::doubleValue).average().orElse(0);

        Map<String, Object> breadth = new LinkedHashMap<>();
        breadth.put("total", total);
        breadth.put("up", up);
        breadth.put("down", down);
        breadth.put("flat", flat);
        breadth.put("upPct", round(upPct, 2));
        breadth.put("downPct", round(downPct, 2));
        breadth.put("avgPct", round(avgPct, 2));
        breadth.put("medianPct", round(medianPct, 2));
        breadth.put("strongUp", strongUp);
        breadth.put("strongDown", strongDown);
        out.put("breadth", breadth);

        List<Map<String, Object>> distribution = new ArrayList<>();
        for (String label : BANDS) {
            Map<String, Object> d = new LinkedHashMap<>();
            d.put("label", label);
            d.put("count", bandCount(label, pctList));
            distribution.add(d);
        }
        out.put("distribution", distribution);

        Map<String, Object> amount = new LinkedHashMap<>();
        amount.put("total", round(amountSum, 2));
        amount.put("avg", total == 0 ? 0 : round(amountSum / total, 2));
        out.put("amount", amount);

        // ===== 涨跌股市值总额比例（总市值加权）=====
        out.put("capBreadth", capBreadth(stocks));
        out.put("netMarketValue", netMarketValue(stocks));

        // ===== 涨跌股最新披露股东人数比例 =====
        long th = System.currentTimeMillis();
        try {
            Map<String, Double> holders = latestHolderNumbersCached();
            out.put("holderBreadth", holderBreadth(stocks, holders));
            log.info("[看板] 股东户数分布覆盖 {} 只，耗时 {}ms", holders.size(), System.currentTimeMillis() - th);
        } catch (Exception e) {
            log.warn("[看板] 股东户数分布计算失败 {}", e.getMessage());
            out.put("holderBreadth", emptyBreadth());
        }

        log.info("[看板] 广度/分布耗时 {}ms", System.currentTimeMillis() - t2);
        long t3 = System.currentTimeMillis();
        // ===== 涨跌停 / 连板 =====
        Map<String, Object> limit = limit(day, total);
        log.info("[看板] 涨跌停池耗时 {}ms", System.currentTimeMillis() - t3);
        out.put("limit", limit);

        long t4 = System.currentTimeMillis();
        // ===== 趋势（MA / 60 日新高新低）=====
        Map<String, Object> trend = trendStats(day);
        log.info("[看板] 趋势耗时 {}ms", System.currentTimeMillis() - t4);
        out.put("trend", trend);

        // ===== 换手 / 量能 =====
        Map<String, Object> activity = activity(stocks);
        out.put("activity", activity);

        long t5 = System.currentTimeMillis();
        // ===== 概念 / 行业热度 =====
        Map<String, Object> conceptRank = conceptRank(day, stocks);
        out.put("conceptRank", conceptRank);
        Map<String, Object> industryRank = industryRank(stocks);
        out.put("industryRank", industryRank);
        log.info("[看板] 概念/行业耗时 {}ms", System.currentTimeMillis() - t5);

        // ===== 情绪评分 / 雷达 =====
        int tier2 = 0;
        Object tiersObj = limit.get("tiers");
        if (tiersObj instanceof List) {
            for (Object t : (List<?>) tiersObj) {
                Object b = ((Map<?, ?>) t).get("boards");
                if (b instanceof Number && ((Number) b).intValue() >= 2) {
                    tier2 += ((Number) ((Map<?, ?>) t).get("count")).intValue();
                }
            }
        }
        Map<String, Double> metrics = new HashMap<>();
        double indexAvg = 0;
        int idxCount = 0;
        List<?> idxList = (List<?>) out.get("indices");
        for (Object o : idxList) {
            Object p = ((Map<?, ?>) o).get("pct");
            if (p instanceof Number) {
                indexAvg += ((Number) p).doubleValue();
                idxCount++;
            }
        }
        metrics.put("avg_index_pct", idxCount == 0 ? 0 : indexAvg / idxCount);
        metrics.put("up_pct", upPct);
        metrics.put("avg_pct", avgPct);
        metrics.put("median_pct", medianPct);
        metrics.put("strong_diff_pct", total == 0 ? 0 : (strongUp - strongDown) * 100.0 / total);
        Object avgVol = activity.get("avgVolRatio");
        if (avgVol != null) {
            metrics.put("avg_vol_ratio", ((Number) avgVol).doubleValue());
        }
        metrics.put("high_vol_pct", ((Number) activity.get("highVolPct")).doubleValue());
        metrics.put("limit_up", ((Number) limit.get("up")).doubleValue());
        metrics.put("seal_rate", ((Number) limit.get("sealRate")).doubleValue());
        metrics.put("max_boards", ((Number) limit.get("maxBoards")).doubleValue());
        metrics.put("tier2_count", (double) tier2);
        metrics.put("down_pct", downPct);
        metrics.put("strong_down_pct", total == 0 ? 0 : strongDown * 100.0 / total);
        double mainlineAvg = 0;
        double mainlineCover = 0;
        Object mainlineObj = conceptRank.get("leading");
        if (mainlineObj instanceof List && !((List<?>) mainlineObj).isEmpty()) {
            for (Object o : (List<?>) mainlineObj) {
                Map<?, ?> m = (Map<?, ?>) o;
                mainlineAvg = Math.max(mainlineAvg, ((Number) m.get("avgPct")).doubleValue());
                Object c = m.get("count");
                if (c instanceof Number && total > 0) {
                    mainlineCover = Math.max(mainlineCover, ((Number) c).doubleValue() * 100.0 / total);
                }
            }
            metrics.put("mainline_avg", mainlineAvg);
            metrics.put("mainline_cover_pct", mainlineCover);
        }
        Map<String, Object> emotion = EmotionScore.compute(metrics, emotionConfigJson());
        out.put("emotion", emotion);
        out.put("emotionMetrics", metrics);

        // ===== 四榜单 =====
        out.put("topGainers", topRows(stocks, "pct", true, 100));
        out.put("topLosers", topRows(stocks, "pct", false, 100));
        out.put("turnoverLeaders", topRows(stocks, "amount", true, 100));
        out.put("activeLeaders", topRows(stocks, "turnoverRate", true, 100));

        // ===== 自选 / 持仓异动 =====
        out.put("monitor", monitor(stocks, limit));

        return out;
    }

    /** 行业成分股（下钻弹窗）：成员 + 实时行情 */
    public List<Map<String, Object>> industryStocks(String code) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (code == null || code.isEmpty()) {
            return out;
        }
        List<IndustryMember> members = industryMemberMapper.listByIndustry(code);
        if (CollectionUtils.isEmpty(members)) {
            return out;
        }
        List<String> codes = new ArrayList<>();
        Map<String, String> names = new LinkedHashMap<>();
        for (IndustryMember m : members) {
            codes.add(m.getStockCode());
            names.put(m.getStockCode(), m.getStockName());
        }
        Map<String, Map<String, Object>> quotes = quoteBatchService.fetch(codes);
        for (String c : codes) {
            Map<String, Object> q = quotes.get(c);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("code", c);
            row.put("name", q != null && q.get("quoteName") != null ? q.get("quoteName") : names.get(c));
            row.put("price", q == null ? null : q.get("price"));
            row.put("pct", q == null ? null : q.get("pct"));
            row.put("amount", q == null ? null : q.get("amount"));
            row.put("turnoverRate", q == null ? null : q.get("turnoverRate"));
            out.add(row);
        }
        out.sort((a, b) -> Double.compare(num(b.get("pct")) == null ? 0 : num(b.get("pct")),
                num(a.get("pct")) == null ? 0 : num(a.get("pct"))));
        return out;
    }

    /** 情绪评分口径：用户配置合并到出厂默认后的完整配置 */
    public Map<String, Object> emotionConfig() {
        return EmotionScore.toJson(EmotionScore.merge(emotionConfigJson()));
    }

    /** 保存情绪评分口径，并用快照里保存的指标立即重算当天情绪分 */
    public Map<String, Object> saveEmotionConfig(Map<String, Object> body) {
        Object cfg = body == null ? null : body.get("config");
        if (cfg == null) {
            cfg = body;
        }
        JSONObject json = JSON.parseObject(JSON.toJSONString(cfg));
        if (json == null || !json.containsKey("dimensions")) {
            throw new IllegalArgumentException("配置缺少 dimensions");
        }
        settingMapper.save("emotion_score", json.toJSONString());

        String day = mapper.latestDay();
        if (day == null) {
            return EmotionScore.compute(new HashMap<>(), json);
        }
        String raw = mapper.get(day);
        if (raw == null) {
            return EmotionScore.compute(new HashMap<>(), json);
        }
        Map<String, Object> data = JSON.parseObject(raw, Map.class);
        Map<String, Double> metrics = new HashMap<>();
        Object stored = data.get("emotionMetrics");
        if (stored instanceof Map) {
            for (Map.Entry<?, ?> e : ((Map<?, ?>) stored).entrySet()) {
                Double v = num(e.getValue());
                if (v != null) {
                    metrics.put(String.valueOf(e.getKey()), v);
                }
            }
        }
        Map<String, Object> emotion = EmotionScore.compute(metrics, json);
        data.put("emotion", emotion);
        mapper.save(day, JSON.toJSONString(data));
        return emotion;
    }

    private JSONObject emotionConfigJson() {
        try {
            String raw = settingMapper.get("emotion_score");
            return raw == null ? null : JSON.parseObject(raw);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 趋势 / 实用监控指标下钻明细。
     *
     * metric: aboveMa5 / aboveMa20 / aboveMa60 / newHigh / newLow /
     *         highTurnover / highVol / avgVolRatio / avgTurnover / broken / limitDown
     */
    public Map<String, Object> trendDetail(String metric, String dayParam, int limit) {
        String day = normalizeDate(dayParam);
        if (day == null) {
            day = mapper.latestDay();
        }
        if (day == null) {
            throw new IllegalArgumentException("暂无市场看板快照");
        }
        int cap = Math.max(1, Math.min(limit <= 0 ? 200 : limit, 500));
        String m = metric == null ? "" : metric.trim();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("metric", m);
        out.put("day", day);

        Map<String, String> names = new LinkedHashMap<>();
        for (com.doorway.tradememo.domain.MarketUniverseRow u : universeMapper.listNames()) {
            if (u.getCode() != null && u.getName() != null) {
                names.put(u.getCode(), u.getName());
            }
        }
        Map<String, Double> amounts = new HashMap<>();
        for (Map<String, Object> r : klineMapper.amountByDay(day)) {
            Object c = r.get("code");
            if (c != null) {
                amounts.put(String.valueOf(c), num(r.get("amount")));
            }
        }
        Map<String, StockDailyMetric> metrics = new HashMap<>();
        for (StockDailyMetric mt : metricMapper.listByDay(day)) {
            metrics.put(mt.getCode(), mt);
        }

        if ("broken".equals(m) || "limitDown".equals(m)) {
            boolean down = "limitDown".equals(m);
            List<JSONObject> pool = down
                    ? hithinkClient.dtPool(day.replace("-", ""))
                    : hithinkClient.zbPool(day.replace("-", ""));
            List<Map<String, Object>> rows = new ArrayList<>();
            for (JSONObject o : pool) {
                String code = o.getString("c");
                StockDailyMetric mt = metrics.get(code);
                Map<String, Object> r = new LinkedHashMap<>();
                r.put("code", code);
                r.put("name", o.getString("n") != null ? o.getString("n") : names.getOrDefault(code, code));
                Double p = o.getDouble("p");
                r.put("price", p == null ? null : round(p / 1000.0, 2));
                r.put("pct", round(o.getDoubleValue("zdp"), 2));
                r.put("amount", amounts.get(code));
                r.put("turnoverRate", mt == null || mt.getTurnoverRate() == null ? null : round(mt.getTurnoverRate().doubleValue(), 2));
                r.put("volRatio", mt == null || mt.getVolRatio() == null ? null : round(mt.getVolRatio().doubleValue(), 2));
                r.put("value", down ? null : (double) o.getIntValue("zbc"));
                rows.add(r);
            }
            rows.sort((a, b) -> {
                Double pa = num(a.get("pct"));
                Double pb = num(b.get("pct"));
                return down ? Double.compare(pa == null ? 0 : pa, pb == null ? 0 : pb)
                        : Double.compare(pb == null ? 0 : pb, pa == null ? 0 : pa);
            });
            out.put("title", down ? "跌停" : "炸板");
            out.put("indicatorLabel", down ? "" : "炸板次数");
            out.put("total", rows.size());
            out.put("rows", rows.subList(0, Math.min(cap, rows.size())));
            return out;
        }

        List<Map<String, Object>> rows = new ArrayList<>();
        String title;
        String indicatorLabel = "";

        if (m.startsWith("aboveMa") || "newHigh".equals(m) || "newLow".equals(m)) {
            int period = "aboveMa5".equals(m) ? 5 : "aboveMa20".equals(m) ? 20 : "aboveMa60".equals(m) ? 60 : 60;
            boolean newHigh = "newHigh".equals(m);
            boolean newLow = "newLow".equals(m);
            title = newHigh ? "60 日新高" : newLow ? "60 日新低" : "站上 MA" + period;
            indicatorLabel = newHigh ? "60日最高" : newLow ? "60日最低" : "偏离MA" + period;
            for (Map<String, Object> ind : klineMapper.latestIndicators(day)) {
                String code = (String) ind.get("code");
                Double close = num(ind.get("close"));
                int cnt = num(ind.get("cnt")) == null ? 0 : num(ind.get("cnt")).intValue();
                if (code == null || close == null || cnt < period) {
                    continue;
                }
                Double value = newHigh ? num(ind.get("hi60")) : newLow ? num(ind.get("lo60")) : num(ind.get("ma" + period));
                if (value == null) {
                    continue;
                }
                boolean hit;
                if (newHigh) {
                    hit = close >= value - 1e-6;
                } else if (newLow) {
                    hit = close <= value + 1e-6;
                } else {
                    hit = close >= value;
                }
                if (!hit) {
                    continue;
                }
                StockDailyMetric mt = metrics.get(code);
                Map<String, Object> r = new LinkedHashMap<>();
                r.put("code", code);
                r.put("name", names.getOrDefault(code, code));
                r.put("price", round(close, 2));
                r.put("pct", mt == null || mt.getPct() == null ? null : round(mt.getPct().doubleValue(), 2));
                r.put("amount", amounts.get(code));
                r.put("turnoverRate", mt == null || mt.getTurnoverRate() == null ? null : mt.getTurnoverRate().doubleValue());
                r.put("volRatio", mt == null || mt.getVolRatio() == null ? null : mt.getVolRatio().doubleValue());
                double dev = newHigh || newLow ? value : (close / value - 1) * 100;
                r.put("value", round(dev, 2));
                rows.add(r);
            }
            rows.sort((a, b) -> Double.compare(num(b.get("amount")) == null ? 0 : num(b.get("amount")),
                    num(a.get("amount")) == null ? 0 : num(a.get("amount"))));
        } else {
            boolean highTurnover = "highTurnover".equals(m);
            boolean highVol = "highVol".equals(m);
            boolean volRank = "avgVolRatio".equals(m);
            boolean turnoverRank = "avgTurnover".equals(m);
            if (!highTurnover && !highVol && !volRank && !turnoverRank) {
                throw new IllegalArgumentException("未知指标: " + m);
            }
            title = highTurnover ? "高换手（≥5%）" : highVol ? "放量股（量比 ≥1.5）"
                    : volRank ? "量比排行" : "换手率排行";
            indicatorLabel = volRank ? "量比" : "换手率";
            for (StockDailyMetric mt : metrics.values()) {
                Double turnover = mt.getTurnoverRate() == null ? null : mt.getTurnoverRate().doubleValue();
                Double vol = mt.getVolRatio() == null ? null : mt.getVolRatio().doubleValue();
                if (highTurnover && (turnover == null || turnover < 5)) {
                    continue;
                }
                if (highVol && (vol == null || vol < 1.5)) {
                    continue;
                }
                if (volRank && vol == null) {
                    continue;
                }
                if (turnoverRank && turnover == null) {
                    continue;
                }
                String code = mt.getCode();
                Map<String, Object> r = new LinkedHashMap<>();
                r.put("code", code);
                r.put("name", names.getOrDefault(code, code));
                r.put("price", null);
                r.put("pct", mt.getPct() == null ? null : round(mt.getPct().doubleValue(), 2));
                r.put("amount", amounts.get(code));
                r.put("turnoverRate", turnover == null ? null : round(turnover, 2));
                r.put("volRatio", vol == null ? null : round(vol, 2));
                r.put("value", volRank ? (vol == null ? null : round(vol, 2)) : (turnover == null ? null : round(turnover, 2)));
                rows.add(r);
            }
            // 价格从当日 K 线补（名单来自指标表，不在 latestIndicators 里）
            Map<String, Double> closes = new HashMap<>();
            for (Map<String, Object> r : klineMapper.latestIndicators(day)) {
                Object c = r.get("code");
                Double close = num(r.get("close"));
                if (c != null && close != null) {
                    closes.put(String.valueOf(c), close);
                }
            }
            for (Map<String, Object> r : rows) {
                Double c = closes.get(String.valueOf(r.get("code")));
                if (c != null) {
                    r.put("price", round(c, 2));
                }
            }
            if (volRank) {
                rows.sort((a, b) -> Double.compare(num(b.get("volRatio")) == null ? 0 : num(b.get("volRatio")),
                        num(a.get("volRatio")) == null ? 0 : num(a.get("volRatio"))));
            } else if (turnoverRank || highTurnover) {
                rows.sort((a, b) -> Double.compare(num(b.get("turnoverRate")) == null ? 0 : num(b.get("turnoverRate")),
                        num(a.get("turnoverRate")) == null ? 0 : num(a.get("turnoverRate"))));
            } else {
                rows.sort((a, b) -> Double.compare(num(b.get("volRatio")) == null ? 0 : num(b.get("volRatio")),
                        num(a.get("volRatio")) == null ? 0 : num(a.get("volRatio"))));
            }
        }

        out.put("title", title);
        out.put("indicatorLabel", indicatorLabel);
        out.put("total", rows.size());
        out.put("rows", rows.subList(0, Math.min(cap, rows.size())));
        return out;
    }

    public Map<String, Object> klineStatus() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("coveredCodes", klineMapper.coveredCodes());
        m.put("rows", klineMapper.totalRows());
        m.put("latestDay", klineMapper.maxDay());
        m.put("universe", universeMapper.count());
        Map<String, Object> ind = industryMemberMapper.coverage();
        m.put("industryCoverage", ind);
        return m;
    }

    // ================================================================
    // 组装细节
    // ================================================================

    private List<Map<String, Object>> indices() {
        List<String> codes = new ArrayList<>();
        for (String[] it : INDICES) {
            codes.add(it[0]);
        }
        List<JSONObject> idx = hithinkClient.indexSnapshot(codes);
        Map<String, JSONObject> idxMap = new LinkedHashMap<>();
        for (JSONObject o : idx) {
            idxMap.put(o.getString("thscode"), o);
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (String[] it : INDICES) {
            JSONObject o = idxMap.get(it[0]);
            if (o == null) {
                continue;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", it[0]);
            m.put("name", it[1]);
            m.put("price", round(o.getDoubleValue("last_price"), 2));
            m.put("pct", round(o.getDoubleValue("price_change_ratio_pct"), 2));
            m.put("amount", o.getDoubleValue("turnover"));
            out.add(m);
        }
        return out;
    }

    private Map<String, Object> limit(String day, int total) {
        String ymd = day.replace("-", "");
        List<JSONObject> zt = hithinkClient.ztPool(ymd);
        List<JSONObject> zb = hithinkClient.zbPool(ymd);
        List<JSONObject> dt = hithinkClient.dtPool(ymd);

        int maxBoards = 0;
        Map<Integer, List<Map<String, Object>>> tiersMap = new LinkedHashMap<>();
        for (JSONObject o : zt) {
            int b = Math.max(1, o.getIntValue("lbc"));
            maxBoards = Math.max(maxBoards, b);
            List<Map<String, Object>> list = tiersMap.computeIfAbsent(b, k -> new ArrayList<>());
            Map<String, Object> s = new LinkedHashMap<>();
            s.put("code", o.getString("c"));
            s.put("name", o.getString("n"));
            s.put("pct", o.getDoubleValue("zdp"));
            s.put("amount", o.getDoubleValue("fund"));
            list.add(s);
        }
        List<Map<String, Object>> tiers = new ArrayList<>();
        List<Integer> keys = new ArrayList<>(tiersMap.keySet());
        keys.sort(Comparator.reverseOrder());
        for (Integer b : keys) {
            List<Map<String, Object>> stocks = tiersMap.get(b);
            stocks.sort((x, y) -> Double.compare(num(y.get("sealFund")) == null ? 0 : num(y.get("sealFund")),
                    num(x.get("sealFund")) == null ? 0 : num(x.get("sealFund"))));
            Map<String, Object> t = new LinkedHashMap<>();
            t.put("boards", b);
            t.put("label", b <= 1 ? "首板" : b + "连板");
            t.put("count", stocks.size());
            t.put("stocks", stocks.size() <= 5 ? stocks : stocks.subList(0, 5));
            tiers.add(t);
        }

        int limitUp = zt.size();
        int broken = zb.size();
        int limitDown = dt.size();
        double sealRate = limitUp + broken > 0 ? limitUp * 100.0 / (limitUp + broken) : 0;

        Map<String, Object> m = new LinkedHashMap<>();
        m.put("up", limitUp);
        m.put("down", limitDown);
        m.put("broken", broken);
        m.put("maxBoards", maxBoards);
        m.put("sealRate", round(sealRate, 0));
        m.put("tiers", tiers);
        m.put("total", total);
        List<String> upCodes = new ArrayList<>();
        for (JSONObject o : zt) {
            if (o.getString("c") != null) {
                upCodes.add(o.getString("c"));
            }
        }
        List<String> downCodes = new ArrayList<>();
        for (JSONObject o : dt) {
            if (o.getString("c") != null) {
                downCodes.add(o.getString("c"));
            }
        }
        m.put("upCodes", upCodes);
        m.put("downCodes", downCodes);
        return m;
    }

    private Map<String, Object> trendStats(String day) {
        List<Map<String, Object>> rows = klineMapper.latestIndicators(day);
        int above5 = 0;
        int above20 = 0;
        int above60 = 0;
        int high = 0;
        int low = 0;
        int counted = 0;
        int thin = 0;
        int full = 0;
        for (Map<String, Object> r : rows) {
            Double close = num(r.get("close"));
            if (close == null) {
                continue;
            }
            int cnt = num(r.get("cnt")) == null ? 0 : num(r.get("cnt")).intValue();
            if (cnt < 20) {
                thin++;
            }
            if (cnt >= 60) {
                full++;
            }
            Double ma5 = cnt >= 5 ? num(r.get("ma5")) : null;
            Double ma20 = cnt >= 20 ? num(r.get("ma20")) : null;
            Double ma60 = cnt >= 60 ? num(r.get("ma60")) : null;
            Double hi60 = cnt >= 60 ? num(r.get("hi60")) : null;
            Double lo60 = cnt >= 60 ? num(r.get("lo60")) : null;
            if (ma5 != null) {
                counted++;
            }
            if (ma5 != null && close >= ma5) {
                above5++;
            }
            if (ma20 != null && close >= ma20) {
                above20++;
            }
            if (ma60 != null && close >= ma60) {
                above60++;
            }
            if (hi60 != null && close >= hi60 - 1e-6) {
                high++;
            }
            if (lo60 != null && close <= lo60 + 1e-6) {
                low++;
            }
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("ready", counted > 0 && counted >= 500);
        m.put("counted", counted);
        m.put("full", full);
        m.put("thin", thin);
        m.put("aboveMa5", above5);
        m.put("aboveMa20", above20);
        m.put("aboveMa60", above60);
        int ma20Base = 0;
        int ma60Base = 0;
        for (Map<String, Object> r : rows) {
            Double c = num(r.get("close"));
            int cnt = num(r.get("cnt")) == null ? 0 : num(r.get("cnt")).intValue();
            if (c == null) {
                continue;
            }
            if (cnt >= 20) {
                ma20Base++;
            }
            if (cnt >= 60) {
                ma60Base++;
            }
        }
        m.put("aboveMa5Pct", counted == 0 ? 0 : round(above5 * 100.0 / counted, 1));
        m.put("aboveMa20Pct", ma20Base == 0 ? 0 : round(above20 * 100.0 / ma20Base, 1));
        m.put("aboveMa60Pct", ma60Base == 0 ? 0 : round(above60 * 100.0 / ma60Base, 1));
        m.put("newHigh", high);
        m.put("newLow", low);
        return m;
    }

    private Map<String, Object> activity(Map<String, Map<String, Object>> stocks) {
        double turnoverSum = 0;
        int turnoverCount = 0;
        int highTurnover = 0;
        double ratioSum = 0;
        int ratioCount = 0;
        int highRatio = 0;
        for (Map<String, Object> s : stocks.values()) {
            Double t = num(s.get("turnoverRate"));
            if (t != null && t > 0) {
                turnoverSum += t;
                turnoverCount++;
                if (t >= 5) {
                    highTurnover++;
                }
            }
            Double r = num(s.get("volRatio"));
            if (r != null && r > 0) {
                ratioSum += r;
                ratioCount++;
                if (r >= 1.5) {
                    highRatio++;
                }
            }
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("avgTurnover", turnoverCount == 0 ? null : round(turnoverSum / turnoverCount, 2));
        m.put("highTurnover", highTurnover);
        m.put("avgVolRatio", ratioCount == 0 ? null : round(ratioSum / ratioCount, 2));
        m.put("highVolPct", ratioCount == 0 ? 0 : round(highRatio * 100.0 / ratioCount, 1));
        m.put("counted", turnoverCount);
        return m;
    }

    private Map<String, Object> conceptRank(String day, Map<String, Map<String, Object>> stocks) {
        Map<String, Object> out = new LinkedHashMap<>();
        List<Map<String, Object>> leading = new ArrayList<>();
        List<Map<String, Object>> lagging = new ArrayList<>();
        String cd = conceptDailyMapper.latestDayBefore(day);
        if (cd != null) {
            List<ConceptDaily> rows = conceptDailyMapper.listByDay(cd);
            List<ConceptDaily> valid = new ArrayList<>();
            for (ConceptDaily r : rows) {
                if (r.getPct() != null) {
                    valid.add(r);
                }
            }
            valid.sort((a, b) -> b.getPct().compareTo(a.getPct()));
            List<String> codes = new ArrayList<>();
            for (ConceptDaily r : valid) {
                codes.add(r.getCode());
            }
            Map<String, Integer> counts = memberCounts(codes);
            List<String> pick = new ArrayList<>();
            for (ConceptDaily r : valid.subList(0, Math.min(5, valid.size()))) {
                pick.add(r.getCode());
            }
            List<ConceptDaily> tail = new ArrayList<>();
            for (int i = valid.size() - 1; i >= Math.max(0, valid.size() - 5); i--) {
                tail.add(valid.get(i));
            }
            for (ConceptDaily r : tail) {
                pick.add(r.getCode());
            }
            Map<String, Map<String, Object>> leaders = conceptLeaders(pick, stocks);
            leading = rankItems(valid.subList(0, Math.min(5, valid.size())), stocks, counts, leaders);
            lagging = rankItems(tail, stocks, counts, leaders);
            out.put("day", cd);
        }
        out.put("leading", leading);
        out.put("lagging", lagging);
        return out;
    }

    /** 概念 → 当日涨幅最大的成分股（快照里 leader 字段缺失时的兜底） */
    private Map<String, Map<String, Object>> conceptLeaders(List<String> conceptCodes,
                                                            Map<String, Map<String, Object>> stocks) {
        Map<String, Map<String, Object>> out = new HashMap<>();
        if (CollectionUtils.isEmpty(conceptCodes)) {
            return out;
        }
        List<String> codes = new ArrayList<>();
        for (String c : conceptCodes) {
            if (c != null && !codes.contains(c)) {
                codes.add(c);
            }
        }
        List<ConceptMember> members;
        try {
            members = conceptMemberMapper.listByConcepts(codes);
        } catch (Exception e) {
            return out;
        }
        for (ConceptMember m : members) {
            Map<String, Object> s = stocks.get(m.getStockCode());
            if (s == null) {
                continue;
            }
            Double p = num(s.get("pct"));
            if (p == null) {
                continue;
            }
            Map<String, Object> cur = out.get(m.getConceptCode());
            Double cp = cur == null ? null : num(cur.get("pct"));
            if (cp == null || p > cp) {
                Map<String, Object> leader = new LinkedHashMap<>();
                leader.put("code", m.getStockCode());
                leader.put("name", s.get("name"));
                leader.put("pct", round(p, 2));
                out.put(m.getConceptCode(), leader);
            }
        }
        return out;
    }

    private List<Map<String, Object>> rankItems(List<ConceptDaily> rows, Map<String, Map<String, Object>> stocks,
                                                Map<String, Integer> counts,
                                                Map<String, Map<String, Object>> leaders) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (ConceptDaily r : rows) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", r.getCode());
            m.put("name", r.getName());
            Integer count = r.getMemberCount();
            if (count == null || count == 0) {
                count = counts.get(r.getCode());
            }
            m.put("count", count);
            m.put("avgPct", r.getPct() == null ? null : round(r.getPct().doubleValue(), 2));
            m.put("amount", r.getAmount() == null ? null : r.getAmount().doubleValue());
            Double leaderPct = r.getLeaderPct() == null ? null : r.getLeaderPct().doubleValue();
            if (leaderPct == null && r.getLeaderCode() != null && stocks.get(r.getLeaderCode()) != null) {
                leaderPct = num(stocks.get(r.getLeaderCode()).get("pct"));
            }
            Map<String, Object> fallback = leaders.get(r.getCode());
            if (r.getLeaderCode() == null && r.getLeaderName() == null && fallback != null) {
                m.put("leader", fallback);
            } else if (r.getLeaderCode() != null || r.getLeaderName() != null) {
                Map<String, Object> leader = new LinkedHashMap<>();
                leader.put("code", r.getLeaderCode());
                leader.put("name", r.getLeaderName());
                leader.put("pct", leaderPct == null ? null : round(leaderPct, 2));
                m.put("leader", leader);
            } else if (fallback != null) {
                m.put("leader", fallback);
            }
            out.add(m);
        }
        return out;
    }

    private Map<String, Integer> memberCounts(List<String> codes) {
        Map<String, Integer> out = new HashMap<>();
        if (CollectionUtils.isEmpty(codes)) {
            return out;
        }
        for (int i = 0; i < codes.size(); i += 300) {
            List<String> part = codes.subList(i, Math.min(i + 300, codes.size()));
            List<Map<String, Object>> rows = conceptMemberMapper.countByCodes(part);
            for (Map<String, Object> r : rows) {
                Object c = r.get("conceptCode");
                Object n = r.get("cnt");
                if (c != null && n instanceof Number) {
                    out.put(String.valueOf(c), ((Number) n).intValue());
                }
            }
        }
        return out;
    }

    private Map<String, Object> industryRank(Map<String, Map<String, Object>> stocks) {
        Map<String, Object> out = new LinkedHashMap<>();
        List<IndustryMember> members = industryMemberMapper.listAll();
        Map<String, List<IndustryMember>> grouped = new LinkedHashMap<>();
        for (IndustryMember m : members) {
            grouped.computeIfAbsent(m.getIndustryCode(), k -> new ArrayList<>()).add(m);
        }
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map.Entry<String, List<IndustryMember>> e : grouped.entrySet()) {
            List<IndustryMember> list = e.getValue();
            double sum = 0;
            int n = 0;
            double amountSum = 0;
            Map<String, Object> leader = null;
            double leaderPct = Double.NEGATIVE_INFINITY;
            for (IndustryMember m : list) {
                Map<String, Object> s = stocks.get(m.getStockCode());
                if (s == null) {
                    continue;
                }
                Double p = num(s.get("pct"));
                if (p == null) {
                    continue;
                }
                sum += p;
                n++;
                Double a = num(s.get("amount"));
                if (a != null) {
                    amountSum += a;
                }
                if (p > leaderPct) {
                    leaderPct = p;
                    leader = new LinkedHashMap<>();
                    leader.put("code", m.getStockCode());
                    leader.put("name", s.get("name"));
                    leader.put("pct", round(p, 2));
                }
            }
            if (n == 0) {
                continue;
            }
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("code", e.getKey());
            item.put("name", list.get(0).getIndustryName());
            item.put("count", n);
            item.put("avgPct", round(sum / n, 2));
            item.put("amount", round(amountSum, 2));
            item.put("leader", leader);
            items.add(item);
        }
        if (items.isEmpty()) {
            // 行业成分还没同步时，用同花顺行业指数快照兜底（有涨跌幅，没有成分/领涨）
            List<JSONObject> catalog = hithinkClient.industryCatalog();
            List<String> codes = new ArrayList<>();
            Map<String, String> names = new LinkedHashMap<>();
            for (JSONObject o : catalog) {
                codes.add(o.getString("thscode"));
                names.put(o.getString("thscode"), o.getString("name"));
            }
            for (JSONObject o : hithinkClient.indexSnapshot(codes)) {
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("code", o.getString("thscode"));
                item.put("name", names.get(o.getString("thscode")));
                item.put("count", null);
                item.put("avgPct", round(o.getDoubleValue("price_change_ratio_pct"), 2));
                item.put("amount", o.getDoubleValue("turnover"));
                item.put("leader", null);
                items.add(item);
            }
        }
        items.sort((a, b) -> Double.compare(num(b.get("avgPct")) == null ? 0 : num(b.get("avgPct")),
                num(a.get("avgPct")) == null ? 0 : num(a.get("avgPct"))));
        List<Map<String, Object>> leading = items.subList(0, Math.min(5, items.size()));
        List<Map<String, Object>> lagging = new ArrayList<>();
        for (int i = items.size() - 1; i >= Math.max(0, items.size() - 5); i--) {
            lagging.add(items.get(i));
        }
        out.put("leading", leading);
        out.put("lagging", lagging);
        return out;
    }

    private List<Map<String, Object>> topRows(Map<String, Map<String, Object>> stocks, String key,
                                              boolean desc, int limit) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> s : stocks.values()) {
            if (num(s.get(key)) == null) {
                continue;
            }
            rows.add(s);
        }
        rows.sort((a, b) -> {
            double va = num(a.get(key)) == null ? 0 : num(a.get(key));
            double vb = num(b.get(key)) == null ? 0 : num(b.get(key));
            return desc ? Double.compare(vb, va) : Double.compare(va, vb);
        });
        List<Map<String, Object>> out = new ArrayList<>();
        for (int i = 0; i < Math.min(limit, rows.size()); i++) {
            Map<String, Object> s = rows.get(i);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", s.get("code"));
            m.put("name", s.get("name"));
            m.put("close", s.get("price"));
            m.put("pct", s.get("pct"));
            m.put("amount", s.get("amount"));
            m.put("turnoverRate", s.get("turnoverRate"));
            m.put("volRatio", s.get("volRatio"));
            out.add(m);
        }
        return out;
    }

    private List<Map<String, Object>> monitor(Map<String, Map<String, Object>> stocks, Map<String, Object> limit) {
        Set<String> codes = new HashSet<>();
        try {
            for (StockWatchlist w : watchlistMapper.list()) {
                if (w.getCode() != null) {
                    codes.add(w.getCode());
                }
            }
        } catch (Exception ignore) {
        }
        try {
            for (String c : positionMapper.getActivePositionCodes()) {
                if (c != null) {
                    codes.add(c);
                }
            }
        } catch (Exception ignore) {
        }
        Set<String> zt = new HashSet<>();
        Set<String> dt = new HashSet<>();
        Object upCodes = limit.get("upCodes");
        if (upCodes instanceof List) {
            for (Object c : (List<?>) upCodes) {
                zt.add(String.valueOf(c));
            }
        }
        Object downCodes = limit.get("downCodes");
        if (downCodes instanceof List) {
            for (Object c : (List<?>) downCodes) {
                dt.add(String.valueOf(c));
            }
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (String code : codes) {
            Map<String, Object> s = stocks.get(code);
            if (s == null) {
                continue;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", code);
            m.put("name", s.get("name"));
            m.put("price", s.get("price"));
            m.put("pct", s.get("pct"));
            m.put("amount", s.get("amount"));
            Double p = num(s.get("pct"));
            String tag = null;
            if (zt.contains(code)) {
                tag = "涨停";
            } else if (dt.contains(code)) {
                tag = "跌停";
            } else if (p != null && p >= 5) {
                tag = "大涨";
            } else if (p != null && p <= -5) {
                tag = "大跌";
            }
            m.put("tag", tag);
            out.add(m);
        }
        out.sort((a, b) -> Double.compare(Math.abs(num(b.get("pct")) == null ? 0 : num(b.get("pct"))),
                Math.abs(num(a.get("pct")) == null ? 0 : num(a.get("pct")))));
        return out.subList(0, Math.min(8, out.size()));
    }

    // ================================================================
    // 市值 / 股东户数涨跌分布
    // ================================================================

    /** 全市场增值/贬值：上涨公司增加的市值 − 下跌公司跌掉的市值（按现市值与涨跌幅反推昨收市值） */
    private Map<String, Object> netMarketValue(Map<String, Map<String, Object>> stocks) {
        double upIncrease = 0;
        double downDecrease = 0;
        double prevTotal = 0;
        double currentTotal = 0;
        int upStocks = 0;
        int downStocks = 0;
        int flatStocks = 0;
        int covered = 0;
        for (Map<String, Object> s : stocks.values()) {
            Double pct = num(s.get("pct"));
            Double cap = num(s.get("marketCap"));
            if (cap == null || cap <= 0) {
                cap = num(s.get("floatCap"));
            }
            if (cap == null || cap <= 0 || pct == null) {
                continue;
            }
            double r = pct / 100.0;
            if (r <= -0.999) {
                continue;
            }
            double prevCap = cap / (1 + r);
            double delta = cap - prevCap;
            covered++;
            prevTotal += prevCap;
            currentTotal += cap;
            if (pct > 0.0001) {
                upIncrease += delta;
                upStocks++;
            } else if (pct < -0.0001) {
                downDecrease += -delta;
                downStocks++;
            } else {
                flatStocks++;
            }
        }
        double net = upIncrease - downDecrease;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("covered", covered);
        out.put("upIncrease", round(upIncrease, 2));
        out.put("downDecrease", round(downDecrease, 2));
        out.put("net", round(net, 2));
        out.put("upStocks", upStocks);
        out.put("downStocks", downStocks);
        out.put("flatStocks", flatStocks);
        out.put("prevTotal", round(prevTotal, 2));
        out.put("currentTotal", round(currentTotal, 2));
        out.put("ratio", prevTotal > 0 ? round(net / prevTotal * 100, 2) : 0);
        return out;
    }

    private Map<String, Object> capBreadth(Map<String, Map<String, Object>> stocks) {
        double upVal = 0;
        double flatVal = 0;
        double downVal = 0;
        int upCnt = 0;
        int flatCnt = 0;
        int downCnt = 0;
        int covered = 0;
        for (Map<String, Object> s : stocks.values()) {
            Double pct = num(s.get("pct"));
            Double cap = num(s.get("marketCap"));
            if (cap == null || cap <= 0) {
                cap = num(s.get("floatCap"));
            }
            if (cap == null || cap <= 0 || pct == null) {
                continue;
            }
            covered++;
            if (pct > 0.0001) {
                upVal += cap;
                upCnt++;
            } else if (pct < -0.0001) {
                downVal += cap;
                downCnt++;
            } else {
                flatVal += cap;
                flatCnt++;
            }
        }
        return breadthPayload(covered, upVal, flatVal, downVal, upCnt, flatCnt, downCnt);
    }

    private Map<String, Object> holderBreadth(Map<String, Map<String, Object>> stocks, Map<String, Double> holders) {
        double upVal = 0;
        double flatVal = 0;
        double downVal = 0;
        int upCnt = 0;
        int flatCnt = 0;
        int downCnt = 0;
        int covered = 0;
        if (holders != null && !holders.isEmpty()) {
            for (Map<String, Object> s : stocks.values()) {
                String code = s.get("code") == null ? null : String.valueOf(s.get("code"));
                if (code == null) {
                    continue;
                }
                Double pct = num(s.get("pct"));
                Double h = holders.get(code);
                if (pct == null || h == null || h <= 0) {
                    continue;
                }
                covered++;
                if (pct > 0.0001) {
                    upVal += h;
                    upCnt++;
                } else if (pct < -0.0001) {
                    downVal += h;
                    downCnt++;
                } else {
                    flatVal += h;
                    flatCnt++;
                }
            }
        }
        return breadthPayload(covered, upVal, flatVal, downVal, upCnt, flatCnt, downCnt);
    }

    private static Map<String, Object> breadthPayload(int covered, double upVal, double flatVal, double downVal,
                                                     int upCnt, int flatCnt, int downCnt) {
        double total = upVal + flatVal + downVal;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("covered", covered);
        out.put("total", round(total, 2));
        out.put("up", breadthSide(upCnt, upVal, total));
        out.put("flat", breadthSide(flatCnt, flatVal, total));
        out.put("down", breadthSide(downCnt, downVal, total));
        return out;
    }

    private static Map<String, Object> breadthSide(int count, double value, double total) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("stocks", count);
        m.put("value", round(value, 2));
        m.put("ratio", total > 0 ? round(value / total * 100, 2) : 0);
        return m;
    }

    private Map<String, Object> emptyBreadth() {
        return breadthPayload(0, 0, 0, 0, 0, 0, 0);
    }

    /**
     * 东财「最新股东户数」全市场接口（RPT_HOLDERNUMLATEST），每页 500 条共约 12 页。
     * 返回 code -> 最新披露股东户数；失败页跳过，尽量返回已取到的数据。
     */
    private Map<String, Double> latestHolderNumbersCached() {
        String today = LocalDate.now().toString();
        long now = System.currentTimeMillis();
        Map<String, Double> cached = holderCache;
        if (cached != null && !cached.isEmpty() && today.equals(holderCacheDay)
                && now - holderCacheAt < HOLDER_TTL_MS) {
            return cached;
        }
        synchronized (holderLock) {
            cached = holderCache;
            if (cached != null && !cached.isEmpty() && today.equals(holderCacheDay)
                    && System.currentTimeMillis() - holderCacheAt < HOLDER_TTL_MS) {
                return cached;
            }
            Map<String, Double> fetched = fetchLatestHolderNumbers();
            if (fetched != null && !fetched.isEmpty()) {
                holderCache = fetched;
                holderCacheAt = System.currentTimeMillis();
                holderCacheDay = today;
                return fetched;
            }
            return cached == null ? new HashMap<>() : cached;
        }
    }

    private Map<String, Double> fetchLatestHolderNumbers() {
        Map<String, Double> out = new HashMap<>();
        int page = 1;
        int pages = 1;
        while (page <= pages && page <= 30) {
            String url = "https://datacenter-web.eastmoney.com/api/data/v1/get"
                    + "?reportName=RPT_HOLDERNUMLATEST"
                    + "&columns=SECURITY_CODE,HOLDER_NUM,END_DATE"
                    + "&pageNumber=" + page + "&pageSize=500"
                    + "&sortColumns=END_DATE&sortTypes=-1&source=WEB&client=WEB";
            JSONObject root = null;
            for (int attempt = 1; attempt <= 2 && root == null; attempt++) {
                try {
                    Request req = new Request.Builder()
                            .url(url)
                            .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36")
                            .header("Referer", "https://data.eastmoney.com/")
                            .get()
                            .build();
                    try (Response resp = http.newCall(req).execute()) {
                        if (resp.isSuccessful() && resp.body() != null) {
                            root = JSON.parseObject(resp.body().string());
                        }
                    }
                } catch (Exception e) {
                    log.debug("[看板] 股东户数第{}页请求失败 {}", page, e.getMessage());
                }
            }
            if (root == null) {
                page++;
                continue;
            }
            JSONObject result = root.getJSONObject("result");
            if (result == null) {
                break;
            }
            Integer p = result.getInteger("pages");
            if (p != null && p > 0) {
                pages = p;
            }
            JSONArray data = result.getJSONArray("data");
            if (data == null || data.isEmpty()) {
                break;
            }
            for (int i = 0; i < data.size(); i++) {
                JSONObject r = data.getJSONObject(i);
                if (r == null) {
                    continue;
                }
                String code = r.getString("SECURITY_CODE");
                Double num = num(r.get("HOLDER_NUM"));
                if (code != null && num != null && num > 0) {
                    out.put(code, num);
                }
            }
            page++;
        }
        return out;
    }

    // ================================================================
    // 落库
    // ================================================================

    private void saveMetrics(String day, Map<String, Map<String, Object>> stocks) {
        List<StockDailyMetric> rows = new ArrayList<>(stocks.size());
        for (Map<String, Object> s : stocks.values()) {
            String code = (String) s.get("code");
            if (code == null) {
                continue;
            }
            StockDailyMetric m = new StockDailyMetric();
            m.setDay(day);
            m.setCode(code);
            m.setPct(bd(num(s.get("pct"))));
            m.setTurnoverRate(bd(num(s.get("turnoverRate"))));
            m.setVolRatio(bd(num(s.get("volRatio"))));
            Double totalCap = num(s.get("marketCap"));
            Double floatCap = num(s.get("floatCap"));
            m.setTotalMv(totalCap == null || totalCap <= 0 ? null : bd(round(totalCap / 1e8, 2)));
            m.setFloatMv(floatCap == null || floatCap <= 0 ? null : bd(round(floatCap / 1e8, 2)));
            rows.add(m);
        }
        for (int i = 0; i < rows.size(); i += 400) {
            metricMapper.upsertBatch(rows.subList(i, Math.min(i + 400, rows.size())));
        }
    }

    private void saveUniverse(String day, Map<String, Map<String, Object>> stocks) {
        List<MarketUniverseRow> universe = new ArrayList<>(stocks.size());
        for (Map<String, Object> s : stocks.values()) {
            String code = (String) s.get("code");
            if (code == null) {
                continue;
            }
            MarketUniverseRow u = new MarketUniverseRow();
            u.setCode(code);
            u.setName((String) s.get("name"));
            u.setDay(day);
            universe.add(u);
        }
        for (int i = 0; i < universe.size(); i += 400) {
            universeMapper.upsertBatch(universe.subList(i, Math.min(i + 400, universe.size())));
        }
    }

    private void saveDailyBars(String day, Map<String, Map<String, Object>> stocks) {
        List<StockDailyKline> bars = new ArrayList<>(stocks.size());
        for (Map<String, Object> s : stocks.values()) {
            String code = (String) s.get("code");
            Double price = num(s.get("price"));
            Double high = num(s.get("high"));
            Double low = num(s.get("low"));
            Double volume = num(s.get("volume"));
            Double amount = num(s.get("amount"));
            if (code == null || price == null || price <= 0) {
                continue;
            }
            StockDailyKline k = new StockDailyKline();
            k.setCode(code);
            k.setDay(day);
            k.setOpen(bd(num(s.get("open"))));
            k.setHigh(bd(high));
            k.setLow(bd(low));
            k.setClose(bd(price));
            k.setVolume(bd(volume));
            k.setAmount(bd(amount));
            bars.add(k);
        }
        for (int i = 0; i < bars.size(); i += 400) {
            klineMapper.upsertBatch(bars.subList(i, Math.min(i + 400, bars.size())));
        }
    }

    // ================================================================
    // 布局
    // ================================================================

    public String layout() {
        try {
            String s = mapper.getLayout();
            return s == null || s.trim().isEmpty() ? DEFAULT_LAYOUT : s;
        } catch (Exception e) {
            return DEFAULT_LAYOUT;
        }
    }

    public boolean saveLayout(String layout) {
        if (layout == null || layout.trim().isEmpty() || layout.length() > 10000) {
            return false;
        }
        JSON.parseArray(layout);
        mapper.saveLayout(layout.trim());
        return true;
    }

    public String defaultLayout() {
        return DEFAULT_LAYOUT;
    }

    // ================================================================
    // 工具
    // ================================================================

    private Map<String, String> nameMap() {
        if (System.currentTimeMillis() - nameCacheAt < 600_000L && !nameCache.isEmpty()) {
            return nameCache;
        }
        Map<String, String> map = new HashMap<>();
        try {
            for (StockInfo s : stockInfoMapper.getStocks()) {
                if (s.getCode() != null && s.getName() != null) {
                    map.put(s.getCode(), s.getName());
                }
            }
        } catch (Exception e) {
            log.debug("[市场看板] 名称缓存失败 {}", e.getMessage());
        }
        if (!map.isEmpty()) {
            nameCache = map;
            nameCacheAt = System.currentTimeMillis();
        }
        return map;
    }

    private static int bandCount(String label, List<Double> pcts) {
        int count = 0;
        for (double v : pcts) {
            boolean hit;
            switch (label) {
                case "<-5%":
                    hit = v < -5;
                    break;
                case "-5~-3%":
                    hit = v >= -5 && v < -3;
                    break;
                case "-3~-1%":
                    hit = v >= -3 && v < -1;
                    break;
                case "-1~0%":
                    hit = v >= -1 && v < 0;
                    break;
                case "0~1%":
                    hit = v >= 0 && v < 1;
                    break;
                case "1~3%":
                    hit = v >= 1 && v < 3;
                    break;
                case "3~5%":
                    hit = v >= 3 && v < 5;
                    break;
                default:
                    hit = v >= 5;
                    break;
            }
            if (hit) {
                count++;
            }
        }
        return count;
    }

    private static String normalizeDate(String date) {
        if (date == null || date.trim().isEmpty()) {
            return null;
        }
        String d = date.trim().replace("/", "-");
        if (d.length() == 8 && d.chars().allMatch(Character::isDigit)) {
            return d.substring(0, 4) + "-" + d.substring(4, 6) + "-" + d.substring(6, 8);
        }
        return d;
    }

    private static String dataDay() {
        LocalDate d = LocalDate.now();
        LocalTime t = LocalTime.now();
        if (t.isBefore(LocalTime.of(9, 25))) {
            d = d.minusDays(1);
        }
        while (d.getDayOfWeek() == DayOfWeek.SATURDAY || d.getDayOfWeek() == DayOfWeek.SUNDAY) {
            d = d.minusDays(1);
        }
        return d.toString();
    }

    private static double round(double v, int digits) {
        double p = Math.pow(10, digits);
        return Math.round(v * p) / p;
    }

    private static Double num(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return Double.isFinite(d) ? d : null;
        }
        try {
            double d = Double.parseDouble(String.valueOf(v).trim());
            return Double.isFinite(d) ? d : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static java.math.BigDecimal bd(Double v) {
        return v == null ? null : java.math.BigDecimal.valueOf(v);
    }
}