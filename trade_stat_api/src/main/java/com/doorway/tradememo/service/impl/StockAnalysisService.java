package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.StockAnalysisReport;
import com.doorway.tradememo.domain.StockPosition;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.mapper.StockAnalysisReportMapper;
import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.mapper.StockInfoMapper;
import com.doorway.tradememo.domain.AiSetting;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.quotation.QuotationChainService;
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
import java.text.SimpleDateFormat;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * AI 个股分析：关键价位计算 + 流式四维分析 + 报告持久化。
 *
 * 参考 tick-stock-panel 的 /stock-analysis 功能，按 TradeStat 的数据结构（stock_condition 日K）
 * 重新实现，AI 走 OpenAI 兼容接口（默认 DeepSeek），可在 application.yml 的 ai.* 配置。
 */
@Slf4j
@Service
public class StockAnalysisService {

    private static final MediaType JSON_TYPE = MediaType.parse("application/json; charset=utf-8");
    /** 注入给模型的日 K 根数 */
    private static final int KLINE_WINDOW = 90;

    @Autowired
    private StockConditionMapper stockConditionMapper;

    @Autowired
    private StockAnalysisReportMapper reportMapper;

    @Autowired
    private StockPositionMapper stockPositionMapper;

    @Autowired
    private AiSettingService aiSettingService;

    @Autowired
    private StockFundamentalService stockFundamentalService;

    @Autowired
    private QuotationChainService quotationChainService;

    @Autowired
    private CorporateActionService corporateActionService;

    @Autowired
    private AiTaskTracker aiTaskTracker;

    @Autowired
    private StockInfoMapper stockInfoMapper;

    @Value("${ai.base-url:https://api.deepseek.com/v1}")
    private String aiBaseUrl;

    @Value("${ai.api-key:}")
    private String aiApiKey;

    @Value("${ai.model:deepseek-chat}")
    private String aiModel;

    @Value("${ai.timeout-ms:180000}")
    private int aiTimeoutMs;

    private OkHttpClient client() {
        return new OkHttpClient.Builder()
                .connectTimeout(20, TimeUnit.SECONDS)
                .readTimeout(aiTimeoutMs, TimeUnit.MILLISECONDS)
                .writeTimeout(60, TimeUnit.SECONDS)
                .build();
    }

    // ================================================================
    // 关键价位
    // ================================================================

