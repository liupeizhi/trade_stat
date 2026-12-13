package com.doorway.tradememo.domain;

import lombok.Data;

/** 同花顺二级行业成分股（industry_member）。 */
@Data
public class IndustryMember {
    private String industryCode;
    private String industryName;
    private String stockCode;
    private String stockName;
}
