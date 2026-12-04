package com.doorway.tradememo.vo;

import lombok.Data;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 当前持仓的当日分时盈亏（供「当前持仓」页面画曲线）。
 */
@Data
public class IntradayProfitVO {

    /** 行情日期 yyyy-MM-dd（未开盘/休市时是上一个交易日） */
    private String day;

    /** 曲线是不是「今天」的数据 */
    private boolean today;

    /** PRE_OPEN / TRADING / BREAK / CLOSED / NO_DATA */
    private String status;

    /** 时间轴 HH:mm（只含有数据的点） */
    private List<String> times = new ArrayList<>();

    /** 与时间轴对应的当日盈亏（元） */
    private List<Double> profits = new ArrayList<>();

    /** 最新一点的当日盈亏 */
    private double dayProfit;

    /** 当前盈亏（相对持仓成本） */
    private double currentProfit;

    /** 当前市值 */
    private double currentMarketValue;

    /** 昨收时的盈亏（相对成本），用于校验 dayProfit = currentProfit - prevCloseProfit */
    private double prevCloseProfit;

    /** 数据更新时间 HH:mm:ss */
    private String updatedAt;

    /**
     * 各持仓最新价（code → 价格）。
     *
     * 前端表格/饼图直接复用这份快照，实现「分时刷新 → 表格和饼图同步刷新」，
     * 不需要再单独请求持仓接口（那份价格来自按代码逐个拉取的分钟线，最多滞后 1 分钟）。
     */
    private Map<String, Double> prices = new LinkedHashMap<>();

    /**
     * 各只股票的当日盈亏（code → 金额）。
     * 当天清仓的股票已经不在持仓里，前端用它展示「已清仓」那一行的当日结果。
     */
    private Map<String, Double> todayProfits = new LinkedHashMap<>();

    /** 各只股票的昨收价（code → 价格），用于计算当日涨跌幅 */
    private Map<String, Double> prevCloses = new LinkedHashMap<>();

    /**
     * 各只股票的当日盈亏比例（code → 比率，0.0123 = +1.23%）。
     * 分母优先用「昨收持仓市值」，新建仓（昨收为 0）时退化为当前市值。
     */
    private Map<String, Double> todayProfitRates = new LinkedHashMap<>();

    /** 取不到分时数据的股票 */
    private List<String> missing = new ArrayList<>();

    /** 参与计算的持仓数 */
    private int positionCount;
}
