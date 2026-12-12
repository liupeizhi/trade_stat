package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.AiSetting;
import com.doorway.tradememo.domain.PositionReviewReport;
import com.doorway.tradememo.domain.StockHistoryPosition;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.domain.TradeDetail;
import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.mapper.PositionReviewReportMapper;
import com.doorway.tradememo.mapper.StockInfoMapper;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.mapper.StockHistoryPositionMapper;
import com.doorway.tradememo.mapper.TradeDetailMapper;
import com.doorway.tradememo.vo.HistoryScoreVO;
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
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * 清仓交易 AI 复盘：对「历史清仓」里的每一笔记录做一次客观评价。
 *
 * 数据来源全部是本地已有数据：清仓记录、该期成交明细、持仓期日K、六维评分（含沪深300 基准）。
 * 报告按 code + open_time 持久化，重复打开直接看历史，可手动重新生成。
 */
@Slf4j
@Service
public class PositionReviewService {

    private static final MediaType JSON_TYPE = MediaType.parse("application/json; charset=utf-8");
    /** 交易明细最多注入条数（过长时取首尾） */
    private static final int TRADE_LIMIT = 40;

    @Autowired
    private StockHistoryPositionMapper historyPositionMapper;

    @Autowired
    private TradeDetailMapper tradeDetailMapper;

    @Autowired
    private StockConditionMapper stockConditionMapper;

    @Autowired
    private HistoryScoreService historyScoreService;

    @Autowired
    private PositionReviewReportMapper reviewMapper;

    @Autowired
    private StockInfoMapper stockInfoMapper;

    @Autowired
    private AiSettingService aiSettingService;

    @Autowired
    private AiTaskTracker aiTaskTracker;

    @Value("${ai.timeout-ms:180000}")
    private long aiTimeoutMs;

    private static final String SYSTEM_PROMPT =
            "你是一位有 15 年 A 股实战经验的交易复盘教练。你的任务是对「一笔已经结束的清仓交易」做客观复盘，不是荐股，也不预测后市。\n\n"
                    + "报告结构（Markdown，标题用 ###）：\n"
                    + "### 1. 交易概览\n用 3~5 句话概括这笔交易：买了什么、怎么进、怎么出、结果如何。\n"
                    + "### 2. 入场时机\n结合买入价在当日区间的位置、开仓前后走势、均线状态，评价入场位置与节奏（一次买还是分批）。\n"
                    + "### 3. 出场时机\n结合卖出价在当日区间的位置、清仓前后走势、持仓期最高/最低价，评价出场位置：是否卖在半山腰、是否让利润回吐、是否及时止损。\n"
                    + "### 4. 持仓过程与风险控制\n用最大浮亏、区间振幅、持仓天数说明持有体验；评价是否有加仓/减仓/做T，节奏是否合理。\n"
                    + "### 5. 费用与执行质量\n用佣金/印花税/过户费与平均市值占比，评价交易频率与成本磨损；说明执行上的问题（追高、杀跌、频繁交易等）。\n"
                    + "### 6. 复盘结论与可改进点\n给 3 条具体、可执行的改进点，落到「这类行情下次怎么做」，不要写具体买卖指令。\n\n"
                    + "硬性约束：\n"
                    + "1. 只基于给定数据，结论必须引用具体数字（价格、百分比、天数、金额、费用），数据缺失就写「数据不足」。\n"
                    + "2. 禁止输出买入/卖出/加仓/减仓/止损/止盈/目标价/仓位建议，也不要预测未来股价。\n"
                    + "3. 简体中文，600~1000 字，不要空话套话。";

    /** 读取已保存的复盘（没有返回 null） */
    public PositionReviewReport get(String code, String openTime) {
        return reviewMapper.get(code, openTime);
    }

