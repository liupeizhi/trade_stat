package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockDailyMetric;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface StockDailyMetricMapper {

    @Insert({"<script>",
            "insert into stock_daily_metric (day, code, pct, turnover_rate, vol_ratio, total_mv, float_mv) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.day}, #{it.code}, #{it.pct}, #{it.turnoverRate}, #{it.volRatio}, #{it.totalMv}, #{it.floatMv})",
            "</foreach>",
            " on duplicate key update pct=values(pct), turnover_rate=values(turnover_rate), vol_ratio=values(vol_ratio), total_mv=values(total_mv), float_mv=values(float_mv)",
            "</script>"})
    int upsertBatch(@Param("list") List<StockDailyMetric> list);

    @Select("select code, pct, turnover_rate, vol_ratio, total_mv, float_mv from stock_daily_metric where day=#{day}")
    List<StockDailyMetric> listByDay(@Param("day") String day);

    @Select("select max(day) from stock_daily_metric")
    String maxDay();
}
