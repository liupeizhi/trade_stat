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
            + "(id, code, name, focus, content, summary, close_price, levels_json, created_time) values "
            + "(#{id}, #{code}, #{name}, #{focus}, #{content}, #{summary}, #{closePrice}, #{levelsJson}, now())")
    int insert(StockAnalysisReport report);

    @Select("select * from stock_analysis_report order by created_time desc limit #{limit}")
    List<StockAnalysisReport> list(@Param("limit") int limit);

    @Select("select * from stock_analysis_report where id = #{id}")
    StockAnalysisReport getById(@Param("id") String id);

    @Delete("delete from stock_analysis_report where id = #{id}")
    int delete(@Param("id") String id);
}
