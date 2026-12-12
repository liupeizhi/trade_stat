package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.ConceptMember;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface ConceptMemberMapper {

    @Insert({"<script>",
            "insert into concept_member (concept_code, stock_code, stock_name) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.conceptCode}, #{it.stockCode}, #{it.stockName})",
            "</foreach>",
            " on duplicate key update stock_name=values(stock_name)",
            "</script>"})
    int upsertBatch(@Param("list") List<ConceptMember> list);

    @Select("select concept_code, stock_code, stock_name from concept_member"
            + " where concept_code=#{code} order by stock_code")
    List<ConceptMember> listByConcept(@Param("code") String code);

    @Select("select distinct concept_code from concept_member")
    java.util.List<String> listConceptCodes();

    @Select("select max(updated_time) from concept_member where concept_code=#{code}")
    java.util.Date lastUpdate(@Param("code") String code);

    @Delete("delete from concept_member where concept_code=#{code}")
    int deleteByConcept(@Param("code") String code);
}