    /**
     * 计算关键价位与带状指标。
     *
     * 返回：levels（支撑压力/枢轴/斐波那契/整数关口）、close、summary、dates、
     * series（布林带 / ATR 止损止盈）、ma（5/10/20/60）。
     */
    public Map<String, Object> levels(String code, int days) {
        List<StockQuotation> bars = loadBars(code, Math.max(days, 60));
        Map<String, Object> out = new LinkedHashMap<>();
        if (CollectionUtils.isEmpty(bars)) {
            out.put("levels", new LinkedHashMap<>());
            out.put("close", null);
            out.put("summary", "暂无日K数据");
            out.put("dates", new ArrayList<>());
            out.put("series", new LinkedHashMap<>());
            out.put("ma", new LinkedHashMap<>());
            return out;
        }
        int n = bars.size();
        double[] close = new double[n];
        double[] high = new double[n];
        double[] low = new double[n];
        for (int i = 0; i < n; i++) {
            StockQuotation q = bars.get(i);
            close[i] = q.getClose() == null ? 0 : q.getClose().doubleValue();
            high[i] = q.getHigh() == null ? close[i] : q.getHigh().doubleValue();
            low[i] = q.getLow() == null ? close[i] : q.getLow().doubleValue();
        }
        double lastClose = close[n - 1];

        double[] ma20 = sma(close, 20);
        double[] ma60 = sma(close, 60);
        double[] ma120 = sma(close, 120);
        double[] atr = atr(high, low, close, 14);
        double[][] boll = boll(close, 20, 2);

        // ---- 压力支撑（取最近的有效 3 条）----
        List<Map<String, Object>> sr = new ArrayList<>();
        double r20 = max(high, Math.max(0, n - 20));
        double s20 = min(low, Math.max(0, n - 20));
        double r60 = max(high, Math.max(0, n - 60));
        double s60 = min(low, Math.max(0, n - 60));
        sr.add(level(round2(r20), "20日高点", "resistance"));
        sr.add(level(round2(s20), "20日低点", "support"));
        if (Math.abs(r60 - r20) > 0.005) {
            sr.add(level(round2(r60), "60日高点", "resistance"));
        } else if (Math.abs(s60 - s20) > 0.005) {
            sr.add(level(round2(s60), "60日低点", "support"));
        } else {
            sr.add(level(round2(max(high, 0)), "区间高点", "resistance"));
        }

        // ---- 经典枢轴（7 个：P / R1-R3 / S1-S3）----
        double h = high[n - 1];
        double l = low[n - 1];
        double c = close[n - 1];
        double p = (h + l + c) / 3;
        List<Map<String, Object>> pivot = new ArrayList<>();
        pivot.add(level(round2(p), "P 枢轴", "pivot"));
        pivot.add(level(round2(2 * p - l), "R1", "resistance"));
        pivot.add(level(round2(p + (h - l)), "R2", "resistance"));
        pivot.add(level(round2(h + 2 * (p - l)), "R3", "resistance"));
        pivot.add(level(round2(2 * p - h), "S1", "support"));
        pivot.add(level(round2(p - (h - l)), "S2", "support"));
        pivot.add(level(round2(l - 2 * (h - p)), "S3", "support"));

        // ---- 前高前低（近 60 日 4 个高点 + 4 个低点）----
        List<Map<String, Object>> extreme = new ArrayList<>();
        // 前高 = 现价上方最近的 4 个局部高点；前低 = 现价下方最近的 4 个局部低点
        for (double v : nearExtremes(high, 60, 4, lastClose, true)) {
            extreme.add(level(round2(v), "前高", "resistance"));
        }
        for (double v : nearExtremes(low, 60, 4, lastClose, false)) {
            extreme.add(level(round2(v), "前低", "support"));
        }

        // ---- 缺口位（最近 60 日未回补的跳空）----
        List<Map<String, Object>> gap = new ArrayList<>();
        int from = Math.max(1, n - 60);
        for (int i = n - 1; i >= from && gap.size() < 3; i--) {
            if (low[i] > high[i - 1]) {
                double price = (low[i] + high[i - 1]) / 2;
                boolean filled = false;
                for (int j = i + 1; j < n; j++) {
                    if (low[j] <= price) {
                        filled = true;
                        break;
                    }
                }
                if (!filled) {
                    gap.add(level(round2(price), "向上缺口", "support"));
                }
            } else if (high[i] < low[i - 1]) {
                double price = (high[i] + low[i - 1]) / 2;
                boolean filled = false;
                for (int j = i + 1; j < n; j++) {
                    if (high[j] >= price) {
                        filled = true;
                        break;
                    }
                }
                if (!filled) {
                    gap.add(level(round2(price), "向下缺口", "resistance"));
                }
            }
        }

        // ---- 斐波那契（5 档）----
        double hi = max(high, 0);
        double lo = min(low, 0);
        List<Map<String, Object>> fib = new ArrayList<>();
        int[] ratios = {236, 382, 500, 618, 786};
        for (int r : ratios) {
            double ratio = r / 1000.0;
            fib.add(level(round2(hi - (hi - lo) * ratio), "Fib " + String.format("%.3f", ratio), "fib"));
        }

        // ---- 整数关口（3 个：上方两个 + 下方一个）----
        List<Map<String, Object>> round = new ArrayList<>();
        double step = lastClose >= 100 ? 5 : lastClose >= 20 ? 1 : 0.5;
        double up1 = Math.ceil(lastClose / step) * step;
        if (up1 <= lastClose) {
            up1 += step;
        }
        round.add(level(round2(up1), "整数关口", "resistance"));
        round.add(level(round2(up1 + step), "整数关口", "resistance"));
        round.add(level(round2(up1 - step), "整数关口", "support"));

        Map<String, Object> levels = new LinkedHashMap<>();
        levels.put("sr", sr);
        levels.put("pivot", pivot);
        levels.put("extreme", extreme);
        levels.put("gap", gap);
        levels.put("fib", fib);
        levels.put("round", round);

        // ---- 带状指标序列 ----
        List<String> dates = new ArrayList<>();
        List<Map<String, Object>> barsOut = new ArrayList<>();
        for (StockQuotation q : bars) {
            dates.add(q.getDay());
            Map<String, Object> b = new LinkedHashMap<>();
            b.put("date", q.getDay());
            b.put("open", num(q.getOpen()));
            b.put("high", num(q.getHigh()));
            b.put("low", num(q.getLow()));
            b.put("close", num(q.getClose()));
            b.put("lastClose", num(q.getLastClose()));
            b.put("volume", num(q.getTurnover()));
            b.put("amount", num(q.getTurnoverValue()));
            b.put("turnoverRate", num(q.getTurnoverRate()));
            barsOut.add(b);
        }

        Map<String, Object> series = new LinkedHashMap<>();
        Map<String, Object> bollSeries = new LinkedHashMap<>();
        bollSeries.put("upper", toList(boll[0]));
        bollSeries.put("mid", toList(boll[2]));
        bollSeries.put("lower", toList(boll[1]));
        series.put("boll", bollSeries);
        series.put("keltner_s", channel(ma20, atr, 2.0));
        series.put("keltner_m", channel(ma60, atr, 2.5));
        series.put("keltner_l", channel(ma120, atr, 3.0));
        Map<String, Object> atrSeries = new LinkedHashMap<>();
        atrSeries.put("upper1", plus(close, atr, 1));
        atrSeries.put("lower1", plus(close, atr, -1));
        atrSeries.put("upper2", plus(close, atr, 2));
        atrSeries.put("lower2", plus(close, atr, -2));
        series.put("atr", atrSeries);

        Map<String, Object> ma = new LinkedHashMap<>();
        ma.put("ma5", toList(sma(close, 5)));
        ma.put("ma10", toList(sma(close, 10)));
        ma.put("ma20", toList(ma20));
        ma.put("ma60", toList(ma60));

        out.put("levels", levels);
        out.put("close", round2(lastClose));
        out.put("summary", summarize(levels, lastClose));
        out.put("dates", dates);
        out.put("bars", barsOut);
        out.put("series", series);
        out.put("ma", ma);
        return out;
    }

