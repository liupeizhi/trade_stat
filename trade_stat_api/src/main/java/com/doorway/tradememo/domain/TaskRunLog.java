package com.doorway.tradememo.domain;

import lombok.Data;

import java.util.Date;

/** 定时任务运行记录（task_run_log）。 */
@Data
public class TaskRunLog {
    private Long id;
    private String taskKey;
    private Date startedAt;
    private Date finishedAt;
    private String status;
    private String message;
    private Long durationMs;
}
