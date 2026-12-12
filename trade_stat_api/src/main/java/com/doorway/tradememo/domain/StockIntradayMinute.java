package com.doorway.tradememo.domain;

import lombok.Data;

/**
 * 分钟分时归档（stock_intraday_minute）。
 *
 * 由收盘后的定时任务把当天分时落库，之后可回看任意已归档交易日。
 */
@Data
public class StockIntradayMinute {

    private String code;

    /** 交易日 yyyy-MM-dd */
    private String day;

    /** 时间 HH:mm */
    private String minute;

    private Double price;

    /** 当日昨收（画基准线用） */
    private Double preClose;

    /** 成交量（手） */
    private Long volume;
}
