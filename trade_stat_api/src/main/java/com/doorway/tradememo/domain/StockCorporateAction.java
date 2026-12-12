package com.doorway.tradememo.domain;

import lombok.Data;

import java.math.BigDecimal;
import java.util.Date;

/**
 * 分红送转 / 除权除息事件（stock_corporate_action）。
 */
@Data
public class StockCorporateAction {

    private String code;

    /** 除权除息日 yyyy-MM-dd */
    private String exDate;

    /** 每 10 股派息（元，税前） */
    private BigDecimal cashDivPer10;

    /** 每 10 股送转（股） */
    private BigDecimal bonusRatioPer10;

    /** 分配方案原文，如「10派1.40元(含税)」 */
    private String planProfile;

    /** 报告期 yyyy-MM-dd */
    private String reportDate;

    private Date detectedTime;
}
