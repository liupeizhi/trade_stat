package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.DataSourceSetting;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface DataSourceSettingMapper {

    @Select("select source_key, enabled, api_key, updated_time from data_source_setting")
    List<DataSourceSetting> list();

    @Select("select source_key, enabled, api_key, updated_time from data_source_setting where source_key=#{key}")
    DataSourceSetting get(@Param("key") String key);

    @Insert("insert into data_source_setting (source_key, enabled, api_key) values (#{key}, #{enabled}, #{apiKey})"
            + " on duplicate key update enabled=values(enabled),"
            + " api_key=coalesce(values(api_key), api_key), updated_time=now()")
    int upsert(@Param("key") String key, @Param("enabled") int enabled, @Param("apiKey") String apiKey);
}
