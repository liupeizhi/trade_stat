package com.doorway.tradememo.domain;

import lombok.Data;

import java.math.BigDecimal;

/** 连板梯队原始池（limit_pool_daily，按日持久化）。 */
@Data
public class LimitPoolDaily {
    private String day;
    /** ZT=涨停池 / ZB=炸板池 / DT=跌停池 */
    private String poolType;
    private String code;
    private Integer market;
    private String name;
    private BigDecimal price;
    private BigDecimal changePct;
    /** ZT: lbc；DT: days */
    private Integer boards;
    private String industry;
    private BigDecimal sealFund;
    private Integer firstSealTime;
    private Integer lastSealTime;
    private Integer brokenTimes;
    private Integer ztDays;
    private Integer ztCount;
}
