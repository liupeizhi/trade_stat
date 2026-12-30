package com.doorway.tradememo.mapper;

import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

@Mapper
@Component
public interface ScreenerFeatureCacheMapper {

    @Select("select data from screener_feature_snapshot where day=#{day} limit 1")
    String getData(@Param("day") String day);

    @Insert("insert into screener_feature_snapshot (day, data, updated_time) values (#{day}, #{data}, now())"
            + " on duplicate key update data=values(data), updated_time=now()")
    int save(@Param("day") String day, @Param("data") String data);

    @Delete("delete from screener_feature_snapshot where day < #{day}")
    int deleteBefore(@Param("day") String day);

    @Select("select day, updated_time from screener_feature_snapshot order by day desc limit 1")
    java.util.Map<String, Object> latest();
}
