package com.doorway.tradememo.domain;

import lombok.Data;

import java.math.BigDecimal;

/** 每日个股指标（stock_daily_metric）。 */
@Data
public class StockDailyMetric {
    private String day;
    private String code;
    private BigDecimal pct;
    private BigDecimal turnoverRate;
    private BigDecimal volRatio;
    private BigDecimal totalMv;
    private BigDecimal floatMv;
}