    /** 通道序列：MA ± n × ATR */
    private static Map<String, Object> channel(double[] ma, double[] atr, double n) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("upper", plus(ma, atr, n));
        m.put("lower", plus(ma, atr, -n));
        return m;
    }

    /**
     * 取区间内相对现价最近的局部极值：
     * above=true 取现价上方的局部高点（升序，最近的压力在前）；
     * above=false 取现价下方的局部低点（降序，最近的支撑在前）。
     */
    private static List<Double> nearExtremes(double[] v, int window, int count, double pivot, boolean above) {
        int from = Math.max(1, v.length - window);
        List<Double> vals = new ArrayList<>();
        for (int i = from; i < v.length - 1; i++) {
            if (above) {
                boolean localMax = v[i] >= v[i - 1] && v[i] >= v[i + 1];
                if (localMax && v[i] > pivot) {
                    vals.add(v[i]);
                }
            } else {
                boolean localMin = v[i] <= v[i - 1] && v[i] <= v[i + 1];
                if (localMin && v[i] < pivot) {
                    vals.add(v[i]);
                }
            }
        }
        vals.sort(above ? Comparator.naturalOrder() : Comparator.reverseOrder());
        List<Double> out = new ArrayList<>();
        for (Double d : vals) {
            boolean dup = false;
            for (Double o : out) {
                if (Math.abs(o - d) < 0.005) {
                    dup = true;
                    break;
                }
            }
            if (!dup) {
                out.add(d);
            }
            if (out.size() >= count) {
                break;
            }
        }
        return out;
    }

    // ================================================================
    // AI 流式分析
    // ================================================================

    /** NDJSON 事件流：meta / delta / error / done */
    public void streamAnalyze(String code, String focus, OutputStream out) {
        String name = resolveStockName(code);
        Long taskId = aiTaskTracker.start("stock", code, name, null);
        StringBuilder content = new StringBuilder();
        boolean success = false;
        String reportId = null;
        String failMsg = null;
        Integer promptTokens = null;
        Integer completionTokens = null;
        Integer totalTokens = null;
        try {
            corporateActionService.checkDaily(code);
            List<StockQuotation> bars = loadBars(code, KLINE_WINDOW);
            if (CollectionUtils.isEmpty(bars)) {
                failMsg = "该股票暂无日K数据";
                emit(out, event("error", "message", failMsg));
                return;
            }
            AiSetting cfg = aiSettingService.resolveActive();
            String baseUrl = cfg.getBaseUrl();
            String apiKey = cfg.getApiKey();
            String model = cfg.getModel();
            if (apiKey == null || apiKey.trim().isEmpty()) {
                failMsg = "AI 未配置";
                emit(out, event("error", "message", "AI 未配置：请在「系统设置 → AI 设置」里填写 API Key，或设置环境变量 AI_API_KEY"));
                return;
            }

            Map<String, Object> levelInfo = levels(code, KLINE_WINDOW);
            // 外部数据先抓一次（后面拼提示词直接命中缓存），并把条数回传给前端展示
            Map<String, Object> snapshot = stockFundamentalService.snapshot(code);
            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("type", "meta");
            meta.put("code", code);
            meta.put("name", name);
            meta.put("close", levelInfo.get("close"));
            meta.put("summary", levelInfo.get("summary"));
            meta.put("levels", levelInfo.get("levels"));
            meta.put("sources", sourceCounts(snapshot));
            emit(out, JSON.toJSONString(meta));

            String userPrompt = buildUserPrompt(code, bars, levelInfo, focus);
            String body = buildRequestBody(userPrompt, model);

            Request request = new Request.Builder()
                    .url(trimSlash(baseUrl) + "/chat/completions")
                    .addHeader("Authorization", "Bearer " + apiKey)
                    .post(RequestBody.create(JSON_TYPE, body))
                    .build();

            boolean gotContent = false;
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
                    // 最后一个 chunk 带 usage（需要在 choices 为空的分支之前读取）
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
                    JSONObject choice = choices.getJSONObject(0);
                    JSONObject delta = choice == null ? null : choice.getJSONObject("delta");
                    if (delta == null) {
                        continue;
                    }
                    String piece = delta.getString("content");
                    if (piece != null && !piece.isEmpty()) {
                        gotContent = true;
                        content.append(piece);
                        Map<String, Object> ev = new LinkedHashMap<>();
                        ev.put("type", "delta");
                        ev.put("content", piece);
                        emit(out, JSON.toJSONString(ev));
                    }
                }
            }

            if (!gotContent) {
                failMsg = "AI 未返回正文";
                emit(out, event("error", "message", "AI 未返回正文，请重试"));
                return;
            }

            // 报告由后端保存，前端只需刷新列表；这样任务记录能关联到报告 id
            try {
                StockAnalysisReport report = new StockAnalysisReport();
                report.setCode(code);
                report.setName(name);
                report.setFocus(focus);
                report.setContent(content.toString());
                report.setSummary((String) levelInfo.get("summary"));
                Object close = levelInfo.get("close");
                if (close instanceof Number) {
                    report.setClosePrice(BigDecimal.valueOf(((Number) close).doubleValue()));
                }
                report.setLevelsJson(JSON.toJSONString(levelInfo.get("levels")));
                reportId = saveReport(report).getId();
            } catch (Exception e) {
                log.warn("[AI分析] 报告保存失败 code={} {}", code, e.getMessage());
            }

            success = true;
            Map<String, Object> done = new LinkedHashMap<>();
            done.put("type", "done");
            done.put("reportId", reportId);
            emit(out, JSON.toJSONString(done));
        } catch (Exception e) {
            Thread.interrupted();
            if (isClientAbort(e)) {
                failMsg = "客户端已断开（请求超时或关闭页面），任务中止";
                log.warn("[AI分析] 客户端断开 code={}", code);
            } else {
                failMsg = "AI 分析失败：" + e.getMessage();
                log.error("[AI分析] 失败 code={}", code, e);
            }
            emitQuietly(out, event("error", "message", failMsg));
        } finally {
            aiTaskTracker.finish(taskId, success, failMsg, reportId, content.length(),
                    promptTokens, completionTokens, totalTokens);
        }
    }

    private String resolveStockName(String code) {
        try {
            StockInfo info = stockInfoMapper.getByCode(code);
            if (info != null && info.getName() != null) {
                return info.getName().replaceAll("\\s+", "");
            }
        } catch (Exception ignore) {
        }
        return null;
    }


    /** 客户端断开/网关超时导致的写流失败：不是模型或业务错误，记录时区分开 */
    private static boolean isClientAbort(Throwable e) {
        Throwable t = e;
        while (t != null) {
            String name = t.getClass().getName();
            if (name.contains("CloseNowException") || name.contains("ClientAbort")
                    || name.contains("AsyncRequestTimeout") || name.contains("BrokenPipe")) {
                return true;
            }
            t = t.getCause();
        }
        return false;
    }

    /** 错误提示写流失败时不抛 500 */
    private static void emitQuietly(OutputStream out, String json) {
        try {
            emit(out, json);
        } catch (Exception ignore) {
        }
    }

    /** 前端展示「AI 拿到哪些数据」的条数摘要 */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> sourceCounts(Map<String, Object> snapshot) {
        Map<String, Object> out = new LinkedHashMap<>();
        Map<String, Object> profile = snapshot == null ? null : (Map<String, Object>) snapshot.get("profile");
        out.put("profile", profile != null && !profile.isEmpty());
        out.put("financials", size(snapshot, "financials"));
        out.put("announcements", size(snapshot, "announcements"));
        out.put("news", size(snapshot, "news"));
        out.put("shareholders", size(snapshot, "shareholders"));
        return out;
    }

    @SuppressWarnings("unchecked")
    private static int size(Map<String, Object> snapshot, String key) {
        Object v = snapshot == null ? null : snapshot.get(key);
        return v instanceof List ? ((List<Object>) v).size() : 0;
    }

    private String buildRequestBody(String userPrompt, String model) {
        JSONArray messages = new JSONArray();
        JSONObject sys = new JSONObject();
        sys.put("role", "system");
        sys.put("content", SYSTEM_PROMPT);
        messages.add(sys);
        JSONObject user = new JSONObject();
        user.put("role", "user");
        user.put("content", userPrompt);
        messages.add(user);

        JSONObject body = new JSONObject();
        body.put("model", model);
        body.put("messages", messages);
        body.put("temperature", 0.5);
        body.put("stream", true);
        body.put("stream_options", JSON.parseObject("{\"include_usage\":true}"));
        return body.toJSONString();
    }

    private static final String SYSTEM_PROMPT =
            "你是一位拥有 15 年 A 股一线研究经验的技术分析分析师，擅长从 K 线、量价、关键价位与基本面交叉验证中客观解读个股的技术状态。\n"
                    + "你的任务是：基于提供的个股数据，产出一份客观、中立、不包含任何买卖或操作建议的技术分析报告。\n\n"
                    + "报告结构（Markdown，标题用 ###）：\n"
                    + "### 1. 技术面\n结合趋势、均线排列、量价配合、关键支撑压力位，说明当前技术状态。\n"
                    + "### 2. 基本面\n基于提供的行业、概念板块、市值与估值（PE/PB/ROE）数据说明公司所处行业与估值状态；数据缺失时明确说明，不得编造。\n"
                    + "### 3. 财务面\n基于提供的最近 4 个报告期财务指标（营收及同比、归母净利及同比、毛利率、净利率、ROE、资产负债率、EPS、每股经营现金流）分析盈利质量与成长性，引用时标明报告期；没有财务数据就写「暂无财务数据」。\n"
                    + "### 4. 消息面\n基于提供的近期公告与新闻标题客观归纳事件与舆情方向；只能引用给定条目，不得补充未提供的事件，也不评价利好利空的幅度。\n"
                    + "### 5. 股东人数（筹码结构）\n基于提供的近 10 期股东户数、环比变化、户均持股与户均持股市值，判断筹码是趋于集中还是分散，说明变化幅度与同期股价表现；引用具体期数、户数与环比百分比，没有数据就写「暂无股东人数数据」。\n"
                    + "### 6. 风险提示\n列出 3~5 条客观风险点（技术破位、量能萎缩、涨幅过大、股东户数快速增加等）。\n\n"
                    + "硬性约束：\n"
                    + "1. 禁止输出买入/卖出/加仓/减仓/止损/止盈/目标价/仓位建议等交易指令；只描述客观状态与风险。\n"
                    + "2. 每个结论尽量引用具体数字（价格、跌幅、均线值、量比等）。\n"
                    + "3. 数据不足时直接说明「数据不足」，严禁编造；公告与新闻只能引用提供的内容。\n"
                    + "4. 全文使用简体中文，控制在 1800~2600 字，每节 250~400 字（风险提示 3~5 条）。";

    private String buildUserPrompt(String code, List<StockQuotation> bars,
                                   Map<String, Object> levelInfo, String focus) {
        StringBuilder sb = new StringBuilder();
        sb.append("股票代码：").append(code).append('\n');
        sb.append("关键价位概览：").append(levelInfo.get("summary")).append("\n\n");
        // 外部数据：基本面 / 财务 / 公告 / 新闻（抓不到就为空，AI 需明确说明数据不足）
        String extra = stockFundamentalService.promptBlock(code);
        if (extra != null && !extra.isEmpty()) {
            sb.append(extra);
        }
        String corporate = corporateActionService.promptBlock(code, 90);
        if (corporate != null && !corporate.isEmpty()) {
            sb.append(corporate);
        }
        sb.append("以下是最近 ").append(bars.size()).append(" 个交易日的日K数据（JSON，升序，含均线与指标）：\n```json\n");
        sb.append(JSON.toJSONString(buildKlinePayload(bars)));
        sb.append("\n```\n\n");

        // 当前持仓（TradeStat 自有数据）作为上下文
        try {
            StockPosition pos = stockPositionMapper.getByCode(code);
            if (pos != null && pos.getVol() != null && pos.getVol() > 0 && pos.getCost() != null) {
                double cost = pos.getCost().doubleValue();
                double price = bars.get(bars.size() - 1).getClose().doubleValue();
                sb.append("当前持仓：").append(pos.getVol()).append(" 股，持仓成本 ")
                        .append(String.format("%.3f", cost)).append(" 元，现价 ")
                        .append(String.format("%.2f", price)).append(" 元，浮动盈亏 ")
                        .append(String.format("%+.2f", (price / cost - 1) * 100)).append("%（成本为当期保本价口径）。\n\n");
            }
        } catch (Exception ignore) {
            // 持仓读取失败不影响分析
        }

        if (focus != null && !focus.trim().isEmpty()) {
            sb.append("用户特别关注：").append(focus.trim()).append("\n");
            sb.append("请在报告最前面用「### 0. 关注重点回应」直接回应这个问题（2~4 条带数据的结论），再按既定结构继续。\n");
        }
        return sb.toString();
    }

    /** 精简后的日K + 指标（控制上下文体积） */
    private List<Map<String, Object>> buildKlinePayload(List<StockQuotation> bars) {
        int n = bars.size();
        double[] close = new double[n];
        double[] high = new double[n];
        double[] low = new double[n];
        for (int i = 0; i < n; i++) {
            close[i] = bars.get(i).getClose() == null ? 0 : bars.get(i).getClose().doubleValue();
            high[i] = bars.get(i).getHigh() == null ? close[i] : bars.get(i).getHigh().doubleValue();
            low[i] = bars.get(i).getLow() == null ? close[i] : bars.get(i).getLow().doubleValue();
        }
        double[] ma5 = sma(close, 5);
        double[] ma10 = sma(close, 10);
        double[] ma20 = sma(close, 20);
        double[] ma60 = sma(close, 60);
        double[] rsi = rsi(close, 14);
        double[][] boll = boll(close, 20, 2);
        double[][] macd = macd(close);

        List<Map<String, Object>> rows = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            StockQuotation q = bars.get(i);
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("date", q.getDay());
            r.put("open", num(q.getOpen()));
            r.put("high", num(q.getHigh()));
            r.put("low", num(q.getLow()));
            r.put("close", round2(close[i]));
            r.put("volume", num(q.getTurnover()));
            r.put("ma5", round2(ma5[i]));
            r.put("ma10", round2(ma10[i]));
            r.put("ma20", round2(ma20[i]));
            r.put("ma60", round2(ma60[i]));
            r.put("rsi14", round2(rsi[i]));
            r.put("macd_dif", round2(macd[0][i]));
            r.put("macd_dea", round2(macd[1][i]));
            r.put("macd_hist", round2(macd[2][i]));
            r.put("boll_upper", round2(boll[0][i]));
            r.put("boll_lower", round2(boll[1][i]));
            rows.add(r);
        }
        return rows;
    }

    // ================================================================
    // 报告 CRUD
    // ================================================================

    public List<StockAnalysisReport> listReports(int limit) {
        return reportMapper.list(limit <= 0 ? 100 : limit);
    }

    public StockAnalysisReport saveReport(StockAnalysisReport report) {
        if (report.getId() == null || report.getId().isEmpty()) {
            report.setId(UUID.randomUUID().toString().replace("-", ""));
        }
        reportMapper.insert(report);
        report.setCreatedTime(new Date());
        return report;
    }

    public boolean deleteReport(String id) {
        return reportMapper.delete(id) > 0;
    }

    // ================================================================
    // 工具
    // ================================================================

    private List<StockQuotation> loadBars(String code, int days) {
        String end = LocalDate.now().toString();
        String start = LocalDate.now().minusDays(days * 2L + 30).toString();
        List<StockQuotation> bars = pickLocalBars(code, start, end);

        // 本地缓存没有（新上市 / 从未取过）或只有零星几根 → 即时按降级链拉取并落库，
        // 避免 AI 分析页对新股票显示「暂无日K数据」。
        if (bars.isEmpty() || bars.size() < 20) {
            try {
                List<StockQuotation> remote = quotationChainService.getKline(code, start, end, 0);
                if (!CollectionUtils.isEmpty(remote)) {
                    List<StockQuotation> merged = pickLocalBars(code, start, end);
                    bars = merged.size() >= remote.size() ? merged : remote;
                }
            } catch (Exception e) {
                log.warn("[AI分析] 即时拉取日K失败 code={} {}", code, e.getMessage());
            }
        }

        if (CollectionUtils.isEmpty(bars)) {
            return bars;
        }
        if (bars.size() > days) {
            return new ArrayList<>(bars.subList(bars.size() - days, bars.size()));
        }
        return bars;
    }

    /**
     * 本地日K：统一用不复权（fqt=0）。
     *
     * 不再在 fqt=0 / fqt=1 之间挑「行数更多」的那个——前复权是随分红送转整体变化的数据，
     * 缓存里新旧因子混在一起会让均线/指标失真；不复权价格是历史事实，缓存天然稳定。
     */
    private List<StockQuotation> pickLocalBars(String code, String start, String end) {
        return stockConditionMapper.getByStartEndFqt(code, start, end, 0);
    }

    private static Map<String, Object> level(double price, String label, String type) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("price", price);
        m.put("label", label);
        m.put("type", type);
        return m;
    }

    private static String summarize(Map<String, Object> levels, double close) {
        List<Map<String, Object>> sr = (List<Map<String, Object>>) levels.get("sr");
        if (sr == null || sr.isEmpty()) {
            return "当前价 " + String.format("%.2f", close);
        }
        double maxRes = Double.MAX_VALUE;
        double minSup = 0;
        for (Map<String, Object> m : sr) {
            double p = ((Number) m.get("price")).doubleValue();
            String type = String.valueOf(m.get("type"));
            if ("resistance".equals(type) && p >= close && p < maxRes) {
                maxRes = p;
            }
            if ("support".equals(type) && p <= close && p > minSup) {
                minSup = p;
            }
        }
        StringBuilder sb = new StringBuilder("当前价 ").append(String.format("%.2f", close));
        if (minSup > 0) {
            sb.append("，下方支撑 ").append(String.format("%.2f", minSup));
        }
        if (maxRes < Double.MAX_VALUE) {
            sb.append("，上方压力 ").append(String.format("%.2f", maxRes));
        }
        return sb.toString();
    }

    private static double[] sma(double[] v, int n) {
        double[] out = new double[v.length];
        double sum = 0;
        for (int i = 0; i < v.length; i++) {
            sum += v[i];
            if (i >= n) {
                sum -= v[i - n];
            }
            out[i] = i >= n - 1 ? sum / n : v[i];
        }
        return out;
    }

    private static double[] ema(double[] v, int n) {
        double[] out = new double[v.length];
        double k = 2.0 / (n + 1);
        out[0] = v[0];
        for (int i = 1; i < v.length; i++) {
            out[i] = v[i] * k + out[i - 1] * (1 - k);
        }
        return out;
    }

    private static double[] rsi(double[] close, int n) {
        double[] out = new double[close.length];
        double gain = 0;
        double loss = 0;
        for (int i = 1; i < close.length; i++) {
            double diff = close[i] - close[i - 1];
            if (diff >= 0) {
                gain += diff;
            } else {
                loss -= diff;
            }
            if (i > n) {
                double old = close[i - n] - close[i - n - 1];
                if (old >= 0) {
                    gain -= old;
                } else {
                    loss += old;
                }
            }
            double rs = loss == 0 ? 100 : gain / loss;
            out[i] = loss == 0 ? 100 : 100 - 100 / (1 + rs);
        }
        out[0] = 50;
        return out;
    }

    private static double[][] macd(double[] close) {
        double[] ema12 = ema(close, 12);
        double[] ema26 = ema(close, 26);
        double[] dif = new double[close.length];
        for (int i = 0; i < close.length; i++) {
            dif[i] = ema12[i] - ema26[i];
        }
        double[] dea = ema(dif, 9);
        double[] hist = new double[close.length];
        for (int i = 0; i < close.length; i++) {
            hist[i] = (dif[i] - dea[i]) * 2;
        }
        return new double[][]{dif, dea, hist};
    }

    private static double[] atr(double[] high, double[] low, double[] close, int n) {
        double[] tr = new double[close.length];
        for (int i = 0; i < close.length; i++) {
            if (i == 0) {
                tr[i] = high[i] - low[i];
            } else {
                tr[i] = Math.max(high[i] - low[i],
                        Math.max(Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1])));
            }
        }
        return sma(tr, n);
    }

    private static double[][] boll(double[] close, int n, double k) {
        double[] mid = sma(close, n);
        double[] upper = new double[close.length];
        double[] lower = new double[close.length];
        for (int i = 0; i < close.length; i++) {
            int from = Math.max(0, i - n + 1);
            double mean = mid[i];
            double var = 0;
            for (int j = from; j <= i; j++) {
                var += (close[j] - mean) * (close[j] - mean);
            }
            double sd = Math.sqrt(var / Math.max(1, i - from + 1));
            upper[i] = mean + k * sd;
            lower[i] = mean - k * sd;
        }
        return new double[][]{upper, lower, mid};
    }

    private static double max(double[] v, int from) {
        double m = v[Math.min(from, v.length - 1)];
        for (int i = Math.min(from, v.length - 1); i < v.length; i++) {
            m = Math.max(m, v[i]);
        }
        return m;
    }

    private static double min(double[] v, int from) {
        double m = v[Math.min(from, v.length - 1)];
        for (int i = Math.min(from, v.length - 1); i < v.length; i++) {
            m = Math.min(m, v[i]);
        }
        return m;
    }

    private static List<Double> toList(double[] v) {
        List<Double> out = new ArrayList<>(v.length);
        for (double d : v) {
            out.add(round2(d));
        }
        return out;
    }

    private static List<Double> plus(double[] close, double[] delta, double factor) {
        List<Double> out = new ArrayList<>(close.length);
        for (int i = 0; i < close.length; i++) {
            out.add(round2(close[i] + delta[i] * factor));
        }
        return out;
    }

    private static double round2(double v) {
        return Math.round(v * 100) / 100.0;
    }

    private static Double num(BigDecimal v) {
        return v == null ? null : v.doubleValue();
    }

    private static String trimSlash(String s) {
        return s.endsWith("/") ? s.substring(0, s.length() - 1) : s;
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

    private static String shortText(String s) {
        if (s == null) {
            return "";
        }
        return s.length() > 300 ? s.substring(0, 300) + "..." : s;
    }
}
