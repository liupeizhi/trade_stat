package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockWatchlist;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface StockWatchlistMapper {

    @Select("select id, code, name, ever_held, created_time from stock_watchlist order by created_time desc, id desc")
    List<StockWatchlist> list();

    @Select("select id, code, name, ever_held, created_time from stock_watchlist where code=#{code} limit 1")
    StockWatchlist get(@Param("code") String code);

    /** 手动/其他方式加入自选：不标记「持有过」，若已标记则保留标记 */
    @Insert("insert into stock_watchlist (code, name, ever_held) values (#{code}, #{name}, 0)"
            + " on duplicate key update name=coalesce(values(name), name)")
    int upsert(@Param("code") String code, @Param("name") String name);

    /** 清仓/历史清仓自动加入自选：标记「持有过」 */
    @Insert("insert into stock_watchlist (code, name, ever_held) values (#{code}, #{name}, 1)"
            + " on duplicate key update ever_held=1, name=coalesce(values(name), name)")
    int upsertHeld(@Param("code") String code, @Param("name") String name);

    /** 把历史清仓表里的存量代码全部补入自选并标记「持有过」（幂等） */
    @Insert("insert into stock_watchlist (code, name, ever_held) "
            + "select h.code, coalesce(max(si.name), max(mu.name)), 1 "
            + "from (select distinct code from stock_history_position where code is not null and code <> '') h "
            + "left join stock_info si on si.code = h.code "
            + "left join market_stock_universe mu on mu.code = h.code "
            + "group by h.code "
            + "on duplicate key update ever_held=1, name=coalesce(name, values(name))")
    int syncHeldFromHistory();

    @Delete("delete from stock_watchlist where code=#{code}")
    int delete(@Param("code") String code);
}
