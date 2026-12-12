package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.TaskRunLog;
import com.doorway.tradememo.mapper.TaskRunLogMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import javax.annotation.PostConstruct;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 定时任务注册表：统一收口「计划 / 手动触发 / 最近一次运行状态」。
 *
 * 每个 @Scheduled 任务启动时注册一次，定时触发和页面手动触发都走 {@link #run(String, Runnable)}，
 * 因此任务管理页能看到同一份运行状态，并避免同一任务并发执行两次。
 */
@Slf4j
@Service
public class TaskRegistry {

    public static class TaskDef {
        public final String key;
        public final String name;
        public final String cron;
        public final String description;
        public final Runnable body;
        public final AtomicBoolean running = new AtomicBoolean(false);
        /** 最近一次运行（内存态，启动时从库回填） */
        public volatile TaskRunLog last;

        TaskDef(String key, String name, String cron, String description, Runnable body) {
            this.key = key;
            this.name = name;
            this.cron = cron;
            this.description = description;
            this.body = body;
        }
    }

    private final Map<String, TaskDef> tasks = new ConcurrentHashMap<>();

    @Autowired
    private TaskRunLogMapper runLogMapper;

    /** 手动触发串行执行，避免点多次把行情源打挂 */
    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "task-manual-runner");
        t.setDaemon(true);
        return t;
    });

    @PostConstruct
    public void initExecutorOnly() {
        // 占位：确保 bean 初始化顺序（任务 bean 会在自己的 @PostConstruct 里注册）
    }

    public void register(String key, String name, String cron, String description, Runnable body) {
        TaskDef def = new TaskDef(key, name, cron, description, body);
        try {
            def.last = runLogMapper.lastByKey(key);
        } catch (Exception e) {
            log.warn("[任务] 读取最近运行记录失败 key={} {}", key, e.getMessage());
        }
        tasks.put(key, def);
    }

    /** 定时/手动执行统一入口：写运行日志、串行防重、记录耗时 */
    public void run(String key, Runnable body) {
        TaskDef def = tasks.get(key);
        AtomicBoolean flag = def == null ? new AtomicBoolean(false) : def.running;
        if (!flag.compareAndSet(false, true)) {
            log.info("[任务] {} 正在执行，跳过本次触发", key);
            return;
        }
        long start = System.currentTimeMillis();
        TaskRunLog entry = new TaskRunLog();
        entry.setTaskKey(key);
        Long logId = null;
        try {
            runLogMapper.insertStart(entry);
            logId = entry.getId();
        } catch (Exception e) {
            log.warn("[任务] 写运行日志失败 key={} {}", key, e.getMessage());
        }
        try {
            body.run();
            finish(def, logId, "SUCCESS", null, System.currentTimeMillis() - start);
        } catch (Exception e) {
            log.error("[任务] {} 执行失败", key, e);
            finish(def, logId, "FAILED", trim(e.getMessage()), System.currentTimeMillis() - start);
        } finally {
            flag.set(false);
        }
    }

    private void finish(TaskDef def, Long logId, String status, String message, long durationMs) {
        if (logId != null) {
            try {
                runLogMapper.finish(logId, status, message, durationMs);
            } catch (Exception e) {
                log.warn("[任务] 更新运行日志失败 {}", e.getMessage());
            }
        }
        if (def != null) {
            TaskRunLog snapshot = new TaskRunLog();
            snapshot.setTaskKey(def.key);
            snapshot.setStatus(status);
            snapshot.setMessage(message);
            snapshot.setDurationMs(durationMs);
            try {
                snapshot = runLogMapper.lastByKey(def.key);
            } catch (Exception ignore) {
            }
            def.last = snapshot;
        }
    }

    /** 页面手动触发（异步，立即返回） */
    public boolean trigger(String key) {
        TaskDef def = tasks.get(key);
        if (def == null) {
            return false;
        }
        if (def.running.get()) {
            return false;
        }
        executor.submit(() -> run(key, def.body));
        return true;
    }

    public List<Map<String, Object>> list() {
        List<TaskDef> defs = new ArrayList<>(tasks.values());
        defs.sort((a, b) -> a.cron.compareTo(b.cron));
        List<Map<String, Object>> out = new ArrayList<>();
        for (TaskDef d : defs) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("key", d.key);
            m.put("name", d.name);
            m.put("cron", d.cron);
            m.put("description", d.description);
            m.put("running", d.running.get());
            TaskRunLog last = d.last;
            if (last != null) {
                m.put("lastStart", last.getStartedAt());
                m.put("lastEnd", last.getFinishedAt());
                m.put("lastStatus", last.getStatus());
                m.put("lastMessage", last.getMessage());
                m.put("lastDurationMs", last.getDurationMs());
            }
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
