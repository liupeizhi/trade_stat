package com.doorway.tradememo.domain;

import lombok.Data;

import java.math.BigDecimal;

/** 行业每日快照（industry_daily，由行业成分股日K聚合）。 */
@Data
public class IndustryDaily {
    private String day;
    private String code;
    private String name;
    private BigDecimal pct;
    private BigDecimal amount;
    private Integer upCount;
    private Integer downCount;
    private Integer flatCount;
    private Integer memberCount;
    private String leaderName;
    private String leaderCode;
    private BigDecimal leaderPct;
    private BigDecimal heatScore;
    private BigDecimal riskScore;
}
