package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.alibaba.fastjson.TypeReference;
import com.doorway.tradememo.domain.AiSetting;
import com.doorway.tradememo.domain.ConceptDaily;
import com.doorway.tradememo.domain.ConceptMember;
import com.doorway.tradememo.domain.IndustryMember;
import com.doorway.tradememo.domain.MarketUniverseRow;
import com.doorway.tradememo.domain.StockDailyMetric;
import com.doorway.tradememo.mapper.ConceptDailyMapper;
import com.doorway.tradememo.mapper.ConceptMemberMapper;
import com.doorway.tradememo.mapper.IndustryMemberMapper;
import com.doorway.tradememo.mapper.MarketDashboardMapper;
import com.doorway.tradememo.mapper.DashboardSettingMapper;
import com.doorway.tradememo.mapper.MarketUniverseMapper;
import com.doorway.tradememo.mapper.StockDailyKlineMapper;
import com.doorway.tradememo.mapper.StockDailyMetricMapper;
import com.doorway.tradememo.mapper.StockCorporateActionMapper;
import com.doorway.tradememo.mapper.ScreenerFeatureCacheMapper;
import lombok.extern.slf4j.Slf4j;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 选股器：基于全市场日K/指标快照对约 5600 只 A 股做条件筛选。
 *
 * - 预置条件：均线多头、放量突破、60日新高、强势回踩MA20、小市值活跃等
 * - 自然语言条件：大模型解析为结构化规则 → 全市场确定性筛选 → （可选）大模型复核候选股
 */
@Slf4j
@Service
public class StockScreenerService {

    private static final MediaType JSON_TYPE = MediaType.parse("application/json; charset=utf-8");

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(120, TimeUnit.SECONDS)
            .build();

    @Autowired
    private StockDailyKlineMapper klineMapper;

    @Autowired
    private StockDailyMetricMapper metricMapper;

    @Autowired
    private MarketUniverseMapper universeMapper;

    @Autowired
    private MarketDashboardMapper dashboardMapper;

    @Autowired
    private DashboardSettingMapper settingMapper;

    @Autowired
    private IndustryMemberMapper industryMemberMapper;

    @Autowired
    private ConceptDailyMapper conceptDailyMapper;

    @Autowired
    private ConceptMemberMapper conceptMemberMapper;

    @Autowired
    private StockCorporateActionMapper corporateActionMapper;

    @Autowired
    private ScreenerFeatureCacheMapper featureCacheMapper;

    @Autowired
    private AiSettingService aiSettingService;

    private volatile String featureDay;
    private volatile long featureAt;
    private volatile List<Map<String, Object>> featureCache = new ArrayList<>();

    /** 近期重大风险公告股票集合缓存（10 分钟） */
    private volatile String riskAnnDay;
    private volatile long riskAnnAt;
    private volatile Set<String> riskAnnCodes = new HashSet<>();

    // ================================================================
    // 预置条件
    // ================================================================

    public List<Map<String, Object>> presets() {
        List<Map<String, Object>> out = new ArrayList<>();
        out.add(preset("ma_bull", "均线多头", "均线多头排列（MA5>MA10>MA20>MA60），站上MA20，成交额≥2亿，排除ST和破位",
                rule("maBullish", true, "aboveMa", list("ma20"), "amountMin", 2, "totalMvMin", 30,
                        "excludeSt", true, "excludeBroken", true, "sortBy", "amount", "limit", 50)));
        out.add(preset("volume_breakout", "放量突破", "涨幅3%~9.8%，量比≥1.5，换手3%~15%，成交额≥5亿，站上MA20，排除ST",
                rule("pctMin", 3, "pctMax", 9.8, "volRatioMin", 1.5, "turnoverMin", 3, "turnoverMax", 15,
                        "amountMin", 5, "aboveMa", list("ma20"), "excludeSt", true, "sortBy", "volRatio", "limit", 50)));
        out.add(preset("new_high_60", "60日新高", "收盘创60日新高，涨幅≥1%，成交额≥3亿，换手2%~15%，排除ST",
                rule("newHigh60", true, "pctMin", 1, "amountMin", 3, "turnoverMin", 2, "turnoverMax", 15,
                        "excludeSt", true, "sortBy", "amount", "limit", 50)));
        out.add(preset("pullback_ma20", "强势回踩MA20", "近20日涨幅10%~60%，现价在MA20附近（-2%~+3%），换手2%~15%，成交额≥2亿，排除ST和破位",
                rule("gain20Min", 10, "gain20Max", 60, "ma20DevMin", -2, "ma20DevMax", 3,
                        "turnoverMin", 2, "turnoverMax", 15, "amountMin", 2,
                        "excludeSt", true, "excludeBroken", true, "sortBy", "amount", "limit", 50)));
        out.add(preset("breakout_pullback", "放量突破缩量回调",
                "近15个交易日内出现放量突破：收盘突破前20日最高价、当日涨幅≥3%、成交量≥前5日均量1.8倍；随后1~15日缩量回调：自突破日高点回撤1.5%~15%、收盘未跌破突破日最低价且守住MA20、回调期均量≤突破日成交量65%、最新日量≤突破日80%，成交额≥2亿，排除ST和破位",
                rule("breakoutPullback", true, "amountMin", 2, "excludeSt", true, "excludeBroken", true,
                        "sortBy", "amount", "limit", 50)));
        out.add(preset("dragon_capture", "擒龙战法",
                "①股价创近半年（120日）或一年（250日）新高；②MA5>MA10>MA20>MA60多头排列且股价在MA5上方；③近4日内出现放量突破大阳线（涨幅≥5%、量≥前5日均量1.8倍、收盘突破前20日高点）或向上跳空缺口；④属于当前热度前20的热门概念板块且为板块前排（龙头或板块内涨幅前10）；⑤突破后调整≤3天且收盘不破MA10；排除ST",
                rule("dragonCapture", true, "excludeSt", true, "sortBy", "amount", "limit", 50)));
        out.add(preset("core_strategy", "核心策略",
                "在已进入上涨趋势、短期涨幅偏热的股票中寻找机会：①趋势确认：收盘价>MA60 且 MA20>MA60；②正乖离：MA20 乖离 +8%~+25% 或 MA60 乖离 +5%~+20%；③放量：当日成交额≥此前 5 日均额 1.3 倍；④高位：收盘价≥近 20 日最高价 95%；过滤 ST、特殊板块（创业板/科创板/北交所/B股）、股价<5 元、成交额<2 亿、财报窗口（1/4/7/8/10 月）、除权除息期（除权日前后 5 天）、涨跌停、近期重大风险公告",
                rule("coreStrategy", true,
                        "coreMa20DevMin", 8, "coreMa20DevMax", 25,
                        "coreMa60DevMin", 5, "coreMa60DevMax", 20,
                        "coreAmountRatioMin", 1.3, "coreHigh20RatioMin", 95,
                        "excludeSt", true, "excludeSpecialBoard", true,
                        "priceMin", 5, "amountMin", 2,
                        "excludeEarningsWindow", true, "excludeExDividend", true,
                        "excludeLimit", true, "excludeRiskAnnouncement", true,
                        "sortBy", "amount", "limit", 50)));
        out.add(preset("ma_turn_up", "均线走平拐头", "20日涨幅0%~15%，60日涨幅不超过25%，近5日均量较前5日增长10%~80%，距MA20 0%~8%，MA20刚走平或拐头向上，上涨/下跌量比>1.2，排除ST",
                rule("gain20Min", 0, "gain20Max", 15, "gain60Max", 25, "vol5ChangeMin", 10, "vol5ChangeMax", 80,
                        "ma20DevMin", 0, "ma20DevMax", 8, "ma20FlatOrTurnUp", true, "upDownVolRatioMin", 1.2,
                        "excludeSt", true, "sortBy", "amount", "limit", 50)));
        out.add(preset("small_active", "小市值活跃", "总市值30~100亿，换手率≥5%，涨幅≥1%，成交额≥1亿，排除ST",
                rule("totalMvMin", 30, "totalMvMax", 100, "turnoverMin", 5, "pctMin", 1, "amountMin", 1,
                        "excludeSt", true, "sortBy", "turnoverRate", "limit", 50)));
        out.add(preset("micro_cap", "微盘博弈", "总市值<30亿，成交额≥1亿，涨幅0%~10%，换手率≥3%，排除ST",
                rule("totalMvMax", 30, "amountMin", 1, "pctMin", 0, "pctMax", 10, "turnoverMin", 3,
                        "excludeSt", true, "sortBy", "amount", "limit", 50)));
        out.add(preset("low_turnover_trend", "低换手慢牛", "均线多头，换手0.5%~5%，近20日涨幅5%~30%，总市值≥50亿，成交额≥1亿，排除ST",
                rule("maBullish", true, "turnoverMin", 0.5, "turnoverMax", 5, "gain20Min", 5, "gain20Max", 30,
                        "totalMvMin", 50, "amountMin", 1, "excludeSt", true, "sortBy", "amount", "limit", 50)));
        out.add(preset("oversold_rebound", "超跌反弹", "距60日高点回撤≥30%，站上MA5，量比≥1.2，涨幅≥1%，成交额≥1亿，排除ST",
                rule("dd60Max", -30, "aboveMa", list("ma5"), "volRatioMin", 1.2, "pctMin", 1, "amountMin", 1,
                        "excludeSt", true, "sortBy", "volRatio", "limit", 50)));
        out.add(preset("blue_chip", "大盘蓝筹", "总市值≥500亿，成交额≥10亿，涨幅≥0%，换手0.3%~5%，排除ST",
                rule("totalMvMin", 500, "amountMin", 10, "pctMin", 0, "turnoverMin", 0.3, "turnoverMax", 5,
                        "excludeSt", true, "sortBy", "amount", "limit", 50)));
        out.add(preset("steady_safe", "排雷稳健", "站上MA20和MA60，排除破位/ST/60日新低，涨幅0%~5%，换手1%~8%，成交额≥2亿，总市值≥30亿",
                rule("aboveMa", list("ma20", "ma60"), "excludeBroken", true, "excludeNewLow60", true, "excludeSt", true,
                        "pctMin", 0, "pctMax", 5, "turnoverMin", 1, "turnoverMax", 8, "amountMin", 2,
                        "totalMvMin", 30, "sortBy", "amount", "limit", 50)));
        for (Map<String, Object> p : out) {
            p.put("ruleSummary", summarizeRules((Map<String, Object>) p.get("rules")));
        }
        applySavedPresetOrder(out);
        return out;
    }

