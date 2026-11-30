package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.StockHistoryPosition;
import com.doorway.tradememo.domain.StockPositionDay;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.domain.TradeDetail;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.mapper.StockHistoryPositionMapper;
import com.doorway.tradememo.mapper.StockPositionDayMapper;
import com.doorway.tradememo.mapper.TradeDetailMapper;
import com.doorway.tradememo.quotation.BenchmarkService;
import com.doorway.tradememo.vo.HistoryScoreVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/**
 * 历史清仓交易的评分（新版口径）。
 *
 * 六个维度（共 100 分）：
 *   超额收益 25 / 收益率 20 / 风险控制 20 / 执行质量 15 / 绝对盈亏 10 / 成本磨损 10
 * 持仓时间不参与评分。
 */
@Service
@Slf4j
public class HistoryScoreService {

    private static final java.time.format.DateTimeFormatter DATE = java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd");

    @Autowired
    private StockHistoryPositionMapper historyPositionMapper;

    @Autowired
    private StockPositionDayMapper positionDayMapper;

    @Autowired
    private TradeDetailMapper tradeDetailMapper;

    @Autowired
    private StockConditionMapper stockConditionMapper;

    @Autowired
    private BenchmarkService benchmarkService;

    public HistoryScoreVO score(String code, String term) {
        StockHistoryPosition h = historyPositionMapper.getByTerm(code, term);
        if (h == null) {
            return null;
        }

        HistoryScoreVO vo = new HistoryScoreVO();
        vo.setCode(code);
        vo.setTerm(term);
        vo.setProfit(h.getProfit() == null ? 0 : h.getProfit().doubleValue());
        vo.setHoldDays(h.getHoldTime() == null ? 0 : h.getHoldTime());
        vo.setTradeCount(h.getTradeCount() == null ? 0 : h.getTradeCount());

        String openDay = toDay(h.getOpenTime());
        String closeDay = toDay(h.getCloseTime());

        // ===== 持仓期内的逐日数据：平均市值 / 峰值市值 / 最大浮亏 =====
        List<StockPositionDay> days = positionDayMapper.getByCode(code);
        List<StockPositionDay> inTerm = new ArrayList<>();
        for (StockPositionDay d : days) {
            if (d.getDay() == null || d.getVol() == null || d.getVol() <= 0) {
                continue;
            }
            if (openDay != null && d.getDay().compareTo(openDay) < 0) {
                continue;
            }
            if (closeDay != null && d.getDay().compareTo(closeDay) > 0) {
                continue;
            }
            inTerm.add(d);
        }

        double sumMv = 0;
        double peakMv = 0;
        for (StockPositionDay d : inTerm) {
            double close = d.getClosePrice() == null ? 0 : d.getClosePrice().doubleValue();
            double mv = close * d.getVol();
            sumMv += mv;
            peakMv = Math.max(peakMv, mv);
        }
        double avgMv = inTerm.isEmpty() ? 0 : sumMv / inTerm.size();

        // 最大浮亏：按「持仓浮亏 ÷ 峰值市值」计算，而不是 (收盘价 − 成本)/成本。
        // 后者在「清仓前只剩 100 股」这类日子里会失真：成本按 (累计支出−累计收入)/剩余股数 算，
        // 剩余股数很小的时候成本会被放大到几千块（002410 曾出现 2505 的成本 vs 10.6 的股价，
        // 算出 -99.6% 的假回撤）。
        double maxDrawdown = 0;
        if (peakMv > 0) {
            for (StockPositionDay d : inTerm) {
                if (d.getAvgCost() == null) {
                    continue;
                }
                double close = d.getClosePrice() == null ? 0 : d.getClosePrice().doubleValue();
                double unrealized = (close - d.getAvgCost().doubleValue()) * d.getVol();
                double r = unrealized / peakMv;
                if (r < maxDrawdown) {
                    maxDrawdown = Math.max(-1.0, r);
                }
            }
        }
        vo.setAvgMarketValue(round(avgMv));
        vo.setPeakMarketValue(round(peakMv));
        vo.setMaxDrawdown(round(maxDrawdown));

        // 收益率：盈亏 ÷ 峰值持仓市值。
        // 不用「平均每日市值」：持仓规模前后差异大时，平均会被大量小额日摊薄，
        // 出现 -183% 这种不可读的结果（002127）；峰值更接近"这笔交易最多占用过多少钱"。
        double rawReturn = peakMv > 0 ? vo.getProfit() / peakMv : 0;
        double returnRate = Math.max(-1.0, Math.min(2.0, rawReturn));
        vo.setReturnRate(round(returnRate));

        // ===== 基准（沪深300）与超额收益 =====
        Double bench = null;
        if (openDay != null && closeDay != null) {
            bench = benchmarkService.returnBetween(openDay, closeDay);
        }
        vo.setBenchmarkRate(bench == null ? null : round(bench));
        Double excess = bench == null ? null : returnRate - bench;
        vo.setExcessReturn(excess == null ? null : round(excess));

        // ===== 费用与换手 =====
        List<TradeDetail> trades = tradeDetailMapper.getByCodeAndTerm(code, term);
        if (CollectionUtils.isEmpty(trades)) {
            trades = new ArrayList<>();
        }
        double fees = 0;
        for (TradeDetail t : trades) {
            fees += num(t.getCommission()) + num(t.getTax()) + num(t.getTransFee());
        }
        vo.setFeeTotal(round(fees));
        vo.setFeeRatio(avgMv > 0 ? round(fees / avgMv) : 0);
        int months = Math.max(1, Math.round(vo.getHoldDays() / 30f));
        vo.setTradesPerMonth(round(trades.size() / (double) months));

        // ===== 执行质量：买入价 / 卖出价在当日区间的位置 =====
        TradeDetail firstBuy = null;
        TradeDetail lastSell = null;
        for (TradeDetail t : trades) {
            if (Boolean.TRUE.equals(t.getOpt()) && firstBuy == null) {
                firstBuy = t;
            }
            if (Boolean.FALSE.equals(t.getOpt())) {
                lastSell = t;
            }
        }
        double buyPct = percentileInDay(firstBuy, code);
        double sellPct = percentileInDay(lastSell, code);
        vo.setBuyPercentile(round(buyPct));
        vo.setSellPercentile(round(sellPct));
        double execQuality = ((1 - buyPct) + sellPct) / 2;

        // ===== 绝对盈亏：历史分位 =====
        double profitPct = profitPercentile(vo.getProfit());
        vo.setProfitPercentile(round(profitPct));

        // ===== 打分（各维度 0~1，再乘权重） =====
        double sExcess = excess == null ? 0.4 : clamp01(lerp(excess,
                new double[]{-0.30, 0, 0.15, 0.50},
                new double[]{0, 0.40, 0.75, 1.0}));
        double sReturn = clamp01(lerp(returnRate,
                new double[]{-0.50, 0, 0.15, 0.50, 1.0},
                new double[]{0, 0.40, 0.70, 0.90, 1.0}));
        double sRisk = clamp01(lerp(maxDrawdown,
                new double[]{-0.50, -0.30, -0.15, -0.05},
                new double[]{0, 0.40, 0.75, 1.0}));
        double sExec = clamp01(execQuality);
        double sProfit = clamp01(profitPct);
        double sFee = clamp01(lerp(vo.getFeeRatio(),
                new double[]{0.005, 0.02, 0.05},
                new double[]{1.0, 0.6, 0.0}));
        double sTurn = clamp01(lerp(vo.getTradesPerMonth(),
                new double[]{1, 4, 10},
                new double[]{1.0, 0.6, 0.2}));
        double sCost = 0.7 * sFee + 0.3 * sTurn;

        vo.getDimensionScores().put("超额收益", round(sExcess * 25));
        vo.getDimensionScores().put("收益率", round(sReturn * 20));
        vo.getDimensionScores().put("风险控制", round(sRisk * 20));
        vo.getDimensionScores().put("执行质量", round(sExec * 15));
        vo.getDimensionScores().put("绝对盈亏", round(sProfit * 10));
        vo.getDimensionScores().put("成本磨损", round(sCost * 10));

        double total = vo.getDimensionScores().values().stream().mapToDouble(Double::doubleValue).sum();
        vo.setTotalScore(round(total));
        vo.setScoreDescription(describe(total, vo, bench == null));
        return vo;
    }

