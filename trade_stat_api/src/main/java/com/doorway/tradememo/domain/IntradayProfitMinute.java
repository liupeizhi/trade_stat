package com.doorway.tradememo.domain;

import lombok.Data;

import java.math.BigDecimal;

/** 分时盈亏快照（intraday_profit_minute）。 */
@Data
public class IntradayProfitMinute {
    private String day;
    private String minute;
    private BigDecimal totalProfit;
    private BigDecimal currentProfit;
    private BigDecimal marketValue;
    private Integer positionCount;
}
