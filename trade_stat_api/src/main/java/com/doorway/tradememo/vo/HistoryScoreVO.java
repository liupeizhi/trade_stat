package com.doorway.tradememo.vo;

import lombok.Data;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 单笔历史清仓交易的评分（新版口径）。
 *
 * <p>六个维度（共 100 分）：
 * <pre>
 *   超额收益   25   （收益率 − 沪深300同期涨幅）
 *   收益率     20   （盈亏 ÷ 平均每日持仓市值）
 *   风险控制   20   （持仓期最大浮亏 MAE）
 *   执行质量   15   （买入分位 + 卖出分位）
 *   绝对盈亏   10   （该笔盈亏在历史清仓中的分位）
 *   成本磨损   10   （费用占平均市值 + 月均交易次数）
 * </pre>
 * 持仓时间不参与评分。
 */
@Data
public class HistoryScoreVO {

    private String code;
    private String term;
    private String name;

    // ===== 原始指标 =====
    /** 盈亏（元） */
    private double profit;
    /** 持有天数 */
    private int holdDays;
    /** 平均每日持仓市值 */
    private double avgMarketValue;
    /** 峰值持仓市值 */
    private double peakMarketValue;
    /** 收益率 = profit / 平均市值（截断到 [-100%, +200%]） */
    private double returnRate;
    /** 沪深300 同期涨幅（取不到时为 null） */
    private Double benchmarkRate;
    /** 超额收益 = 收益率 − 基准涨幅 */
    private Double excessReturn;
    /** 持仓期最大浮亏（负数，如 -0.68 表示最惨时浮亏 68%） */
    private double maxDrawdown;
    /** 费用合计（手续费 + 印花税 + 过户费） */
    private double feeTotal;
    /** 费用 ÷ 平均市值 */
    private double feeRatio;
    /** 月均交易次数 */
    private double tradesPerMonth;
    /** 交易笔数 */
    private int tradeCount;
    /** 买入价在当日区间的位置（0=最低，1=最高） */
    private double buyPercentile;
    /** 卖出价在当日区间的位置 */
    private double sellPercentile;
    /** 该笔盈亏在历史清仓中的分位（0~1） */
    private double profitPercentile;

    // ===== 评分 =====
    /** 各维度得分（已按权重折算成分数） */
    private Map<String, Double> dimensionScores = new LinkedHashMap<>();
    private double totalScore;
    private String scoreDescription;
}
