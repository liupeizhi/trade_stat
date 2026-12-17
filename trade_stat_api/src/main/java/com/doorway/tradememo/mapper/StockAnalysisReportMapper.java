package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockAnalysisReport;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface StockAnalysisReportMapper {

    @Insert("insert into stock_analysis_report "
            + "(id, code, name, focus, content, summary, close_price, levels_json, risk_json, sentiment_json, industry_chain_json, created_time) values "
            + "(#{id}, #{code}, #{name}, #{focus}, #{content}, #{summary}, #{closePrice}, #{levelsJson}, #{riskJson}, #{sentimentJson}, #{industryChainJson}, now())")
    int insert(StockAnalysisReport report);

    /** 任务管理页：最近报告摘要（不取全文） */
    @Select("select id, code, name, created_time, char_length(content) as chars,"
            + " left(replace(content, char(10), ' '), 120) as preview"
            + " from stock_analysis_report order by created_time desc limit #{limit}")
    java.util.List<java.util.Map<String, Object>> recentSummaries(@Param("limit") int limit);

    @Select("select content from stock_analysis_report where id=#{id}")
    String contentById(@Param("id") String id);

    @Select("select * from stock_analysis_report order by created_time desc limit #{limit}")
    List<StockAnalysisReport> list(@Param("limit") int limit);

    @Select("select * from stock_analysis_report where id = #{id}")
    StockAnalysisReport getById(@Param("id") String id);

    @Delete("delete from stock_analysis_report where id = #{id}")
    int delete(@Param("id") String id);
}
