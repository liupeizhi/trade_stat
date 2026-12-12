package com.doorway.tradememo.controller;

import com.doorway.tradememo.mapper.PositionReviewReportMapper;
import com.doorway.tradememo.mapper.StockAnalysisReportMapper;
import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.AiTaskTracker;
import com.doorway.tradememo.service.impl.TaskRegistry;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 系统任务管理：定时任务（含手动触发）+ AI 分析任务（进行中 + 历史）。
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
    private StockAnalysisReportMapper stockReportMapper;

    @Autowired
    private PositionReviewReportMapper reviewMapper;

    @ApiOperation(value = "定时任务 + AI 任务总览")
    @GetMapping("/tasks")
    public CommonResponse<Map<String, Object>> tasks(
            @RequestParam(value = "limit", defaultValue = "50") Integer limit) {
        int n = limit == null ? 50 : Math.min(Math.max(limit, 1), 200);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("scheduled", taskRegistry.list());
        out.put("activeAi", aiTaskTracker.list());
        out.put("aiHistory", aiHistory(n));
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

    /** 合并两张报告表，按时间倒序 */
    private List<Map<String, Object>> aiHistory(int limit) {
        List<Map<String, Object>> out = new ArrayList<>();
        try {
            for (Map<String, Object> r : stockReportMapper.recentSummaries(limit)) {
                Map<String, Object> m = new LinkedHashMap<>(r);
                m.put("type", "stock");
                m.put("typeLabel", "个股 AI 分析");
                m.put("time", r.get("created_time"));
                m.put("name", r.get("name"));
                out.add(m);
            }
        } catch (Exception ignore) {
        }
        try {
            for (Map<String, Object> r : reviewMapper.recentSummaries(limit)) {
                Map<String, Object> m = new LinkedHashMap<>(r);
                m.put("type", "review");
                m.put("typeLabel", "清仓 AI 复盘");
                m.put("time", r.get("updated_time"));
                m.put("name", null);
                out.add(m);
            }
        } catch (Exception ignore) {
        }
        out.sort(Comparator.comparingLong((Map<String, Object> m) -> {
            Object t = m.get("time");
            return t instanceof Date ? ((Date) t).getTime() : 0L;
        }).reversed());
        return out.size() > limit ? new ArrayList<>(out.subList(0, limit)) : out;
    }
}
