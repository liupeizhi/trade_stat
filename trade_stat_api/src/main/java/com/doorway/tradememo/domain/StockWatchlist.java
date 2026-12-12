package com.doorway.tradememo.domain;

import lombok.Data;

import java.util.Date;

/** 自选股（stock_watchlist）。 */
@Data
public class StockWatchlist {
    private Long id;
    private String code;
    private String name;
    private Date createdTime;
}
