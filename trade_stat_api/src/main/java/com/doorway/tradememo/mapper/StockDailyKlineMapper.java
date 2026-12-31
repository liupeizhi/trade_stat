package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockDailyKline;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

@Mapper
@Component
public interface StockDailyKlineMapper {

    @Insert({"<script>",
            "insert into stock_daily_kline (code, day, open, high, low, close, volume, amount) values",
            "<foreach collection='list' item='it' separator=','>",
            " (#{it.code}, #{it.day}, #{it.open}, #{it.high}, #{it.low}, #{it.close}, #{it.volume}, #{it.amount})",
            "</foreach>",
            " on duplicate key update open=values(open), high=values(high), low=values(low),",
            " close=values(close), volume=values(volume), amount=values(amount)",
            "</script>"})
    int upsertBatch(@Param("list") List<StockDailyKline> list);

    /** 每只股票最近一根 K（含 MA5/20/60 与 60 日最高/最低），用于趋势统计 */
    @Select("select code,"
            + " max(case when rn = 1 then close end) close,"
            + " avg(case when rn <= 5 then close end) ma5,"
            + " avg(case when rn <= 20 then close end) ma20,"
            + " avg(case when rn <= 60 then close end) ma60,"
            + " max(case when rn <= 60 then high end) hi60,"
            + " min(case when rn <= 60 then low end) lo60,"
            + " count(*) cnt"
            + " from (select code, close, high, low,"
            + "  row_number() over (partition by code order by day desc) rn"
            + "  from stock_daily_kline where day <= #{day}"
            + "  and day > date_sub(#{day}, interval 200 day)) x"
            + " where rn <= 60 group by code")
    List<Map<String, Object>> latestIndicators(@Param("day") String day);

    /** 历史不足 60 根 K 线的最新交易日 < 最近 10 个交易日的股票，需要补历史 */
    @Select("select u.code from market_stock_universe u"
            + " left join (select code, count(*) c, max(day) d from stock_daily_kline group by code) k on k.code = u.code"
            + " where coalesce(k.c, 0) < 60 or k.d < date_sub(curdate(), interval 10 day)"
            + " order by u.code limit #{limit}")
    List<String> codesNeedingHistory(@Param("limit") int limit);

    /** 选股器全市场特征：最新价/成交额/均线/60日高低/5-20-60日涨跌基数 + MA20 历史值 */
    @Select("select code,"
            + " max(case when rn = 1 then close end) close,"
            + " max(case when rn = 1 then amount end) amount,"
            + " avg(case when rn <= 5 then close end) ma5,"
            + " avg(case when rn <= 10 then close end) ma10,"
            + " avg(case when rn <= 20 then close end) ma20,"
            + " avg(case when rn <= 60 then close end) ma60,"
            + " max(case when rn <= 60 then high end) hi60,"
            + " max(case when rn <= 20 then high end) hi20,"
            + " min(case when rn <= 60 then low end) lo60,"
            + " max(case when rn = 6 then close end) close5,"
            + " max(case when rn = 21 then close end) close20,"
            + " max(case when rn = 61 then close end) close61,"
            + " max(case when rn = 1 then high end) highLatest,"
            + " max(case when rn between 2 and 121 then high end) hi120Prev,"
            + " max(case when rn between 2 and 251 then high end) hi250Prev,"
            + " count(case when rn <= 120 then 1 end) cnt120,"
            + " count(case when rn <= 251 then 1 end) cnt250,"
            + " avg(case when rn between 2 and 21 then close end) ma20Prev,"
            + " avg(case when rn between 3 and 22 then close end) ma20Prev2,"
            + " avg(case when rn between 6 and 25 then close end) ma20Prev5,"
            + " count(case when rn <= 60 then 1 end) cnt"
            + " from (select code, close, high, low, amount,"
            + "  row_number() over (partition by code order by day desc) rn"
            + "  from stock_daily_kline where day <= #{day}"
            + "  and day > date_sub(#{day}, interval 450 day)) x"
            + " where rn <= 251 group by code")
    List<Map<String, Object>> screenFeatures(@Param("day") String day);

    /** 选股器：近 5 日均量 vs 前 5 日均量（按有成交量的交易日顺延，跳过停牌/0 成交量） */
    @Select("select code,"
            + " avg(case when rn <= 5 then volume end) vol5,"
            + " avg(case when rn between 6 and 10 then volume end) volPrev5"
            + " from (select code, volume,"
            + "  row_number() over (partition by code order by day desc) rn"
            + "  from stock_daily_kline where day <= #{day}"
            + "  and day > date_sub(#{day}, interval 200 day) and volume > 0) y"
            + " where rn <= 10 group by code")
    List<Map<String, Object>> screenVolumeAverage(@Param("day") String day);

