package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.utils.domain.BaseMapper;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.springframework.stereotype.Component;

import java.util.List;

/**
* Created by Mybatis Generator on 2022/04/03
*/
@Mapper
@Component
public interface StockConditionMapper extends BaseMapper<StockQuotation, String> {

    /** 区间内有行情数据的交易日（盈亏日历用来区分「休市」） */
    /** 清掉某只股票的前复权缓存（除权后因子变化，旧数据不可再用） */
    @org.apache.ibatis.annotations.Delete("delete from stock_condition where code=#{code} and fqt=1")
    int deleteAdjusted(@org.apache.ibatis.annotations.Param("code") String code);

    @Select("select distinct day from stock_condition where day >= #{start} and day <= #{end} order by day asc")
    List<String> getTradeDaysBetween(@Param("start") String start, @Param("end") String end);

    @Select("select * from stock_condition where code=#{code} and day<=#{end} and day >=#{start} order by day asc")
    List<StockQuotation> getByStartEnd(@Param("code") String code, @Param("start")String start, @Param("end")String end);

    /** 按复权类型取区间行情（走唯一索引 code+day+fqt） */
    @Select("select * from stock_condition where code=#{code} and fqt=#{fqt} and day<=#{end} and day>=#{start} order by day asc")
    List<StockQuotation> getByStartEndFqt(@Param("code") String code,
                                          @Param("start") String start,
                                          @Param("end") String end,
                                          @Param("fqt") int fqt);

    /** 取单日行情（指定复权类型）。getByPojo 无法区分 fqt，单日查询必须用这个。 */
    @Select("select * from stock_condition where code=#{code} and day=#{day} and fqt=#{fqt} limit 1")
    StockQuotation getByCodeDayFqt(@Param("code") String code,
                                    @Param("day") String day,
                                    @Param("fqt") int fqt);

    /**
     * 批量 upsert 行情。
     * 依赖唯一索引 uk_code_day_fqt(code, day, fqt)：已存在则更新价格，不存在则插入。
     */
    @Insert({"<script>",
            " insert into stock_condition",
            "   (id, day, high, low, open, close, code, last_close, offset_value, offset_rate,",
            "    turnover_rate, turnover, turnover_value, fqt, created_time, updated_time)",
            " values",
            "<foreach collection='list' item='it' separator=','>",
            "  (#{it.id}, #{it.day}, #{it.high}, #{it.low}, #{it.open}, #{it.close}, #{it.code},",
            "   #{it.lastClose}, #{it.offsetValue}, #{it.offsetRate},",
            "   #{it.turnoverRate}, #{it.turnover}, #{it.turnoverValue}, #{fqt}, now(), now())",
            "</foreach>",
            " on duplicate key update",
            "   high=values(high), low=values(low), open=values(open), close=values(close),",
            "   last_close=values(last_close), offset_value=values(offset_value),",
            "   offset_rate=values(offset_rate), turnover_rate=values(turnover_rate),",
            "   turnover=values(turnover), turnover_value=values(turnover_value),",
            "   updated_time=now()",
            "</script>"})
    int upsertBatch(@Param("list") List<StockQuotation> list, @Param("fqt") int fqt);

    /**
     * 批量查询多只股票在一段日期内的行情。
     * 用于「停牌判断」的一次性加载，避免逐行查询（原实现逐行远程请求导致接口 18~47s）。
     */
    @Select({"<script>",
            " select code, day from stock_condition",
            " where day &gt;= #{start} and day &lt;= #{end}",
            "   and code in ",
            "<foreach item='item' collection='codes' open='(' separator=',' close=')'>",
            "#{item}",
            "</foreach>",
            "</script>"})
    List<StockQuotation> getByCodesAndRange(@Param("codes") java.util.Collection<String> codes,
                                            @Param("start") String start,
                                            @Param("end") String end);
}