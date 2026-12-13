package com.doorway.tradememo.mapper;

import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

@Mapper
@Component
public interface DashboardSettingMapper {

    @Select("select v from dashboard_setting where k=#{k}")
    String get(@Param("k") String k);

    @Insert("insert into dashboard_setting (k, v) values (#{k}, #{v})"
            + " on duplicate key update v=values(v)")
    int save(@Param("k") String k, @Param("v") String v);
}
