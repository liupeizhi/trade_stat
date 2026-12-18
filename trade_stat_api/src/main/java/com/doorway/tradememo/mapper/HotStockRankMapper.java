package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.HotStockRank;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface HotStockRankMapper {

    @Delete("delete from hot_stock_rank where platform=#{platform} and day=#{day}")
    int deleteDay(@Param("platform") String platform, @Param("day") String day);

    @Insert({"<script>",
            "insert into hot_stock_rank (platform, day, rank_no, code, name, price, pct, heat_text,",
            " rank_chg, industry, concepts, tag, extra, fetched_time) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.platform}, #{it.day}, #{it.rankNo}, #{it.code}, #{it.name}, #{it.price}, #{it.pct},",
            "  #{it.heatText}, #{it.rankChg}, #{it.industry}, #{it.concepts}, #{it.tag}, #{it.extra}, #{it.fetchedTime})",
            "</foreach>",
            "</script>"})
    int saveBatch(@Param("list") List<HotStockRank> list);

    @Select("select max(day) from hot_stock_rank where platform=#{platform}")
    String latestDay(@Param("platform") String platform);

    @Select("select id, platform, day, rank_no, code, name, price, pct, heat_text, rank_chg,"
            + " industry, concepts, tag, extra, fetched_time from hot_stock_rank"
            + " where platform=#{platform} and day=#{day} order by rank_no limit 100")
    List<HotStockRank> listByDay(@Param("platform") String platform, @Param("day") String day);
}
