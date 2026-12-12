package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.TaskRunLog;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface TaskRunLogMapper {

    @Insert("insert into task_run_log (task_key, started_at, status) values (#{taskKey}, now(), 'RUNNING')")
    @Options(useGeneratedKeys = true, keyProperty = "id", keyColumn = "id")
    int insertStart(TaskRunLog log);

    @Update("update task_run_log set finished_at=now(), status=#{status}, message=#{message},"
            + " duration_ms=#{durationMs} where id=#{id}")
    int finish(@Param("id") Long id, @Param("status") String status,
               @Param("message") String message, @Param("durationMs") Long durationMs);

    @Select("select id, task_key, started_at, finished_at, status, message, duration_ms"
            + " from task_run_log where task_key=#{key} order by started_at desc limit 1")
    TaskRunLog lastByKey(@Param("key") String key);

    @Select("select id, task_key, started_at, finished_at, status, message, duration_ms"
            + " from task_run_log order by started_at desc limit #{limit}")
    List<TaskRunLog> recent(@Param("limit") int limit);
}
