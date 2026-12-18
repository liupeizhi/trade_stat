package com.doorway.tradememo.domain;

import lombok.Data;

import java.util.Date;

/** 人气热股日快照（hot_stock_rank）。 */
@Data
public class HotStockRank {
    private Long id;
    private String platform;
    private String day;
    private Integer rankNo;
    private String code;
    private String name;
    private Double price;
    private Double pct;
    private String heatText;
    private Integer rankChg;
    private String industry;
    private String concepts;
    private String tag;
    private String extra;
    private Date fetchedTime;
}
