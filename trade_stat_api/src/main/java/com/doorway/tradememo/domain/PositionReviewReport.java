package com.doorway.tradememo.domain;

import lombok.Data;

import java.util.Date;

/**
 * 清仓交易 AI 复盘（position_review_report）。
 */
@Data
public class PositionReviewReport {

    private String id;

    private String code;

    /** 持仓期数（以开仓日期为准） */
    private String term;

    private Date openTime;

    private Date closeTime;

    /** 最大持仓市值（收益率分母） */
    private java.math.BigDecimal peakMarketValue;

    /** 收益率 = 最终收益 / 最大持仓市值 */
    private java.math.BigDecimal profitRate;

    /** AI 复盘正文（markdown） */
    private String content;

    private Date createdTime;

    private Date updatedTime;
}
