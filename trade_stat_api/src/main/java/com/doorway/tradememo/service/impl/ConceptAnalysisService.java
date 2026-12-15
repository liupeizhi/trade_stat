package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.AiSetting;
import com.doorway.tradememo.domain.ConceptDaily;
import com.doorway.tradememo.domain.ConceptMember;
import com.doorway.tradememo.mapper.ConceptDailyMapper;
import com.doorway.tradememo.mapper.ConceptMemberMapper;
import com.doorway.tradememo.mapper.StockDailyKlineMapper;
import lombok.extern.slf4j.Slf4j;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 概念分析：东财概念板块实时快照 + 成分股 + 概念每日快照持久化 + RPS 轮动。
 *
 * - 实时概览：clist 分页取全约 580 个概念（接口单页上限 100）
 * - 每日快照：concept_daily（day+code 唯一），供日期回看与 RPS
 * - 历史补档：按概念逐个拉板块日 K（pct/成交额）回填
 * - RPS：取最近 N 个交易日的概念涨幅，按日排序成矩阵；可选 AI 轮动分析
 */
@Slf4j
@Service
public class ConceptAnalysisService {

    private static final String[] CLIST_HOSTS = {
            "https://push2.eastmoney.com/api/qt/clist/get",
            "https://push2delay.eastmoney.com/api/qt/clist/get",
            "https://push2his.eastmoney.com/api/qt/clist/get"
    };
    private static final String KLINE = "https://push2his.eastmoney.com/api/qt/stock/kline/get";
    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    private static final MediaType JSON_TYPE = MediaType.parse("application/json; charset=utf-8");
    private static final long TTL_MS = 30_000L;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build();

    private final Map<String, Cache> cache = new ConcurrentHashMap<>();

    /** 成分股专用缓存：成功结果保留 10 分钟；接口抖动时回退到旧数据 */
    private final Map<String, StocksCache> stocksCache = new ConcurrentHashMap<>();
    private static final long STOCKS_TTL_MS = 10 * 60_000L;

    private static class StocksCache {
        final long at = System.currentTimeMillis();
        final Map<String, Object> data;

        StocksCache(Map<String, Object> data) {
            this.data = data;
        }

        boolean fresh() {
            return System.currentTimeMillis() - at < STOCKS_TTL_MS;
        }
    }

    @Autowired
    private ConceptDailyMapper dailyMapper;

    @Autowired
    private ConceptMemberMapper memberMapper;

    @Autowired
    private StockDailyKlineMapper klineMapper;

    @Autowired
    private QuoteBatchService quoteBatchService;

    @Autowired
    private HithinkClient hithinkClient;

    @Autowired
    private DataSourceService dataSourceService;

    @Autowired
    private AiSettingService aiSettingService;

    @Autowired
    private AiTaskTracker aiTaskTracker;

    @Value("${ai.timeout-ms:180000}")
    private long aiTimeoutMs;

    private static class Cache {
        final long at = System.currentTimeMillis();
        final Object data;

        Cache(Object data) {
            this.data = data;
        }

        boolean expired() {
            return System.currentTimeMillis() - at > TTL_MS;
        }
    }

    // ================================================================
    // 概览（实时 / 历史）
    // ================================================================

    @SuppressWarnings("unchecked")
    public Map<String, Object> overview(String dateParam, boolean refresh) {
        String date = normalizeDate(dateParam);
        if (date != null) {
            return historicalOverview(date);
        }

        // 默认优先读当日快照；只有当天还没有快照（或手动刷新）才请求外部接口
        String expected = dataDay();
        String latest = dailyMapper.maxDay();
        if (!refresh && latest != null && latest.equals(expected)) {
            return historicalOverview(latest);
        }

        Cache c = cache.get("overview");
        Map<String, Object> live;
        if (!refresh && c != null && !c.expired()) {
            live = (Map<String, Object>) c.data;
        } else {
            live = fetchLiveOverview();
            cache.put("overview", new Cache(live));
        }
        live.put("date", expected);
        try {
            if ("ulist".equals(live.get("fallback"))) {
                // 兜底只有 pct/成交额：只更新这两列，避免把已有的涨跌家数/领涨股覆盖成 null
                savePctSnapshot(expected, (List<Map<String, Object>>) live.get("concepts"));
            } else {
                saveSnapshot(expected, (List<Map<String, Object>>) live.get("concepts"));
            }
        } catch (Exception e) {
            log.warn("[概念分析] 快照落库失败 {}", e.getMessage());
        }
        live.put("availableDates", dailyMapper.recentDays(60));
        return live;
    }

    public List<String> availableDates(int limit) {
        return dailyMapper.recentDays(Math.min(Math.max(limit, 1), 250));
    }