    /**
     * 流式生成复盘。NDJSON：meta / delta / error / done。
     * 生成成功后自动落库（同一笔清仓覆盖旧报告）。
     */
    public void streamReview(String code, String term, OutputStream out) {
        Long taskId = aiTaskTracker.start("review", code, null, term);
        StringBuilder content = new StringBuilder();
        boolean success = false;
        String reportId = null;
        String failMsg = null;
        Integer promptTokens = null;
        Integer completionTokens = null;
        Integer totalTokens = null;
        try {
            StockHistoryPosition h = historyPositionMapper.getByTerm(code, term);
            if (h == null) {
                failMsg = "未找到这笔清仓记录";
                emit(out, event("error", "message", failMsg));
                return;
            }
            AiSetting cfg = aiSettingService.resolveActive();
            if (cfg.getApiKey() == null || cfg.getApiKey().trim().isEmpty()) {
                failMsg = "AI 未配置";
                emit(out, event("error", "message", "AI 未配置：请在「系统设置 → AI 设置」里填写 API Key"));
                return;
            }

            List<TradeDetail> trades = loadTrades(code, term, h);
            HistoryScoreVO score = null;
            try {
                score = historyScoreService.score(code, term);
            } catch (Exception e) {
                log.warn("[清仓复盘] 评分计算失败 code={} term={} {}", code, term, e.getMessage());
            }
            String name = resolveName(code, score);

            // 收益率口径：最终收益 ÷ 最大持仓市值（评分同口径）。
            // 不用 stock_history_position.profit_rate，它是 (收入−支出)/支出，持仓中途规模变化时会偏。
            Double peakMv = score != null && score.getPeakMarketValue() > 0 ? score.getPeakMarketValue() : null;
            Double profitRate = null;
            if (h.getProfit() != null) {
                if (peakMv != null) {
                    profitRate = h.getProfit().doubleValue() / peakMv;
                } else if (h.getExpend() != null && h.getExpend().doubleValue() > 0) {
                    profitRate = h.getProfit().doubleValue() / h.getExpend().doubleValue();
                }
            }

            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("type", "meta");
            meta.put("code", code);
            meta.put("name", name);
            meta.put("term", term);
            meta.put("profit", h.getProfit());
            meta.put("profitRate", profitRate);
            meta.put("peakMarketValue", peakMv);
            meta.put("holdDays", h.getHoldTime());
            meta.put("tradeCount", trades.size());
            meta.put("totalScore", score == null ? null : score.getTotalScore());
            emit(out, JSON.toJSONString(meta));

            String userPrompt = buildUserPrompt(code, name, h, trades, score, profitRate, peakMv);
            String body = buildRequestBody(userPrompt, cfg.getModel());

            Request request = new Request.Builder()
                    .url(trimSlash(cfg.getBaseUrl()) + "/chat/completions")
                    .addHeader("Authorization", "Bearer " + cfg.getApiKey())
                    .post(RequestBody.create(JSON_TYPE, body))
                    .build();

            Exception lastError = null;
            // 网络层偶发断流（HTTP/2 reset）：只要还没吐出正文就整体重试一次
            for (int attempt = 1; attempt <= 2; attempt++) {
                lastError = null;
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
                } catch (Exception e) {
                    lastError = e;
                    if (content.length() > 0 || isClientAbort(e)) {
                        throw e;
                    }
                    // 断流时线程可能带中断标记，不清掉会导致下一次请求立刻失败
                    Thread.interrupted();
                    log.warn("[清仓复盘] 第 {} 次生成中断，重试 code={} term={} {}", attempt, code, term, e.getMessage());
                }
                if (content.length() > 0) {
                    break;
                }
            }

            if (content.length() == 0) {
                failMsg = lastError == null ? "AI 未返回正文" : "AI 接口中断";
                String hint = lastError == null ? "AI 未返回正文，请重试" : "AI 接口中断，请重试：" + lastError.getMessage();
                emitQuietly(out, event("error", "message", hint));
                return;
            }

            reportId = saveReport(code, term, h, content.toString(), profitRate, peakMv);
            success = true;
            Map<String, Object> done = new LinkedHashMap<>();
            done.put("type", "done");
            done.put("reportId", reportId);
            emit(out, JSON.toJSONString(done));
        } catch (Exception e) {
            Thread.interrupted();
            if (isClientAbort(e)) {
                failMsg = "客户端已断开（请求超时或关闭页面），任务中止";
                log.warn("[清仓复盘] 客户端断开 code={} term={}", code, term);
            } else {
                failMsg = "AI 复盘失败：" + e.getMessage();
                log.error("[清仓复盘] 失败 code={} term={}", code, term, e);
            }
            emitQuietly(out, event("error", "message", failMsg));
        } finally {
            aiTaskTracker.finish(taskId, success, failMsg, reportId, content.length(),
                    promptTokens, completionTokens, totalTokens);
        }
    }

    // ================================================================
    // 提示词
    // ================================================================

    private String buildUserPrompt(String code, String name, StockHistoryPosition h,
                                   List<TradeDetail> trades, HistoryScoreVO score,
                                   Double profitRate, Double peakMv) {
        SimpleDateFormat dt = new SimpleDateFormat("yyyy-MM-dd HH:mm");
        SimpleDateFormat d = new SimpleDateFormat("yyyy-MM-dd");
        StringBuilder sb = new StringBuilder();

        sb.append("【交易基础】\n");
        sb.append("股票：").append(name).append("（").append(code).append("）");
        sb.append("｜持仓期：").append(h.getTerm() == null ? "—" : h.getTerm());
        sb.append("｜开仓：").append(h.getOpenTime() == null ? "—" : dt.format(h.getOpenTime()));
        sb.append("｜清仓：").append(h.getCloseTime() == null ? "—" : dt.format(h.getCloseTime()));
        sb.append("｜持仓天数：").append(h.getHoldTime() == null ? "—" : h.getHoldTime()).append(" 天");
        sb.append("｜成交笔数：").append(trades.size()).append("\n\n");

        double buyAmount = 0;
        double sellAmount = 0;
        long buyVol = 0;
        long sellVol = 0;
        double commission = 0;
        double tax = 0;
        double transFee = 0;
        for (TradeDetail t : trades) {
            double price = num(t.getPrice());
            int vol = t.getVol() == null ? 0 : t.getVol();
            if (Boolean.TRUE.equals(t.getOpt())) {
                buyAmount += price * vol;
                buyVol += vol;
            } else {
                sellAmount += price * vol;
                sellVol += vol;
            }
            commission += num(t.getCommission());
            tax += num(t.getTax());
            transFee += num(t.getTransFee());
        }

        sb.append("【资金与盈亏】\n");
        sb.append(String.format("买入 %d 股，金额 %.2f 元，均价 %.3f；卖出 %d 股，金额 %.2f 元，均价 %.3f。\n",
                buyVol, buyAmount, buyVol > 0 ? buyAmount / buyVol : 0,
                sellVol, sellAmount, sellVol > 0 ? sellAmount / sellVol : 0));
        String basis = peakMv != null
                ? String.format("最终收益 ÷ 最大持仓市值 %.0f 元", peakMv)
                : "最终收益 ÷ 总支出（无持仓市值数据）";
        sb.append(String.format("该笔盈亏 %s 元，收益率 %s%%（%s），总支出 %s，总收入 %s。\n",
                fmt(h.getProfit()), fmt(profitRate == null ? null : profitRate * 100),
                basis, fmt(h.getExpend()), fmt(h.getIncome())));
        sb.append(String.format("费用：佣金 %.2f 元，印花税 %.2f 元，过户费 %.2f 元，合计 %.2f 元。\n",
                commission, tax, transFee, commission + tax + transFee));
        if (score != null) {
            sb.append(String.format("平均持仓市值 %.0f 元，费用占平均市值 %.2f%%。\n",
                    score.getAvgMarketValue(), score.getFeeRatio() * 100));
            sb.append(String.format("评分口径最大浮亏 %.2f%%。\n", score.getMaxDrawdown() * 100));
            if (score.getBenchmarkRate() != null) {
                sb.append(String.format("沪深300 同期 %.2f%%，超额收益 %.2f%%。\n",
                        score.getBenchmarkRate() * 100, score.getExcessReturn() == null ? 0 : score.getExcessReturn() * 100));
            }
            sb.append(String.format("买入价处于当日区间 %.0f%% 位置，卖出价处于当日区间 %.0f%% 位置。\n",
                    score.getBuyPercentile() * 100, score.getSellPercentile() * 100));
        }
        sb.append('\n');

        if (score != null) {
            sb.append("【六维评分】总分 ").append(String.format("%.1f", score.getTotalScore())).append("\n");
            if (!CollectionUtils.isEmpty(score.getDimensionScores())) {
                sb.append(score.getDimensionScores()).append("\n");
            }
            if (score.getScoreDescription() != null) {
                sb.append("评分说明：").append(score.getScoreDescription()).append("\n");
            }
            sb.append('\n');
        }

        // 入场/出场日行情：取持仓期首尾各 5 根
        String openDay = h.getOpenTime() == null ? null : d.format(h.getOpenTime());
        String closeDay = h.getCloseTime() == null ? null : d.format(h.getCloseTime());
        List<StockQuotation> bars = new ArrayList<>();
        List<StockQuotation> ctxBars = new ArrayList<>();
        if (openDay != null && closeDay != null && openDay.compareTo(closeDay) <= 0) {
            try {
                bars = stockConditionMapper.getByStartEndFqt(code, openDay, closeDay, 0);
            } catch (Exception ignore) {
            }
            try {
                // 多取 120 天用于计算开仓/清仓时的均线
                String ctxStart = java.time.LocalDate.parse(openDay).minusDays(120).toString();
                ctxBars = stockConditionMapper.getByStartEndFqt(code, ctxStart, closeDay, 0);
            } catch (Exception ignore) {
            }
            appendMaContext(sb, ctxBars, openDay, closeDay);
        }
        if (!CollectionUtils.isEmpty(bars)) {
            StockQuotation hi = bars.get(0);
            StockQuotation lo = bars.get(0);
            for (StockQuotation q : bars) {
                if (q.getHigh() != null && hi.getHigh() != null && q.getHigh().compareTo(hi.getHigh()) > 0) hi = q;
                if (q.getLow() != null && lo.getLow() != null && q.getLow().compareTo(lo.getLow()) < 0) lo = q;
            }
            sb.append("【持仓期行情统计】\n");
            sb.append("区间最高 ").append(price(hi.getHigh())).append("（").append(hi.getDay()).append("），")
                    .append("区间最低 ").append(price(lo.getLow())).append("（").append(lo.getDay()).append("），")
                    .append("共 ").append(bars.size()).append(" 个交易日。\n");
            if (buyVol > 0) {
                double avgBuy = buyAmount / buyVol;
                double maxHigh = hi.getHigh() == null ? 0 : hi.getHigh().doubleValue();
                double minLow = lo.getLow() == null ? 0 : lo.getLow().doubleValue();
                sb.append(String.format("相对买入均价 %.3f：最大浮盈 %.2f%%，最大浮亏 %.2f%%。\n",
                        avgBuy, (maxHigh / avgBuy - 1) * 100, (minLow / avgBuy - 1) * 100));
            }
            sb.append("首尾行情（开/高/低/收/成交量万手）：\n");
            appendBars(sb, bars, true);
            if (bars.size() > 10) {
                appendBars(sb, bars, false);
            }
            sb.append('\n');
        }

        sb.append("【成交明细】\n");
        if (trades.isEmpty()) {
            sb.append("（无成交明细数据）\n");
        } else {
            int n = trades.size();
            for (int i = 0; i < n; i++) {
                if (n > TRADE_LIMIT && i >= TRADE_LIMIT / 2 && i < n - TRADE_LIMIT / 2) {
                    if (i == TRADE_LIMIT / 2) {
                        sb.append("……（中间 ").append(n - TRADE_LIMIT).append(" 笔略）……\n");
                    }
                    continue;
                }
                TradeDetail t = trades.get(i);
                sb.append(t.getTradeTime() == null ? "—" : dt.format(t.getTradeTime()))
                        .append(Boolean.TRUE.equals(t.getOpt()) ? " 买入 " : " 卖出 ")
                        .append(t.getVol() == null ? 0 : t.getVol()).append(" 股 @ ")
                        .append(price(t.getPrice()))
                        .append("，佣金 ").append(fmt(t.getCommission()))
                        .append("，印花税 ").append(fmt(t.getTax()))
                        .append('\n');
            }
        }
        return sb.toString();
    }

    private static void appendBars(StringBuilder sb, List<StockQuotation> bars, boolean head) {
        int n = bars.size();
        int from = head ? 0 : Math.max(0, n - 5);
        int to = head ? Math.min(5, n) : n;
        for (int i = from; i < to; i++) {
            StockQuotation q = bars.get(i);
            sb.append(q.getDay()).append("：")
                    .append(price(q.getOpen())).append(' ').append(price(q.getHigh())).append(' ')
                    .append(price(q.getLow())).append(' ').append(price(q.getClose())).append(" 量 ")
                    .append(q.getTurnover() == null ? "—" : String.format("%.2f", q.getTurnover().doubleValue() / 1e6))
                    .append(" 万手\n");
        }
    }

    // ================================================================
    // 保存 / 工具
    // ================================================================

    private String saveReport(String code, String term, StockHistoryPosition h, String content,
                              Double profitRate, Double peakMv) {
        String id = UUID.randomUUID().toString().replace("-", "");
        try {
            // 同一笔清仓只保留一份报告：已存在时沿用原 id（upsert 不会改主键）
            if (h.getOpenTime() != null) {
                PositionReviewReport existing = reviewMapper.get(code,
                        new SimpleDateFormat("yyyy-MM-dd HH:mm:ss").format(h.getOpenTime()));
                if (existing != null && existing.getId() != null) {
                    id = existing.getId();
                }
            }
            PositionReviewReport r = new PositionReviewReport();
            r.setId(id);
            r.setCode(code);
            r.setTerm(term);
            r.setOpenTime(h.getOpenTime());
            r.setCloseTime(h.getCloseTime());
            r.setContent(content);
            if (profitRate != null) {
                r.setProfitRate(java.math.BigDecimal.valueOf(profitRate).setScale(6, java.math.RoundingMode.HALF_UP));
            }
            if (peakMv != null) {
                r.setPeakMarketValue(java.math.BigDecimal.valueOf(peakMv).setScale(2, java.math.RoundingMode.HALF_UP));
            }
            reviewMapper.upsert(r);
            return id;
        } catch (Exception e) {
            log.warn("[清仓复盘] 保存失败 code={} term={} {}", code, term, e.getMessage());
            return null;
        }
    }

    private String resolveName(String code, HistoryScoreVO score) {
        if (score != null && score.getName() != null && !score.getName().trim().isEmpty()) {
            return score.getName();
        }
        try {
            StockInfo info = stockInfoMapper.getByCode(code);
            if (info != null && info.getName() != null && !info.getName().trim().isEmpty()) {
                return info.getName().replaceAll("\\s+", "");
            }
        } catch (Exception ignore) {
        }
        return code;
    }

    /** 开仓日/清仓日的 MA5/10/20/60，帮模型判断当时的均线结构 */
    private static void appendMaContext(StringBuilder sb, List<StockQuotation> bars, String openDay, String closeDay) {
        if (CollectionUtils.isEmpty(bars)) {
            return;
        }
        int entryIdx = -1;
        int exitIdx = -1;
        for (int i = 0; i < bars.size(); i++) {
            String day = bars.get(i).getDay();
            if (entryIdx < 0 && day != null && day.compareTo(openDay) >= 0) {
                entryIdx = i;
            }
            if (day != null && day.compareTo(closeDay) <= 0) {
                exitIdx = i;
            }
        }
        if (entryIdx < 0) {
            return;
        }
        sb.append("【开仓/清仓时的均线】\n");
        sb.append("开仓日 ").append(bars.get(entryIdx).getDay()).append("：");
        appendMaLine(sb, bars, entryIdx);
        if (exitIdx >= 0 && exitIdx != entryIdx) {
            sb.append("清仓日 ").append(bars.get(exitIdx).getDay()).append("：");
            appendMaLine(sb, bars, exitIdx);
        }
        sb.append('\n');
    }

    private static void appendMaLine(StringBuilder sb, List<StockQuotation> bars, int idx) {
        int[] periods = {5, 10, 20, 60};
        for (int n : periods) {
            if (idx - n + 1 < 0) {
                sb.append("MA").append(n).append(" — ");
                continue;
            }
            double sum = 0;
            boolean ok = true;
            for (int j = 0; j < n; j++) {
                BigDecimal c = bars.get(idx - j).getClose();
                if (c == null) {
                    ok = false;
                    break;
                }
                sum += c.doubleValue();
            }
            sb.append("MA").append(n).append(' ').append(ok ? String.format("%.2f", sum / n) : "—").append(' ');
        }
        BigDecimal close = bars.get(idx).getClose();
        sb.append("收盘 ").append(price(close)).append('\n');
    }

    private List<TradeDetail> loadTrades(String code, String term, StockHistoryPosition h) {
        List<TradeDetail> list = new ArrayList<>();
        try {
            list = tradeDetailMapper.getByCodeAndTerm(code, term);
        } catch (Exception ignore) {
        }
        if (CollectionUtils.isEmpty(list) && h.getOpenTime() != null && h.getCloseTime() != null) {
            try {
                for (TradeDetail t : tradeDetailMapper.getByCode(code)) {
                    if (t.getTradeTime() != null
                            && !t.getTradeTime().before(h.getOpenTime())
                            && !t.getTradeTime().after(h.getCloseTime())) {
                        list.add(t);
                    }
                }
            } catch (Exception ignore) {
            }
        }
        return list;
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
        body.put("temperature", 0.4);
        body.put("stream", true);
        body.put("stream_options", JSON.parseObject("{\"include_usage\":true}"));
        return body.toJSONString();
    }

    private OkHttpClient client() {
        return new OkHttpClient.Builder()
                .connectTimeout(20, TimeUnit.SECONDS)
                .readTimeout(aiTimeoutMs, TimeUnit.MILLISECONDS)
                .writeTimeout(60, TimeUnit.SECONDS)
                .build();
    }

    private static double num(BigDecimal v) {
        return v == null ? 0 : v.doubleValue();
    }

    private static String price(BigDecimal v) {
        return v == null ? "—" : String.format("%.2f", v.doubleValue());
    }

    private static String fmt(BigDecimal v) {
        return v == null ? "—" : String.format("%.2f", v.doubleValue());
    }

    private static String fmt(Double v) {
        return v == null ? "—" : String.format("%.2f", v);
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

    /** 错误提示用：客户端已断开时不再抛异常，避免把 500 信封写进响应 */
    private static void emitQuietly(OutputStream out, String json) {
        try {
            emit(out, json);
        } catch (Exception ignore) {
            // 客户端已关闭，忽略
        }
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
}
