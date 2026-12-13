package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.MarketUniverseRow;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface MarketUniverseMapper {

    @Insert({"<script>",
            "insert into market_stock_universe (code, name, updated_day) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.code}, #{it.name}, #{it.day})",
            "</foreach>",
            " on duplicate key update name=values(name), updated_day=values(updated_day)",
            "</script>"})
    int upsertBatch(@Param("list") List<MarketUniverseRow> list);

    @Select("select code, name from market_stock_universe")
    List<MarketUniverseRow> listNames();

    @Select("select count(*) from market_stock_universe")
    int count();

}
