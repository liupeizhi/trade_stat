package com.doorway.tradememo.domain;

import lombok.Data;

import java.util.Date;

/** 数据源配置（data_source_setting）。 */
@Data
public class DataSourceSetting {
    private String sourceKey;
    private Integer enabled;
    private String apiKey;
    private Date updatedTime;
}
