package com.doorway.tradememo.domain;

import lombok.Data;

/** 市场看板股票池行（market_stock_universe）。 */
@Data
public class MarketUniverseRow {
    private String code;
    private String name;
    private String day;
}
