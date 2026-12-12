package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.PositionReviewReport;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

@Mapper
@Component
public interface PositionReviewReportMapper {

    @Select("select id, code, term, open_time, close_time, content, peak_market_value, profit_rate,"
            + " created_time, updated_time"
            + " from position_review_report where code=#{code} and open_time=#{openTime} limit 1")
    PositionReviewReport get(@Param("code") String code, @Param("openTime") String openTime);

    /** 任务管理页：最近复盘摘要（不取全文） */
    @Select("select id, code, term, open_time, close_time, updated_time,"
            + " char_length(content) as chars,"
            + " left(replace(content, char(10), ' '), 120) as preview"
            + " from position_review_report order by updated_time desc limit #{limit}")
    java.util.List<java.util.Map<String, Object>> recentSummaries(@Param("limit") int limit);

    @Select("select content from position_review_report where id=#{id}")
    String contentById(@Param("id") String id);

    /** 同一笔清仓（code + open_time）只保留一份报告 */
    @Insert("insert into position_review_report (id, code, term, open_time, close_time, content,"
            + " peak_market_value, profit_rate)"
            + " values (#{id}, #{code}, #{term}, #{openTime}, #{closeTime}, #{content},"
            + " #{peakMarketValue}, #{profitRate})"
            + " on duplicate key update term=values(term), close_time=values(close_time),"
            + " content=values(content), peak_market_value=values(peak_market_value),"
            + " profit_rate=values(profit_rate), updated_time=now()")
    int upsert(PositionReviewReport report);
}
