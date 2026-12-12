package com.doorway.tradememo.domain;

import lombok.Data;

import java.util.Date;

/** AI 分析任务执行记录（ai_task_log）。 */
@Data
public class AiTaskLog {
    private Long id;
    private String taskType;
    private String code;
    private String name;
    private String term;
    private String status;
    private Date startedAt;
    private Date finishedAt;
    private Long durationMs;
    private String message;
    private String reportId;
    private Integer contentChars;

    /** 输入 token（模型返回 usage 时记录） */
    private Integer promptTokens;

    /** 输出 token */
    private Integer completionTokens;

    /** 总 token */
    private Integer totalTokens;
}
