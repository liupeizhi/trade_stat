package com.doorway.tradememo.mapper;

import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface MarketDashboardMapper {

    @Insert("insert into market_dashboard_daily (day, data_json) values (#{day}, #{data})"
            + " on duplicate key update data_json=values(data_json), updated_time=now()")
    int save(@Param("day") String day, @Param("data") String data);

    @Select("select data_json from market_dashboard_daily where day=#{day}")
    String get(@Param("day") String day);

    @Select("select day from market_dashboard_daily order by day desc limit 1")
    String latestDay();

    @Select("select day from market_dashboard_daily order by day desc limit #{limit}")
    List<String> recentDays(@Param("limit") int limit);

    @Select("select layout_json from dashboard_layout where id=1")
    String getLayout();

    @Insert("insert into dashboard_layout (id, layout_json) values (1, #{layout})"
            + " on duplicate key update layout_json=values(layout_json), updated_time=now()")
    int saveLayout(@Param("layout") String layout);
}
