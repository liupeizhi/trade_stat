package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.AiSetting;
import com.doorway.tradememo.domain.IndustryDaily;
import com.doorway.tradememo.domain.IndustryMember;
import com.doorway.tradememo.mapper.IndustryDailyMapper;
import com.doorway.tradememo.mapper.IndustryMemberMapper;
import com.doorway.tradememo.mapper.StockDailyKlineMapper;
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

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * 行业分析：同花顺二级行业（industry_member）按成分股日K聚合每日快照，持久化到 industry_daily。
 *
 * - 概览：最新交易日读内存缓存（30s）并落库；历史日期读 industry_daily，缺失时用成分股日K现算补档
 * - 成分股：读 industry_member + 实时行情（QuoteBatchService 缓存），支持涨幅/成交额/换手率排序分页
 * - RPS：最近 N 个交易日行业涨幅排名矩阵；可选 AI 行业轮动分析（流式）
 */
@Slf4j
@Service
public class IndustryAnalysisService {

    private static final MediaType JSON_TYPE = MediaType.parse("application/json; charset=utf-8");
    private static final long TTL_MS = 30_000L;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build();

    private volatile Map<String, Object> latestCache;
    private volatile long latestCacheAt = 0;
    private volatile String latestCacheDay;

    @Autowired
    private IndustryDailyMapper dailyMapper;

    @Autowired
    private IndustryMemberMapper memberMapper;

    @Autowired
    private StockDailyKlineMapper klineMapper;

    @Autowired
    private QuoteBatchService quoteBatchService;

    @Autowired
    private AiSettingService aiSettingService;

    @Autowired
    private AiTaskTracker aiTaskTracker;

    // ================================================================
    // 概览（最新 / 历史）
    // ================================================================

    @SuppressWarnings("unchecked")
    public Map<String, Object> overview(String dateParam, boolean refresh) {
        String date = normalizeDate(dateParam);
        if (date != null) {
            return historicalOverview(date);
        }
        String latestDay = klineMapper.maxDay();
        if (latestDay == null) {
            latestDay = dailyMapper.maxDay();
        }
        if (latestDay == null) {
            Map<String, Object> empty = new LinkedHashMap<>();
            empty.put("date", null);
            empty.put("time", null);
            empty.put("total", 0);
            empty.put("breadth", breadth(0, 0, 0));
            empty.put("industries", new ArrayList<>());
            empty.put("availableDates", new ArrayList<>());
            return empty;
        }
        if (!refresh && latestCache != null && latestDay.equals(latestCacheDay)
                && System.currentTimeMillis() - latestCacheAt < TTL_MS) {
            return latestCache;
        }
        Map<String, Object> snap = computeAndSave(latestDay);
        latestCache = snap;
        latestCacheAt = System.currentTimeMillis();
        latestCacheDay = latestDay;
        return snap;
    }

    public List<String> dates(int limit) {
        int n = Math.min(Math.max(limit, 1), 250);
        List<String> days = klineMapper.recentDays(n);
        if (CollectionUtils.isEmpty(days)) {
            days = dailyMapper.recentDays(n);
        }
        return days;
    }

