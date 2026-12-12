package com.doorway.tradememo.domain;

import lombok.Data;

/** 概念成分股（concept_member）。 */
@Data
public class ConceptMember {
    private String conceptCode;
    private String stockCode;
    private String stockName;
}
