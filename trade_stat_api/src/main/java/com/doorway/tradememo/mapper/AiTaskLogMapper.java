package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.AiTaskLog;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface AiTaskLogMapper {

    @Insert("insert into ai_task_log (task_type, code, name, term, status, started_at)"
            + " values (#{taskType}, #{code}, #{name}, #{term}, 'RUNNING', now())")
    @Options(useGeneratedKeys = true, keyProperty = "id", keyColumn = "id")
    int insertStart(AiTaskLog log);

    @Update("update ai_task_log set status=#{status}, finished_at=now(), duration_ms=#{durationMs},"
            + " message=#{message}, report_id=#{reportId}, content_chars=#{chars},"
            + " prompt_tokens=#{promptTokens}, completion_tokens=#{completionTokens},"
            + " total_tokens=#{totalTokens} where id=#{id}")
    int finish(@Param("id") Long id, @Param("status") String status,
               @Param("durationMs") Long durationMs, @Param("message") String message,
               @Param("reportId") String reportId, @Param("chars") Integer chars,
               @Param("promptTokens") Integer promptTokens,
               @Param("completionTokens") Integer completionTokens,
               @Param("totalTokens") Integer totalTokens);

    @Select({"<script>",
            "select id, task_type, code, name, term, status, started_at, finished_at, duration_ms,",
            " message, report_id, content_chars, prompt_tokens, completion_tokens, total_tokens",
            " from ai_task_log",
            "<where>",
            "<if test=\"type != null and type != ''\"> and task_type = #{type}</if>",
            "<if test=\"status != null and status != ''\"> and status = #{status}</if>",
            "</where>",
            " order by started_at desc, id desc limit #{limit} offset #{offset}",
            "</script>"})
    List<AiTaskLog> page(@Param("type") String type, @Param("status") String status,
                         @Param("limit") int limit, @Param("offset") int offset);

    @Select({"<script>",
            "select count(1) from ai_task_log",
            "<where>",
            "<if test=\"type != null and type != ''\"> and task_type = #{type}</if>",
            "<if test=\"status != null and status != ''\"> and status = #{status}</if>",
            "</where>",
            "</script>"})
    int count(@Param("type") String type, @Param("status") String status);

    /** 按当前筛选条件汇总 token 用量 */
    @Select({"<script>",
            "select count(1) as cnt,",
            " coalesce(sum(prompt_tokens), 0) as promptTokens,",
            " coalesce(sum(completion_tokens), 0) as completionTokens,",
            " coalesce(sum(total_tokens), 0) as totalTokens",
            " from ai_task_log",
            "<where>",
            "<if test=\"type != null and type != ''\"> and task_type = #{type}</if>",
            "<if test=\"status != null and status != ''\"> and status = #{status}</if>",
            "</where>",
            "</script>"})
    java.util.Map<String, Object> summary(@Param("type") String type, @Param("status") String status);

    /** 服务异常重启后，把仍处于 RUNNING 的记录标为失败，避免页面永远显示运行中 */
    @Update("update ai_task_log set status='FAILED', finished_at=now(), message='服务重启，任务中断'"
            + " where status='RUNNING' and started_at < date_sub(now(), interval 1 hour)")
    int markStaleRunning();
}
