package com.doorway.tradememo.service.impl;

import lombok.Data;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 进行中的 AI 分析任务（内存态）。
 *
 * 流式请求是「请求级」的，没有落库，但任务管理页需要看到当前有没有在跑、跑了多久，
 * 所以在开始/结束时打点；历史完成记录从两张报告表里读。
 */
@Service
public class AiTaskTracker {

    @Data
    public static class Active {
        private String id;
        private String type;
        private String code;
        private String name;
        private long startAt;
    }

    private final Map<String, Active> active = new ConcurrentHashMap<>();

    public String start(String type, String code, String name) {
        Active a = new Active();
        a.setId(UUID.randomUUID().toString().replace("-", ""));
        a.setType(type);
        a.setCode(code);
        a.setName(name);
        a.setStartAt(System.currentTimeMillis());
        active.put(a.getId(), a);
        return a.getId();
    }

    public void finish(String id) {
        if (id != null) {
            active.remove(id);
        }
    }

    public List<Map<String, Object>> list() {
        List<Active> items = new ArrayList<>(active.values());
        items.sort(Comparator.comparingLong(Active::getStartAt));
        List<Map<String, Object>> out = new ArrayList<>();
        long now = System.currentTimeMillis();
        for (Active a : items) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", a.getId());
            m.put("type", a.getType());
            m.put("code", a.getCode());
            m.put("name", a.getName());
            m.put("startAt", new Date(a.getStartAt()));
            m.put("elapsedMs", now - a.getStartAt());
            out.add(m);
        }
        return out;
    }
}