    private static final String PRESET_ORDER_KEY = "screener_preset_order";

    private void applySavedPresetOrder(List<Map<String, Object>> presets) {
        try {
            String raw = settingMapper.get(PRESET_ORDER_KEY);
            if (raw == null || raw.trim().isEmpty()) {
                return;
            }
            JSONArray order = JSON.parseArray(raw);
            if (order == null || order.isEmpty()) {
                return;
            }
            Map<String, Map<String, Object>> byId = new LinkedHashMap<>();
            for (Map<String, Object> p : presets) {
                byId.put(String.valueOf(p.get("id")), p);
            }
            List<Map<String, Object>> ordered = new ArrayList<>();
            Set<String> used = new HashSet<>();
            for (int i = 0; i < order.size(); i++) {
                String id = order.getString(i);
                if (id != null && byId.containsKey(id) && used.add(id)) {
                    ordered.add(byId.get(id));
                }
            }
            for (Map<String, Object> p : presets) {
                if (used.add(String.valueOf(p.get("id")))) {
                    ordered.add(p);
                }
            }
            presets.clear();
            presets.addAll(ordered);
        } catch (Exception e) {
            log.debug("[选股器] 读取预置条件顺序失败 {}", e.getMessage());
        }
    }

    /** 保存预置条件显示顺序（未知/缺失的预置条件会自动追加到末尾） */
    public List<String> savePresetOrder(List<String> order) {
        List<String> all = new ArrayList<>();
        for (Map<String, Object> p : presets()) {
            all.add(String.valueOf(p.get("id")));
        }
        List<String> normalized = new ArrayList<>();
        if (order != null) {
            for (String raw : order) {
                if (raw != null && all.contains(raw) && !normalized.contains(raw)) {
                    normalized.add(raw);
                }
            }
        }
        for (String id : all) {
            if (!normalized.contains(id)) {
                normalized.add(id);
            }
        }
        settingMapper.save(PRESET_ORDER_KEY, JSON.toJSONString(normalized));
        return normalized;
    }

