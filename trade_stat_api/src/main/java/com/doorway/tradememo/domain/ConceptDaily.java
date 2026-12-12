package com.doorway.tradememo.domain;

import lombok.Data;

import java.math.BigDecimal;

/** 概念每日快照（concept_daily）。 */
@Data
public class ConceptDaily {
    private String day;
    private String code;
    private String name;
    private BigDecimal pct;
    private BigDecimal amount;
    private BigDecimal mainInflow;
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
