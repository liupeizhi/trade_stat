package com.doorway.tradememo.vo;

import lombok.Data;

import java.util.ArrayList;
import java.util.List;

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

    /** 取不到分时数据的股票 */
    private List<String> missing = new ArrayList<>();

    /** 参与计算的持仓数 */
    private int positionCount;
}
