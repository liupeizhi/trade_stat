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
 * 概念成分股分批回填：每 20 分钟补最多 100 个还没有成员的概念。
 *
 * 东财对高频 clist 会临时限流（一次性全量跑会在几十个概念后被封），
 * 所以改成小批量+慢节奏；接口恢复后会自动把缺口补完，已完成的不会重复请求。
 */
@Slf4j
@Component
public class ConceptMemberBackfillTask {

    private static final String KEY = "concept_member_backfill";
    private static final String CRON = "0 */20 * * * *";

    @Autowired
    private ConceptAnalysisService conceptAnalysisService;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "概念成分股回填", CRON,
                "每 20 分钟补 100 个缺失成员的概念（限流时自动跳过，下次继续）", this::doBackfill);
    }

    @Scheduled(cron = CRON)
    public void backfill() {
        taskRegistry.run(KEY, this::doBackfill);
    }

    private void doBackfill() {
        Map<String, Object> r = conceptAnalysisService.backfillMembers(100, false);
        log.info("定时任务：概念成分股回填 {}", r);
    }
}