    /** 分档说明 */
    private String describe(double total, HistoryScoreVO vo, boolean noBenchmark) {
        StringBuilder sb = new StringBuilder();
        if (total >= 85) {
            sb.append("优秀的交易：收益与风险控制都不错。");
        } else if (total >= 70) {
            sb.append("良好的交易，仍有优化空间。");
        } else if (total >= 55) {
            sb.append("一般水平的交易，需要复盘。");
        } else if (total >= 40) {
            sb.append("较差的交易，问题较明显。");
        } else {
            sb.append("很差的交易，建议逐项分析原因。");
        }
        if (noBenchmark) {
            sb.append(" （基准数据缺失，超额收益按中性计）");
        }
        if (vo.getMaxDrawdown() <= -0.3) {
            sb.append(" 持有期最大浮亏超过 30%，入场或止损有问题。");
        }
        if (vo.getFeeRatio() >= 0.02) {
            sb.append(" 费用已吃掉平均持仓的 ").append(Math.round(vo.getFeeRatio() * 100)).append("%，换手过高。");
        }
        if (vo.getSellPercentile() < 0.3) {
            sb.append(" 卖在当日低位，离场时机偏弱。");
        }
        if (vo.getBuyPercentile() > 0.8) {
            sb.append(" 买在当日高位，追高明显。");
        }
        return sb.toString();
    }

