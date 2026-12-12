package com.doorway.tradememo.controller;

import com.doorway.tradememo.domain.AiTaskLog;
import com.doorway.tradememo.domain.TaskRunLog;
import com.doorway.tradememo.mapper.AiTaskLogMapper;
import com.doorway.tradememo.mapper.PositionReviewReportMapper;
import com.doorway.tradememo.mapper.StockAnalysisReportMapper;
import com.doorway.tradememo.mapper.TaskRunLogMapper;
import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.AiTaskTracker;
import com.doorway.tradememo.service.impl.TaskRegistry;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 系统任务管理：定时任务（执行记录/手动触发）+ AI 分析任务（进行中/全部记录）。
 */
@Api(value = "系统任务管理", tags = {"系统任务管理"})
@RestController
@RequestMapping("/system")
public class SystemTaskController {

    @Autowired
    private TaskRegistry taskRegistry;

    @Autowired
    private AiTaskTracker aiTaskTracker;

    @Autowired
    private TaskRunLogMapper taskRunLogMapper;

    @Autowired
    private AiTaskLogMapper aiTaskLogMapper;

    @Autowired
    private StockAnalysisReportMapper stockReportMapper;

    @Autowired
    private PositionReviewReportMapper reviewMapper;

    @ApiOperation(value = "定时任务列表 + 进行中的 AI 任务")
    @GetMapping("/tasks")
    public CommonResponse<Map<String, Object>> tasks() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("scheduled", taskRegistry.list());
        out.put("activeAi", aiTaskTracker.list());
        return new CommonResponse<>(out);
    }

    @ApiOperation(value = "手动执行定时任务（异步）")
    @PostMapping("/tasks/{key}/run")
    public CommonResponse<Boolean> run(@PathVariable("key") String key) {
        boolean ok = taskRegistry.trigger(key);
        if (!ok) {
            throw new IllegalArgumentException("任务不存在或正在执行中");
        }
        return new CommonResponse<>(true);
    }

    @ApiOperation(value = "定时任务执行记录（分页，可按任务过滤）")
    @GetMapping("/task_runs")
    public CommonResponse<Map<String, Object>> taskRuns(
            @RequestParam(value = "taskKey", required = false) String taskKey,
            @RequestParam(value = "page", defaultValue = "1") Integer page,
            @RequestParam(value = "pageSize", defaultValue = "20") Integer pageSize) {
        int size = clampSize(pageSize);
        int p = Math.max(page == null ? 1 : page, 1);
        List<TaskRunLog> rows = taskRunLogMapper.page(taskKey, size, (p - 1) * size);
        int total = taskRunLogMapper.count(taskKey);
        List<Map<String, Object>> list = new ArrayList<>();
        for (TaskRunLog r : rows) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", r.getId());
            m.put("taskKey", r.getTaskKey());
            m.put("startedAt", r.getStartedAt());
            m.put("finishedAt", r.getFinishedAt());
            m.put("status", r.getStatus());
            m.put("message", r.getMessage());
            m.put("durationMs", r.getDurationMs());
            list.add(m);
        }
        return new CommonResponse<>(pagePayload(list, total, p, size));
    }

    @ApiOperation(value = "AI 分析任务记录（分页，含失败与耗时）")
    @GetMapping("/ai_tasks")
    public CommonResponse<Map<String, Object>> aiTasks(
            @RequestParam(value = "type", required = false) String type,
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "page", defaultValue = "1") Integer page,
            @RequestParam(value = "pageSize", defaultValue = "20") Integer pageSize) {
        int size = clampSize(pageSize);
        int p = Math.max(page == null ? 1 : page, 1);
        List<AiTaskLog> rows = aiTaskLogMapper.page(type, status, size, (p - 1) * size);
        int total = aiTaskLogMapper.count(type, status);
        Map<String, Object> summary = aiTaskLogMapper.summary(type, status);
        List<Map<String, Object>> list = new ArrayList<>();
        for (AiTaskLog r : rows) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", String.valueOf(r.getId()));
            m.put("type", r.getTaskType());
            String typeLabel;
            if ("review".equals(r.getTaskType())) {
                typeLabel = "清仓 AI 复盘";
            } else if ("rotation".equals(r.getTaskType())) {
                typeLabel = "概念轮动分析";
            } else {
                typeLabel = "个股 AI 分析";
            }
            m.put("typeLabel", typeLabel);
            m.put("code", r.getCode());
            m.put("name", r.getName());
            m.put("term", r.getTerm());
            m.put("status", r.getStatus());
            m.put("startedAt", r.getStartedAt());
            m.put("finishedAt", r.getFinishedAt());
            m.put("durationMs", r.getDurationMs());
            m.put("message", r.getMessage());
            m.put("reportId", r.getReportId());
            m.put("chars", r.getContentChars());
            m.put("promptTokens", r.getPromptTokens());
            m.put("completionTokens", r.getCompletionTokens());
            m.put("totalTokens", r.getTotalTokens());
            list.add(m);
        }
        Map<String, Object> out = pagePayload(list, total, p, size);
        out.put("summary", summary);
        return new CommonResponse<>(out);
    }

    @ApiOperation(value = "查看 AI 任务报告正文")
    @GetMapping("/ai_tasks/{type}/{id}")
    public CommonResponse<Map<String, Object>> aiContent(@PathVariable("type") String type,
                                                         @PathVariable("id") String id) {
        String content;
        if ("stock".equals(type)) {
            content = stockReportMapper.contentById(id);
        } else if ("review".equals(type)) {
            content = reviewMapper.contentById(id);
        } else {
            throw new IllegalArgumentException("未知任务类型：" + type);
        }
        if (content == null) {
            throw new IllegalArgumentException("报告不存在");
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", type);
        out.put("id", id);
        out.put("content", content);
        return new CommonResponse<>(out);
    }

    private static int clampSize(Integer pageSize) {
        int size = pageSize == null ? 20 : pageSize;
        return Math.min(Math.max(size, 1), 100);
    }

    private static Map<String, Object> pagePayload(List<Map<String, Object>> list, int total, int page, int pageSize) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("list", list);
        out.put("total", total);
        out.put("page", page);
        out.put("pageSize", pageSize);
        return out;
    }
}
