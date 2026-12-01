package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.StockHistoryPosition;
import com.doorway.tradememo.domain.TradeDetail;
import com.doorway.tradememo.req.StockHistoryPositionQO;
import com.doorway.tradememo.utils.domain.BaseMapper;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.springframework.stereotype.Component;

import java.util.Date;
import java.util.List;
import java.util.Map;

/**
* Created by Mybatis Generator on 2022/03/30
*/
@Mapper
@Component
public interface StockHistoryPositionMapper extends BaseMapper<StockHistoryPosition, String> {

    @Delete("delete from  stock_history_position")
    int deleteAll();

    @Delete({"<script>",
            " delete ",
            " FROM stock_history_position WHERE   code  in ",
            "<foreach item='item' index='index' collection='codes' open='(' separator=',' close=')'>",
            "#{item}",
            "</foreach>",
            "</script>"})
    int deleteByCodes(@Param("codes") List<String> codes);


    @Delete("delete from  stock_history_position where code=#{code}")
    int deleteByCode(@Param("code") String code);

    @Delete("delete from  stock_history_position where code = #{code} and  date_format( close_time , '%Y-%m-%d' ) >=#{day}")
    int deleteAfterDayByCode(@Param("code") String code, @Param("day") String day);
    @Delete("delete from  stock_history_position where  date_format( close_time , '%Y-%m-%d' ) >=#{day}")
    int deleteAfterDay( @Param("day") String day);

    List<StockHistoryPosition> queryAndOrder(@Param("detail") StockHistoryPositionQO detail, @Param("sortMap") Map<String, String> sortMap);

    @Select("select * from stock_history_position where code=#{code}")
    List<StockHistoryPosition> getByCode(@Param("code") String code);

    /** 同一只股票「前一周期」的平仓时间（补标成交用：上一笔平仓之后 → 本次平仓） */
    @Select("select max(close_time) from stock_history_position where code=#{code} and close_time < #{close}")
    Date getPrevCloseTime(@Param("code") String code, @Param("close") Date close);

    /**
     * 最近一次真实清仓时间（清仓记录表里该股票的最大 close_time）。
     * 没有记录说明这个持仓周期从未清过仓。
     */
    @Select("select max(close_time) from stock_history_position where code=#{code}")
    Date getLastCloseTime(@Param("code") String code);

    /** 写入评分结果 */
    @org.apache.ibatis.annotations.Update(
            "update stock_history_position set score=#{score}, score_detail=#{detail}, "
                    + "score_version=#{version}, scored_at=now() where code=#{code} and term=#{term}")
    int updateScore(@Param("code") String code,
                    @Param("term") String term,
                    @Param("score") java.math.BigDecimal score,
                    @Param("detail") String detail,
                    @Param("version") String version);

    /** 未评分 / 口径过期的记录 */
    @Select("select * from stock_history_position where score is null or score_version is null "
            + "or score_version <> #{version} order by close_time desc")
    List<StockHistoryPosition> findUnscored(@Param("version") String version);

    /** 指定平仓日的记录（收盘后自动评分用） */
    @Select("select * from stock_history_position where date_format(close_time,'%Y-%m-%d') = #{day}")
    List<StockHistoryPosition> getByCloseDay(@Param("day") String day);

    /** 全部记录（手动全量重算用；注意 XML 里已有 getAll，避免重名） */
    @Select("select * from stock_history_position order by close_time desc")
    List<StockHistoryPosition> getAllForScore();

    /** 评分概览（平均/最高/最低/已评分数） */
    @Select("select count(*) as cnt, avg(score) as avgScore, max(score) as highScore, min(score) as lowScore "
            + "from stock_history_position where score is not null")
    java.util.Map<String, Object> getScoreSummary();

    /** 评分区间分布 */
    @Select("select "
            + "sum(case when score >= 90 then 1 else 0 end) as b90, "
            + "sum(case when score >= 80 and score < 90 then 1 else 0 end) as b80, "
            + "sum(case when score >= 70 and score < 80 then 1 else 0 end) as b70, "
            + "sum(case when score >= 60 and score < 70 then 1 else 0 end) as b60, "
            + "sum(case when score < 60 then 1 else 0 end) as b0 "
            + "from stock_history_position where score is not null")
    java.util.Map<String, Object> getScoreBuckets();

    /** 全部清仓记录的盈亏（用于计算「绝对盈亏」的历史分位） */
    @Select("select profit from stock_history_position where profit is not null")
    List<java.math.BigDecimal> getAllProfits();

    @Select("select * from stock_history_position where date_format(close_time,'%Y-%m-%d')<=#{day}")
    List<StockHistoryPosition> getBeforeDay(@Param("day") String day);


    @Select("select code from stock_history_position group by code")
    List<String> getCodes();

    @Select("select code,sum(hold_time) times from stock_history_position group by code")
    List<Map<String,Object>> getCodesHoldTimes();

    @Select("select code,sum(hold_time) times from stock_history_position where code=#{code} group by code")
    Map<String,Object> getCodesHoldTimesByCode(@Param("code") String code);

    @Select("select * from stock_history_position where code=#{code} and term=#{term}")
    StockHistoryPosition getByTerm(@Param("code") String code,@Param("term") String term);

//    @Select("SELECT "
//            + "a.id as 'id',a.create_date as 'createDate',a.content as 'content',"
//            + "a.parent_id as 'parentId',a.first_comment_id as 'firstCommentId',"
//            + "b.id as 'fromUser.id',b.realname as 'fromUser.realname',b.avatar as 'fromUser.avatar',"
//            + "c.id as 'toUser.id',c.realname as 'toUser.realname',c.avatar as 'toUser.avatar' "
//            + "FROM t_demand_comment a "
//            + "LEFT JOIN t_user b ON b.id = a.from_uid "
//            + "LEFT JOIN t_user c ON c.id = a.to_uid "
//            + "WHERE a.demand_id = #{demandId} "
//            + "ORDER BY a.create_date ASC"
//            + "LIMIT #{startNo},#{pageSize}")
//    public List<DemandComment> listDemandComment(@Param("demandId") Long demandId,
//　　　　　　　　　　　　　　　　　　　　　　　　　　　　　@Param("startNo") Integer pageNo,
//　　　　　　　　　　　　　　　　　　　　　　　　　　　　　@Param("pageSize") Integer pageSize);

//    @Select("<script>"
//            + "SELECT "
//            + "a.id as 'id',a.create_date as 'createDate',a.content as 'content',"
//            + "a.parent_id as 'parentId',a.first_comment_id as 'firstCommentId',"
//            + "b.id as 'fromUser.id',b.realname as 'fromUser.realname',b.avatar as 'fromUser.avatar',"
//            + "c.id as 'toUser.id',c.realname as 'toUser.realname',c.avatar as 'toUser.avatar' "
//            + "FROM t_demand_comment a "
//            + "LEFT JOIN t_user b ON b.id = a.from_uid "
//            + "LEFT JOIN t_user c ON c.id = a.to_uid "
//            + "WHERE a.demand_id = #{demandId} "
//            + "ORDER BY a.create_date ASC "
//            + "<if test='startNo!=null and pageSize != null '>"
//            + "LIMIT #{startNo},#{pageSize}"
//            + "</if>"
//            + "</script>")
//    public List<DemandComment> listDemandComment(@Param("demandId") Long demandId,
//　　　　　　　　　　　　　　　　　　　　　　　　　　　　　@Param("startNo") Integer pageNo,
//　　　　　　　　　　　　　　　　　　　　　　　　　　　　　@Param("pageSize") Integer pageSize);

}