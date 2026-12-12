package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockIntradayMinute;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface StockIntradayMinuteMapper {

    /**
     * 批量 upsert 分钟数据。
     * 依赖唯一索引 uk_code_day_minute(code, day, minute)：重复归档只更新价格/量。
     */
    @Insert({"<script>",
            " insert into stock_intraday_minute (code, day, minute, price, pre_close, volume) values",
            "<foreach collection='list' item='it' separator=','>",
            "  (#{it.code}, #{it.day}, #{it.minute}, #{it.price}, #{it.preClose}, #{it.volume})",
            "</foreach>",
            " on duplicate key update",
            "   price=values(price), pre_close=values(pre_close), volume=values(volume)",
            "</script>"})
    int upsertBatch(@Param("list") List<StockIntradayMinute> list);

    /** 已归档的交易日（倒序） */
    @Select("select distinct day from stock_intraday_minute where code=#{code} order by day desc")
    List<String> listDays(@Param("code") String code);

    /** 某交易日全部分钟数据（升序） */
    @Select("select code, day, minute, price, pre_close, volume from stock_intraday_minute"
            + " where code=#{code} and day=#{day} order by minute asc")
    List<StockIntradayMinute> listByDay(@Param("code") String code, @Param("day") String day);

    @Select("select count(1) from stock_intraday_minute where day=#{day}")
    int countByDay(@Param("day") String day);
}
