package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.AiTaskLog;
import com.doorway.tradememo.mapper.AiTaskLogMapper;
import lombok.Data;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import javax.annotation.PostConstruct;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * AI 分析任务记录：每次流式请求都在 ai_task_log 落一条（RUNNING → SUCCESS/FAILED），
 * 同时内存里保留「进行中」列表给任务管理页实时显示已运行时长。
 */
@Slf4j
@Service
public class AiTaskTracker {

    @Data
    public static class Active {
        private Long id;
        private String type;
        private String code;
        private String name;
        private String term;
        private long startAt;
    }

    private final Map<Long, Active> active = new ConcurrentHashMap<>();

    @Autowired
    private AiTaskLogMapper logMapper;

    @PostConstruct
    public void init() {
        try {
            int n = logMapper.markStaleRunning();
            if (n > 0) {
                log.info("[AI任务] 清理遗留 RUNNING 记录 {} 条", n);
            }
        } catch (Exception e) {
            log.debug("[AI任务] 清理遗留记录失败 {}", e.getMessage());
        }
    }

    /** 开始任务；返回日志 id（插入失败返回 null，不阻塞分析） */
    public Long start(String type, String code, String name, String term) {
        AiTaskLog row = new AiTaskLog();
        row.setTaskType(type);
        row.setCode(code);
        row.setName(name);
        row.setTerm(term);
        Long id = null;
        try {
            logMapper.insertStart(row);
            id = row.getId();
        } catch (Exception e) {
            log.warn("[AI任务] 写执行记录失败 type={} code={} {}", type, code, e.getMessage());
        }
        if (id != null) {
            Active a = new Active();
            a.setId(id);
            a.setType(type);
            a.setCode(code);
            a.setName(name);
            a.setTerm(term);
            a.setStartAt(System.currentTimeMillis());
            active.put(id, a);
        }
        return id;
    }

    public void finish(Long id, boolean success, String message, String reportId, Integer chars,
                       Integer promptTokens, Integer completionTokens, Integer totalTokens) {
        if (id == null) {
            return;
        }
        Active a = active.remove(id);
        long duration = a == null ? 0 : System.currentTimeMillis() - a.startAt;
        try {
            logMapper.finish(id, success ? "SUCCESS" : "FAILED", duration, trim(message), reportId, chars,
                    promptTokens, completionTokens, totalTokens);
        } catch (Exception e) {
            log.warn("[AI任务] 更新执行记录失败 id={} {}", id, e.getMessage());
        }
    }

    public void finish(Long id, boolean success, String message, String reportId, Integer chars) {
        finish(id, success, message, reportId, chars, null, null, null);
    }

    public List<Map<String, Object>> list() {
        List<Active> items = new ArrayList<>(active.values());
        items.sort(Comparator.comparingLong(Active::getStartAt));
        List<Map<String, Object>> out = new ArrayList<>();
        long now = System.currentTimeMillis();
        for (Active a : items) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", String.valueOf(a.getId()));
            m.put("type", a.getType());
            m.put("code", a.getCode());
            m.put("name", a.getName());
            m.put("term", a.getTerm());
            m.put("startAt", new Date(a.getStartAt()));
            m.put("elapsedMs", now - a.getStartAt());
            out.add(m);
        }
        return out;
    }

    private static String trim(String s) {
        if (s == null) {
            return null;
        }
        return s.length() > 480 ? s.substring(0, 480) : s;
    }
}