    /** 选股器：当日成交额 / 此前 5 个交易日均额（不含当日） */
    @Select("select code,"
            + " avg(case when rn between 2 and 6 then amount end) amountPrev5"
            + " from (select code, amount,"
            + "  row_number() over (partition by code order by day desc) rn"
            + "  from stock_daily_kline where day <= #{day}"
            + "  and day > date_sub(#{day}, interval 60 day)) y"
            + " where rn <= 6 group by code")
    List<Map<String, Object>> screenAmountAverage(@Param("day") String day);

    /** 选股器：每只股票最近 40 根日K（倒序，最新在前），用于「放量突破后缩量回调」形态识别 */
    @Select("select code, day, open, high, low, close, volume from ("
            + " select code, day, open, high, low, close, volume,"
            + "  row_number() over (partition by code order by day desc) rn"
            + "  from stock_daily_kline where day <= #{day}"
            + "  and day > date_sub(#{day}, interval 200 day)) x"
            + " where rn <= 40 order by code, day desc")
    List<Map<String, Object>> screenRecentBars(@Param("day") String day);

    /** 选股器：近 20 日上涨日成交量之和 / 下跌日成交量之和 */
    @Select("select code,"
            + " sum(case when rn <= 20 and close > prev_close then volume else 0 end) upVol,"
            + " sum(case when rn <= 20 and close < prev_close then volume else 0 end) downVol"
            + " from (select code, close, volume,"
            + "  lead(close) over (partition by code order by day desc) prev_close,"
            + "  row_number() over (partition by code order by day desc) rn"
            + "  from stock_daily_kline where day <= #{day}"
            + "  and day > date_sub(#{day}, interval 200 day)) x"
            + " where rn <= 20 and volume is not null group by code")
    List<Map<String, Object>> screenVolumeFlow(@Param("day") String day);

    /** 用成分股日K计算概念每日涨幅（等权平均）与成交额（求和），用于概念历史/缺失日回填 */
    @Select("select m.concept_code as code, x.day as day, avg(x.pct) as pct, sum(x.amount) as amount"
            + " from (select day, code, amount,"
            + "  (close / lag(close) over (partition by code order by day) - 1) * 100 as pct"
            + "  from stock_daily_kline where day between #{startDay} and #{endDay}) x"
            + " join concept_member m on m.stock_code = x.code"
            + " where x.day >= #{fromDay} and x.pct is not null"
            + " group by m.concept_code, x.day")
    List<Map<String, Object>> conceptPctByDay(@Param("startDay") String startDay,
                                              @Param("fromDay") String fromDay,
                                              @Param("endDay") String endDay);

    /** 用成分股日K计算行业某日个股涨幅（供行业分析按行业聚合） */
    @Select("select * from ("
            + " select m.industry_code as industry_code, m.industry_name as industry_name,"
            + "  m.stock_code as stock_code, m.stock_name as stock_name,"
            + "  s.day as day, s.amount as amount,"
            + "  (s.close / lag(s.close) over (partition by s.code order by s.day) - 1) * 100 as pct"
            + " from (select code, day, close, amount from stock_daily_kline"
            + "  where day between date_sub(#{day}, interval 20 day) and #{day}) s"
            + " join industry_member m on m.stock_code = s.code"
            + ") t where t.day = #{day} and t.pct is not null")
    List<Map<String, Object>> industryMemberPctByDay(@Param("day") String day);

    /** 单只股票某日日K（交易价格校验兜底用） */
    @Select("select code, day, open, high, low, close, volume, amount from stock_daily_kline"
            + " where code=#{code} and day=#{day} limit 1")
    Map<String, Object> dayBar(@Param("code") String code, @Param("day") String day);

    /** 已有日K数据的交易日（倒序） */
    @Select("select distinct day from stock_daily_kline order by day desc limit #{limit}")
    List<String> recentDays(@Param("limit") int limit);

    /** 不晚于指定日期的最近一个有日K数据的交易日 */
    @Select("select max(day) from stock_daily_kline where day <= #{day}")
    String maxDayOnOrBefore(@Param("day") String day);

    /** 单只股票区间日K（用于补齐 stock_condition 缺失的最近日线） */
    @Select("select code, day, open, high, low, close, volume, amount from stock_daily_kline"
            + " where code=#{code} and day between #{start} and #{end} order by day")
    List<Map<String, Object>> listByCodeRange(@Param("code") String code,
                                              @Param("start") String start,
                                              @Param("end") String end);

    @Select("select code, amount from stock_daily_kline where day=#{day}")
    List<Map<String, Object>> amountByDay(@Param("day") String day);

    @Select("select count(distinct code) from stock_daily_kline")
    int coveredCodes();

    @Select("select count(*) from stock_daily_kline")
    long totalRows();

    @Select("select max(day) from stock_daily_kline")
    String maxDay();
}
