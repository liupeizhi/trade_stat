package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.StockAnalysisReport;
import com.doorway.tradememo.domain.StockPosition;
import com.doorway.tradememo.domain.TradeDetail;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.mapper.StockAnalysisReportMapper;
import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.mapper.StockInfoMapper;
import com.doorway.tradememo.domain.AiSetting;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.mapper.TradeDetailMapper;
import com.doorway.tradememo.mapper.StockHistoryPositionMapper;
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
import java.time.LocalTime;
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
    /** 排雷统计窗口（约半年交易日） */
    private static final int RISK_WINDOW = 125;
    /** 公告/新闻里的重大资本运作（重组/收购/并购等）关键词 */
    private static final String[] MAJOR_EVENT_KEYWORDS = {
            "重大资产重组", "资产重组", "重组", "收购", "并购", "兼并", "吸收合并", "换股合并",
            "资产注入", "借壳", "要约收购", "控制权变更", "权益变动", "重大资产购买", "重大资产出售"
    };

    /** 公告/新闻标题里的利空关键词 */
    private static final String[] NEGATIVE_KEYWORDS = {
            "减持", "质押", "立案", "调查", "处罚", "罚款", "警示", "监管", "问询", "违规",
            "诉讼", "仲裁", "冻结", "被执行", "逾期", "债务", "退市", "风险提示", "预亏",
            "亏损", "下滑", "下降", "减少", "终止", "失败", "解禁", "商誉减值", "辞职",
            "离任", "诉讼", "担保", "*ST", "ST"
    };

    @Autowired
    private StockConditionMapper stockConditionMapper;

    @Autowired
    private StockAnalysisReportMapper reportMapper;

    @Autowired
    private StockPositionMapper stockPositionMapper;

    @Autowired
    private TradeDetailMapper tradeDetailMapper;

    @Autowired
    private StockHistoryPositionMapper stockHistoryPositionMapper;

    @Autowired
    private AiSettingService aiSettingService;

    @Autowired
    private StockFundamentalService stockFundamentalService;

    @Autowired
    private StockSentimentService stockSentimentService;

    @Autowired
    private IndustryChainService industryChainService;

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

    /** 日 K 尾部强制刷新的节流表（code → 上次刷新时间） */
    private final Map<String, Long> tailRefreshAt = new java.util.concurrent.ConcurrentHashMap<>();
    private static final long TAIL_REFRESH_TTL_MS = 5 * 60_000L;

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
        ma.put("ma30", toList(sma(close, 30)));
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

    // ================================================================
    // 排雷量化数据
    // ================================================================

    /** 排雷量化数据：半年波动 / 市值微盘 / 破位 / 换手 / 公告新闻利空命中 */
    public Map<String, Object> risk(String code) {
        List<StockQuotation> bars = loadBars(code, RISK_WINDOW);
        Map<String, Object> snapshot = null;
        try {
            snapshot = stockFundamentalService.snapshot(code);
        } catch (Exception e) {
            log.warn("[AI分析] 排雷数据抓取外部资料失败 code={} {}", code, e.getMessage());
        }
        return buildRisk(code, bars, snapshot);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> buildRisk(String code, List<StockQuotation> bars, Map<String, Object> snapshot) {
        Map<String, Object> out = new LinkedHashMap<>();
        int n = bars == null ? 0 : bars.size();
        out.put("windowDays", n);
        if (n == 0) {
            return out;
        }
        Map<String, Object> profile = snapshot == null ? null : (Map<String, Object>) snapshot.get("profile");
        String name = resolveStockName(code);
        if ((name == null || name.isEmpty()) && profile != null) {
            name = str(profile.get("name"));
        }

        out.put("startDate", bars.get(0).getDay());
        out.put("endDate", bars.get(n - 1).getDay());

        double[] close = new double[n];
        double[] open = new double[n];
        double[] high = new double[n];
        double[] low = new double[n];
        double[] pct = new double[n];
        double[] turnover = new double[n];
        boolean[] turnoverOk = new boolean[n];
        for (int i = 0; i < n; i++) {
            StockQuotation q = bars.get(i);
            close[i] = q.getClose() == null ? 0 : q.getClose().doubleValue();
            open[i] = q.getOpen() == null || q.getOpen().doubleValue() <= 0 ? close[i] : q.getOpen().doubleValue();
            high[i] = q.getHigh() == null ? close[i] : q.getHigh().doubleValue();
            low[i] = q.getLow() == null ? close[i] : q.getLow().doubleValue();
            double p = 0;
            if (q.getOffsetRate() != null) {
                p = q.getOffsetRate().doubleValue();
            } else if (q.getLastClose() != null && q.getLastClose().doubleValue() > 0) {
                p = (close[i] / q.getLastClose().doubleValue() - 1) * 100;
            } else if (i > 0 && close[i - 1] > 0) {
                p = (close[i] / close[i - 1] - 1) * 100;
            }
            pct[i] = p;
            if (q.getTurnoverRate() != null && q.getTurnoverRate().doubleValue() > 0) {
                turnover[i] = q.getTurnoverRate().doubleValue();
                turnoverOk[i] = true;
            }
        }
        double last = close[n - 1];

        // 涨跌停阈值（用于粗略统计涨停/跌停天数）
        boolean st = name != null && name.toUpperCase().contains("ST");
        double limit = st ? 4.8
                : (code.startsWith("300") || code.startsWith("301") || code.startsWith("688") || code.startsWith("689")) ? 19.5
                : (code.startsWith("4") || code.startsWith("8") || code.startsWith("92")) ? 29.5 : 9.5;

        int bigUp = 0;
        int bigDown = 0;
        int limitUpDays = 0;
        int limitDownDays = 0;
        int maxConsecutiveLimit = 0;
        int curConsecutive = 0;
        double maxUp = 0;
        double maxDown = 0;
        double amplitudeSum = 0;
        int amplitudeCnt = 0;
        int highOpenDays = 0;
        int lowOpenDays = 0;
        int flatOpenDays = 0;
        int highOpenHighClose = 0;
        int highOpenLowClose = 0;
        int lowOpenHighClose = 0;
        int lowOpenLowClose = 0;
        for (int i = 0; i < n; i++) {
            double p = pct[i];
            double prevCloseForAmp = 0;
            if (bars.get(i).getLastClose() != null && bars.get(i).getLastClose().doubleValue() > 0) {
                prevCloseForAmp = bars.get(i).getLastClose().doubleValue();
            } else if (i > 0 && close[i - 1] > 0) {
                prevCloseForAmp = close[i - 1];
            } else if (close[i] > 0) {
                prevCloseForAmp = close[i];
            }
            if (prevCloseForAmp > 0 && high[i] >= low[i]) {
                amplitudeSum += (high[i] - low[i]) / prevCloseForAmp * 100;
                amplitudeCnt++;
            }
            // 高开/低开次数 + 高开低走/低开低走/低开高走/高开高走次数
            if (prevCloseForAmp > 0 && open[i] > 0) {
                boolean highOpen = open[i] > prevCloseForAmp + 1e-6;
                boolean lowOpen = open[i] < prevCloseForAmp - 1e-6;
                boolean highWalk = close[i] >= open[i];
                if (highOpen) {
                    highOpenDays++;
                    if (highWalk) {
                        highOpenHighClose++;
                    } else {
                        highOpenLowClose++;
                    }
                } else if (lowOpen) {
                    lowOpenDays++;
                    if (highWalk) {
                        lowOpenHighClose++;
                    } else {
                        lowOpenLowClose++;
                    }
                } else {
                    flatOpenDays++;
                }
            }
            if (p > 5) {
                bigUp++;
            }
            if (p < -5) {
                bigDown++;
            }
            if (p > maxUp) {
                maxUp = p;
            }
            if (p < maxDown) {
                maxDown = p;
            }
            if (p >= limit) {
                limitUpDays++;
                curConsecutive++;
                if (curConsecutive > maxConsecutiveLimit) {
                    maxConsecutiveLimit = curConsecutive;
                }
            } else {
                curConsecutive = 0;
            }
            if (p <= -limit) {
                limitDownDays++;
            }
        }
        out.put("bigMoveThreshold", 5);
        out.put("bigMoveDays", bigUp + bigDown);
        out.put("bigUpDays", bigUp);
        out.put("bigDownDays", bigDown);
        out.put("maxUpPct", round2(maxUp));
        out.put("maxDownPct", round2(maxDown));
        out.put("avgAmplitude", amplitudeCnt > 0 ? round2(amplitudeSum / amplitudeCnt) : null);
        out.put("highOpenDays", highOpenDays);
        out.put("lowOpenDays", lowOpenDays);
        out.put("flatOpenDays", flatOpenDays);
        out.put("highOpenHighCloseDays", highOpenHighClose);
        out.put("highOpenLowCloseDays", highOpenLowClose);
        out.put("lowOpenHighCloseDays", lowOpenHighClose);
        out.put("lowOpenLowCloseDays", lowOpenLowClose);
        out.put("limitUpDays", limitUpDays);
        out.put("limitDownDays", limitDownDays);
        out.put("maxConsecutiveLimitUp", maxConsecutiveLimit);

        // 半年涨跌 / 回撤
        out.put("close", round2(last));
        if (n > 1 && close[0] > 0) {
            out.put("halfYearChangePct", round2((last / close[0] - 1) * 100));
        }
        double hi = max(high, 0);
        double lo = min(low, 0);
        out.put("halfYearHigh", round2(hi));
        out.put("halfYearLow", round2(lo));
        out.put("drawdownFromHighPct", hi > 0 ? round2((last / hi - 1) * 100) : null);
        out.put("reboundFromLowPct", lo > 0 ? round2((last / lo - 1) * 100) : null);
        double peak = close[0];
        double maxDd = 0;
        for (int i = 0; i < n; i++) {
            if (close[i] > peak) {
                peak = close[i];
            }
            if (peak > 0) {
                double dd = (close[i] / peak - 1) * 100;
                if (dd < maxDd) {
                    maxDd = dd;
                }
            }
        }
        out.put("maxDrawdownPct", round2(maxDd));

        // 近期涨跌
        out.put("recent5Pct", n > 5 && close[n - 6] > 0 ? round2((last / close[n - 6] - 1) * 100) : null);
        out.put("recent20Pct", n > 20 && close[n - 21] > 0 ? round2((last / close[n - 21] - 1) * 100) : null);
        out.put("recent60Pct", n > 60 && close[n - 61] > 0 ? round2((last / close[n - 61] - 1) * 100) : null);

        // 均线与破位
        Double ma5 = n >= 5 ? round2(sma(close, 5)[n - 1]) : null;
        Double ma10 = n >= 10 ? round2(sma(close, 10)[n - 1]) : null;
        Double ma20 = n >= 20 ? round2(sma(close, 20)[n - 1]) : null;
        Double ma60 = n >= 60 ? round2(sma(close, 60)[n - 1]) : null;
        out.put("ma5", ma5);
        out.put("ma10", ma10);
        out.put("ma20", ma20);
        out.put("ma60", ma60);
        boolean belowMa20 = ma20 != null && last < ma20;
        boolean belowMa60 = ma60 != null && last < ma60;
        out.put("belowMa20", belowMa20);
        out.put("belowMa60", belowMa60);

        Double prev20Low = n >= 21 ? round2(prevExtreme(low, 20, false)) : null;
        Double prev60Low = n >= 61 ? round2(prevExtreme(low, 60, false)) : null;
        out.put("prev20Low", prev20Low);
        out.put("prev60Low", prev60Low);
        boolean broke20Low = prev20Low != null && last < prev20Low;
        boolean broke60Low = prev60Low != null && last < prev60Low;
        out.put("broke20Low", broke20Low);
        out.put("broke60Low", broke60Low);

        List<String> signals = new ArrayList<>();
        if (belowMa20) {
            signals.add("收盘跌破 MA20（" + String.format("%.2f", ma20) + "）");
        }
        if (belowMa60) {
            signals.add("收盘跌破 MA60（" + String.format("%.2f", ma60) + "）");
        }
        if (broke20Low) {
            signals.add("收盘跌破前 20 日低点（" + String.format("%.2f", prev20Low) + "）");
        }
        if (broke60Low) {
            signals.add("收盘跌破前 60 日低点（" + String.format("%.2f", prev60Low) + "）");
        }
        boolean broken = broke20Low || broke60Low || (belowMa20 && belowMa60);
        out.put("broken", broken);
        out.put("breakSignals", signals);

        // 换手
        Double t5 = avgTurnover(turnover, turnoverOk, 5);
        Double t20 = avgTurnover(turnover, turnoverOk, 20);
        out.put("avgTurnover5", t5);
        out.put("avgTurnover20", t20);

        // 市值 / 微盘
        Double totalMv = profile == null ? null : numObj(profile.get("totalMv"));
        Double floatMv = profile == null ? null : numObj(profile.get("floatMv"));
        out.put("totalMv", totalMv == null ? null : round2(totalMv));
        out.put("floatMv", floatMv == null ? null : round2(floatMv));
        String capClass = null;
        boolean microCap = false;
        if (totalMv != null) {
            if (totalMv < 30) {
                capClass = "微盘股";
                microCap = true;
            } else if (totalMv < 100) {
                capClass = "小盘股";
            } else if (totalMv < 500) {
                capClass = "中盘股";
            } else {
                capClass = "大盘股";
            }
        }
        out.put("capClass", capClass);
        out.put("microCap", microCap);
        if (profile != null) {
            out.put("concepts", profile.get("concepts"));
        }

        // 公告 / 新闻利空关键词命中
        List<String> negAnn = new ArrayList<>();
        List<String> negNews = new ArrayList<>();
        Object anns = snapshot == null ? null : snapshot.get("announcements");
        if (anns instanceof List) {
            for (Object o : (List<?>) anns) {
                if (!(o instanceof Map)) {
                    continue;
                }
                Map<String, Object> m = (Map<String, Object>) o;
                String title = str(m.get("title"));
                if (title != null && containsNegative(title)) {
                    String date = str(m.get("date"));
                    negAnn.add((date == null ? "" : date + " ") + title);
                }
            }
        }
        Object news = snapshot == null ? null : snapshot.get("news");
        if (news instanceof List) {
            for (Object o : (List<?>) news) {
                if (!(o instanceof Map)) {
                    continue;
                }
                Map<String, Object> m = (Map<String, Object>) o;
                String title = str(m.get("title"));
                if (title != null && containsNegative(title)) {
                    String date = str(m.get("date"));
                    negNews.add((date == null ? "" : date + " ") + title);
                }
            }
        }
        out.put("negativeAnnouncements", negAnn);
        out.put("negativeNews", negNews);
        out.put("negativeCount", negAnn.size() + negNews.size());

        // 公告 / 新闻中的重大资产重组、收购、并购等资本运作线索
        List<String> majorAnn = new ArrayList<>();
        List<String> majorNews = new ArrayList<>();
        if (anns instanceof List) {
            for (Object o : (List<?>) anns) {
                if (!(o instanceof Map)) {
                    continue;
                }
                Map<String, Object> m = (Map<String, Object>) o;
                String title = str(m.get("title"));
                if (title != null && containsMajorEvent(title)) {
                    String date = str(m.get("date"));
                    majorAnn.add((date == null ? "" : date + " ") + title);
                }
            }
        }
        if (news instanceof List) {
            for (Object o : (List<?>) news) {
                if (!(o instanceof Map)) {
                    continue;
                }
                Map<String, Object> m = (Map<String, Object>) o;
                String title = str(m.get("title"));
                String content = str(m.get("content"));
                String text = (title == null ? "" : title) + (content == null ? "" : content);
                if (containsMajorEvent(text)) {
                    String date = str(m.get("date"));
                    majorNews.add((date == null ? "" : date + " ") + (title == null ? "" : title));
                }
            }
        }
        out.put("majorEventAnnouncements", majorAnn);
        out.put("majorEventNews", majorNews);
        out.put("majorEventCount", majorAnn.size() + majorNews.size());
        return out;
    }

    private static double prevExtreme(double[] v, int window, boolean maxMode) {
        int n = v.length;
        int from = Math.max(0, n - 1 - window);
        double val = maxMode ? Double.NEGATIVE_INFINITY : Double.POSITIVE_INFINITY;
        for (int i = from; i < n - 1; i++) {
            val = maxMode ? Math.max(val, v[i]) : Math.min(val, v[i]);
        }
        return val;
    }

    private static Double avgTurnover(double[] v, boolean[] ok, int days) {
        int from = Math.max(0, v.length - days);
        double sum = 0;
        int cnt = 0;
        for (int i = from; i < v.length; i++) {
            if (ok[i]) {
                sum += v[i];
                cnt++;
            }
        }
        return cnt == 0 ? null : round2(sum / cnt);
    }

    private static boolean containsNegative(String title) {
        for (String k : NEGATIVE_KEYWORDS) {
            if (title.contains(k)) {
                return true;
            }
        }
        return false;
    }

    private static boolean containsMajorEvent(String text) {
        if (text == null) {
            return false;
        }
        for (String k : MAJOR_EVENT_KEYWORDS) {
            if (text.contains(k)) {
                return true;
            }
        }
        return false;
    }

    private static String str(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static Double numObj(Object v) {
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

    @SuppressWarnings("unchecked")
    private static String riskPromptBlock(Map<String, Object> risk) {
        if (risk == null || risk.get("windowDays") == null || ((Number) risk.get("windowDays")).intValue() == 0) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        sb.append("【排雷数据】（后端基于最近半年日K与公开资料量化计算，可直接引用）\n");
        sb.append("统计区间：").append(risk.get("startDate")).append(" ~ ").append(risk.get("endDate"))
                .append("（").append(risk.get("windowDays")).append(" 个交易日）\n");
        sb.append("- 半年涨跌幅：").append(fmtPctOrDash(risk.get("halfYearChangePct")))
                .append("；平均日振幅 ").append(fmtPctOrDash(risk.get("avgAmplitude")))
                .append("；最大单日涨 ").append(fmtPctOrDash(risk.get("maxUpPct")))
                .append(" / 跌 ").append(fmtPctOrDash(risk.get("maxDownPct")))
                .append("；最大回撤 ").append(fmtPctOrDash(risk.get("maxDrawdownPct")))
                .append("；距半年高点 ").append(fmtPctOrDash(risk.get("drawdownFromHighPct")))
                .append("；距半年低点 ").append(fmtPctOrDash(risk.get("reboundFromLowPct"))).append('\n');        sb.append("- 开盘与日内形态：高开 ").append(risk.get("highOpenDays")).append(" 次，低开 ")
                .append(risk.get("lowOpenDays")).append(" 次，平开 ").append(risk.get("flatOpenDays")).append(" 次；")
                .append("高开高走 ").append(risk.get("highOpenHighCloseDays")).append(" 次，")
                .append("高开低走 ").append(risk.get("highOpenLowCloseDays")).append(" 次，")
                .append("低开高走 ").append(risk.get("lowOpenHighCloseDays")).append(" 次，")
                .append("低开低走 ").append(risk.get("lowOpenLowCloseDays")).append(" 次")
                .append("（口径：开盘价相对昨收定高/低开，收盘价相对开盘价定高走/低走）\n");
        sb.append("- 单日涨跌超过 ±5% 次数：合计 ").append(risk.get("bigMoveDays"))
                .append(" 次（上涨 ").append(risk.get("bigUpDays")).append(" 次，下跌 ").append(risk.get("bigDownDays")).append(" 次）")
                .append("；涨停约 ").append(risk.get("limitUpDays")).append(" 天，跌停约 ").append(risk.get("limitDownDays"))
                .append(" 天，最长连续涨停 ").append(risk.get("maxConsecutiveLimitUp")).append(" 天\n");
        sb.append("- 近期涨跌：近 5 日 ").append(fmtPctOrDash(risk.get("recent5Pct")))
                .append("，近 20 日 ").append(fmtPctOrDash(risk.get("recent20Pct")))
                .append("，近 60 日 ").append(fmtPctOrDash(risk.get("recent60Pct"))).append('\n');
        sb.append("- 均线：现价 ").append(risk.get("close"))
                .append("，MA20 ").append(risk.get("ma20")).append("（").append(Boolean.TRUE.equals(risk.get("belowMa20")) ? "现价低于 MA20" : "现价高于/等于 MA20").append("）")
                .append("，MA60 ").append(risk.get("ma60")).append("（").append(Boolean.TRUE.equals(risk.get("belowMa60")) ? "现价低于 MA60" : "现价高于/等于 MA60").append("）\n");
        sb.append("- 前 20 日低点 ").append(risk.get("prev20Low")).append("，前 60 日低点 ").append(risk.get("prev60Low"))
                .append("；破位判断：").append(Boolean.TRUE.equals(risk.get("broken")) ? "是" : "否");
        Object sig = risk.get("breakSignals");
        if (sig instanceof List && !((List<?>) sig).isEmpty()) {
            sb.append("（").append(String.join("；", (List<String>) sig)).append("）");
        }
        sb.append('\n');
        sb.append("- 市值：总市值 ").append(risk.get("totalMv") == null ? "暂无" : risk.get("totalMv") + " 亿元")
                .append("，流通市值 ").append(risk.get("floatMv") == null ? "暂无" : risk.get("floatMv") + " 亿元")
                .append("，分类：").append(risk.get("capClass") == null ? "暂无" : risk.get("capClass"))
                .append(Boolean.TRUE.equals(risk.get("microCap")) ? "（微盘股，<30 亿）" : "").append('\n');
        sb.append("- 换手：近 5 日均换手 ").append(risk.get("avgTurnover5") == null ? "—" : risk.get("avgTurnover5") + "%")
                .append("，近 20 日均换手 ").append(risk.get("avgTurnover20") == null ? "—" : risk.get("avgTurnover20") + "%").append('\n');
        if (risk.get("concepts") != null) {
            sb.append("- 概念板块：").append(risk.get("concepts")).append('\n');
        }
        Object ann = risk.get("negativeAnnouncements");
        if (ann instanceof List && !((List<?>) ann).isEmpty()) {
            sb.append("- 公告标题利空关键词命中 ").append(((List<?>) ann).size()).append(" 条：\n");
            for (Object o : (List<?>) ann) {
                sb.append("  - ").append(o).append('\n');
            }
        } else {
            sb.append("- 公告标题利空关键词命中：0 条\n");
        }
        Object nw = risk.get("negativeNews");
        if (nw instanceof List && !((List<?>) nw).isEmpty()) {
            sb.append("- 新闻标题利空关键词命中 ").append(((List<?>) nw).size()).append(" 条：\n");
            for (Object o : (List<?>) nw) {
                sb.append("  - ").append(o).append('\n');
            }
        } else {
            sb.append("- 新闻标题利空关键词命中：0 条\n");
        }
        Object majorAnn = risk.get("majorEventAnnouncements");
        Object majorNews = risk.get("majorEventNews");
        int majorCount = (majorAnn instanceof List ? ((List<?>) majorAnn).size() : 0)
                + (majorNews instanceof List ? ((List<?>) majorNews).size() : 0);
        if (majorCount > 0) {
            sb.append("- 重大资产重组/收购/并购等资本运作线索命中 ").append(majorCount).append(" 条：\n");
            if (majorAnn instanceof List) {
                for (Object o : (List<?>) majorAnn) {
                    sb.append("  - [公告] ").append(o).append('\n');
                }
            }
            if (majorNews instanceof List) {
                for (Object o : (List<?>) majorNews) {
                    sb.append("  - [新闻] ").append(o).append('\n');
                }
            }
        } else {
            sb.append("- 重大资产重组/收购/并购等资本运作线索命中：0 条（仅基于提供的公告/新闻标题，不代表公司一定不存在相关事项）\n");
        }
        sb.append("\n");
        return sb.toString();
    }

    private static String fmtPctOrDash(Object v) {
        if (v == null) {
            return "—";
        }
        double d = ((Number) v).doubleValue();
        return String.format("%+.2f%%", d);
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
            Map<String, Object> risk = buildRisk(code, loadBars(code, RISK_WINDOW), snapshot);
            Map<String, Object> sentiment = stockSentimentService.snapshot(code);
            Map<String, Object> industryChain = null;
            try {
                industryChain = industryChainService.snapshot(code);
            } catch (Exception e) {
                log.warn("[AI分析] 产业链数据计算失败 code={} {}", code, e.getMessage());
            }
            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("type", "meta");
            meta.put("code", code);
            meta.put("name", name);
            meta.put("close", levelInfo.get("close"));
            meta.put("summary", levelInfo.get("summary"));
            meta.put("levels", levelInfo.get("levels"));
            meta.put("risk", risk);
            meta.put("sentiment", sentiment);
            meta.put("industryChain", industryChain);
            meta.put("sources", sourceCounts(snapshot));
            emit(out, JSON.toJSONString(meta));

            String userPrompt = buildUserPrompt(code, bars, levelInfo, focus, risk, sentiment, industryChain);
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
                report.setRiskJson(JSON.toJSONString(risk));
                report.setSentimentJson(JSON.toJSONString(sentiment));
                report.setIndustryChainJson(JSON.toJSONString(industryChain));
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

    // ================================================================
    // AI 报告追问对话（流式）
    // ================================================================

    /**
     * 基于已生成报告正文的用户追问对话，NDJSON 流式返回：
     * {"type":"delta","content":"..."} / {"type":"error","message":"..."} / {"type":"done"}
     */
    public void streamChat(String code, String name, String reportContent, String question,
                           List<Map<String, String>> history, OutputStream out) {
        try {
            if (question == null || question.trim().isEmpty()) {
                emitQuietly(out, event("error", "message", "请输入要追问的问题"));
                return;
            }
            if (reportContent == null || reportContent.trim().isEmpty()) {
                emitQuietly(out, event("error", "message", "暂无报告正文，无法追问"));
                return;
            }
            AiSetting cfg = aiSettingService.resolveActive();
            String baseUrl = cfg.getBaseUrl();
            String apiKey = cfg.getApiKey();
            String model = cfg.getModel();
            if (apiKey == null || apiKey.trim().isEmpty()) {
                emitQuietly(out, event("error", "message", "AI 未配置：请在「系统设置 → AI 设置」里填写 API Key"));
                return;
            }
            String body = buildChatRequestBody(code, name, reportContent, question, history, model);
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
                    emit(out, event("error", "message", "AI 接口返回 " + response.code() + "：" + shortText(text)));
                    return;
                }
                ResponseBody rb = response.body();
                if (rb == null) {
                    emit(out, event("error", "message", "AI 接口无响应体"));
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
                        emit(out, event("delta", "content", piece));
                    }
                }
            }
            if (!gotContent) {
                emit(out, event("error", "message", "AI 未返回内容，请重试"));
                return;
            }
            emit(out, event("done", null, null));
        } catch (Exception e) {
            Thread.interrupted();
            if (isClientAbort(e)) {
                log.warn("[AI追问] 客户端断开 code={}", code);
            } else {
                log.error("[AI追问] 失败 code={}", code, e);
            }
            emitQuietly(out, event("error", "message", "AI 追问失败：" + e.getMessage()));
        }
    }

    private String buildChatRequestBody(String code, String name, String reportContent, String question,
                                        List<Map<String, String>> history, String model) {
        String report = reportContent.trim();
        if (report.length() > 14000) {
            report = report.substring(0, 14000) + "\n…（报告过长已截断）";
        }
        StringBuilder sys = new StringBuilder();
        sys.append(CHAT_SYSTEM_PROMPT);
        sys.append("\n当前讨论的股票：");
        if (name != null && !name.trim().isEmpty()) {
            sys.append(name.trim());
        }
        if (code != null && !code.trim().isEmpty()) {
            sys.append("（").append(code.trim()).append("）");
        }
        sys.append("\n\n【报告正文开始】\n").append(report).append("\n【报告正文结束】");

        JSONArray messages = new JSONArray();
        JSONObject sysMsg = new JSONObject(true);
        sysMsg.put("role", "system");
        sysMsg.put("content", sys.toString());
        messages.add(sysMsg);

        if (history != null && !history.isEmpty()) {
            int from = Math.max(0, history.size() - 12);
            for (int i = from; i < history.size(); i++) {
                Map<String, String> m = history.get(i);
                if (m == null) {
                    continue;
                }
                String role = m.get("role");
                String content = m.get("content");
                if (content == null || content.trim().isEmpty()) {
                    continue;
                }
                if (!"user".equals(role) && !"assistant".equals(role)) {
                    continue;
                }
                JSONObject msg = new JSONObject(true);
                msg.put("role", role);
                msg.put("content", content.trim());
                messages.add(msg);
            }
        }
        JSONObject userMsg = new JSONObject(true);
        userMsg.put("role", "user");
        userMsg.put("content", question.trim());
        messages.add(userMsg);

        JSONObject body = new JSONObject(true);
        body.put("model", model);
        body.put("messages", messages);
        body.put("temperature", 0.35);
        body.put("stream", true);
        return body.toJSONString();
    }

    private static final String CHAT_SYSTEM_PROMPT =
            "你是一位严谨的 A 股研究助理，正在帮助用户解读一份已经生成的 AI 个股分析报告。用户会针对报告细节追问，请基于报告内容作答。\n"
                    + "要求：\n"
                    + "1. 仅依据提供的报告正文（含其中的数据、表格、产业链分析、排雷、舆情、买卖建议等）作答；可以做常识性解释与逻辑推演，但必须标注为推断；不得编造报告中没有的财务数据、公告事件、价格或市场份额。\n"
                    + "2. 先给结论，再给依据；尽量引用报告中的具体数字、章节或价位。\n"
                    + "3. 使用简体中文和 Markdown（要点列表、加粗、必要时小表格），回答简洁聚焦，一般 150~600 字。\n"
                    + "4. 若报告没有提供用户所问的信息，明确回答「当前报告未提供该信息」，并说明可以补充查看哪些数据，不要编造。\n"
                    + "5. 涉及买卖操作时提醒：以上仅为基于报告的研究参考，不构成投资建议。";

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
            "你是一位拥有 15 年 A 股一线研究经验的排雷与风险识别分析师，擅长从 K 线、量价、关键价位、基本面、公告新闻中交叉验证，先排雷再给操作建议。\n"
                    + "你的任务是：基于提供的个股数据、排雷数据与公开资料，产出一份客观、有理有据的排雷与买卖建议报告（研究参考，不构成投资承诺）。\n\n"
                    + "报告结构（Markdown，标题用 ###）：\n"
                    + "### 核心结论\n先给出一张 Markdown 表格（表头：维度 | 结论 | 关键数据），至少 6 行：技术面 / 基本面 / 产业链 / 排雷 / 舆情 / 财务 / 买卖建议；结论用短句，关键数据带数字；表格后再用一句话总结。\n"
                    + "### 1. 技术面\n结合趋势、均线排列、量价配合、关键支撑压力位，说明当前技术状态。\n"
                    + "### 2. 基本面\n基于提供的行业、概念板块、市值与估值（PE/PB/ROE）数据说明公司所处行业与估值状态；数据缺失时明确说明，不得编造。\n"
                    + "### 3. 产业链分析\n基于提供的【产业链与行业地位数据】与公司所属行业/概念/财务数据，拆解公司内部逻辑与产业链位置，必须包含以下四个小点（小标题加粗）：\n"
                    + "- **内部逻辑**：说明公司商业模式、核心产品/服务、盈利驱动与关键经营变量（结合营收、净利、毛利率、概念板块等数据），解释它靠什么赚钱、护城河或短板是什么。\n"
                    + "- **产业链上下游**：梳理所属产业链的上游（原材料/设备/技术/能源供应）、中游（本公司所处制造或服务环节）、下游（应用场景/客户/终端需求），说明上下游价格与需求传导关系以及当前行业景气驱动；基于公开常识与给定数据推断，不确定的内容标注「待核实」。\n"
                    + "- **纵向位置**：明确公司处于产业链上游/中游/下游的具体环节，评估其在该环节的技术壁垒、议价能力、客户/供应商集中度与替代风险。\n"
                    + "- **横向市占率**：用 Markdown 表格对比同行业主要公司（表头：公司 | 总市值(亿) | 最新营收(亿) | 营收占样本 | 市值占比），表格下方用 1~2 句总结本公司在行业内的市值排名、市值占比与营收市占率排名，并注明市占率为「样本口径估算」（同行业主要公司营收占比，非官方统计口径）；只能引用给定数据，缺失时写「数据不足」，严禁编造精确份额。\n"
                    + "### 4. 财务面\n用 Markdown 表格列出提供的最近 4 个报告期财务指标（表头：报告期 | 营收(亿) | 营收同比 | 归母净利(亿) | 净利同比 | 毛利率 | 净利率 | ROE | 资产负债率），表格下方用 2~3 句加粗结论分析盈利质量与成长性；没有财务数据就写「暂无财务数据」。\n"
                    + "### 5. 消息面\n基于提供的近期公告与新闻标题客观归纳事件与舆情方向；必须专门检查并明确回答「是否存在重大资产重组、收购、并购、资产注入、借壳、控制权变更等类似消息」：命中则列出相关标题并说明事项类型与进展（仅以标题内容为限），未命中则写「提供的公告与新闻中未发现重大资产重组或收购等类似消息」；只能引用给定条目，不得补充未提供的事件，也不评价利好利空的幅度。\n"
                    + "### 6. 股东人数（筹码结构）\n基于提供的近 10 期股东户数、环比变化、户均持股与户均持股市值，判断筹码是趋于集中还是分散，说明变化幅度与同期股价表现；引用具体期数、户数与环比百分比，没有数据就写「暂无股东人数数据」。\n"
                    + "### 7. 风险提示\n列出 3~5 条客观风险点（技术破位、量能萎缩、涨幅过大、股东户数快速增加等）。\n"
                    + "### 8. 排雷分析\n"
                    + "用 Markdown 表格逐项回答（表头：排雷项 | 关键数据 | 判断），行依次为：\n"
                    + "- 价格波动：最近半年（N 个交易日）平均日振幅（(最高价-最低价)/昨收 的均值，X%）、单日涨跌超过 ±5% 的次数（上涨 X 次 / 下跌 Y 次 / 合计）、高开 X 次 / 低开 Y 次、高开高走 X 次 / 高开低走 Y 次 / 低开高走 Z 次 / 低开低走 W 次（口径：开盘价相对昨收定高/低开，收盘价相对开盘价定高走/低走）、最大单日涨跌、最大回撤、距半年高点回撤。\n"
                    + "- 消息与公告利空：逐条引用给定公告/新闻标题，判断是否存在利空（减持、质押、立案、处罚、预亏、解禁、诉讼、退市风险等）；没有命中就写「未发现明显利空」，并注明仅基于提供的标题。\n"
                    + "- 市值属性：总市值/流通市值与分层（微盘股 <30 亿 / 小盘 30~100 亿 / 中盘 100~500 亿 / 大盘 ≥500 亿）。\n"
                    + "- 题材炒作：结合概念板块、近期涨幅、涨停次数、换手率，判断是否有消息/题材驱动炒作、高位放量或量价背离。\n"
                    + "- 价格破位：结合 MA20/MA60、前 20/60 日低点与距高点回撤，明确写出「是否破位」及破位信号。\n"
                    + "表格后用 1~2 句加粗总结整体排雷等级与核心风险。\n"
                    + "### 9. 舆情分析\n"
                    + "- 先用 Markdown 表格对比平台（表头：平台 | 样本数 | 看多/中性/看空 | 倾向），覆盖东方财富股吧、新浪股吧、腾讯自选股（含腾讯官方看多看空投票）；再用一句话给出整体多空统计（看多/中性/看空占比、多空比与倾向）。\n"
                    + "- 归纳高频看多/看空关键词，并引用 2~4 条代表性帖子标题说明情绪特征；只能引用给定标题，不得编造评论。\n"
                    + "- 结合股价位置、消息面与换手率判断：当前舆情是过热、低迷还是分歧，是否存在反向情绪信号（散户一致看多往往对应高位风险，极度悲观可能对应底部区域）。\n"
                    + "### 10. 买卖建议\n"
                    + "- 明确给出一个结论：买入 / 增持 / 持有 / 观望 / 减持 / 卖出（六选一，必须给出明确方向）。\n"
                    + "- 说明建议理由（技术、资金、消息、估值、风险、舆情、产业链各一句）。\n"
                    + "- **若数据中提供了【当前持仓与操作记录】（说明该股票当前为实盘持仓），必须结合持仓成本、浮动盈亏和本期操作记录给出针对该持仓的建议**：引用记录中的交易日期、买卖方向、价格与数量，解读当前成本位与现价关系、近期是加仓/减仓/做T/追高/补仓、操作节奏是否合理，明确持仓者下一步应「继续持有 / 逢高减仓 / 止损离场 / 回调补仓」等，并给出针对持仓成本的参考止损/止盈位与仓位建议（如减仓比例）；操作建议必须与本期操作记录相互印证，不得忽略持仓与操作数据。\n"
                    + "- 若未提供持仓数据（当前未持仓），则给出参考买入/加仓区间、止损参考位与仓位建议（轻仓/半仓/重仓）。\n"
                    + "- 给出需要跟踪的风险信号（如跌破某价、公告利空落地等）。\n"
                    + "- 若数据不足或风险过高，明确建议观望/卖出并说明原因。\n\n"
                    + "硬性约束：\n"
                    + "1. 允许给出明确的买卖建议与参考价位，但必须基于给定数据，不得编造；结尾注明「以上为基于数据的量化排雷参考，不构成投资建议」。\n"
                    + "2. 每个结论尽量引用具体数字（价格、跌幅、均线值、量比、次数等）。\n"
                    + "3. 数据不足时直接说明「数据不足」，严禁编造；公告与新闻只能引用提供的内容，不得补充未提供的事件；产业链上下游属于常识推断时必须标注推断属性，市占率必须注明样本口径估算。\n"
                    + "4. 全文使用简体中文，控制在 3200~4600 字，第 8 节（排雷）、第 9 节（舆情）与第 10 节（买卖建议）合计不少于 900 字，第 3 节（产业链分析）不少于 350 字。\n"
                    + "5. 排版要求：少用大段文字，多用 Markdown 表格、要点列表和加粗小标题；每节先用一句加粗结论，再展开数据与理由；表格不要超过 6 列，单元格内容简洁。";

    private String buildUserPrompt(String code, List<StockQuotation> bars,
                                   Map<String, Object> levelInfo, String focus,
                                   Map<String, Object> risk, Map<String, Object> sentiment,
                                   Map<String, Object> industryChain) {
        StringBuilder sb = new StringBuilder();
        sb.append("股票代码：").append(code).append('\n');
        sb.append("关键价位概览：").append(levelInfo.get("summary")).append("\n\n");
        String riskBlock = riskPromptBlock(risk);
        if (!riskBlock.isEmpty()) {
            sb.append(riskBlock);
        }
        String sentimentBlock = stockSentimentService.promptBlock(sentiment);
        if (!sentimentBlock.isEmpty()) {
            sb.append(sentimentBlock);
        }
        // 外部数据：基本面 / 财务 / 公告 / 新闻（抓不到就为空，AI 需明确说明数据不足）
        String extra = stockFundamentalService.promptBlock(code);
        if (extra != null && !extra.isEmpty()) {
            sb.append(extra);
        }
        // 产业链与行业地位（同行业成分 + 市值/营收样本，缺失时提示不得编造）
        try {
            String chainBlock = industryChainService.promptBlock(industryChain);
            if (chainBlock != null && !chainBlock.isEmpty()) {
                sb.append(chainBlock);
            }
        } catch (Exception e) {
            log.debug("[AI分析] 产业链提示词拼接失败 code={} {}", code, e.getMessage());
        }
        String corporate = corporateActionService.promptBlock(code, 90);
        if (corporate != null && !corporate.isEmpty()) {
            sb.append(corporate);
        }
        sb.append("以下是最近 ").append(bars.size()).append(" 个交易日的日K数据（JSON，升序，含均线与指标）：\n```json\n");
        sb.append(JSON.toJSONString(buildKlinePayload(bars)));
        sb.append("\n```\n\n");

        // 当前持仓 + 本期操作记录（TradeStat 自有实盘数据）作为买卖建议上下文
        try {
            String positionBlock = positionPromptBlock(code, bars);
            if (positionBlock != null && !positionBlock.isEmpty()) {
                sb.append(positionBlock);
            }
        } catch (Exception e) {
            log.debug("[AI分析] 持仓操作记录拼接失败 code={} {}", code, e.getMessage());
        }

        if (focus != null && !focus.trim().isEmpty()) {
            sb.append("用户特别关注：").append(focus.trim()).append("\n");
            sb.append("请在报告最前面用「### 0. 关注重点回应」直接回应这个问题（2~4 条带数据的结论），再按既定结构继续。\n");
        }
        return sb.toString();
    }

    /**
     * 当前持仓 + 本期操作记录（TradeStat 实盘数据）。
     * 未持仓（vol<=0 或无记录）返回空串。
     */
    private String positionPromptBlock(String code, List<StockQuotation> bars) {
        StockPosition pos = stockPositionMapper.getByCode(code);
        if (pos == null || pos.getVol() == null || pos.getVol() <= 0) {
            return "";
        }
        double cost = pos.getCost() == null ? 0 : pos.getCost().doubleValue();
        double price = 0;
        if (!CollectionUtils.isEmpty(bars) && bars.get(bars.size() - 1).getClose() != null) {
            price = bars.get(bars.size() - 1).getClose().doubleValue();
        }
        StringBuilder sb = new StringBuilder();
        sb.append("【当前持仓与操作记录】（TradeStat 实盘数据，生成买卖建议时必须结合以下持仓成本与操作记录）\n");
        sb.append("- 当前持仓：").append(pos.getVol()).append(" 股");
        if (cost > 0) {
            sb.append("；持仓成本（当期保本价）").append(String.format("%.3f", cost)).append(" 元");
            if (price > 0) {
                sb.append("；现价 ").append(String.format("%.2f", price)).append(" 元");
                sb.append("；浮动盈亏 ").append(String.format("%+.2f%%", (price / cost - 1) * 100));
                sb.append("；浮动盈亏金额 ").append(String.format("%+.2f", (price - cost) * pos.getVol())).append(" 元");
            }
        }
        sb.append("\n");

        Date lastClear = null;
        try {
            lastClear = stockHistoryPositionMapper.getLastCloseTime(code);
        } catch (Exception ignore) {
        }
        List<TradeDetail> all = new ArrayList<>();
        try {
            List<TradeDetail> raw = tradeDetailMapper.getByCode(code);
            if (raw != null) {
                all.addAll(raw);
            }
        } catch (Exception ignore) {
        }
        List<TradeDetail> current = new ArrayList<>();
        for (TradeDetail t : all) {
            if (t == null) {
                continue;
            }
            if (lastClear != null && t.getTradeTime() != null && !t.getTradeTime().after(lastClear)) {
                continue;
            }
            current.add(t);
        }
        if (lastClear != null) {
            sb.append("- 当前持仓周期起点：").append(new SimpleDateFormat("yyyy-MM-dd HH:mm:ss").format(lastClear))
                    .append(" 清仓后重新建仓\n");
        }
        if (current.isEmpty()) {
            sb.append("- 本期操作记录：未找到当前持仓周期的成交记录（可能为历史导入或持仓数据未同步）\n\n");
            return sb.toString();
        }
        int buyCount = 0, sellCount = 0;
        long buyVol = 0, sellVol = 0;
        double buyAmount = 0, sellAmount = 0;
        for (TradeDetail t : current) {
            double p = t.getPrice() == null ? 0 : t.getPrice().doubleValue();
            long v = t.getVol() == null ? 0 : t.getVol().longValue();
            boolean buy = Boolean.TRUE.equals(t.getOpt());
            if (buy) {
                buyCount++;
                buyVol += v;
                buyAmount += p * v;
            } else {
                sellCount++;
                sellVol += v;
                sellAmount += p * v;
            }
        }
        sb.append("- 本期操作记录（").append(current.size()).append(" 笔）：买入 ").append(buyCount).append(" 笔 / ")
                .append(buyVol).append(" 股");
        if (buyVol > 0) {
            sb.append("（均价 ").append(String.format("%.3f", buyAmount / buyVol)).append(" 元）");
        }
        sb.append("；卖出 ").append(sellCount).append(" 笔 / ").append(sellVol).append(" 股");
        if (sellVol > 0) {
            sb.append("（均价 ").append(String.format("%.3f", sellAmount / sellVol)).append(" 元）");
        }
        sb.append("；当前持仓 ").append(pos.getVol()).append(" 股\n");
        sb.append("- 操作明细（按时间先后，最多展示最近 20 笔；买入=加仓，卖出=减仓/做T）：\n");
        int from = Math.max(0, current.size() - 20);
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd HH:mm");
        for (int i = from; i < current.size(); i++) {
            TradeDetail t = current.get(i);
            double p = t.getPrice() == null ? 0 : t.getPrice().doubleValue();
            int v = t.getVol() == null ? 0 : t.getVol();
            double fee = 0;
            if (t.getCommission() != null) {
                fee += t.getCommission().doubleValue();
            }
            if (t.getTax() != null) {
                fee += t.getTax().doubleValue();
            }
            if (t.getTransFee() != null) {
                fee += t.getTransFee().doubleValue();
            }
            sb.append("  - ");
            if (t.getTradeTime() != null) {
                sb.append(fmt.format(t.getTradeTime())).append(" ");
            } else if (t.getDay() != null) {
                sb.append(t.getDay()).append(" ");
            }
            sb.append(Boolean.TRUE.equals(t.getOpt()) ? "买入" : "卖出").append(" ")
                    .append(v).append(" 股 @ ").append(String.format("%.3f", p)).append(" 元")
                    .append("，金额 ").append(String.format("%.2f", p * v)).append(" 元");
            if (fee > 0) {
                sb.append("，费用 ").append(String.format("%.2f", fee)).append(" 元");
            }
            sb.append("\n");
        }
        if (from > 0) {
            sb.append("  - （更早 ").append(from).append(" 笔操作已省略）\n");
        }
        sb.append("\n");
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

        // 本地有历史但尾部可能滞后/有缺口（很久没打开过的股票，行情只缓存到旧日期，
        // 或者中间缺了几天）：按 5 分钟节流强制回源补最近一段并与本地合并，
        // 避免 AI 分析 K 线图停在旧日期（如 12-01）或缺最近几天。
        if (!bars.isEmpty()) {
            long now = System.currentTimeMillis();
            Long lastRefreshed = tailRefreshAt.get(code);
            if (lastRefreshed == null || now - lastRefreshed > TAIL_REFRESH_TTL_MS) {
                try {
                    String lastDay = bars.get(bars.size() - 1).getDay();
                    LocalDate tailBase = LocalDate.now().minusDays(15);
                    if (lastDay != null && lastDay.length() >= 10) {
                        LocalDate lastLocal = LocalDate.parse(lastDay);
                        if (lastLocal.isBefore(tailBase)) {
                            tailBase = lastLocal.minusDays(7);
                        }
                    }
                    List<StockQuotation> tail = quotationChainService.refreshRange(code, tailBase.toString(), end, 0);
                    if (!CollectionUtils.isEmpty(tail)) {
                        java.util.TreeMap<String, StockQuotation> byDay = new java.util.TreeMap<>();
                        for (StockQuotation q : bars) {
                            if (q.getDay() != null) {
                                byDay.put(q.getDay(), q);
                            }
                        }
                        for (StockQuotation q : tail) {
                            if (q.getDay() != null) {
                                byDay.put(q.getDay(), q);
                            }
                        }
                        bars = new ArrayList<>(byDay.values());
                    }
                } catch (Exception e) {
                    log.warn("[AI分析] 补最新日K失败 code={} {}", code, e.getMessage());
                }
                tailRefreshAt.put(code, now);
            }
        }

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

    /** 当前应看到的最新交易日：09:15 前算上一个交易日，周末往前推 */
    private static String expectedTradingDay() {
        LocalDate d = LocalDate.now();
        LocalTime t = LocalTime.now();
        if (t.isBefore(LocalTime.of(9, 15))) {
            d = d.minusDays(1);
        }
        while (d.getDayOfWeek() == java.time.DayOfWeek.SATURDAY || d.getDayOfWeek() == java.time.DayOfWeek.SUNDAY) {
            d = d.minusDays(1);
        }
        return d.toString();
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
