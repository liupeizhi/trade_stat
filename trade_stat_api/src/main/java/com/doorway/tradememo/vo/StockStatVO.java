package com.doorway.tradememo.vo;

import lombok.Data;

/**
 * 单只股票的综合统计（盈亏分析页用）。
 */
@Data
public class StockStatVO {

    private String code;

    /** 累计盈亏（sum(day_profit)） */
    private double profit;

    /** 成交笔数 */
    private int tradeCount;

    /** 交易流水：买入额 + 卖出额（不含费用） */
    private double turnover;

    /** 累计持股天数（历次持仓天数之和 + 当前持仓天数） */
    private int holdDays;
}
