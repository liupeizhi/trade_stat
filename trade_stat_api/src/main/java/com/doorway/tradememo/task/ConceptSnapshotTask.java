package com.doorway.tradememo.task;

import com.doorway.tradememo.service.impl.ConceptAnalysisService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;
import java.util.Map;

/**
 * 收盘后落概念每日快照（15:30），供概念分析日期回看与 RPS 轮动使用。
 */
@Slf4j
@Component
public class ConceptSnapshotTask {

    private static final String KEY = "concept_snapshot";
    private static final String CRON = "0 30 15 * * MON-FRI";

    @Autowired
    private ConceptAnalysisService conceptAnalysisService;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "概念每日快照", CRON,
                "收盘后把概念板块涨幅/成交额/涨跌家数写入 concept_daily", this::doSnapshot);
    }

    @Scheduled(cron = CRON)
    public void snapshotDaily() {
        taskRegistry.run(KEY, this::doSnapshot);
    }

    private void doSnapshot() {
        Map<String, Object> data = conceptAnalysisService.overview(null, true);
        Object local = null;
        try {
            // 东财限流导致部分概念缺失时，用成分股日K聚合补齐缺失的 (day, code)
            local = conceptAnalysisService.backfillLocal(1);
        } catch (Exception e) {
            log.warn("定时任务：概念快照本地补齐失败 {}", e.getMessage());
        }
        log.info("定时任务：概念快照完成 date={} 概念数={} local={}", data.get("date"), data.get("total"), local);
    }
}
