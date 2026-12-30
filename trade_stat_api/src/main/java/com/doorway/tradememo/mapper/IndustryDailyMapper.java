package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.IndustryDaily;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface IndustryDailyMapper {

    @Insert({"<script>",
            "insert into industry_daily (day, code, name, pct, amount, up_count, down_count, flat_count,",
            " member_count, leader_name, leader_code, leader_pct, heat_score, risk_score) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.day}, #{it.code}, #{it.name}, #{it.pct}, #{it.amount}, #{it.upCount}, #{it.downCount},",
            "  #{it.flatCount}, #{it.memberCount}, #{it.leaderName}, #{it.leaderCode}, #{it.leaderPct},",
            "  #{it.heatScore}, #{it.riskScore})",
            "</foreach>",
            " on duplicate key update name=values(name), pct=values(pct), amount=values(amount),",
            "  up_count=values(up_count), down_count=values(down_count), flat_count=values(flat_count),",
            "  member_count=values(member_count), leader_name=values(leader_name),",
            "  leader_code=values(leader_code), leader_pct=values(leader_pct),",
            "  heat_score=values(heat_score), risk_score=values(risk_score)",
            "</script>"})
    int upsertBatch(@Param("list") List<IndustryDaily> list);

    @Select("select day, code, name, pct, amount, up_count, down_count, flat_count, member_count,"
            + " leader_name, leader_code, leader_pct, heat_score, risk_score"
            + " from industry_daily where day=#{day} order by pct desc")
    List<IndustryDaily> listByDay(@Param("day") String day);

    @Select("select distinct day from industry_daily order by day desc limit #{limit}")
    List<String> recentDays(@Param("limit") int limit);

    @Select("select count(*) from industry_daily where day=#{day}")
    int countByDay(@Param("day") String day);

    @Select("select max(day) from industry_daily")
    String maxDay();

    @Select("select max(day) from industry_daily where day <= #{day}")
    String nearestDay(@Param("day") String day);

    @Select({"<script>",
            "select day, code, name, pct, amount, up_count, down_count, flat_count, member_count,",
            " leader_name, leader_code, leader_pct, heat_score, risk_score",
            " from industry_daily where day in",
            "<foreach collection='days' item='d' open='(' separator=',' close=')'>#{d}</foreach>",
            " order by day desc, pct desc",
            "</script>"})
    List<IndustryDaily> listByDays(@Param("days") List<String> days);
}
