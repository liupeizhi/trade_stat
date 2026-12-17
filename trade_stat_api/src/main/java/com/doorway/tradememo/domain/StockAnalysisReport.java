package com.doorway.tradememo.domain;

import lombok.Data;

import java.math.BigDecimal;
import java.util.Date;

/**
 * AI 个股分析报告（对应 stock_analysis_report 表）。
 */
@Data
public class StockAnalysisReport {

    private String id;

    private String code;

    private String name;

    private String focus;

    /** 报告正文（markdown） */
    private String content;

    /** 关键价位摘要 */
    private String summary;

    private BigDecimal closePrice;

    /** 生成时的关键价位快照（JSON） */
    private String levelsJson;

    /** 生成时的排雷量化数据快照（JSON） */
    private String riskJson;

    /** 生成时的舆情量化数据快照（JSON） */
    private String sentimentJson;

    /** 生成时的产业链与行业地位数据快照（JSON） */
    private String industryChainJson;

    private Date createdTime;
}
