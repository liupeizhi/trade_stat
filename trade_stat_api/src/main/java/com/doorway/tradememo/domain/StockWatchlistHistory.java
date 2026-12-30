package com.doorway.tradememo.domain;

import lombok.Data;

import java.util.Date;

/** 自选股加入/删除历史事件。 */
@Data
public class StockWatchlistHistory {
    private Long id;
    private String code;
    /** ADD / REMOVE */
    private String eventType;
    private Date eventTime;
}
