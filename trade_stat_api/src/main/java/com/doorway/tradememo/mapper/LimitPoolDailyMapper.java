package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.LimitPoolDaily;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface LimitPoolDailyMapper {

    @Insert({"<script>",
            "insert into limit_pool_daily (day, pool_type, code, market, name, price, change_pct, boards,",
            " industry, seal_fund, first_seal_time, last_seal_time, broken_times, zt_days, zt_count) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.day}, #{it.poolType}, #{it.code}, #{it.market}, #{it.name}, #{it.price}, #{it.changePct},",
            "  #{it.boards}, #{it.industry}, #{it.sealFund}, #{it.firstSealTime}, #{it.lastSealTime},",
            "  #{it.brokenTimes}, #{it.ztDays}, #{it.ztCount})",
            "</foreach>",
            " on duplicate key update market=values(market), name=values(name), price=values(price),",
            "  change_pct=values(change_pct), boards=values(boards), industry=values(industry),",
            "  seal_fund=values(seal_fund), first_seal_time=values(first_seal_time),",
            "  last_seal_time=values(last_seal_time), broken_times=values(broken_times),",
            "  zt_days=values(zt_days), zt_count=values(zt_count)",
            "</script>"})
    int upsertBatch(@Param("list") List<LimitPoolDaily> list);

    @Select("select day, pool_type, code, market, name, price, change_pct, boards, industry,"
            + " seal_fund, first_seal_time, last_seal_time, broken_times, zt_days, zt_count"
            + " from limit_pool_daily where day=#{day} and pool_type=#{type} order by code")
    List<LimitPoolDaily> listByDayType(@Param("day") String day, @Param("type") String type);

    @Select("select max(day) from limit_pool_daily")
    String maxDay();

    @Select("select max(day) from limit_pool_daily where day < #{day}")
    String maxDayBefore(@Param("day") String day);

    @Select("select distinct day from limit_pool_daily order by day desc limit #{limit}")
    List<String> recentDays(@Param("limit") int limit);
}
