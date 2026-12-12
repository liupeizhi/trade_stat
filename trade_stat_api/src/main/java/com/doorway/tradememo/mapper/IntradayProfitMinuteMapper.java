package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.IntradayProfitMinute;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface IntradayProfitMinuteMapper {

    @Insert({"<script>",
            "insert into intraday_profit_minute (day, minute, total_profit, current_profit, market_value, position_count) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.day}, #{it.minute}, #{it.totalProfit}, #{it.currentProfit}, #{it.marketValue}, #{it.positionCount})",
            "</foreach>",
            " on duplicate key update total_profit=values(total_profit), current_profit=values(current_profit),",
            "  market_value=values(market_value), position_count=values(position_count)",
            "</script>"})
    int upsertBatch(@Param("list") List<IntradayProfitMinute> list);

    @Select("select day, minute, total_profit, current_profit, market_value, position_count"
            + " from intraday_profit_minute where day=#{day} order by minute asc")
    List<IntradayProfitMinute> listByDay(@Param("day") String day);

    @Select("select distinct day from intraday_profit_minute order by day desc limit #{limit}")
    List<String> recentDays(@Param("limit") int limit);
}