    /** 盈亏在历史清仓中的分位（样本不足 20 笔时退化为固定分档） */
    private double profitPercentile(double profit) {
        List<BigDecimal> all = historyPositionMapper.getAllProfits();
        if (all == null || all.size() < 20) {
            if (profit >= 100000) return 1.0;
            if (profit >= 30000) return 0.8;
            if (profit >= 10000) return 0.6;
            if (profit >= 0) return 0.45;
            if (profit >= -10000) return 0.35;
            if (profit >= -50000) return 0.2;
            return 0.05;
        }
        int below = 0;
        for (BigDecimal p : all) {
            if (p != null && p.doubleValue() < profit) {
                below++;
            }
        }
        return below / (double) all.size();
    }

    /** 成交价在当日 [最低, 最高] 中的位置：0=最低，1=最高 */
    private double percentileInDay(TradeDetail td, String code) {
        if (td == null || td.getPrice() == null || td.getTradeTime() == null) {
            return 0.5;
        }
        try {
            String day = td.getTradeTime().toInstant()
                    .atZone(java.time.ZoneId.systemDefault()).toLocalDate().toString();
            StockQuotation q = stockConditionMapper.getByCodeDayFqt(code, day, 0);
            if (q == null || q.getHigh() == null || q.getLow() == null) {
                return 0.5;
            }
            double high = q.getHigh().doubleValue();
            double low = q.getLow().doubleValue();
            if (high - low <= 0) {
                return 0.5;
            }
            double p = (td.getPrice().doubleValue() - low) / (high - low);
            return Math.max(0, Math.min(1, p));
        } catch (Exception e) {
            return 0.5;
        }
    }

    /** 分段线性插值：x 落在 xs 区间内按比例插值，区间外取端点值 */
    private static double lerp(double x, double[] xs, double[] ys) {
        if (x <= xs[0]) {
            return ys[0];
        }
        for (int i = 1; i < xs.length; i++) {
            if (x <= xs[i]) {
                double t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
                return ys[i - 1] + t * (ys[i] - ys[i - 1]);
            }
        }
        return ys[ys.length - 1];
    }

    private static double clamp01(double v) {
        return Math.max(0, Math.min(1, v));
    }

    private static double num(BigDecimal v) {
        return v == null ? 0 : v.doubleValue();
    }

    private static double round(double v) {
        return Math.round(v * 10000) / 10000.0;
    }

    private static String toDay(java.util.Date d) {
        return d == null ? null : d.toInstant().atZone(java.time.ZoneId.systemDefault()).toLocalDate().format(DATE);
    }
}