    private Map<String, Object> historicalOverview(String date) {
        List<ConceptDaily> rows = dailyMapper.listByDay(date);
        String actualDate = date;
        String fallbackFrom = null;
        if (rows.isEmpty()) {
            // 选的日期没有快照（周末/节假日/未落库），退回最近一个有数据的交易日
            String near = dailyMapper.nearestDay(date);
            if (near != null && !near.equals(date)) {
                rows = dailyMapper.listByDay(near);
                actualDate = near;
                fallbackFrom = date;
            }
        }
        List<Map<String, Object>> concepts = new ArrayList<>();
        int upConcepts = 0;
        int downConcepts = 0;
        int flatConcepts = 0;
        for (ConceptDaily r : rows) {
            Map<String, Object> m = toConceptMap(r);
            double pct = r.getPct() == null ? 0 : r.getPct().doubleValue();
            if (pct > 0) {
                upConcepts++;
            } else if (pct < 0) {
                downConcepts++;
            } else {
                flatConcepts++;
            }
            concepts.add(m);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", actualDate);
        out.put("time", actualDate + " 收盘");
        out.put("fallbackFrom", fallbackFrom);
        out.put("total", concepts.size());
        out.put("breadth", breadth(upConcepts, downConcepts, flatConcepts));
        out.put("concepts", concepts);
        out.put("availableDates", dailyMapper.recentDays(60));
        return out;
    }

    private Map<String, Object> toConceptMap(ConceptDaily r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("code", r.getCode());
        m.put("name", r.getName());
        m.put("pct", r.getPct() == null ? null : r.getPct().doubleValue());
        m.put("amount", r.getAmount() == null ? null : r.getAmount().doubleValue());
        m.put("mainInflow", r.getMainInflow() == null ? null : r.getMainInflow().doubleValue());
        m.put("upCount", r.getUpCount());
        m.put("downCount", r.getDownCount());
        m.put("flatCount", r.getFlatCount());
        m.put("count", r.getMemberCount());
        int up = r.getUpCount() == null ? 0 : r.getUpCount();
        int down = r.getDownCount() == null ? 0 : r.getDownCount();
        int flat = r.getFlatCount() == null ? 0 : r.getFlatCount();
        int total = up + down + flat;
        m.put("upRate", total > 0 ? round(up * 100.0 / total, 2) : null);
        m.put("leaderName", r.getLeaderName());
        m.put("leaderCode", r.getLeaderCode());
        m.put("leaderPct", r.getLeaderPct() == null ? null : r.getLeaderPct().doubleValue());
        m.put("heatScore", r.getHeatScore() == null ? 0 : r.getHeatScore().doubleValue());
        m.put("riskScore", r.getRiskScore() == null ? 0 : r.getRiskScore().doubleValue());
        m.put("leaderScore", r.getLeaderPct() == null ? 0
                : round(clamp((r.getLeaderPct().doubleValue() + 2) / 12) * 100, 1));
        return m;
    }

    private Map<String, Object> fetchLiveOverview() {
        // 接口单页最多返回 100 条，分页取全（约 570 个概念 → 6 页）
        String fields = "f12,f14,f2,f3,f6,f62,f104,f105,f106,f128,f140,f136";
        JSONObject first = clist("m:90+t:3", 1, 100, "f3", fields);
        int totalCount = first == null ? 0 : (int) dbl(first, "total");
        List<JSONObject> rows = new ArrayList<>();
        if (first != null) {
            JSONArray d0 = first.getJSONArray("diff");
            if (d0 != null) {
                for (int i = 0; i < d0.size(); i++) {
                    rows.add(d0.getJSONObject(i));
                }
            }
        }
        int pages = (int) Math.ceil(totalCount / 100.0);
        for (int pn = 2; pn <= pages; pn++) {
            JSONObject page = clist("m:90+t:3", pn, 100, "f3", fields);
            if (page == null) {
                continue;
            }
            JSONArray d = page.getJSONArray("diff");
            if (d != null) {
                for (int i = 0; i < d.size(); i++) {
                    rows.add(d.getJSONObject(i));
                }
            }
            sleep(60);
        }

        List<Map<String, Object>> concepts = new ArrayList<>();
        int upConcepts = 0;
        int downConcepts = 0;
        int flatConcepts = 0;
        for (JSONObject o : rows) {
            if (o == null) {
                continue;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", o.getString("f12"));
            m.put("name", o.getString("f14"));
            m.put("pct", dbl(o, "f3"));
            m.put("amount", dbl(o, "f6"));
            m.put("mainInflow", dbl(o, "f62"));
            int up = (int) dbl(o, "f104");
            int down = (int) dbl(o, "f105");
            int flat = (int) dbl(o, "f106");
            int count = up + down + flat;
            m.put("upCount", up);
            m.put("downCount", down);
            m.put("flatCount", flat);
            m.put("count", count);
            m.put("upRate", count > 0 ? round(up * 100.0 / count, 2) : 0);
            m.put("leaderName", o.getString("f128"));
            m.put("leaderCode", o.getString("f140"));
            m.put("leaderPct", dbl(o, "f136"));

            double pct = dbl(o, "f3");
            double upRate = count > 0 ? up * 1.0 / count : 0;
            double amount = dbl(o, "f6");
            double leaderPct = dbl(o, "f136");
            double heat = (clamp((pct + 2) / 9) * 0.5
                    + clamp((upRate - 0.35) / 0.55) * 0.3
                    + clamp(Math.log1p(Math.max(amount, 0)) / Math.log1p(80_000_000_000d)) * 0.2) * 100;
            double risk = (clamp((-pct + 1) / 8) * 0.65
                    + clamp((0.65 - upRate) / 0.5) * 0.35) * 100;
            m.put("heatScore", round(heat, 1));
            m.put("riskScore", round(risk, 1));
            m.put("leaderScore", round(clamp((leaderPct + 2) / 12) * 100, 1));
            concepts.add(m);

            if (pct > 0) {
                upConcepts++;
            } else if (pct < 0) {
                downConcepts++;
            } else {
                flatConcepts++;
            }
        }

        if (concepts.isEmpty()) {
            // 东财 clist 被限流时，用 ulist 批量拉「板块指数」快照兜底（涨跌幅/成交额）
            Map<String, Object> fallback = fetchBoardOverviewViaUlist();
            if (fallback != null) {
                return fallback;
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("time", LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
        out.put("total", concepts.size());
        out.put("breadth", breadth(upConcepts, downConcepts, flatConcepts));
        out.put("concepts", concepts);
        return out;
    }

    /**
     * 用 ulist 批量取板块指数（90.BKxxxx）的涨跌幅/成交额。
     * 涨跌家数与领涨股依赖 clist，拿不到时留空（前端显示 —）。
     */
    private Map<String, Object> fetchBoardOverviewViaUlist() {
        String latest = dailyMapper.fullestDay();
        if (latest == null) {
            latest = dailyMapper.maxDay();
        }
        if (latest == null) {
            return null;
        }
        List<ConceptDaily> base = dailyMapper.listByDay(latest);
        if (CollectionUtils.isEmpty(base)) {
            return null;
        }
        Map<String, ConceptDaily> byCode = new LinkedHashMap<>();
        List<String> codes = new ArrayList<>();
        for (ConceptDaily d : base) {
            if (d.getCode() != null) {
                byCode.put(d.getCode(), d);
                codes.add(d.getCode());
            }
        }
        Map<String, JSONObject> quotes = new LinkedHashMap<>();
        int from = 0;
        while (from < codes.size()) {
            int to = Math.min(from + 60, codes.size());
            StringBuilder secids = new StringBuilder();
            for (int i = from; i < to; i++) {
                if (secids.length() > 0) {
                    secids.append(',');
                }
                secids.append("90.").append(codes.get(i));
            }
            JSONArray diff = null;
            for (String host : new String[]{"push2", "push2delay", "push2his"}) {
                if (diff != null && !diff.isEmpty()) {
                    break;
                }
                String url = "https://" + host + ".eastmoney.com/api/qt/ulist.np/get?secids=" + secids
                        + "&fields=f2,f3,f6,f12,f14&ut=fa5fd1943c7b386f172d6893dbfba10b";
                for (int attempt = 1; attempt <= 2; attempt++) {
                    JSONObject root = getJson(url);
                    JSONObject data = root == null ? null : root.getJSONObject("data");
                    diff = data == null ? null : data.getJSONArray("diff");
                    if (diff != null && !diff.isEmpty()) {
                        break;
                    }
                    sleep(150);
                }
            }
            if (diff != null) {
                for (int i = 0; i < diff.size(); i++) {
                    JSONObject o = diff.getJSONObject(i);
                    String c = o.getString("f12");
                    if (c != null) {
                        quotes.put(c, o);
                    }
                }
            } else {
                log.warn("[概念分析] ulist 批次失败 {}-{}", from, to);
            }
            from = to;
            sleep(80);
        }
        if (quotes.isEmpty()) {
            return null;
        }
        List<Map<String, Object>> concepts = new ArrayList<>();
        int up = 0;
        int down = 0;
        int flat = 0;
        for (String code : codes) {
            ConceptDaily baseRow = byCode.get(code);
            JSONObject q = quotes.get(code);
            if (baseRow == null || q == null) {
                continue;
            }
            double pct = dbl(q, "f3") / 100.0;
            double amount = dbl(q, "f6");
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", code);
            m.put("name", baseRow.getName());
            m.put("pct", round(pct, 2));
            m.put("amount", amount);
            m.put("mainInflow", null);
            m.put("upCount", null);
            m.put("downCount", null);
            m.put("flatCount", null);
            m.put("count", null);
            m.put("upRate", null);
            m.put("leaderName", null);
            m.put("leaderCode", null);
            m.put("leaderPct", null);
            double heat = (clamp((pct + 2) / 9) * 0.6
                    + clamp(Math.log1p(Math.max(amount, 0)) / Math.log1p(80_000_000_000d)) * 0.4) * 100;
            m.put("heatScore", round(heat, 1));
            m.put("riskScore", round(clamp((-pct + 1) / 8) * 100, 1));
            m.put("leaderScore", 0);
            concepts.add(m);
            if (pct > 0) {
                up++;
            } else if (pct < 0) {
                down++;
            } else {
                flat++;
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("time", LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
        out.put("total", concepts.size());
        out.put("breadth", breadth(up, down, flat));
        out.put("concepts", concepts);
        out.put("fallback", "ulist");
        return out;
    }

    /** 只有 pct/成交额时使用：不覆盖其它字段 */
    private void savePctSnapshot(String day, List<Map<String, Object>> concepts) {
        if (CollectionUtils.isEmpty(concepts)) {
            return;
        }
        List<ConceptDaily> rows = new ArrayList<>(concepts.size());
        for (Map<String, Object> c : concepts) {
            ConceptDaily d = new ConceptDaily();
            d.setDay(day);
            d.setCode((String) c.get("code"));
            d.setName((String) c.get("name"));
            d.setPct(bd(c.get("pct")));
            d.setAmount(bd(c.get("amount")));
            rows.add(d);
        }
        for (int i = 0; i < rows.size(); i += 300) {
            dailyMapper.upsertPctBatch(rows.subList(i, Math.min(i + 300, rows.size())));
        }
    }

    private void saveSnapshot(String day, List<Map<String, Object>> concepts) {
        if (CollectionUtils.isEmpty(concepts)) {
            return;
        }
        List<ConceptDaily> rows = new ArrayList<>(concepts.size());
        for (Map<String, Object> c : concepts) {
            ConceptDaily d = new ConceptDaily();
            d.setDay(day);
            d.setCode((String) c.get("code"));
            d.setName((String) c.get("name"));
            d.setPct(bd(c.get("pct")));
            d.setAmount(bd(c.get("amount")));
            d.setMainInflow(bd(c.get("mainInflow")));
            d.setUpCount(intObj(c.get("upCount")));
            d.setDownCount(intObj(c.get("downCount")));
            d.setFlatCount(intObj(c.get("flatCount")));
            d.setMemberCount(intObj(c.get("count")));
            d.setLeaderName((String) c.get("leaderName"));
            d.setLeaderCode((String) c.get("leaderCode"));
            d.setLeaderPct(bd(c.get("leaderPct")));
            d.setHeatScore(bd(c.get("heatScore")));
            d.setRiskScore(bd(c.get("riskScore")));
            rows.add(d);
        }
        for (int i = 0; i < rows.size(); i += 300) {
            dailyMapper.upsertBatch(rows.subList(i, Math.min(i + 300, rows.size())));
        }
    }

    // ================================================================
    // 成分股
    // ================================================================

    public Map<String, Object> stocks(String code, String sort, int page, int pageSize) {
        int pz = Math.min(Math.max(pageSize, 1), 100);
        int pn = Math.max(page, 1);
        List<ConceptMember> members = ensureMembers(code);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("code", code);
        out.put("sort", sort);
        out.put("page", pn);
        out.put("pageSize", pz);
        out.put("total", members.size());
        if (members.isEmpty()) {
            out.put("stocks", new ArrayList<>());
            return out;
        }

        List<String> codes = new ArrayList<>(members.size());
        Map<String, ConceptMember> memberMap = new LinkedHashMap<>();
        for (ConceptMember m : members) {
            codes.add(m.getStockCode());
            memberMap.put(m.getStockCode(), m);
        }
        Map<String, Map<String, Object>> quotes = quoteBatchService.fetch(codes);

        List<Map<String, Object>> rows = new ArrayList<>(members.size());
        for (ConceptMember m : members) {
            Map<String, Object> q = quotes.get(m.getStockCode());
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("code", m.getStockCode());
            row.put("name", m.getStockName());
            if (q != null) {
                if (row.get("name") == null || String.valueOf(row.get("name")).trim().isEmpty()) {
                    row.put("name", q.get("quoteName"));
                }
                row.put("price", q.get("price"));
                row.put("pct", q.get("pct"));
                row.put("volume", q.get("volume"));
                row.put("amount", q.get("amount"));
                row.put("turnoverRate", q.get("turnoverRate"));
                row.put("volRatio", q.get("volRatio"));
                row.put("marketCap", q.get("marketCap"));
                row.put("floatCap", q.get("floatCap"));
            } else {
                row.put("price", null);
                row.put("pct", null);
                row.put("amount", null);
                row.put("turnoverRate", null);
                row.put("volRatio", null);
            }
            row.put("pe", null);
            rows.add(row);
        }

        String key = "amount".equals(sort) ? "amount" : ("turnover".equals(sort) ? "turnoverRate" : "pct");
        rows.sort((a, b) -> {
            Double va = a.get(key) instanceof Number ? ((Number) a.get(key)).doubleValue() : null;
            Double vb = b.get(key) instanceof Number ? ((Number) b.get(key)).doubleValue() : null;
            if (va == null && vb == null) {
                return String.valueOf(a.get("code")).compareTo(String.valueOf(b.get("code")));
            }
            if (va == null) {
                return 1;
            }
            if (vb == null) {
                return -1;
            }
            int cmp = Double.compare(vb, va);
            return cmp != 0 ? cmp : String.valueOf(a.get("code")).compareTo(String.valueOf(b.get("code")));
        });

        int from = Math.min((pn - 1) * pz, rows.size());
        int to = Math.min(from + pz, rows.size());
        out.put("stocks", new ArrayList<>(rows.subList(from, to)));
        return out;
    }

    /**
     * 成分股优先读库；库里没有或超过 24 小时才回源一次并覆盖保存。
     * 外部接口不可用时沿用已有缓存。
     */
    private List<ConceptMember> ensureMembers(String code) {
        List<ConceptMember> rows = memberMapper.listByConcept(code);
        java.util.Date last = memberMapper.lastUpdate(code);
        boolean stale = last == null || System.currentTimeMillis() - last.getTime() > 24 * 3600_000L;
        if (!rows.isEmpty() && !stale) {
            return rows;
        }
        List<ConceptMember> fetched = fetchAllMembers(code, memberMapperName(code));
        if (!fetched.isEmpty()) {
            try {
                memberMapper.deleteByConcept(code);
                for (int i = 0; i < fetched.size(); i += 300) {
                    memberMapper.upsertBatch(fetched.subList(i, Math.min(i + 300, fetched.size())));
                }
            } catch (Exception e) {
                log.warn("[概念分析] 成分股落库失败 code={} {}", code, e.getMessage());
            }
            return fetched;
        }
        return rows;
    }

    /** 强制刷新某概念成分股（外部接口可用时） */
    public int refreshMembers(String code) {
        List<ConceptMember> fetched = fetchAllMembers(code, memberMapperName(code));
        if (fetched.isEmpty()) {
            return memberMapper.listByConcept(code).size();
        }
        memberMapper.deleteByConcept(code);
        for (int i = 0; i < fetched.size(); i += 300) {
            memberMapper.upsertBatch(fetched.subList(i, Math.min(i + 300, fetched.size())));
        }
        return fetched.size();
    }

    /**
     * 分批回填概念成分股：默认只补没有成员的 concept，每批 limit 个。
     * 东财限流时会连续失败，连续 8 个失败后暂停 5 秒再继续；单次调用建议 limit<=100。
     */
    public Map<String, Object> backfillMembers(int limit, boolean force) {
        String latest = dailyMapper.maxDay();
        if (latest == null) {
            throw new IllegalArgumentException("暂无概念快照，无法回填成分股");
        }
        java.util.Set<String> existing = new java.util.HashSet<>(memberMapper.listConceptCodes());
        List<String> codes = new ArrayList<>();
        Map<String, String> nameByCode = new LinkedHashMap<>();
        for (ConceptDaily d : dailyMapper.listByDay(latest)) {
            if (d.getCode() == null) {
                continue;
            }
            nameByCode.put(d.getCode(), d.getName());
            if (!force && existing.contains(d.getCode())) {
                continue;
            }
            codes.add(d.getCode());
        }
        int max = limit <= 0 ? 100 : Math.min(limit, codes.size());
        int saved = 0;
        int failed = 0;
        int rows = 0;
        int processed = 0;
        int consecutiveFail = 0;
        for (String code : codes) {
            if (processed >= max) {
                break;
            }
            processed++;
            List<ConceptMember> fetched = fetchAllMembers(code, nameByCode.get(code));
            if (fetched.isEmpty()) {
                failed++;
                consecutiveFail++;
                if (consecutiveFail >= 8) {
                    log.warn("[概念分析] 连续失败 {} 次，暂停 10 秒（疑似限流）", consecutiveFail);
                    sleep(10000);
                    consecutiveFail = 0;
                }
            } else {
                try {
                    memberMapper.deleteByConcept(code);
                    for (int i = 0; i < fetched.size(); i += 300) {
                        memberMapper.upsertBatch(fetched.subList(i, Math.min(i + 300, fetched.size())));
                    }
                    saved++;
                    rows += fetched.size();
                    consecutiveFail = 0;
                } catch (Exception e) {
                    failed++;
                }
            }
            // 放慢节奏：东财对高频 clist 很容易临时限流
            sleep(700);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("candidates", codes.size());
        out.put("processed", processed);
        out.put("saved", saved);
        out.put("failed", failed);
        out.put("rows", rows);
        out.put("remaining", Math.max(0, codes.size() - processed));
        log.info("[概念分析] 成分股回填完成 候选={} 处理={} 成功={} 失败={} 行数={} 剩余={}",
                codes.size(), processed, saved, failed, rows, out.get("remaining"));
        return out;
    }

    private String memberMapperName(String code) {
        try {
            return dailyMapper.nameOfConcept(code);
        } catch (Exception e) {
            return null;
        }
    }

    private List<ConceptMember> fetchAllMembers(String code, String name) {
        List<ConceptMember> out = new ArrayList<>();
        // 同花顺概念目录按名称匹配（官方口径），未匹配到再走东财
        if (hithinkClient.enabled() && name != null) {
            String thsCode = hithinkClient.conceptCode(name);
            if (thsCode != null) {
                List<Map<String, String>> items = hithinkClient.constituents(thsCode);
                if (!items.isEmpty()) {
                    for (Map<String, String> it : items) {
                        ConceptMember m = new ConceptMember();
                        m.setConceptCode(code);
                        m.setStockCode(it.get("code"));
                        m.setStockName(it.get("name"));
                        out.add(m);
                    }
                    return out;
                }
            }
        }
        int pn = 1;
        while (pn <= 10) {
            JSONObject data = clist("b:" + code, pn, 100, "f3", "f12,f14");
            if (data == null) {
                break;
            }
            JSONArray diff = data.getJSONArray("diff");
            if (diff == null || diff.isEmpty()) {
                break;
            }
            for (int i = 0; i < diff.size(); i++) {
                JSONObject o = diff.getJSONObject(i);
                String stock = o.getString("f12");
                if (stock == null) {
                    continue;
                }
                ConceptMember m = new ConceptMember();
                m.setConceptCode(code);
                m.setStockCode(stock);
                String stockName = o.getString("f14");
                m.setStockName(stockName == null ? null : stockName.replaceAll("\\s+", ""));
                out.add(m);
            }
            int total = (int) dbl(data, "total");
            if (out.size() >= total) {
                break;
            }
            pn++;
            sleep(120);
        }
        return out;
    }

    // ================================================================
    // RPS 轮动矩阵
    // ================================================================

    public Map<String, Object> rps(int days) {
        int n = Math.max(7, Math.min(days <= 0 ? 12 : days, 30));
        List<String> dates = dailyMapper.recentDays(n);
        Map<String, Object> out = new LinkedHashMap<>();
        if (CollectionUtils.isEmpty(dates)) {
            out.put("dates", new ArrayList<>());
            out.put("columns", new LinkedHashMap<>());
            out.put("conceptCount", 0);
            return out;
        }
        List<ConceptDaily> rows = dailyMapper.listByDays(dates);
        Map<String, List<Object[]>> columns = new LinkedHashMap<>();
        java.util.Set<String> codes = new java.util.LinkedHashSet<>();
        for (String d : dates) {
            columns.put(d, new ArrayList<>());
        }
        for (ConceptDaily r : rows) {
            if (r.getPct() == null) {
                continue;
            }
            List<Object[]> col = columns.get(r.getDay());
            if (col == null) {
                continue;
            }
            col.add(new Object[]{r.getName(), r.getPct().doubleValue()});
            codes.add(r.getCode());
        }
        for (List<Object[]> col : columns.values()) {
            col.sort((a, b) -> Double.compare((Double) b[1], (Double) a[1]));
        }
        out.put("dates", new ArrayList<>(columns.keySet()));
        out.put("columns", columns);
        out.put("conceptCount", codes.size());
        return out;
    }

    /** 手工回填概念历史：逐个概念拉板块日 K，只写 pct/成交额（其他字段保持已有快照） */
    public Map<String, Object> backfill(int days) {
        int n = Math.max(7, Math.min(days <= 0 ? 30 : days, 60));
        Map<String, Object> live = fetchLiveOverview();
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> concepts = (List<Map<String, Object>>) live.get("concepts");
        if (CollectionUtils.isEmpty(concepts)) {
            // 东财 clist 被限流时，用库里概念代码/名称兜底
            String fullDay = dailyMapper.fullestDay();
            if (fullDay != null) {
                concepts = new ArrayList<>();
                for (ConceptDaily c : dailyMapper.listByDay(fullDay)) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("code", c.getCode());
                    m.put("name", c.getName());
                    concepts.add(m);
                }
            }
        }
        if (concepts == null) {
            concepts = new ArrayList<>();
        }
        String end = LocalDate.now().toString().replace("-", "");
        String start = LocalDate.now().minusDays(n * 2L + 10).toString().replace("-", "");
        log.info("[概念分析] 回填开始 概念数={} 区间={}~{}", concepts.size(), start, end);
        int conceptCount = 0;
        int rowCount = 0;
        int emptyKlines = 0;
        List<ConceptDaily> buf = new ArrayList<>();
        for (Map<String, Object> c : concepts) {
            String code = (String) c.get("code");
            if (code == null) {
                continue;
            }
            List<String[]> klines = fetchBoardKline(code, start, end);
            if (klines.isEmpty()) {
                emptyKlines++;
                if (emptyKlines <= 3) {
                    log.warn("[概念分析] 板块K线为空 code={}", code);
                }
                continue;
            }
            if (conceptCount < 3) {
                log.info("[概念分析] 板块K线样例 code={} rows={}", code, klines.size());
            }
            for (String[] k : klines) {
                // date,open,close,high,low,vol,amount,amplitude,pct,change,turnover
                if (k.length < 9) {
                    continue;
                }
                try {
                    ConceptDaily d = new ConceptDaily();
                    d.setDay(k[0]);
                    d.setCode(code);
                    d.setName((String) c.get("name"));
                    d.setPct(new BigDecimal(k[8]).setScale(3, java.math.RoundingMode.HALF_UP));
                    d.setAmount(new BigDecimal(k[6]).setScale(2, java.math.RoundingMode.HALF_UP));
                    buf.add(d);
                    rowCount++;
                } catch (Exception ignore) {
                }
            }
            conceptCount++;
            if (buf.size() >= 300) {
                dailyMapper.upsertPctBatch(buf);
                buf.clear();
            }
            sleep(80);
        }
        if (!buf.isEmpty()) {
            dailyMapper.upsertPctBatch(buf);
        }
        // 东财板块日K不可用/部分缺失时，用成分股日K聚合兜底补缺失的 (day, code)
        Map<String, Object> local = null;
        try {
            local = backfillLocal(n);
        } catch (Exception e) {
            log.warn("[概念分析] 本地聚合回填失败 {}", e.getMessage());
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("concepts", conceptCount);
        out.put("rows", rowCount);
        out.put("emptyKlines", emptyKlines);
        out.put("local", local);
        out.put("days", dailyMapper.recentDays(60).size());
        log.info("[概念分析] 历史回填完成 概念={} 行数={} 空K线={} local={}", conceptCount, rowCount, emptyKlines, local);
        return out;
    }

    /**
     * 本地聚合回填：用 concept_member 成分股 + stock_daily_kline 日K 计算概念每日涨幅/成交额，
     * 只插入缺失的 (day, code) 行（insert ignore），不覆盖已有东财真实快照。
     */
    public Map<String, Object> backfillLocal(int days) {
        int n = Math.max(1, Math.min(days <= 0 ? 30 : days, 120));
        LocalDate today = LocalDate.now();
        String end = today.toString();
        String cutoff = today.minusDays(n - 1L).toString();
        String calcStart = today.minusDays(n + 25L).toString();
        List<Map<String, Object>> agg = klineMapper.conceptPctByDay(calcStart, cutoff, end);
        Map<String, String> names = new LinkedHashMap<>();
        for (Map<String, Object> r : dailyMapper.allNames()) {
            Object c = r.get("code");
            Object nm = r.get("name");
            if (c != null && nm != null) {
                names.put(String.valueOf(c), String.valueOf(nm));
            }
        }
        List<ConceptDaily> rows = new ArrayList<>();
        int skipped = 0;
        for (Map<String, Object> r : agg) {
            String day = r.get("day") == null ? null : String.valueOf(r.get("day"));
            String code = r.get("code") == null ? null : String.valueOf(r.get("code"));
            if (day == null || code == null || day.length() < 10) {
                skipped++;
                continue;
            }
            day = day.substring(0, 10);
            if (day.compareTo(cutoff) < 0) {
                continue;
            }
            Double pct = toDbl(r.get("pct"));
            if (pct == null) {
                skipped++;
                continue;
            }
            Double amount = toDbl(r.get("amount"));
            ConceptDaily d = new ConceptDaily();
            d.setDay(day);
            d.setCode(code);
            d.setName(names.getOrDefault(code, code));
            d.setPct(BigDecimal.valueOf(pct).setScale(3, java.math.RoundingMode.HALF_UP));
            d.setAmount(amount == null ? null : BigDecimal.valueOf(amount).setScale(2, java.math.RoundingMode.HALF_UP));
            rows.add(d);
        }
        int inserted = 0;
        for (int i = 0; i < rows.size(); i += 300) {
            inserted += dailyMapper.insertPctIgnoreBatch(rows.subList(i, Math.min(i + 300, rows.size())));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("computed", rows.size());
        out.put("inserted", inserted);
        out.put("skipped", skipped);
        out.put("days", dailyMapper.recentDays(60).size());
        log.info("[概念分析] 本地聚合回填完成 computed={} inserted={} skipped={}", rows.size(), inserted, skipped);
        return out;
    }

    private static Double toDbl(Object v) {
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

    private List<String[]> fetchBoardKline(String code, String beg, String end) {
        String url = KLINE + "?secid=90." + code + "&fields1=f1,f2,f3"
                + "&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"
                + "&klt=101&fqt=1&beg=" + beg + "&end=" + end + "&lmt=1000"
                + "&ut=fa5fd1943c7b386f172d6893dbfba10b";
        List<String[]> out = new ArrayList<>();
        // 板块 K 线接口会偶发限流/断连，重试一次
        for (int attempt = 1; attempt <= 2; attempt++) {
            JSONObject root = getJson(url);
            if (root != null) {
                JSONObject data = root.getJSONObject("data");
                JSONArray arr = data == null ? null : data.getJSONArray("klines");
                if (arr != null && !arr.isEmpty()) {
                    for (int i = 0; i < arr.size(); i++) {
                        String line = arr.getString(i);
                        if (line != null) {
                            out.add(line.split(","));
                        }
                    }
                    return out;
                }
                log.debug("[概念分析] 板块K线为空 code={} rc={}", code, root.get("rc"));
            }
            sleep(200);
        }
        return out;
    }

    // ================================================================
    // AI 轮动分析（流式）
    // ================================================================

    public void streamRotationAnalyze(int days, String focus, OutputStream out) {
        String code = "CONCEPT";
        String name = "概念轮动";
        String term = String.valueOf(days);
        Long taskId = aiTaskTracker.start("rotation", code, name, term);
        boolean success = false;
        String failMsg = null;
        int chars = 0;
        Integer promptTokens = null;
        Integer completionTokens = null;
        Integer totalTokens = null;
        try {
            Map<String, Object> matrix = rps(days);
            @SuppressWarnings("unchecked")
            List<String> dates = (List<String>) matrix.get("dates");
            @SuppressWarnings("unchecked")
            Map<String, List<Object[]>> columns = (Map<String, List<Object[]>>) matrix.get("columns");
            if (CollectionUtils.isEmpty(dates)) {
                failMsg = "暂无概念历史数据";
                emit(out, event("error", "message", "暂无概念历史数据，请先补档概念数据"));
                return;
            }
            AiSetting cfg = aiSettingService.resolveActive();
            if (cfg.getApiKey() == null || cfg.getApiKey().trim().isEmpty()) {
                failMsg = "AI 未配置";
                emit(out, event("error", "message", "AI 未配置：请在「系统设置 → AI 设置」里填写 API Key"));
                return;
            }

            String prompt = buildRotationPrompt(dates, columns, focus);
            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("type", "meta");
            meta.put("summary", dates.size() + " 个交易日 · " + matrix.get("conceptCount") + " 个概念");
            emit(out, JSON.toJSONString(meta));

            JSONArray messages = new JSONArray();
            JSONObject sys = new JSONObject();
            sys.put("role", "system");
            sys.put("content", ROTATION_SYSTEM_PROMPT);
            messages.add(sys);
            JSONObject user = new JSONObject();
            user.put("role", "user");
            user.put("content", prompt);
            messages.add(user);
            JSONObject body = new JSONObject();
            body.put("model", cfg.getModel());
            body.put("messages", messages);
            body.put("temperature", 0.4);
            body.put("stream", true);
            body.put("stream_options", JSON.parseObject("{\"include_usage\":true}"));

            Request request = new Request.Builder()
                    .url(trimSlash(cfg.getBaseUrl()) + "/chat/completions")
                    .addHeader("Authorization", "Bearer " + cfg.getApiKey())
                    .post(RequestBody.create(JSON_TYPE, body.toJSONString()))
                    .build();

            StringBuilder content = new StringBuilder();
            try (Response response = client().newCall(request).execute()) {
                if (!response.isSuccessful()) {
                    ResponseBody rb = response.body();
                    String text = rb == null ? "" : rb.string();
                    failMsg = "AI 接口返回 " + response.code();
                    emit(out, event("error", "message", failMsg + "：" + shortText(text)));
                    return;
                }
                ResponseBody rb = response.body();
                if (rb == null) {
                    failMsg = "AI 接口无响应体";
                    emit(out, event("error", "message", failMsg));
                    return;
                }
                BufferedReader reader = new BufferedReader(new InputStreamReader(rb.byteStream(), StandardCharsets.UTF_8));
                String line;
                while ((line = reader.readLine()) != null) {
                    if (!line.startsWith("data:")) {
                        continue;
                    }
                    String payload = line.substring(5).trim();
                    if ("[DONE]".equals(payload)) {
                        break;
                    }
                    JSONObject obj;
                    try {
                        obj = JSON.parseObject(payload);
                    } catch (Exception e) {
                        continue;
                    }
                    if (obj == null) {
                        continue;
                    }
                    JSONObject usage = obj.getJSONObject("usage");
                    if (usage != null) {
                        promptTokens = usage.getInteger("prompt_tokens");
                        completionTokens = usage.getInteger("completion_tokens");
                        totalTokens = usage.getInteger("total_tokens");
                    }
                    JSONArray choices = obj.getJSONArray("choices");
                    if (choices == null || choices.isEmpty()) {
                        continue;
                    }
                    JSONObject delta = choices.getJSONObject(0) == null ? null : choices.getJSONObject(0).getJSONObject("delta");
                    String piece = delta == null ? null : delta.getString("content");
                    if (piece != null && !piece.isEmpty()) {
                        content.append(piece);
                        Map<String, Object> ev = new LinkedHashMap<>();
                        ev.put("type", "delta");
                        ev.put("content", piece);
                        emit(out, JSON.toJSONString(ev));
                    }
                }
            }
            if (content.length() == 0) {
                failMsg = "AI 未返回正文";
                emit(out, event("error", "message", "AI 未返回正文，请重试"));
                return;
            }
            chars = content.length();
            success = true;
            emit(out, event("done", null, null));
        } catch (Exception e) {
            Thread.interrupted();
            failMsg = "AI 轮动分析失败：" + e.getMessage();
            log.error("[概念轮动] 分析失败", e);
            emitQuietly(out, event("error", "message", failMsg));
        } finally {
            aiTaskTracker.finish(taskId, success, failMsg, null, chars,
                    promptTokens, completionTokens, totalTokens);
        }
    }

    private static final String ROTATION_SYSTEM_PROMPT =
            "你是一位有 15 年 A 股经验的概念轮动分析师。基于给定的概念涨幅排名矩阵（每列一天，已按当日涨幅从高到低排序），"
                    + "写成一份客观的轮动分析，不使用买卖建议。\n\n"
                    + "报告结构（Markdown，标题用 ###）：\n"
                    + "### 1. 主线研判\n最近一天排名前列的概念、涨幅、集中度，判断当前主线是什么。\n"
                    + "### 2. 新晋强势\n对比窗口首日与最新日排名，找出名次提升最大的概念（引用排名与涨幅变化）。\n"
                    + "### 3. 退潮预警\n找出名次下滑最大、连续走弱的概念（引用排名变化）。\n"
                    + "### 4. 轮动节奏\n说明这 N 天里热点的切换路径（谁接力谁、持续几天）。\n"
                    + "### 5. 风险提示\n3~4 条客观风险（追高、持续性不足、集中度过高等）。\n\n"
                    + "硬性约束：\n1. 只依据给定数据，引用具体日期、概念名、涨幅与排名；数据不足就写「数据不足」。\n"
                    + "2. 禁止买入/卖出/加仓/减仓/目标价等交易指令。\n3. 简体中文，600~900 字。";

    private String buildRotationPrompt(List<String> dates, Map<String, List<Object[]>> columns, String focus) {
        StringBuilder sb = new StringBuilder();
        sb.append("【概念涨幅排名矩阵】共 ").append(dates.size()).append(" 个交易日（最新在前），每列按当日涨幅降序：\n\n");
        int limit = Math.min(dates.size(), 15);
        for (int i = 0; i < limit; i++) {
            String d = dates.get(i);
            List<Object[]> col = columns.get(d);
            if (col == null) {
                continue;
            }
            sb.append(d).append("（前 15 / 共 ").append(col.size()).append("）：");
            int n = Math.min(15, col.size());
            for (int j = 0; j < n; j++) {
                Object[] cell = col.get(j);
                sb.append(j == 0 ? "" : "；")
                        .append(cell[0]).append(" ").append(String.format("%+.2f%%", ((Double) cell[1])));
            }
            sb.append('\n');
        }
        // 排名变化摘要
        if (dates.size() >= 2) {
            String latest = dates.get(0);
            String first = dates.get(dates.size() - 1);
            Map<String, Integer> latestRank = rankMap(columns.get(latest));
            Map<String, Integer> firstRank = rankMap(columns.get(first));
            List<Map.Entry<String, Integer>> gains = new ArrayList<>();
            for (Map.Entry<String, Integer> e : latestRank.entrySet()) {
                Integer old = firstRank.get(e.getKey());
                if (old == null) {
                    continue;
                }
                gains.add(new java.util.AbstractMap.SimpleEntry<>(e.getKey(), old - e.getValue()));
            }
            gains.sort((a, b) -> Integer.compare(b.getValue(), a.getValue()));
            sb.append("\n【排名变化（").append(first).append(" → ").append(latest).append("）】\n");
            sb.append("名次提升最大：");
            for (int i = 0; i < Math.min(10, gains.size()); i++) {
                sb.append(i == 0 ? "" : "、").append(gains.get(i).getKey()).append(" +").append(gains.get(i).getValue());
            }
            sb.append("\n名次下滑最大：");
            for (int i = Math.max(0, gains.size() - 10); i < gains.size(); i++) {
                sb.append(i == Math.max(0, gains.size() - 10) ? "" : "、")
                        .append(gains.get(i).getKey()).append(" ").append(gains.get(i).getValue());
            }
            sb.append('\n');
        }
        if (focus != null && !focus.trim().isEmpty()) {
            sb.append("\n用户关注点：").append(focus.trim()).append("\n请先用「### 0. 关注重点回应」回应，再按结构展开。\n");
        }
        return sb.toString();
    }

    private static Map<String, Integer> rankMap(List<Object[]> col) {
        Map<String, Integer> m = new LinkedHashMap<>();
        if (col == null) {
            return m;
        }
        for (int i = 0; i < col.size(); i++) {
            m.put((String) col.get(i)[0], i + 1);
        }
        return m;
    }

    private OkHttpClient client() {
        return new OkHttpClient.Builder()
                .connectTimeout(20, TimeUnit.SECONDS)
                .readTimeout(aiTimeoutMs, TimeUnit.MILLISECONDS)
                .writeTimeout(60, TimeUnit.SECONDS)
                .build();
    }

    // ================================================================
    // 抓取 / 工具
    // ================================================================

    private JSONObject clist(String fs, int pn, int pz, String fid, String fields) {
        if (!dataSourceService.isEnabled("eastmoney")) {
            return null;
        }
        // 东财 clist 对参数编码敏感（+ 必须保持字面量），手工拼 URL；
        // 主站偶发 EOF/空包，换备用镜像并重试，避免把 0 条结果当成真实空数据。
        JSONObject last = null;
        for (String host : CLIST_HOSTS) {
            String url = host + "?pn=" + pn + "&pz=" + pz + "&po=1&np=1&fltt=2&invt=2"
                    + "&fid=" + fid + "&fs=" + fs + "&fields=" + fields
                    + "&ut=fa5fd1943c7b386f172d6893dbfba10b";
            for (int attempt = 1; attempt <= 2; attempt++) {
                JSONObject root = getJson(url);
                if (root != null) {
                    JSONObject data = root.getJSONObject("data");
                    if (data != null) {
                        JSONArray diff = data.getJSONArray("diff");
                        if (diff != null && !diff.isEmpty()) {
                            return data;
                        }
                        last = data;
                        log.warn("[概念分析] 空列表 fs={} pn={} host={}", fs, pn, host);
                    } else {
                        log.warn("[概念分析] 返回空数据 fs={} pn={} host={}", fs, pn, host);
                    }
                }
                sleep(150);
            }
        }
        return last;
    }

    private JSONObject getJson(String url) {
        Request request = new Request.Builder()
                .url(url)
                .header("User-Agent", UA)
                .header("Referer", "https://quote.eastmoney.com/")
                .get()
                .build();
        try (Response resp = client.newCall(request).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                log.debug("[概念分析] HTTP {} url={}", resp.code(), url);
                return null;
            }
            return JSON.parseObject(resp.body().string());
        } catch (Exception e) {
            log.debug("[概念分析] 请求异常 {} {}", e.toString(), url);
            return null;
        }
    }

    private static Map<String, Object> breadth(int up, int down, int flat) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("up", up);
        m.put("down", down);
        m.put("flat", flat);
        return m;
    }

    private static double dbl(JSONObject o, String key) {
        if (o == null) {
            return 0;
        }
        Object v = o.get(key);
        if (v == null) {
            return 0;
        }
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return Double.isFinite(d) ? d : 0;
        }
        try {
            return Double.parseDouble(String.valueOf(v).trim());
        } catch (Exception e) {
            return 0;
        }
    }

    private static BigDecimal bd(Object v) {
        if (v == null) {
            return null;
        }
        try {
            return new BigDecimal(String.valueOf(v));
        } catch (Exception e) {
            return null;
        }
    }

    private static Integer intObj(Object v) {
        if (v == null) {
            return null;
        }
        try {
            return Integer.parseInt(String.valueOf(v));
        } catch (Exception e) {
            return null;
        }
    }

    private static double clamp(double v) {
        if (!Double.isFinite(v)) {
            return 0;
        }
        return Math.max(0, Math.min(1, v));
    }

    private static double round(double v, int digits) {
        double p = Math.pow(10, digits);
        return Math.round(v * p) / p;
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

    /** 快照归属日：交易日盘中/收盘后记今天；周末或开盘前记上一个工作日 */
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

    private static String trimSlash(String s) {
        return s.endsWith("/") ? s.substring(0, s.length() - 1) : s;
    }

    private static String shortText(String s) {
        if (s == null) {
            return "";
        }
        return s.length() > 200 ? s.substring(0, 200) : s;
    }

    private static String event(String type, String key, String value) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("type", type);
        if (key != null) {
            m.put(key, value);
        }
        return JSON.toJSONString(m);
    }

    private static void emit(OutputStream out, String json) {
        try {
            out.write(json.getBytes(StandardCharsets.UTF_8));
            out.write('\n');
            out.flush();
        } catch (Exception e) {
            throw new RuntimeException("写入流失败", e);
        }
    }

    private static void emitQuietly(OutputStream out, String json) {
        try {
            emit(out, json);
        } catch (Exception ignore) {
        }
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
