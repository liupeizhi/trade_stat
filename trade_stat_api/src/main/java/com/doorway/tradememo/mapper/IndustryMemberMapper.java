package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.IndustryMember;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface IndustryMemberMapper {

    @Insert({"<script>",
            "insert into industry_member (industry_code, industry_name, stock_code, stock_name) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.industryCode}, #{it.industryName}, #{it.stockCode}, #{it.stockName})",
            "</foreach>",
            " on duplicate key update industry_name=values(industry_name), stock_name=values(stock_name), updated_time=now()",
            "</script>"})
    int upsertBatch(@Param("list") List<IndustryMember> list);

    @Delete("delete from industry_member where industry_code=#{code}")
    int deleteByIndustry(@Param("code") String code);

    @Select("select industry_code, industry_name, stock_code, stock_name from industry_member"
            + " where industry_code=#{code} order by stock_code")
    List<IndustryMember> listByIndustry(@Param("code") String code);

    @Select("select industry_code, industry_name, stock_code, stock_name from industry_member")
    List<IndustryMember> listAll();

    @Select("select max(updated_time) from industry_member")
    java.util.Date lastUpdate();

    @Select("select count(distinct industry_code) as industries, count(*) as members from industry_member")
    java.util.Map<String, Object> coverage();
}