    public Map<String, Object> historicalOverview(String date) {
        List<IndustryDaily> rows = dailyMapper.listByDay(date);
        String actualDate = date;
        String fallbackFrom = null;
        if (rows.isEmpty()) {
            String near = klineMapper.maxDayOnOrBefore(date);
            if (near == null) {
                near = dailyMapper.nearestDay(date);
            }
            if (near != null) {
                Map<String, Object> computed = computeAndSave(near);
                if (!near.equals(date)) {
                    fallbackFrom = date;
                    computed.put("fallbackFrom", fallbackFrom);
                    computed.put("availableDates", dailyMapper.recentDays(60));
                }
                return computed;
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("date", actualDate);
            out.put("time", actualDate);
            out.put("total", 0);
            out.put("breadth", breadth(0, 0, 0));
            out.put("industries", new ArrayList<>());
            out.put("availableDates", dailyMapper.recentDays(60));
            return out;
        }
        List<Map<String, Object>> industries = new ArrayList<>();
        int up = 0;
        int down = 0;
        int flat = 0;
        for (IndustryDaily r : rows) {
            industries.add(toItem(r));
            double pct = r.getPct() == null ? 0 : r.getPct().doubleValue();
            if (pct > 0) {
                up++;
            } else if (pct < 0) {
                down++;
            } else {
                flat++;
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", actualDate);
        out.put("time", actualDate + " 收盘");
        out.put("fallbackFrom", fallbackFrom);
        out.put("total", industries.size());
        out.put("breadth", breadth(up, down, flat));
        out.put("industries", industries);
        out.put("availableDates", dailyMapper.recentDays(60));
        return out;
    }

    private Map<String, Object> toItem(IndustryDaily r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("code", r.getCode());
        m.put("name", r.getName());
        m.put("pct", r.getPct() == null ? null : r.getPct().doubleValue());
        m.put("amount", r.getAmount() == null ? null : r.getAmount().doubleValue());
        m.put("mainInflow", null);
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

    /**
     * 用行业成分股当日日K计算行业快照：行业等权涨幅、成交额合计、涨跌家数、领涨股、热度/风险分。
     * 计算结果写入 industry_daily（当天已有则覆盖更新）。
     */
    public Map<String, Object> computeAndSave(String day) {
        List<Map<String, Object>> rows = klineMapper.industryMemberPctByDay(day);

        final class Group {
            String code;
            String name;
            double sumPct;
            int n;
            double amountSum;
            int upCount;
            int downCount;
            int flatCount;
            String leaderCode;
            String leaderName;
            double leaderPct = Double.NEGATIVE_INFINITY;
        }

        Map<String, Group> grouped = new LinkedHashMap<>();
        for (Map<String, Object> r : rows) {
            String code = str(r.get("industry_code"));
            if (code == null) {
                continue;
            }
            Double pct = toDbl(r.get("pct"));
            if (pct == null) {
                continue;
            }
            Group g = grouped.get(code);
            if (g == null) {
                g = new Group();
                g.code = code;
                g.name = str(r.get("industry_name"));
                grouped.put(code, g);
            }
            g.sumPct += pct;
            g.n++;
            if (pct > 0) {
                g.upCount++;
            } else if (pct < 0) {
                g.downCount++;
            } else {
                g.flatCount++;
            }
            Double amount = toDbl(r.get("amount"));
            if (amount != null) {
                g.amountSum += amount;
            }
            if (pct > g.leaderPct) {
                g.leaderPct = pct;
                g.leaderCode = str(r.get("stock_code"));
                g.leaderName = str(r.get("stock_name"));
            }
        }

        List<Map<String, Object>> industries = new ArrayList<>();
        List<IndustryDaily> persist = new ArrayList<>();
        int upIndustries = 0;
        int downIndustries = 0;
        int flatIndustries = 0;
        for (Group g : grouped.values()) {
            if (g.n == 0) {
                continue;
            }
            double pct = round(g.sumPct / g.n, 3);
            double amount = round(g.amountSum, 2);
            int count = g.n;
            double upRate = g.upCount * 1.0 / count;
            double leaderPct = g.leaderPct == Double.NEGATIVE_INFINITY ? 0 : g.leaderPct;
            double heat = (clamp((pct + 2) / 9) * 0.5
                    + clamp((upRate - 0.35) / 0.55) * 0.3
                    + clamp(Math.log1p(Math.max(amount, 0)) / Math.log1p(80_000_000_000d)) * 0.2) * 100;
            double risk = (clamp((-pct + 1) / 8) * 0.65
                    + clamp((0.65 - upRate) / 0.5) * 0.35) * 100;

            IndustryDaily d = new IndustryDaily();
            d.setDay(day);
            d.setCode(g.code);
            d.setName(g.name);
            d.setPct(BigDecimal.valueOf(pct).setScale(3, RoundingMode.HALF_UP));
            d.setAmount(BigDecimal.valueOf(amount).setScale(2, RoundingMode.HALF_UP));
            d.setUpCount(g.upCount);
            d.setDownCount(g.downCount);
            d.setFlatCount(g.flatCount);
            d.setMemberCount(count);
            d.setLeaderCode(g.leaderCode);
            d.setLeaderName(g.leaderName);
            d.setLeaderPct(g.leaderCode == null ? null
                    : BigDecimal.valueOf(round(leaderPct, 3)).setScale(3, RoundingMode.HALF_UP));
            d.setHeatScore(BigDecimal.valueOf(round(heat, 2)).setScale(2, RoundingMode.HALF_UP));
            d.setRiskScore(BigDecimal.valueOf(round(risk, 2)).setScale(2, RoundingMode.HALF_UP));
            persist.add(d);

            industries.add(toItem(d));

            if (pct > 0) {
                upIndustries++;
            } else if (pct < 0) {
                downIndustries++;
            } else {
                flatIndustries++;
            }
        }
        industries.sort((a, b) -> Double.compare(
                toDbl(b.get("pct")) == null ? 0 : toDbl(b.get("pct")),
                toDbl(a.get("pct")) == null ? 0 : toDbl(a.get("pct"))));

        if (!persist.isEmpty()) {
            try {
                for (int i = 0; i < persist.size(); i += 300) {
                    dailyMapper.upsertBatch(persist.subList(i, Math.min(i + 300, persist.size())));
                }
            } catch (Exception e) {
                log.warn("[行业分析] 快照落库失败 day={} {}", day, e.getMessage());
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", day);
        out.put("time", day + " 收盘");
        out.put("total", industries.size());
        out.put("breadth", breadth(upIndustries, downIndustries, flatIndustries));
        out.put("industries", industries);
        out.put("availableDates", dailyMapper.recentDays(60));
        return out;
    }

    /** 补齐最近 N 个交易日行业快照（只补缺失日期） */
    public Map<String, Object> backfillLocal(int days) {
        int n = Math.max(1, Math.min(days <= 0 ? 30 : days, 120));
        List<String> dates = klineMapper.recentDays(n);
        int computed = 0;
        int skipped = 0;
        for (String d : dates) {
            if (dailyMapper.countByDay(d) > 0) {
                skipped++;
                continue;
            }
            Map<String, Object> r = computeAndSave(d);
            if (((Number) r.getOrDefault("total", 0)).intValue() > 0) {
                computed++;
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("days", dates.size());
        out.put("computed", computed);
        out.put("skipped", skipped);
        out.put("savedDays", dailyMapper.recentDays(60).size());
        log.info("[行业分析] 本地聚合回填完成 days={} computed={} skipped={}", dates.size(), computed, skipped);
        return out;
    }

    // ================================================================
    // 成分股
    // ================================================================

    public Map<String, Object> stocks(String code, String sort, int page, int pageSize) {
        int pz = Math.min(Math.max(pageSize, 1), 100);
        int pn = Math.max(page, 1);
        List<IndustryMember> members = memberMapper.listByIndustry(code);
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
        for (IndustryMember m : members) {
            codes.add(m.getStockCode());
        }
        Map<String, Map<String, Object>> quotes = quoteBatchService.fetch(codes);

        List<Map<String, Object>> rows = new ArrayList<>(members.size());
        for (IndustryMember m : members) {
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
                row.put("marketCap", null);
                row.put("floatCap", null);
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

    // ================================================================
    // RPS 轮动矩阵
    // ================================================================

    public Map<String, Object> rps(int days) {
        int n = Math.max(7, Math.min(days <= 0 ? 12 : days, 30));
        List<String> dates = klineMapper.recentDays(n);
        if (CollectionUtils.isEmpty(dates)) {
            dates = dailyMapper.recentDays(n);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        if (CollectionUtils.isEmpty(dates)) {
            out.put("dates", new ArrayList<>());
            out.put("columns", new LinkedHashMap<>());
            out.put("industryCount", 0);
            return out;
        }
        // 缺失日期先补算，保证矩阵连续
        for (String d : dates) {
            if (dailyMapper.countByDay(d) == 0) {
                computeAndSave(d);
            }
        }
        List<IndustryDaily> rows = dailyMapper.listByDays(dates);
        Map<String, List<Object[]>> columns = new LinkedHashMap<>();
        Set<String> codes = new LinkedHashSet<>();
        for (String d : dates) {
            columns.put(d, new ArrayList<>());
        }
        for (IndustryDaily r : rows) {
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
        out.put("industryCount", codes.size());
        return out;
    }

    // ================================================================
    // AI 轮动分析（流式）
    // ================================================================

    public void streamRotationAnalyze(int days, String focus, OutputStream out) {
        String code = "INDUSTRY";
        String name = "行业轮动";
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
                failMsg = "暂无行业历史数据";
                emit(out, event("error", "message", "暂无行业历史数据，请先补档行业数据"));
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
            meta.put("summary", dates.size() + " 个交易日 · " + matrix.get("industryCount") + " 个行业");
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
            try (Response response = client.newCall(request).execute()) {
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
            failMsg = "AI 行业轮动分析失败：" + e.getMessage();
            log.error("[行业轮动] 分析失败", e);
            emitQuietly(out, event("error", "message", failMsg));
        } finally {
            aiTaskTracker.finish(taskId, success, failMsg, null, chars,
                    promptTokens, completionTokens, totalTokens);
        }
    }

    private static final String ROTATION_SYSTEM_PROMPT =
            "你是一位有 15 年 A 股经验的行业轮动分析师。基于给定的行业涨幅排名矩阵（每列一天，已按当日涨幅从高到低排序），"
                    + "写成一份客观的行业轮动分析，不使用买卖建议。\n\n"
                    + "报告结构（Markdown，标题用 ###）：\n"
                    + "### 1. 主线研判\n最近一天排名前列的行业、涨幅、集中度，判断当前主线是什么。\n"
                    + "### 2. 新晋强势\n对比窗口首日与最新日排名，找出名次提升最大的行业（引用排名与涨幅变化）。\n"
                    + "### 3. 退潮预警\n找出名次下滑最大、连续走弱的行业（引用排名变化）。\n"
                    + "### 4. 轮动节奏\n说明这 N 天里热点的切换路径（谁接力谁、持续几天）。\n"
                    + "### 5. 风险提示\n3~4 条客观风险（追高、持续性不足、集中度过高等）。\n\n"
                    + "硬性约束：\n1. 只依据给定数据，引用具体日期、行业名、涨幅与排名；数据不足就写「数据不足」。\n"
                    + "2. 禁止买入/卖出/加仓/减仓/目标价等交易指令。\n3. 简体中文，600~900 字。";

    private String buildRotationPrompt(List<String> dates, Map<String, List<Object[]>> columns, String focus) {
        StringBuilder sb = new StringBuilder();
        sb.append("【行业涨幅排名矩阵】共 ").append(dates.size()).append(" 个交易日（最新在前），每列按当日涨幅降序：\n\n");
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

    // ================================================================
    // 工具方法
    // ================================================================

    private static Map<String, Object> breadth(int up, int down, int flat) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("up", up);
        m.put("down", down);
        m.put("flat", flat);
        return m;
    }

    private static String str(Object v) {
        if (v == null) {
            return null;
        }
        String s = String.valueOf(v).trim();
        return s.isEmpty() ? null : s;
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

    private static double clamp(double v) {
        return Math.max(0, Math.min(1, v));
    }

    private static double round(double v, int digits) {
        double f = Math.pow(10, digits);
        return Math.round(v * f) / f;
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
}
