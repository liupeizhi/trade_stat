package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockCorporateAction;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface StockCorporateActionMapper {

    /** 新增事件；已存在返回 0 */
    @Insert("insert ignore into stock_corporate_action"
            + " (code, ex_date, cash_div_per10, bonus_ratio_per10, plan_profile, report_date)"
            + " values (#{code}, #{exDate}, #{cashDivPer10}, #{bonusRatioPer10}, #{planProfile}, #{reportDate})")
    int insertIgnore(StockCorporateAction action);

    /** 某只股票最近的事件（按除权日倒序） */
    @Select("select code, ex_date, cash_div_per10, bonus_ratio_per10, plan_profile, report_date, detected_time"
            + " from stock_corporate_action where code=#{code} order by ex_date desc limit #{limit}")
    List<StockCorporateAction> listByCode(@Param("code") String code, @Param("limit") int limit);

    /** 指定日期区间内的除权除息股票代码（过滤除权除息窗口用） */
    @Select("select distinct code from stock_corporate_action where ex_date between #{from} and #{to}")
    List<String> codesBetween(@Param("from") String from, @Param("to") String to);

    /** 指定日期之后的事件 */
    @Select("select code, ex_date, cash_div_per10, bonus_ratio_per10, plan_profile, report_date, detected_time"
            + " from stock_corporate_action where code=#{code} and ex_date >= #{from} order by ex_date desc")
    List<StockCorporateAction> listSince(@Param("code") String code, @Param("from") String from);
}