    private static Map<String, Object> preset(String id, String name, String desc, Map<String, Object> rules) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("name", name);
        m.put("description", desc);
        m.put("rules", rules);
        return m;
    }

    private static Map<String, Object> rule(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            m.put(String.valueOf(kv[i]), kv[i + 1]);
        }
        return m;
    }

    private static List<String> list(String... vals) {
        List<String> l = new ArrayList<>();
        for (String v : vals) {
            l.add(v);
        }
        return l;
    }

    // ================================================================
    // 运行
    // ================================================================

    @SuppressWarnings("unchecked")
    public Map<String, Object> run(Map<String, Object> body) {
        String presetId = str(body.get("presetId"));
        String query = str(body.get("query"));
        boolean aiReview = Boolean.TRUE.equals(body.get("aiReview"));
        Map<String, Object> ruleInput = body.get("rules") instanceof Map
                ? (Map<String, Object>) body.get("rules") : null;

        String day = dashboardMapper.latestDay();
        if (day == null || day.isEmpty()) {
            day = klineMapper.maxDay();
        }
        if (day == null || day.isEmpty()) {
            throw new IllegalArgumentException("暂无全市场日K/指标数据，请先刷新一次市场看板");
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("day", day);
        out.put("query", query);

        String explain = null;
        Map<String, Object> rules;
        String descForAi = query;

        if (presetId != null && !presetId.isEmpty()) {
            Map<String, Object> preset = findPreset(presetId);
            if (preset == null) {
                throw new IllegalArgumentException("未知预置条件: " + presetId);
            }
            rules = (Map<String, Object>) preset.get("rules");
            explain = (String) preset.get("description");
            descForAi = (String) preset.get("description");
            out.put("presetId", presetId);
            out.put("presetName", preset.get("name"));
        } else if (ruleInput != null && !ruleInput.isEmpty()) {
            rules = ruleInput;
        } else if (query != null && !query.trim().isEmpty()) {
            Map<String, Object> parsed = parseQueryWithAi(query.trim());
            rules = (Map<String, Object>) parsed.get("rules");
            explain = (String) parsed.get("explain");
        } else {
            throw new IllegalArgumentException("请输入选股条件，或选择一个预置条件");
        }

        // 归一化：避免 null / 非数字
        JSONObject normalized = normalizeRules(rules);

        List<Map<String, Object>> features = features(day);
        out.put("universe", features.size());

        // 概念/行业过滤集合
        String concept = str(normalized.get("concept"));
        Set<String> conceptCodes = null;
        if (concept != null && !concept.trim().isEmpty()) {
            conceptCodes = conceptMembers(concept.trim());
        }
        String industry = str(normalized.get("industry"));

        List<Map<String, Object>> matched = new ArrayList<>();
        for (Map<String, Object> f : features) {
            if (matches(f, normalized, conceptCodes, industry)) {
                matched.add(f);
            }
        }
        String sortBy = str(normalized.get("sortBy"));
        boolean sortDesc = normalized.get("sortDesc") == null || !Boolean.FALSE.equals(normalized.get("sortDesc"));
        if (sortBy == null || sortBy.isEmpty()) {
            sortBy = "amount";
        }
        final String sortKey = sortBy;
        final boolean desc = sortDesc;
        matched.sort((a, b) -> {
            Double va = num(a.get(sortKey));
            Double vb = num(b.get(sortKey));
            if (va == null && vb == null) {
                return String.valueOf(a.get("code")).compareTo(String.valueOf(b.get("code")));
            }
            if (va == null) {
                return 1;
            }
            if (vb == null) {
                return -1;
            }
            int cmp = desc ? Double.compare(vb, va) : Double.compare(va, vb);
            return cmp != 0 ? cmp : String.valueOf(a.get("code")).compareTo(String.valueOf(b.get("code")));
        });

        int limit = 30;
        Double limVal = num(normalized.get("limit"));
        if (limVal != null) {
            limit = (int) Math.max(1, Math.min(100, Math.round(limVal)));
        }
        int totalMatched = matched.size();

        // AI 复核候选股（可选）：取排序前 40 只
        Map<String, Object> aiReviewResult = null;
        if (aiReview && totalMatched > 0 && aiConfigured()) {
            try {
                aiReviewResult = aiReviewCandidates(descForAi, explain, normalized, day, matched, Math.min(40, matched.size()));
            } catch (Exception e) {
                log.warn("[选股器] AI 复核失败 {}", e.getMessage());
                out.put("aiReviewError", "AI 复核失败：" + e.getMessage());
            }
        }
        if (aiReviewResult != null) {
            Map<String, String> reasons = new LinkedHashMap<>();
            Object picks = aiReviewResult.get("picks");
            if (picks instanceof List) {
                for (Object o : (List<?>) picks) {
                    if (o instanceof Map) {
                        Map<?, ?> p = (Map<?, ?>) o;
                        Object c = p.get("code");
                        if (c != null) {
                            reasons.put(String.valueOf(c), p.get("reason") == null ? "" : String.valueOf(p.get("reason")));
                        }
                    }
                }
            }
            // 入选的置顶（保持 AI 顺序），其余依次排在后面
            if (!reasons.isEmpty()) {
                List<Map<String, Object>> ordered = new ArrayList<>();
                Set<String> used = new HashSet<>();
                for (String code : reasons.keySet()) {
                    for (Map<String, Object> f : matched) {
                        if (code.equals(f.get("code"))) {
                            Map<String, Object> copy = new LinkedHashMap<>(f);
                            copy.put("aiReason", reasons.get(code));
                            copy.put("aiPicked", true);
                            ordered.add(copy);
                            used.add(code);
                            break;
                        }
                    }
                }
                for (Map<String, Object> f : matched) {
                    if (!used.contains(String.valueOf(f.get("code")))) {
                        ordered.add(f);
                    }
                }
                matched = ordered;
            }
            out.put("aiSummary", aiReviewResult.get("summary"));
            out.put("aiPickedCount", reasons.size());
        }

        List<Map<String, Object>> rows = new ArrayList<>();
        for (int i = 0; i < Math.min(limit, matched.size()); i++) {
            rows.add(toRow(matched.get(i)));
        }

        out.put("rules", normalized);
        out.put("explain", explain);
        out.put("ruleSummary", summarizeRulesFromJson(normalized));
        out.put("matched", totalMatched);
        out.put("limit", limit);
        out.put("sortBy", sortBy);
        out.put("rows", rows);
        return out;
    }

    private Map<String, Object> findPreset(String id) {
        for (Map<String, Object> p : presets()) {
            if (id.equals(p.get("id"))) {
                return p;
            }
        }
        return null;
    }

    // ================================================================
    // 全市场特征
    // ================================================================

    /**
     * 全市场特征读取顺序：
     * 1. 内存缓存（同一天内直接复用，直到手动刷新/跨日）；
     * 2. 持久化日缓存 screener_feature_snapshot（任务管理 / 收盘任务预先计算）；
     * 3. 无缓存时实时构建并落库，后续请求直接命中缓存。
     */
    private List<Map<String, Object>> features(String day) {
        if (day.equals(featureDay) && !featureCache.isEmpty()) {
            return featureCache;
        }
        try {
            String json = featureCacheMapper.getData(day);
            if (json != null && json.length() > 10) {
                List<Map<String, Object>> loaded = JSON.parseObject(json,
                        new TypeReference<List<Map<String, Object>>>() {});
                if (loaded != null && !loaded.isEmpty()) {
                    featureDay = day;
                    featureAt = System.currentTimeMillis();
                    featureCache = loaded;
                    log.info("[选股器] 命中特征缓存 day={} 条数={}", day, loaded.size());
                    return loaded;
                }
            }
        } catch (Exception e) {
            log.warn("[选股器] 读取特征缓存失败 day={} {}", day, e.getMessage());
        }
        List<Map<String, Object>> built = buildFeatures(day);
        saveFeatureSnapshot(day, built);
        featureDay = day;
        featureAt = System.currentTimeMillis();
        featureCache = built;
        return built;
    }

    private void saveFeatureSnapshot(String day, List<Map<String, Object>> features) {
        if (features == null || features.isEmpty()) {
            return;
        }
        long t = System.currentTimeMillis();
        try {
            featureCacheMapper.save(day, JSON.toJSONString(features));
            log.info("[选股器] 特征缓存已落库 day={} 条数={} 耗时={}ms",
                    day, features.size(), System.currentTimeMillis() - t);
        } catch (Exception e) {
            log.warn("[选股器] 特征缓存落库失败 day={} {}", day, e.getMessage());
        }
    }

    /** 手动/定时刷新特征缓存（绕过内存与数据库缓存重新计算并保存） */
    public Map<String, Object> refreshCache() {
        long start = System.currentTimeMillis();
        String day = dashboardMapper.latestDay();
        if (day == null || day.isEmpty()) {
            day = klineMapper.maxDay();
        }
        if (day == null || day.isEmpty()) {
            throw new IllegalArgumentException("暂无全市场日K/指标数据，无法刷新选股器缓存");
        }
        List<Map<String, Object>> built = buildFeatures(day);
        saveFeatureSnapshot(day, built);
        featureDay = day;
        featureAt = System.currentTimeMillis();
        featureCache = built;
        try {
            featureCacheMapper.deleteBefore(LocalDate.parse(day).minusDays(30).toString());
        } catch (Exception ignore) {
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("day", day);
        out.put("count", built.size());
        out.put("cacheRows", built.size());
        out.put("durationMs", System.currentTimeMillis() - start);
        return out;
    }

    private List<Map<String, Object>> buildFeatures(String day) {
        List<Map<String, Object>> out = new ArrayList<>();
        Map<String, Map<String, Object>> kline = new LinkedHashMap<>();
        for (Map<String, Object> r : klineMapper.screenFeatures(day)) {
            Object c = r.get("code");
            if (c != null) {
                kline.put(String.valueOf(c), r);
            }
        }
        Map<String, StockDailyMetric> metrics = new LinkedHashMap<>();
        for (StockDailyMetric m : metricMapper.listByDay(day)) {
            metrics.put(m.getCode(), m);
        }
        Map<String, String> names = new LinkedHashMap<>();
        for (MarketUniverseRow u : universeMapper.listNames()) {
            if (u.getCode() != null) {
                names.put(u.getCode(), u.getName());
            }
        }
        Map<String, Map<String, Object>> volAvg = new LinkedHashMap<>();
        try {
            for (Map<String, Object> r : klineMapper.screenVolumeAverage(day)) {
                Object c = r.get("code");
                if (c != null) {
                    volAvg.put(String.valueOf(c), r);
                }
            }
        } catch (Exception e) {
            log.warn("[选股器] 均量查询失败 {}", e.getMessage());
        }
        Map<String, Map<String, Object>> flow = new LinkedHashMap<>();
        try {
            for (Map<String, Object> r : klineMapper.screenVolumeFlow(day)) {
                Object c = r.get("code");
                if (c != null) {
                    flow.put(String.valueOf(c), r);
                }
            }
        } catch (Exception e) {
            log.warn("[选股器] 涨跌量比查询失败 {}", e.getMessage());
        }
        Map<String, List<Map<String, Object>>> recentBars = new LinkedHashMap<>();
        try {
            for (Map<String, Object> r : klineMapper.screenRecentBars(day)) {
                Object c = r.get("code");
                if (c != null) {
                    recentBars.computeIfAbsent(String.valueOf(c), k -> new ArrayList<>()).add(r);
                }
            }
        } catch (Exception e) {
            log.warn("[选股器] 近期K线查询失败 {}", e.getMessage());
        }
        Map<String, Map<String, Object>> amountAvg = new LinkedHashMap<>();
        try {
            for (Map<String, Object> r : klineMapper.screenAmountAverage(day)) {
                Object c = r.get("code");
                if (c != null) {
                    amountAvg.put(String.valueOf(c), r);
                }
            }
        } catch (Exception e) {
            log.warn("[选股器] 成交额均额查询失败 {}", e.getMessage());
        }
        Set<String> exDivCodes = new HashSet<>();
        try {
            LocalDate ld = LocalDate.parse(day);
            exDivCodes.addAll(corporateActionMapper.codesBetween(ld.minusDays(5).toString(), ld.plusDays(5).toString()));
        } catch (Exception e) {
            log.debug("[选股器] 除权除息过滤加载失败 {}", e.getMessage());
        }
        Set<String> riskCodes = riskAnnouncementCodes(day);
        boolean earningsWindow = isEarningsWindow(day);
        Map<String, String> industries = new LinkedHashMap<>();
        try {
            for (IndustryMember im : industryMemberMapper.listAll()) {
                if (im.getStockCode() != null && !industries.containsKey(im.getStockCode())) {
                    industries.put(im.getStockCode(), im.getIndustryName());
                }
            }
        } catch (Exception ignore) {
        }

        for (Map.Entry<String, Map<String, Object>> e : kline.entrySet()) {
            String code = e.getKey();
            Map<String, Object> k = e.getValue();
            StockDailyMetric mt = metrics.get(code);
            Double close = num(k.get("close"));
            Double amountYuan = num(k.get("amount"));
            if (close == null || close <= 0 || amountYuan == null || amountYuan <= 0) {
                continue;
            }
            String name = names.getOrDefault(code, code);
            Map<String, Object> f = new LinkedHashMap<>();
            f.put("code", code);
            f.put("name", name);
            f.put("price", round(close, 2));
            f.put("pct", mt == null || mt.getPct() == null ? null : round(mt.getPct().doubleValue(), 2));
            f.put("turnoverRate", mt == null || mt.getTurnoverRate() == null ? null : mt.getTurnoverRate().doubleValue());
            f.put("volRatio", mt == null || mt.getVolRatio() == null ? null : mt.getVolRatio().doubleValue());
            f.put("amount", round(amountYuan / 1e8, 2));
            f.put("totalMv", mt == null || mt.getTotalMv() == null ? null : mt.getTotalMv().doubleValue());
            f.put("floatMv", mt == null || mt.getFloatMv() == null ? null : mt.getFloatMv().doubleValue());
            Double ma5 = num(k.get("ma5"));
            Double ma10 = num(k.get("ma10"));
            Double ma20 = num(k.get("ma20"));
            Double ma60 = num(k.get("ma60"));
            int cnt = num(k.get("cnt")) == null ? 0 : num(k.get("cnt")).intValue();
            f.put("ma5", ma5 == null ? null : round(ma5, 2));
            f.put("ma10", ma10 == null ? null : round(ma10, 2));
            f.put("ma20", ma20 == null ? null : round(ma20, 2));
            f.put("ma60", ma60 == null ? null : round(ma60, 2));
            f.put("cnt", cnt);
            Double hi60 = num(k.get("hi60"));
            Double lo60 = num(k.get("lo60"));
            Double c5 = num(k.get("close5"));
            Double c20 = num(k.get("close20"));
            Double c61 = num(k.get("close61"));
            f.put("gain5", cnt >= 6 && c5 != null && c5 > 0 ? round((close / c5 - 1) * 100, 2) : null);
            f.put("gain20", cnt >= 21 && c20 != null && c20 > 0 ? round((close / c20 - 1) * 100, 2) : null);
            f.put("gain60", cnt >= 60 && c61 != null && c61 > 0 ? round((close / c61 - 1) * 100, 2) : null);
            f.put("ma20Dev", cnt >= 20 && ma20 != null && ma20 > 0 ? round((close / ma20 - 1) * 100, 2) : null);
            f.put("ma60Dev", cnt >= 60 && ma60 != null && ma60 > 0 ? round((close / ma60 - 1) * 100, 2) : null);
            f.put("dd60", cnt >= 60 && hi60 != null && hi60 > 0 ? round((close / hi60 - 1) * 100, 2) : null);

            // 核心策略特征：成交额放量比 / 20日高位比 / 特殊板块 / 除权除息 / 财报窗口 / 涨跌停 / 风险公告
            Map<String, Object> av = amountAvg.get(code);
            Double amountPrev5 = av == null ? null : num(av.get("amountPrev5"));
            Double amountRatio = amountPrev5 != null && amountPrev5 > 0 ? round(amountYuan / amountPrev5, 3) : null;
            f.put("amountRatio", amountRatio);
            Double hi20 = num(k.get("hi20"));
            Double high20Ratio = hi20 != null && hi20 > 0 ? round(close / hi20 * 100, 2) : null;
            f.put("high20Ratio", high20Ratio);
            boolean specialBoard = isSpecialBoard(code);
            f.put("specialBoard", specialBoard);
            f.put("exDividend", exDivCodes.contains(code));
            f.put("earningsWindow", earningsWindow);
            f.put("riskAnnouncement", riskCodes.contains(code));
            Double pctVal = mt == null || mt.getPct() == null ? null : mt.getPct().doubleValue();
            f.put("limitTrade", isLimitTrade(code, name, pctVal));
            boolean coreTrend = cnt >= 60 && ma60 != null && ma20 != null && close > ma60 && ma20 > ma60;
            Double m20dev = num(f.get("ma20Dev"));
            Double m60dev = num(f.get("ma60Dev"));
            boolean coreBias = (m20dev != null && m20dev >= 8 && m20dev <= 25)
                    || (m60dev != null && m60dev >= 5 && m60dev <= 20);
            boolean coreVolume = amountRatio != null && amountRatio >= 1.3;
            boolean coreHigh = high20Ratio != null && high20Ratio >= 95;
            f.put("coreStrategy", coreTrend && coreBias && coreVolume && coreHigh);

            // MA20 状态：刚走平 / 刚拐头向上 / 上行 / 下行
            Double ma20Prev = num(k.get("ma20Prev"));
            Double ma20Prev2 = num(k.get("ma20Prev2"));
            Double ma20Prev5 = num(k.get("ma20Prev5"));
            Double slope1 = cnt >= 21 && ma20 != null && ma20Prev != null && ma20Prev > 0
                    ? round((ma20 / ma20Prev - 1) * 100, 3) : null;
            Double prevSlope1 = cnt >= 22 && ma20Prev != null && ma20Prev2 != null && ma20Prev2 > 0
                    ? round((ma20Prev / ma20Prev2 - 1) * 100, 3) : null;
            Double slope5 = cnt >= 25 && ma20 != null && ma20Prev5 != null && ma20Prev5 > 0
                    ? round((ma20 / ma20Prev5 - 1) * 100, 3) : null;
            boolean ma20Flat = slope1 != null && slope5 != null && Math.abs(slope1) <= 0.08 && Math.abs(slope5) <= 0.4;
            boolean ma20TurnUp = slope1 != null && prevSlope1 != null && prevSlope1 < 0 && slope1 >= 0;
            String ma20State = ma20Flat ? "flat" : ma20TurnUp ? "turn_up" : (slope1 != null && slope1 > 0 ? "up" : "down");
            boolean ma20FlatOrTurnUp = ma20Flat || ma20TurnUp;
            f.put("ma20Slope1", slope1);
            f.put("ma20PrevSlope1", prevSlope1);
            f.put("ma20Slope5", slope5);
            f.put("ma20State", ma20State);
            f.put("ma20FlatOrTurnUp", ma20FlatOrTurnUp);

            // 近 5 日均量变化（对比前 5 日，跳过停牌/0成交量交易日）
            Map<String, Object> va = volAvg.get(code);
            Double vol5 = va == null ? null : num(va.get("vol5"));
            Double volPrev5 = va == null ? null : num(va.get("volPrev5"));
            Double vol5Change = vol5 != null && volPrev5 != null && volPrev5 > 0
                    ? round((vol5 / volPrev5 - 1) * 100, 2) : null;
            f.put("vol5Change", vol5Change);

            // 上涨日成交量 / 下跌日成交量（近 20 日）
            Map<String, Object> fl = flow.get(code);
            Double upVol = fl == null ? null : num(fl.get("upVol"));
            Double downVol = fl == null ? null : num(fl.get("downVol"));
            Double upDownVolRatio = null;
            if (downVol != null && downVol > 0 && upVol != null) {
                upDownVolRatio = round(upVol / downVol, 2);
            } else if (upVol != null && upVol > 0) {
                upDownVolRatio = 99.99;
            }
            f.put("upDownVolRatio", upDownVolRatio);

            // 近期放量突破后缩量回调
            applyBreakoutPullback(f, recentBars.get(code), ma20);

            // 擒龙战法：新高 + 多头 + 放量突破/缺口 + 调整≤3天不破MA10
            boolean newHighPeriod = false;
            Double highLatest = num(k.get("highLatest"));
            Double hi120Prev = num(k.get("hi120Prev"));
            Double hi250Prev = num(k.get("hi250Prev"));
            int cnt120 = num(k.get("cnt120")) == null ? 0 : num(k.get("cnt120")).intValue();
            int cnt250 = num(k.get("cnt250")) == null ? 0 : num(k.get("cnt250")).intValue();
            if (cnt120 >= 100 && hi120Prev != null && highLatest != null && highLatest >= hi120Prev - 1e-6) {
                newHighPeriod = true;
            }
            if (cnt250 >= 240 && hi250Prev != null && highLatest != null && highLatest >= hi250Prev - 1e-6) {
                newHighPeriod = true;
            }
            f.put("newHigh120", newHighPeriod);
            applyDragonCapture(f, recentBars.get(code), close, ma5, ma10, ma20, ma60, newHighPeriod);

            boolean newHigh = cnt >= 60 && hi60 != null && close >= hi60 - 1e-6;
            boolean newLow = cnt >= 60 && lo60 != null && close <= lo60 + 1e-6;
            boolean maBull = cnt >= 60 && ma5 != null && ma10 != null && ma20 != null && ma60 != null
                    && ma5 > ma10 && ma10 > ma20 && ma20 > ma60;
            boolean broken = cnt >= 60 && ma20 != null && ma60 != null && close < ma20 && close < ma60;
            boolean st = name != null && name.toUpperCase().contains("ST");
            f.put("newHigh60", newHigh);
            f.put("newLow60", newLow);
            f.put("maBullish", maBull);
            f.put("broken", broken);
            f.put("st", st);
            f.put("industry", industries.get(code));
            List<String> tags = new ArrayList<>();
            if (maBull) {
                tags.add("均线多头");
            }
            if (newHigh) {
                tags.add("60日新高");
            }
            if (newLow) {
                tags.add("60日新低");
            }
            if (broken) {
                tags.add("破位");
            }
            if (st) {
                tags.add("ST");
            }
            if (mt != null && mt.getTotalMv() != null && mt.getTotalMv().doubleValue() < 30) {
                tags.add("微盘");
            }
            if (f.get("volRatio") != null && num(f.get("volRatio")) >= 1.5) {
                tags.add("放量");
            }
            if (ma20Flat) {
                tags.add("MA20走平");
            } else if (ma20TurnUp) {
                tags.add("MA20拐头");
            }
            if (vol5Change != null && vol5Change >= 10) {
                tags.add("5日量增");
            }
            if (Boolean.TRUE.equals(f.get("breakoutPullback"))) {
                tags.add("突破回调");
            }
            if (Boolean.TRUE.equals(f.get("dragonCapture"))) {
                tags.add("擒龙战法");
            } else if (Boolean.TRUE.equals(f.get("dragonBreakout")) && Boolean.TRUE.equals(f.get("dragonHotSector"))) {
                tags.add("擒龙形态");
            }
            if (Boolean.TRUE.equals(f.get("coreStrategy"))) {
                tags.add("核心策略");
            }
            f.put("tags", tags);
            out.add(f);
        }
        // 擒龙战法条件④：当前市场最热门板块（热度前20概念）+ 板块前排股（龙头或板块内涨幅前10）
        try {
            applyHotSectorFrontRow(out, day);
        } catch (Exception e) {
            log.warn("[选股器] 热门板块前排计算失败 {}", e.getMessage());
        }
        return out;
    }

    /**
     * 识别「近期放量突破后缩量回调」形态（bars 按交易日倒序，index 0 为最新日）。
     *
     * 突破日（1~15 个交易日前）：收盘 > 前 20 日最高价、涨幅 ≥3%、成交量 ≥ 前 5 日均量 1.8 倍；
     * 突破后：未再创显著新高，最新收盘较突破日最高价回撤 1.5%~15%，守住突破日最低价与 MA20，
     * 回调期间均量 ≤ 突破日成交量 65%，最新日成交量 ≤ 突破日 80%。
     */
    private static void applyBreakoutPullback(Map<String, Object> f, List<Map<String, Object>> bars, Double ma20) {
        f.put("breakoutPullback", false);
        if (bars == null || bars.size() < 22) {
            return;
        }
        int n = bars.size();
        int maxAgo = Math.min(15, n - 21);
        for (int b = 1; b <= maxAgo; b++) {
            Map<String, Object> bb = bars.get(b);
            Double bClose = num(bb.get("close"));
            Double bHigh = num(bb.get("high"));
            Double bLow = num(bb.get("low"));
            Double bVol = num(bb.get("volume"));
            Double prevClose = num(bars.get(b + 1).get("close"));
            if (bClose == null || bClose <= 0 || bHigh == null || bLow == null || bVol == null || bVol <= 0
                    || prevClose == null || prevClose <= 0) {
                continue;
            }
            double prevHigh = Double.NEGATIVE_INFINITY;
            boolean valid = true;
            for (int j = b + 1; j <= b + 20; j++) {
                Double h = num(bars.get(j).get("high"));
                if (h == null) {
                    valid = false;
                    break;
                }
                prevHigh = Math.max(prevHigh, h);
            }
            if (!valid) {
                continue;
            }
            double pct = (bClose / prevClose - 1) * 100;
            double volSum = 0;
            int volCnt = 0;
            for (int j = b + 1; j <= b + 5 && j < n; j++) {
                Double v = num(bars.get(j).get("volume"));
                if (v != null && v > 0) {
                    volSum += v;
                    volCnt++;
                }
            }
            if (volCnt == 0) {
                continue;
            }
            double avgPrevVol = volSum / volCnt;
            if (avgPrevVol <= 0) {
                continue;
            }
            double volRatio = bVol / avgPrevVol;
            boolean isBreakout = bClose > prevHigh && pct >= 3.0 && volRatio >= 1.8;
            if (!isBreakout) {
                continue;
            }

            // 以最近一次放量突破日为基准判断后续缩量回调
            Double lastClose = num(bars.get(0).get("close"));
            Double lastVol = num(bars.get(0).get("volume"));
            if (lastClose == null || lastClose <= 0) {
                return;
            }
            double retrace = (lastClose / bHigh - 1) * 100;
            double fromBreakoutClose = (lastClose / bClose - 1) * 100;
            double maxAfterHigh = Double.NEGATIVE_INFINITY;
            double pvSum = 0;
            int pvCnt = 0;
            for (int j = 0; j < b; j++) {
                Map<String, Object> pb = bars.get(j);
                Double h = num(pb.get("high"));
                if (h != null) {
                    maxAfterHigh = Math.max(maxAfterHigh, h);
                }
                Double v = num(pb.get("volume"));
                if (v != null && v > 0) {
                    pvSum += v;
                    pvCnt++;
                }
            }
            double pvAvg = pvCnt > 0 ? pvSum / pvCnt : Double.POSITIVE_INFINITY;
            double shrinkRatio = pvAvg / bVol;
            double lastVolRatio = lastVol == null ? Double.POSITIVE_INFINITY : lastVol / bVol;

            f.put("breakoutDaysAgo", b);
            f.put("breakoutPct", round(pct, 2));
            f.put("breakoutVolRatio", round(volRatio, 2));
            f.put("breakoutRetrace", round(retrace, 2));
            f.put("pullbackVolRatio", round(shrinkRatio, 2));

            boolean noNewHigh = maxAfterHigh <= bHigh * 1.01;
            boolean heldSupport = lastClose >= bLow && (ma20 == null || lastClose >= ma20);
            boolean pulledBack = retrace <= -1.5 && retrace >= -15
                    && fromBreakoutClose >= -10 && fromBreakoutClose <= 3;
            boolean shrunk = shrinkRatio <= 0.65 && lastVolRatio <= 0.8;
            if (noNewHigh && heldSupport && pulledBack && shrunk) {
                f.put("breakoutPullback", true);
            }
            return;
        }
    }

    /**
     * 擒龙战法形态部分：
     * - 近 4 个交易日内出现放量突破大阳线或向上跳空缺口；
     * - 突破后调整天数（截至最新交易日）≤3 天，且回调收盘不破 MA10；
     * - MA5>MA10>MA20>MA60 且收盘在 MA5 上方。
     * 热门板块/前排股条件在 applyHotSectorFrontRow 里合并。
     */
    private static void applyDragonCapture(Map<String, Object> f, List<Map<String, Object>> bars,
                                           Double close, Double ma5, Double ma10, Double ma20, Double ma60,
                                           boolean newHighPeriod) {
        f.put("dragonCapture", false);
        f.put("dragonBreakout", false);
        f.put("dragonHotSector", false);
        f.put("newHigh120", newHighPeriod);
        if (bars == null || bars.size() < 25 || close == null || close <= 0
                || ma5 == null || ma10 == null || ma20 == null || ma60 == null) {
            return;
        }
        double[] closes = new double[bars.size()];
        for (int i = 0; i < bars.size(); i++) {
            Double c = num(bars.get(i).get("close"));
            closes[i] = c == null ? 0 : c;
        }
        boolean maBull = ma5 > ma10 && ma10 > ma20 && ma20 > ma60;
        boolean aboveMa5 = close > ma5;
        if (!newHighPeriod || !maBull || !aboveMa5) {
            return;
        }
        // 近 4 日（含最新日）寻找放量突破大阳线或跳空缺口
        int breakoutAt = -1;
        String breakoutType = null;
        for (int b = 0; b <= 3 && b < bars.size(); b++) {
            if (b + 20 >= bars.size()) {
                continue;
            }
            Map<String, Object> bar = bars.get(b);
            Double o = num(bar.get("open"));
            Double c = num(bar.get("close"));
            Double h = num(bar.get("high"));
            Double l = num(bar.get("low"));
            Double v = num(bar.get("volume"));
            Double prevC = num(bars.get(b + 1).get("close"));
            Double prevH = num(bars.get(b + 1).get("high"));
            if (o == null || c == null || h == null || l == null || v == null || v <= 0
                    || prevC == null || prevC <= 0 || prevH == null) {
                continue;
            }
            double prevHigh20 = Double.NEGATIVE_INFINITY;
            for (int j = b + 1; j <= b + 20; j++) {
                Double hh = num(bars.get(j).get("high"));
                if (hh != null) {
                    prevHigh20 = Math.max(prevHigh20, hh);
                }
            }
            double volSum = 0;
            int volCnt = 0;
            for (int j = b + 1; j <= b + 5 && j < bars.size(); j++) {
                Double vv = num(bars.get(j).get("volume"));
                if (vv != null && vv > 0) {
                    volSum += vv;
                    volCnt++;
                }
            }
            if (volCnt == 0) {
                continue;
            }
            double volRatio = v / (volSum / volCnt);
            double pct = (c / prevC - 1) * 100;
            boolean bigYang = pct >= 5.0 && c > o && volRatio >= 1.8 && c > prevHigh20;
            boolean gap = l > prevH * 1.001 && c > o && volRatio >= 1.2;
            if (bigYang || gap) {
                breakoutAt = b;
                breakoutType = bigYang ? "放量突破大阳线" : "向上跳空缺口";
                f.put("dragonBreakoutDaysAgo", b);
                f.put("dragonBreakoutType", breakoutType);
                f.put("dragonBreakoutPct", round(pct, 2));
                f.put("dragonBreakoutVolRatio", round(volRatio, 2));
                break;
            }
        }
        if (breakoutAt < 0) {
            return;
        }
        // 调整 ≤3 天：突破后交易日数量 = breakoutAt（0 表示今天突破）
        if (breakoutAt > 3) {
            return;
        }
        // 回调不破 MA10：最新收盘及突破后每日收盘均在各自 MA10 上方
        boolean holdMa10 = close >= ma10;
        for (int j = 0; j < breakoutAt && holdMa10; j++) {
            double ma10j = avg(closes, j, 10);
            if (ma10j > 0 && closes[j] < ma10j) {
                holdMa10 = false;
            }
        }
        if (!holdMa10) {
            return;
        }
        f.put("dragonBreakout", true);
        f.put("dragonPullbackDays", breakoutAt);
        f.put("dragonHoldMa10", true);
    }

    private static double avg(double[] v, int from, int len) {
        double sum = 0;
        int cnt = 0;
        for (int i = from; i < from + len && i < v.length; i++) {
            if (v[i] > 0) {
                sum += v[i];
                cnt++;
            }
        }
        return cnt > 0 ? sum / cnt : 0;
    }

    /** 当前市场热门概念（热度前 20）及其前排股（龙头或板块内涨幅前 10），合并到擒龙战法条件 */
    private void applyHotSectorFrontRow(List<Map<String, Object>> features, String day) {
        Map<String, Map<String, Object>> byCode = new LinkedHashMap<>();
        for (Map<String, Object> f : features) {
            f.put("dragonHotSector", false);
            byCode.put(str(f.get("code")), f);
        }
        String conceptDay = null;
        try {
            conceptDay = conceptDailyMapper.maxDay();
        } catch (Exception ignore) {
        }
        if (conceptDay == null || conceptDay.isEmpty()) {
            conceptDay = day;
        }
        List<ConceptDaily> concepts;
        try {
            concepts = conceptDailyMapper.listByDay(conceptDay);
        } catch (Exception e) {
            return;
        }
        if (CollectionUtils.isEmpty(concepts)) {
            return;
        }
        concepts.sort((a, b) -> Double.compare(
                b.getHeatScore() == null ? -1e9 : b.getHeatScore().doubleValue(),
                a.getHeatScore() == null ? -1e9 : a.getHeatScore().doubleValue()));
        int hotN = Math.min(20, concepts.size());
        List<ConceptDaily> hotList = concepts.subList(0, hotN);
        Map<String, ConceptDaily> hotMap = new LinkedHashMap<>();
        List<String> hotCodes = new ArrayList<>();
        for (ConceptDaily c : hotList) {
            if (c.getCode() != null) {
                hotMap.put(c.getCode(), c);
                hotCodes.add(c.getCode());
            }
        }
        if (hotCodes.isEmpty()) {
            return;
        }
        Map<String, List<ConceptMember>> membersByConcept = new LinkedHashMap<>();
        try {
            for (ConceptMember m : conceptMemberMapper.listByConcepts(hotCodes)) {
                if (m.getConceptCode() == null || m.getStockCode() == null) {
                    continue;
                }
                membersByConcept.computeIfAbsent(m.getConceptCode(), k -> new ArrayList<>()).add(m);
            }
        } catch (Exception e) {
            return;
        }
        Map<String, Map<String, Object>> sectorInfo = new LinkedHashMap<>();
        for (Map.Entry<String, List<ConceptMember>> e : membersByConcept.entrySet()) {
            ConceptDaily cd = hotMap.get(e.getKey());
            if (cd == null) {
                continue;
            }
            List<Map<String, Object>> members = new ArrayList<>();
            for (ConceptMember m : e.getValue()) {
                Map<String, Object> f = byCode.get(m.getStockCode());
                if (f != null) {
                    members.add(f);
                }
            }
            members.sort((a, b) -> {
                double pa = num(a.get("pct")) == null ? -1e9 : num(a.get("pct"));
                double pb = num(b.get("pct")) == null ? -1e9 : num(b.get("pct"));
                if (pa != pb) {
                    return Double.compare(pb, pa);
                }
                double aa = num(a.get("amount")) == null ? 0 : num(a.get("amount"));
                double ab = num(b.get("amount")) == null ? 0 : num(b.get("amount"));
                return Double.compare(ab, aa);
            });
            for (int i = 0; i < members.size(); i++) {
                Map<String, Object> f = members.get(i);
                String code = str(f.get("code"));
                int rank = i + 1;
                boolean leader = cd.getLeaderCode() != null && cd.getLeaderCode().equals(code);
                boolean front = rank <= 10 || leader;
                Map<String, Object> info = sectorInfo.get(code);
                if (info == null) {
                    info = new LinkedHashMap<>();
                    info.put("front", false);
                    info.put("bestRank", Integer.MAX_VALUE);
                    info.put("concepts", new ArrayList<String>());
                    sectorInfo.put(code, info);
                }
                if (front) {
                    info.put("front", true);
                    if (rank < (Integer) info.get("bestRank")) {
                        info.put("bestRank", rank);
                    }
                }
                @SuppressWarnings("unchecked")
                List<String> names = (List<String>) info.get("concepts");
                if (cd.getName() != null && !names.contains(cd.getName()) && names.size() < 4) {
                    names.add(cd.getName());
                }
            }
        }
        for (Map.Entry<String, Map<String, Object>> e : sectorInfo.entrySet()) {
            String code = e.getKey();
            Map<String, Object> f = byCode.get(code);
            if (f == null) {
                continue;
            }
            Map<String, Object> info = e.getValue();
            boolean front = Boolean.TRUE.equals(info.get("front"));
            @SuppressWarnings("unchecked")
            List<String> names = (List<String>) info.get("concepts");
            String conceptNames = names.isEmpty() ? null : String.join(" / ", names);
            f.put("hotConcepts", conceptNames);
            if (front) {
                f.put("dragonHotSector", true);
                Object bestRank = info.get("bestRank");
                if (bestRank instanceof Integer && (Integer) bestRank < Integer.MAX_VALUE) {
                    f.put("dragonSectorRank", bestRank);
                }
            }
            if (Boolean.TRUE.equals(f.get("dragonBreakout")) && Boolean.TRUE.equals(f.get("dragonHotSector"))) {
                f.put("dragonCapture", true);
                @SuppressWarnings("unchecked")
                List<String> tags = (List<String>) f.get("tags");
                if (tags != null && !tags.contains("擒龙战法")) {
                    tags.add("擒龙战法");
                }
            }
        }
    }

    private static boolean isSpecialBoard(String code) {
        if (code == null) {
            return false;
        }
        return code.startsWith("300") || code.startsWith("301")
                || code.startsWith("688") || code.startsWith("689")
                || code.startsWith("8") || code.startsWith("4") || code.startsWith("92")
                || code.startsWith("900") || code.startsWith("200");
    }

    /** 财报披露窗口：1 月业绩预告、4 月年报/一季报、7-8 月半年报、10 月三季报 */
    private static boolean isEarningsWindow(String day) {
        try {
            int month = LocalDate.parse(day).getMonthValue();
            return month == 1 || month == 4 || month == 7 || month == 8 || month == 10;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isLimitTrade(String code, String name, Double pct) {
        if (pct == null) {
            return false;
        }
        boolean st = name != null && name.toUpperCase().contains("ST");
        double limit = st ? 4.8
                : (code != null && (code.startsWith("300") || code.startsWith("301")
                || code.startsWith("688") || code.startsWith("689"))) ? 19.8
                : (code != null && (code.startsWith("4") || code.startsWith("8") || code.startsWith("92"))) ? 29.8 : 9.8;
        return pct >= limit || pct <= -limit;
    }

    /** 近期全市场公告中命中重大风险关键词的股票（用于核心策略风险公告过滤） */
    private Set<String> riskAnnouncementCodes(String day) {
        long now = System.currentTimeMillis();
        if (day != null && day.equals(riskAnnDay) && now - riskAnnAt < 10 * 60_000L) {
            return riskAnnCodes;
        }
        Set<String> out = new HashSet<>();
        String[] keywords = {"立案", "调查", "处罚", "罚款", "监管", "警示", "问询", "违规", "退市",
                "风险提示", "预亏", "亏损", "减持", "质押", "冻结", "诉讼", "仲裁", "被执行", "逾期", "终止上市", "重大风险"};
        String since = LocalDate.now().minusDays(7).toString();
        try {
            for (int page = 1; page <= 4; page++) {
                String url = "https://np-anotice-stock.eastmoney.com/api/security/ann"
                        + "?sr=-1&page_size=100&page_index=" + page + "&ann_type=A&client_source=web&f_node=0";
                Request req = new Request.Builder()
                        .url(url)
                        .header("User-Agent", "Mozilla/5.0")
                        .header("Referer", "https://data.eastmoney.com/")
                        .get()
                        .build();
                JSONObject root = null;
                try (Response resp = client.newCall(req).execute()) {
                    if (resp.isSuccessful() && resp.body() != null) {
                        root = JSON.parseObject(resp.body().string());
                    }
                } catch (Exception e) {
                    log.debug("[选股器] 风险公告第{}页请求失败 {}", page, e.getMessage());
                }
                if (root == null) {
                    break;
                }
                JSONObject data = root.getJSONObject("data");
                JSONArray list = data == null ? null : data.getJSONArray("list");
                if (list == null || list.isEmpty()) {
                    break;
                }
                for (int i = 0; i < list.size(); i++) {
                    JSONObject o = list.getJSONObject(i);
                    if (o == null) {
                        continue;
                    }
                    String noticeDate = o.getString("notice_date");
                    if (noticeDate != null && noticeDate.length() >= 10 && noticeDate.substring(0, 10).compareTo(since) < 0) {
                        continue;
                    }
                    String title = o.getString("title_ch") != null ? o.getString("title_ch") : o.getString("title");
                    if (title == null) {
                        continue;
                    }
                    boolean hit = false;
                    for (String k : keywords) {
                        if (title.contains(k)) {
                            hit = true;
                            break;
                        }
                    }
                    if (!hit) {
                        continue;
                    }
                    JSONArray codes = o.getJSONArray("codes");
                    if (codes == null) {
                        continue;
                    }
                    for (int j = 0; j < codes.size(); j++) {
                        JSONObject c = codes.getJSONObject(j);
                        String sc = c == null ? null : c.getString("stock_code");
                        if (sc != null && sc.matches("\\d{6}")) {
                            out.add(sc);
                        }
                    }
                }
            }
        } catch (Exception e) {
            log.debug("[选股器] 风险公告扫描失败 {}", e.getMessage());
        }
        riskAnnDay = day;
        riskAnnAt = System.currentTimeMillis();
        riskAnnCodes = out;
        return out;
    }

    private boolean matchesCoreStrategy(Map<String, Object> f, JSONObject r) {
        Double price = num(f.get("price"));
        Double ma20 = num(f.get("ma20"));
        Double ma60 = num(f.get("ma60"));
        if (price == null || ma20 == null || ma60 == null) {
            return false;
        }
        if (!(price > ma60 && ma20 > ma60)) {
            return false;
        }
        double m20Min = valOrDefault(r.get("coreMa20DevMin"), 8);
        double m20Max = valOrDefault(r.get("coreMa20DevMax"), 25);
        double m60Min = valOrDefault(r.get("coreMa60DevMin"), 5);
        double m60Max = valOrDefault(r.get("coreMa60DevMax"), 20);
        Double ma20Dev = num(f.get("ma20Dev"));
        Double ma60Dev = num(f.get("ma60Dev"));
        boolean biasOk = (ma20Dev != null && ma20Dev >= m20Min && ma20Dev <= m20Max)
                || (ma60Dev != null && ma60Dev >= m60Min && ma60Dev <= m60Max);
        if (!biasOk) {
            return false;
        }
        Double amountRatio = num(f.get("amountRatio"));
        if (amountRatio == null || amountRatio < valOrDefault(r.get("coreAmountRatioMin"), 1.3)) {
            return false;
        }
        Double high20Ratio = num(f.get("high20Ratio"));
        return high20Ratio != null && high20Ratio >= valOrDefault(r.get("coreHigh20RatioMin"), 95);
    }

    private static double valOrDefault(Object v, double def) {
        Double d = num(v);
        return d == null ? def : d;
    }

    private Map<String, Object> toRow(Map<String, Object> f) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("code", f.get("code"));
        row.put("name", f.get("name"));
        row.put("price", f.get("price"));
        row.put("pct", f.get("pct"));
        row.put("turnoverRate", f.get("turnoverRate"));
        row.put("volRatio", f.get("volRatio"));
        row.put("amount", f.get("amount"));
        row.put("totalMv", f.get("totalMv"));
        row.put("floatMv", f.get("floatMv"));
        row.put("ma20", f.get("ma20"));
        row.put("ma60", f.get("ma60"));
        row.put("ma20Dev", f.get("ma20Dev"));
        row.put("gain20", f.get("gain20"));
        row.put("gain60", f.get("gain60"));
        row.put("newHigh60", f.get("newHigh60"));
        row.put("broken", f.get("broken"));
        row.put("industry", f.get("industry"));
        row.put("vol5Change", f.get("vol5Change"));
        row.put("upDownVolRatio", f.get("upDownVolRatio"));
        row.put("ma20State", f.get("ma20State"));
        row.put("breakoutDaysAgo", f.get("breakoutDaysAgo"));
        row.put("breakoutPct", f.get("breakoutPct"));
        row.put("breakoutVolRatio", f.get("breakoutVolRatio"));
        row.put("breakoutRetrace", f.get("breakoutRetrace"));
        row.put("pullbackVolRatio", f.get("pullbackVolRatio"));
        row.put("breakoutPullback", f.get("breakoutPullback"));
        row.put("dragonCapture", f.get("dragonCapture"));
        row.put("dragonBreakoutDaysAgo", f.get("dragonBreakoutDaysAgo"));
        row.put("dragonBreakoutType", f.get("dragonBreakoutType"));
        row.put("dragonPullbackDays", f.get("dragonPullbackDays"));
        row.put("dragonSectorRank", f.get("dragonSectorRank"));
        row.put("hotConcepts", f.get("hotConcepts"));
        row.put("newHigh120", f.get("newHigh120"));
        row.put("amountRatio", f.get("amountRatio"));
        row.put("high20Ratio", f.get("high20Ratio"));
        row.put("specialBoard", f.get("specialBoard"));
        row.put("limitTrade", f.get("limitTrade"));
        row.put("coreStrategy", f.get("coreStrategy"));
        row.put("tags", f.get("tags"));
        if (f.get("aiReason") != null) {
            row.put("aiReason", f.get("aiReason"));
            row.put("aiPicked", true);
        }
        return row;
    }

    // ================================================================
    // 规则匹配
    // ================================================================

    private boolean matches(Map<String, Object> f, JSONObject r, Set<String> conceptCodes, String industry) {
        boolean excludeSt = r.get("excludeSt") == null || !Boolean.FALSE.equals(r.get("excludeSt"));
        if (excludeSt && Boolean.TRUE.equals(f.get("st"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("excludeBroken")) && Boolean.TRUE.equals(f.get("broken"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("excludeNewLow60")) && Boolean.TRUE.equals(f.get("newLow60"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("excludeSpecialBoard")) && Boolean.TRUE.equals(f.get("specialBoard"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("excludeEarningsWindow")) && Boolean.TRUE.equals(f.get("earningsWindow"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("excludeExDividend")) && Boolean.TRUE.equals(f.get("exDividend"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("excludeLimit")) && Boolean.TRUE.equals(f.get("limitTrade"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("excludeRiskAnnouncement")) && Boolean.TRUE.equals(f.get("riskAnnouncement"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("coreStrategy")) && !matchesCoreStrategy(f, r)) {
            return false;
        }
        if (industry != null && !industry.trim().isEmpty()) {
            Object ind = f.get("industry");
            if (ind == null || !String.valueOf(ind).contains(industry.trim())) {
                return false;
            }
        }
        if (conceptCodes != null) {
            if (!conceptCodes.contains(String.valueOf(f.get("code")))) {
                return false;
            }
        }
        String[][] ranges = {
                {"pct", "pctMin", "pctMax"},
                {"turnoverRate", "turnoverMin", "turnoverMax"},
                {"volRatio", "volRatioMin", "volRatioMax"},
                {"amount", "amountMin", "amountMax"},
                {"totalMv", "totalMvMin", "totalMvMax"},
                {"floatMv", "floatMvMin", "floatMvMax"},
                {"price", "priceMin", "priceMax"},
                {"gain5", "gain5Min", "gain5Max"},
                {"gain20", "gain20Min", "gain20Max"},
                {"gain60", "gain60Min", "gain60Max"},
                {"ma20Dev", "ma20DevMin", "ma20DevMax"},
                {"ma60Dev", "ma60DevMin", "ma60DevMax"},
                {"dd60", "dd60Min", "dd60Max"},
                {"vol5Change", "vol5ChangeMin", "vol5ChangeMax"},
                {"upDownVolRatio", "upDownVolRatioMin", "upDownVolRatioMax"}
        };
        for (String[] g : ranges) {
            Double min = num(r.get(g[1]));
            Double max = num(r.get(g[2]));
            if (min == null && max == null) {
                continue;
            }
            Double val = num(f.get(g[0]));
            if (!inRange(val, min, max)) {
                return false;
            }
        }
        List<String> above = strList(r.get("aboveMa"));
        Double close = num(f.get("price"));
        for (String ma : above) {
            Double v = num(f.get(ma));
            if (close == null || v == null || close < v) {
                return false;
            }
        }
        List<String> below = strList(r.get("belowMa"));
        for (String ma : below) {
            Double v = num(f.get(ma));
            if (close == null || v == null || close >= v) {
                return false;
            }
        }
        if (Boolean.TRUE.equals(r.get("maBullish")) && !Boolean.TRUE.equals(f.get("maBullish"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("newHigh60")) && !Boolean.TRUE.equals(f.get("newHigh60"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("newLow60")) && !Boolean.TRUE.equals(f.get("newLow60"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("ma20FlatOrTurnUp")) && !Boolean.TRUE.equals(f.get("ma20FlatOrTurnUp"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("breakoutPullback")) && !Boolean.TRUE.equals(f.get("breakoutPullback"))) {
            return false;
        }
        if (Boolean.TRUE.equals(r.get("dragonCapture")) && !Boolean.TRUE.equals(f.get("dragonCapture"))) {
            return false;
        }
        return true;
    }

    private static boolean inRange(Double v, Double min, Double max) {
        if (min == null && max == null) {
            return true;
        }
        if (v == null) {
            return false;
        }
        double eps = 1e-9;
        if (min != null && v < min - eps) {
            return false;
        }
        if (max != null && v > max + eps) {
            return false;
        }
        return true;
    }

    private Set<String> conceptMembers(String keyword) {
        Set<String> out = new HashSet<>();
        String day = conceptDailyMapper.maxDay();
        if (day == null) {
            return out;
        }
        List<ConceptDaily> list = conceptDailyMapper.listByDay(day);
        List<String> codes = new ArrayList<>();
        for (ConceptDaily c : list) {
            if (c.getName() != null && c.getName().contains(keyword)) {
                codes.add(c.getCode());
            }
        }
        if (codes.isEmpty()) {
            return out;
        }
        for (ConceptMember m : conceptMemberMapper.listByConcepts(codes)) {
            if (m.getStockCode() != null) {
                out.add(m.getStockCode());
            }
        }
        return out;
    }

    private static JSONObject normalizeRules(Map<String, Object> raw) {
        JSONObject out = new JSONObject();
        if (raw == null) {
            return out;
        }
        Set<String> allowed = new HashSet<>();
        String[] keys = {
                "pctMin", "pctMax", "turnoverMin", "turnoverMax", "volRatioMin", "volRatioMax",
                "amountMin", "amountMax", "totalMvMin", "totalMvMax", "floatMvMin", "floatMvMax",
                "priceMin", "priceMax", "gain5Min", "gain5Max", "gain20Min", "gain20Max",
                "gain60Min", "gain60Max", "ma20DevMin", "ma20DevMax", "ma60DevMin", "ma60DevMax",
                "dd60Min", "dd60Max", "vol5ChangeMin", "vol5ChangeMax",
                "upDownVolRatioMin", "upDownVolRatioMax", "limit"
        };
        for (String k : keys) {
            allowed.add(k);
        }
        for (Map.Entry<String, Object> e : raw.entrySet()) {
            String k = e.getKey();
            Object v = e.getValue();
            if (v == null) {
                continue;
            }
            if (k.endsWith("Min") || k.endsWith("Max") || "limit".equals(k)) {
                Double d = num(v);
                if (d != null) {
                    if ("limit".equals(k)) {
                        out.put(k, Long.valueOf(Math.round(d)));
                    } else {
                        out.put(k, d);
                    }
                }
            } else if ("aboveMa".equals(k) || "belowMa".equals(k)) {
                List<String> l = strList(v);
                if (!l.isEmpty()) {
                    JSONArray arr = new JSONArray();
                    for (String s : l) {
                        if (s.matches("ma(5|10|20|60)")) {
                            arr.add(s);
                        }
                    }
                    if (!arr.isEmpty()) {
                        out.put(k, arr);
                    }
                }
            } else if ("maBullish".equals(k) || "newHigh60".equals(k) || "newLow60".equals(k)
                    || "excludeSt".equals(k) || "excludeBroken".equals(k) || "excludeNewLow60".equals(k)
                    || "ma20FlatOrTurnUp".equals(k) || "breakoutPullback".equals(k)
                    || "dragonCapture".equals(k) || "coreStrategy".equals(k)
                    || "excludeSpecialBoard".equals(k) || "excludeEarningsWindow".equals(k)
                    || "excludeExDividend".equals(k) || "excludeLimit".equals(k)
                    || "excludeRiskAnnouncement".equals(k)) {
                out.put(k, Boolean.TRUE.equals(v) || "true".equalsIgnoreCase(String.valueOf(v)));
            } else if ("industry".equals(k) || "concept".equals(k) || "sortBy".equals(k)) {
                if (v != null && !String.valueOf(v).trim().isEmpty()) {
                    out.put(k, String.valueOf(v).trim());
                }
            } else if ("sortDesc".equals(k)) {
                out.put(k, !Boolean.FALSE.equals(v) && !"false".equalsIgnoreCase(String.valueOf(v)));
            }
        }
        return out;
    }

    // ================================================================
    // 规则摘要
    // ================================================================

    private static List<String> summarizeRules(Map<String, Object> rules) {
        return summarizeRulesFromJson(normalizeRules(rules));
    }

    private static List<String> summarizeRulesFromJson(JSONObject r) {
        List<String> out = new ArrayList<>();
        String[][] fields = {
                {"pct", "pctMin", "pctMax", "涨跌幅", "%"},
                {"turnoverRate", "turnoverMin", "turnoverMax", "换手率", "%"},
                {"volRatio", "volRatioMin", "volRatioMax", "量比", ""},
                {"amount", "amountMin", "amountMax", "成交额", "亿"},
                {"totalMv", "totalMvMin", "totalMvMax", "总市值", "亿"},
                {"floatMv", "floatMvMin", "floatMvMax", "流通市值", "亿"},
                {"price", "priceMin", "priceMax", "股价", "元"},
                {"gain5", "gain5Min", "gain5Max", "近5日", "%"},
                {"gain20", "gain20Min", "gain20Max", "近20日", "%"},
                {"gain60", "gain60Min", "gain60Max", "近60日", "%"},
                {"ma20Dev", "ma20DevMin", "ma20DevMax", "距MA20", "%"},
                {"ma60Dev", "ma60DevMin", "ma60DevMax", "距MA60", "%"},
                {"dd60", "dd60Min", "dd60Max", "距60日高点", "%"},
                {"vol5Change", "vol5ChangeMin", "vol5ChangeMax", "近5日均量变化", "%"},
                {"upDownVolRatio", "upDownVolRatioMin", "upDownVolRatioMax", "涨跌量比", ""}
        };
        for (String[] f : fields) {
            Double min = num(r.get(f[1]));
            Double max = num(r.get(f[2]));
            if (min == null && max == null) {
                continue;
            }
            if (min != null && max != null) {
                out.add(f[3] + " " + fmtNum(min) + f[4] + " ~ " + fmtNum(max) + f[4]);
            } else if (min != null) {
                out.add(f[3] + " ≥ " + fmtNum(min) + f[4]);
            } else {
                out.add(f[3] + " ≤ " + fmtNum(max) + f[4]);
            }
        }
        List<String> above = strList(r.get("aboveMa"));
        if (!above.isEmpty()) {
            List<String> labels = new ArrayList<>();
            for (String m : above) {
                labels.add(m.toUpperCase());
            }
            out.add("站上 " + String.join("、", labels));
        }
        List<String> below = strList(r.get("belowMa"));
        if (!below.isEmpty()) {
            List<String> labels = new ArrayList<>();
            for (String m : below) {
                labels.add(m.toUpperCase());
            }
            out.add("跌破 " + String.join("、", labels));
        }
        if (Boolean.TRUE.equals(r.get("maBullish"))) {
            out.add("均线多头（MA5>MA10>MA20>MA60）");
        }
        if (Boolean.TRUE.equals(r.get("newHigh60"))) {
            out.add("创60日新高");
        }
        if (Boolean.TRUE.equals(r.get("newLow60"))) {
            out.add("创60日新低");
        }
        if (Boolean.TRUE.equals(r.get("ma20FlatOrTurnUp"))) {
            out.add("MA20 刚走平或拐头向上");
        }
        if (Boolean.TRUE.equals(r.get("breakoutPullback"))) {
            out.add("近期放量突破后缩量回调（守MA20）");
        }
        if (Boolean.TRUE.equals(r.get("dragonCapture"))) {
            out.add("擒龙战法（新高+多头+放量突破/缺口+热门板块前排+调整≤3天不破MA10）");
        }
        if (Boolean.TRUE.equals(r.get("coreStrategy"))) {
            out.add("核心策略（趋势+正乖离+放量+高位）");
        }
        if (Boolean.TRUE.equals(r.get("excludeSpecialBoard"))) {
            out.add("排除创业板/科创板/北交所/B股");
        }
        if (Boolean.TRUE.equals(r.get("excludeEarningsWindow"))) {
            out.add("排除财报窗口");
        }
        if (Boolean.TRUE.equals(r.get("excludeExDividend"))) {
            out.add("排除除权除息期");
        }
        if (Boolean.TRUE.equals(r.get("excludeLimit"))) {
            out.add("排除涨跌停");
        }
        if (Boolean.TRUE.equals(r.get("excludeRiskAnnouncement"))) {
            out.add("排除重大风险公告");
        }
        if (r.get("industry") != null) {
            out.add("行业含「" + r.get("industry") + "」");
        }
        if (r.get("concept") != null) {
            out.add("概念含「" + r.get("concept") + "」");
        }
        if (r.get("excludeSt") == null || !Boolean.FALSE.equals(r.get("excludeSt"))) {
            out.add("排除ST");
        }
        if (Boolean.TRUE.equals(r.get("excludeBroken"))) {
            out.add("排除破位");
        }
        if (Boolean.TRUE.equals(r.get("excludeNewLow60"))) {
            out.add("排除60日新低");
        }
        String sortBy = str(r.get("sortBy"));
        if (sortBy != null && !sortBy.isEmpty()) {
            out.add("按" + sortLabel(sortBy) + (Boolean.FALSE.equals(r.get("sortDesc")) ? "升序" : "降序"));
        }
        if (r.get("limit") != null) {
            out.add("最多显示 " + fmtNum(num(r.get("limit"))) + " 只");
        }
        return out;
    }

    private static String sortLabel(String key) {
        switch (key) {
            case "pct":
                return "涨跌幅";
            case "turnoverRate":
                return "换手率";
            case "volRatio":
                return "量比";
            case "totalMv":
                return "总市值";
            case "gain20":
                return "近20日涨幅";
            case "gain5":
                return "近5日涨幅";
            case "ma20Dev":
                return "距MA20";
            default:
                return "成交额";
        }
    }

    // ================================================================
    // AI 解析 / 复核
    // ================================================================

    private boolean aiConfigured() {
        try {
            AiSetting cfg = aiSettingService.resolveActive();
            return cfg != null && cfg.getBaseUrl() != null && !cfg.getBaseUrl().trim().isEmpty()
                    && cfg.getApiKey() != null && !cfg.getApiKey().trim().isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    private static final String PARSE_PROMPT =
            "你是 A 股选股条件解析器。把用户的自然语言选股条件转换为 JSON 规则，只能使用以下字段（省略表示不限制）：\n"
                    + "数值区间字段（Min/Max 成对使用，值为数字）：\n"
                    + "- pctMin/pctMax 涨跌幅(%)；turnoverMin/turnoverMax 换手率(%)；volRatioMin/volRatioMax 量比；\n"
                    + "- amountMin/amountMax 成交额(亿元)；totalMvMin/totalMvMax 总市值(亿元)；floatMvMin/floatMvMax 流通市值(亿元)；\n"
                    + "- priceMin/priceMax 股价(元)；gain5Min/gain5Max 近5日涨幅(%)；gain20Min/gain20Max 近20日涨幅(%)；gain60Min/gain60Max 近60日涨幅(%)；\n"
                    + "- ma20DevMin/ma20DevMax 现价相对MA20偏离(%)；ma60DevMin/ma60DevMax 现价相对MA60偏离(%)；dd60Min/dd60Max 现价相对60日最高回撤(%)（负值，如 -30 表示回撤至少30%）；\n"
                    + "- vol5ChangeMin/vol5ChangeMax 近5日均量较前5日变化(%)；upDownVolRatioMin/upDownVolRatioMax 上涨日/下跌日成交量比。\n"
                    + "布尔字段：maBullish（均线多头 MA5>MA10>MA20>MA60）、newHigh60（创60日新高）、newLow60（创60日新低）、\n"
                    + "excludeSt（排除ST，默认 true）、excludeBroken（排除同时跌破MA20与MA60的破位股）、excludeNewLow60、"
                    + "ma20FlatOrTurnUp（MA20 刚走平或刚拐头向上）、"
                    + "breakoutPullback（近期放量突破20日高点后缩量回调，守住MA20）、"
                    + "dragonCapture（擒龙战法：近半年/一年新高+均线多头在MA5上方+近4日放量突破大阳线或跳空缺口+热门板块前排+调整≤3天不破MA10）、"
                    + "coreStrategy（核心策略：收盘>MA60且MA20>MA60、MA20或MA60正乖离达标、成交额≥前5日均额1.3倍、收盘≥20日高点95%），"
                    + "excludeSpecialBoard（排除创业板/科创板/北交所/B股）、excludeEarningsWindow（排除财报窗口）、"
                    + "excludeExDividend（排除除权除息期）、excludeLimit（排除涨跌停）、excludeRiskAnnouncement（排除近期重大风险公告）。\n"
                    + "数组字段：aboveMa（如 [\"ma5\",\"ma20\",\"ma60\"]，收盘站上这些均线）、belowMa。\n"
                    + "字符串字段：industry（所属行业包含，如 \"银行\"）、concept（所属概念包含，如 \"人工智能\"）、"
                    + "sortBy（amount/pct/turnoverRate/volRatio/totalMv/gain20/ma20Dev，默认 amount）、sortDesc（默认 true）。\n"
                    + "整数字段：limit（返回数量 10~100，默认 30）。\n"
                    + "只输出严格 JSON，不要 Markdown 代码块或其它文字，格式：{\"explain\":\"一句话说明理解的条件\",\"rules\":{...}}";

    @SuppressWarnings("unchecked")
    private Map<String, Object> parseQueryWithAi(String query) {
        if (!aiConfigured()) {
            throw new IllegalArgumentException("AI 未配置，无法解析自然语言条件；请选择预置条件或配置 AI 设置");
        }
        JSONArray messages = new JSONArray();
        JSONObject sys = new JSONObject();
        sys.put("role", "system");
        sys.put("content", PARSE_PROMPT);
        messages.add(sys);
        JSONObject user = new JSONObject();
        user.put("role", "user");
        user.put("content", query);
        messages.add(user);

        String content = chat(messages, 0.1);
        JSONObject json = extractJson(content);
        if (json == null) {
            throw new IllegalArgumentException("AI 未能解析选股条件，请换一种说法或选择预置条件");
        }
        Map<String, Object> rules = json.getJSONObject("rules") == null
                ? new LinkedHashMap<>() : (Map<String, Object>) (Map<?, ?>) json.getJSONObject("rules");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("rules", rules);
        out.put("explain", json.getString("explain"));
        return out;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> aiReviewCandidates(String desc, String explain, JSONObject rules, String day,
                                                   List<Map<String, Object>> candidates, int n) {
        StringBuilder sb = new StringBuilder();
        sb.append("用户选股条件：").append(desc == null ? "" : desc).append('\n');
        if (explain != null && !explain.isEmpty()) {
            sb.append("规则解释：").append(explain).append('\n');
        }
        sb.append("全市场按条件初步筛出 ").append(candidates.size()).append(" 只，以下为候选（最多 ").append(n).append(" 只）：\n");
        for (int i = 0; i < n; i++) {
            Map<String, Object> f = candidates.get(i);
            sb.append(i + 1).append(". ").append(f.get("code")).append(' ').append(f.get("name"))
                    .append(" 价").append(f.get("price"))
                    .append(" 涨").append(fmtOrDash(f.get("pct"))).append("%")
                    .append(" 换手").append(fmtOrDash(f.get("turnoverRate"))).append("%")
                    .append(" 量比").append(fmtOrDash(f.get("volRatio")))
                    .append(" 成交额").append(fmtOrDash(f.get("amount"))).append("亿")
                    .append(" 总市值").append(fmtOrDash(f.get("totalMv"))).append("亿")
                    .append(" 20日").append(fmtOrDash(f.get("gain20"))).append("%")
                    .append(" 距MA20").append(fmtOrDash(f.get("ma20Dev"))).append("%")
                    .append(" 行业").append(f.get("industry") == null ? "—" : f.get("industry"));
            Object tags = f.get("tags");
            if (tags instanceof List && !((List<?>) tags).isEmpty()) {
                sb.append(" 标签").append(tags);
            }
            sb.append('\n');
        }
        sb.append("\n请站在 A 股选股复核角度，从候选中挑出最符合用户条件的至多 20 只（可少于 20，宁缺毋滥），"
                + "并结合排雷思维剔除明显风险标的。每条理由不超过 40 字。\n"
                + "只输出严格 JSON：{\"summary\":\"对候选池的整体判断（100字内）\",\"picks\":[{\"code\":\"600519\",\"reason\":\"...\"}]}");

        JSONArray messages = new JSONArray();
        JSONObject sys = new JSONObject();
        sys.put("role", "system");
        sys.put("content", "你是严谨的 A 股选股复核助手，只依据给定候选数据做判断，不得编造数据。");
        messages.add(sys);
        JSONObject user = new JSONObject();
        user.put("role", "user");
        user.put("content", sb.toString());
        messages.add(user);

        String content = chat(messages, 0.2);
        JSONObject json = extractJson(content);
        if (json == null) {
            return null;
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("summary", json.getString("summary"));
        out.put("picks", json.getJSONArray("picks"));
        return out;
    }

    private String chat(JSONArray messages, double temperature) {
        AiSetting cfg = aiSettingService.resolveActive();
        String url = cfg.getBaseUrl().trim();
        if (url.endsWith("/")) {
            url = url.substring(0, url.length() - 1);
        }
        JSONObject body = new JSONObject();
        body.put("model", cfg.getModel());
        body.put("messages", messages);
        body.put("temperature", temperature);
        body.put("stream", false);

        Request request = new Request.Builder()
                .url(url + "/chat/completions")
                .addHeader("Authorization", "Bearer " + cfg.getApiKey())
                .post(RequestBody.create(JSON_TYPE, body.toJSONString()))
                .build();
        try (Response response = client.newCall(request).execute()) {
            ResponseBody rb = response.body();
            String text = rb == null ? "" : rb.string();
            if (!response.isSuccessful()) {
                throw new IllegalStateException("AI 接口返回 " + response.code() + "：" + shortText(text));
            }
            JSONObject root = JSON.parseObject(text);
            JSONArray choices = root == null ? null : root.getJSONArray("choices");
            if (choices == null || choices.isEmpty()) {
                throw new IllegalStateException("AI 未返回内容");
            }
            JSONObject msg = choices.getJSONObject(0).getJSONObject("message");
            return msg == null ? "" : msg.getString("content");
        } catch (IllegalArgumentException | IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("AI 请求失败：" + e.getMessage());
        }
    }

    private static JSONObject extractJson(String content) {
        if (content == null) {
            return null;
        }
        String t = content.trim();
        // 去掉 ```json ... ``` 围栏
        Matcher fence = Pattern.compile("```(?:json)?\\s*([\\s\\S]*?)```").matcher(t);
        if (fence.find()) {
            t = fence.group(1).trim();
        }
        int from = t.indexOf('{');
        int to = t.lastIndexOf('}');
        if (from < 0 || to <= from) {
            return null;
        }
        try {
            return JSON.parseObject(t.substring(from, to + 1));
        } catch (Exception e) {
            return null;
        }
    }

    // ================================================================
    // 工具
    // ================================================================

    private static String shortText(String s) {
        if (s == null) {
            return "";
        }
        String t = s.replaceAll("\\s+", " ").trim();
        return t.length() > 200 ? t.substring(0, 200) + "…" : t;
    }

    private static String fmtOrDash(Object v) {
        if (v == null) {
            return "—";
        }
        double d = ((Number) v).doubleValue();
        if (Math.abs(d - Math.rint(d)) < 1e-9) {
            return String.valueOf((long) d);
        }
        return String.format("%.2f", d);
    }

    private static String fmtNum(Double d) {
        if (d == null) {
            return "";
        }
        if (Math.abs(d - Math.rint(d)) < 1e-9) {
            return String.valueOf(d.longValue());
        }
        return String.valueOf(d);
    }

    private static double round(double v, int digits) {
        double p = Math.pow(10, digits);
        return Math.round(v * p) / p;
    }

    private static String str(Object v) {
        return v == null ? null : String.valueOf(v);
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

    private static List<String> strList(Object v) {
        List<String> out = new ArrayList<>();
        if (v == null) {
            return out;
        }
        if (v instanceof List) {
            for (Object o : (List<?>) v) {
                if (o != null) {
                    out.add(String.valueOf(o).trim().toLowerCase());
                }
            }
        } else if (v instanceof String) {
            for (String s : String.valueOf(v).split("[,，\\s]+")) {
                if (!s.trim().isEmpty()) {
                    out.add(s.trim().toLowerCase());
                }
            }
        }
        return out;
    }
}
