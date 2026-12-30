package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockWatchlistHistory;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.Date;
import java.util.List;

@Mapper
@Component
public interface StockWatchlistHistoryMapper {

    @Insert("insert into stock_watchlist_history (code, event_type, event_time) values (#{code}, #{eventType}, #{eventTime})")
    int insert(@Param("code") String code, @Param("eventType") String eventType, @Param("eventTime") Date eventTime);

    @Select("select id, code, event_type, event_time from stock_watchlist_history where code=#{code} order by event_time asc, id asc")
    List<StockWatchlistHistory> listByCode(@Param("code") String code);
}
