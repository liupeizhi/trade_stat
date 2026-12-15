package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.ConceptDaily;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface ConceptDailyMapper {

    @Insert({"<script>",
            "insert into concept_daily (day, code, name, pct, amount, main_inflow, up_count, down_count,",
            " flat_count, member_count, leader_name, leader_code, leader_pct, heat_score, risk_score) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.day}, #{it.code}, #{it.name}, #{it.pct}, #{it.amount}, #{it.mainInflow},",
            "  #{it.upCount}, #{it.downCount}, #{it.flatCount}, #{it.memberCount}, #{it.leaderName},",
            "  #{it.leaderCode}, #{it.leaderPct}, #{it.heatScore}, #{it.riskScore})",
            "</foreach>",
            " on duplicate key update name=values(name), pct=values(pct), amount=values(amount),",
            "  main_inflow=values(main_inflow), up_count=values(up_count), down_count=values(down_count),",
            "  flat_count=values(flat_count), member_count=values(member_count),",
            "  leader_name=values(leader_name), leader_code=values(leader_code),",
            "  leader_pct=values(leader_pct), heat_score=values(heat_score), risk_score=values(risk_score)",
            "</script>"})
    int upsertBatch(@Param("list") List<ConceptDaily> list);

    /** 回填专用：只写 pct/成交额，不覆盖已有的完整快照字段 */
    @Insert({"<script>",
            "insert into concept_daily (day, code, name, pct, amount) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.day}, #{it.code}, #{it.name}, #{it.pct}, #{it.amount})",
            "</foreach>",
            " on duplicate key update name=values(name), pct=values(pct), amount=values(amount)",
            "</script>"})
    int upsertPctBatch(@Param("list") List<ConceptDaily> list);

    @Select("select day, code, name, pct, amount, main_inflow, up_count, down_count, flat_count,"
            + " member_count, leader_name, leader_code, leader_pct, heat_score, risk_score"
            + " from concept_daily where day=#{day} order by pct desc")
    List<ConceptDaily> listByDay(@Param("day") String day);

    @Select("select distinct day from concept_daily order by day desc limit #{limit}")
    List<String> recentDays(@Param("limit") int limit);

    @Select("select name from concept_daily where code=#{code} order by day desc limit 1")
    String nameOfConcept(@Param("code") String code);

    @Select("select max(day) from concept_daily where day <= #{day}")
    String latestDayBefore(@Param("day") String day);

    @Select("select max(day) from concept_daily")
    String maxDay();

    /** 概念数量最多的一天（用于 ulist 兜底时拿全量概念代码，避免用部分快照做底） */
    @Select("select day from concept_daily group by day order by count(*) desc, day desc limit 1")
    String fullestDay();

    @Select("select code, max(name) as name from concept_daily group by code")
    List<java.util.Map<String, Object>> allNames();

    /** 只插入缺失的 (day, code) 行，不覆盖已有真实快照 */
    @Insert({"<script>",
            "insert ignore into concept_daily (day, code, name, pct, amount) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.day}, #{it.code}, #{it.name}, #{it.pct}, #{it.amount})",
            "</foreach>",
            "</script>"})
    int insertPctIgnoreBatch(@Param("list") List<ConceptDaily> list);

    /** 不晚于指定日期的最近一个有快照的交易日 */
    @Select("select max(day) from concept_daily where day <= #{day}")
    String nearestDay(@Param("day") String day);

    @Select({"<script>",
            "select day, code, name, pct, amount, main_inflow, up_count, down_count, flat_count,",
            " member_count, leader_name, leader_code, leader_pct, heat_score, risk_score",
            " from concept_daily where day in",
            "<foreach collection='days' item='d' open='(' separator=',' close=')'>#{d}</foreach>",
            " order by day desc, pct desc",
            "</script>"})
    List<ConceptDaily> listByDays(@Param("days") List<String> days);
}
