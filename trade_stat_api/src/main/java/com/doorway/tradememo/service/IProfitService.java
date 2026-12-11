package com.doorway.tradememo.service;

import com.doorway.tradememo.vo.ProfitVO;
import com.doorway.tradememo.vo.StockStatVO;

import java.util.List;
import java.util.Map;

/**
 * 收益
 * Author:liupz
 * Date:2022/4/9
 */
public interface IProfitService {


    /**
     * 历史总收益
     */
    ProfitVO getBeforeTodayProfits();

    ProfitVO getTodayProfits();

    /**
     * 当周总收益
     * @return flow
     */
    ProfitVO getThisWeekProfit();

    /**
     * 当月总收益
     * @return flow
     */
    ProfitVO getThisMonthProfit();

    /**
     * 股票收益分布
     * @return <code,profit>
     */
    Map<String,Double> getStockProfits();


    /**
     * 每股每周期收益
     * @param code stockCode
     * @param period 周期
     * @return <time,flow>
     */
    Map<String,ProfitVO> getStockPeriodProfits(String code,String period,String start,String end);

    Map<String,List<ProfitVO>> getStockPositionDays(String code, String start, String end);

    /**
     * 盈亏日历：按 日/月/年 聚合当日盈亏。
     *
     * @param unit day / month / year
     * @param start 起（含）
     * @param end   止（含）
     * @return key = yyyy-MM-dd / yyyy-MM / yyyy，value = 该周期盈亏合计
     */
    Map<String, Double> getProfitCalendar(String unit, String start, String end);

    /**
     * 每只股票的综合统计（累计盈亏 / 成交笔数 / 交易流水 / 持仓天数），用于盈亏分析页。
     */
    List<StockStatVO> getStockStats();



}
