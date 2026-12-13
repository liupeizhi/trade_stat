package com.doorway.tradememo.domain;

import lombok.Data;

import java.math.BigDecimal;

/** 全市场日 K（stock_daily_kline）。 */
@Data
public class StockDailyKline {
    private String code;
    private String day;
    private BigDecimal open;
    private BigDecimal high;
    private BigDecimal low;
    private BigDecimal close;
    private BigDecimal volume;
    private BigDecimal amount;
}
