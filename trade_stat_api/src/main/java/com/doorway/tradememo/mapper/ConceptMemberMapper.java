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

    @Select({"<script>",
            "select concept_code, stock_code, stock_name from concept_member where concept_code in ",
            "<foreach item='it' collection='codes' open='(' separator=',' close=')'>#{it}</foreach>",
            "</script>"})
    java.util.List<com.doorway.tradememo.domain.ConceptMember> listByConcepts(@Param("codes") java.util.List<String> codes);

    @Select("select distinct d.name from concept_member m"
            + " join (select code, max(name) as name from concept_daily group by code) d on d.code = m.concept_code"
            + " where m.stock_code = #{code} order by d.name")
    java.util.List<String> listConceptNamesByStock(@Param("code") String code);

    @Select({"<script>",
            "select concept_code as conceptCode, count(*) as cnt from concept_member where concept_code in ",
            "<foreach item='it' collection='codes' open='(' separator=',' close=')'>#{it}</foreach>",
            " group by concept_code",
            "</script>"})
    java.util.List<java.util.Map<String, Object>> countByCodes(@Param("codes") java.util.List<String> codes);

    @Delete("delete from concept_member where concept_code=#{code}")
    int deleteByConcept(@Param("code") String code);
}
