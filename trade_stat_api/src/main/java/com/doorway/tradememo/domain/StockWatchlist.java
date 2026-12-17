package com.doorway.tradememo.domain;

import lombok.Data;

import java.util.Date;

/** 自选股（stock_watchlist）。 */
@Data
public class StockWatchlist {
    private Long id;
    private String code;
    private String name;
    /** 是否持有过（历史清仓/清仓自动加入的自选股） */
    private Boolean everHeld;
    private Date createdTime;
}
