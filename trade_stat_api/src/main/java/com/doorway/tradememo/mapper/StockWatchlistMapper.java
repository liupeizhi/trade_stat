package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockWatchlist;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface StockWatchlistMapper {

    @Select("select id, code, name, created_time from stock_watchlist order by created_time desc, id desc")
    List<StockWatchlist> list();

    @Select("select id, code, name, created_time from stock_watchlist where code=#{code} limit 1")
    StockWatchlist get(@Param("code") String code);

    @Insert("insert into stock_watchlist (code, name) values (#{code}, #{name})"
            + " on duplicate key update name=values(name)")
    int upsert(@Param("code") String code, @Param("name") String name);

    @Delete("delete from stock_watchlist where code=#{code}")
    int delete(@Param("code") String code);
}
