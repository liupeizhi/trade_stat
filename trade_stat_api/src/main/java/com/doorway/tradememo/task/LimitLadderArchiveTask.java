package com.doorway.tradememo.task;

import com.doorway.tradememo.service.impl.LimitLadderService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;
import java.util.Map;

/**
 * 收盘后归档连板梯队原始池（涨停/炸板/跌停），默认 15:35。
 *
 * 免费接口只保留最近约一个月，这里每天落库 `limit_pool_daily`，之后历史查询直接读库。
 */
@Slf4j
@Component
public class LimitLadderArchiveTask {

    private static final String KEY = "limit_ladder_archive";
    private static final String CRON = "0 35 15 * * MON-FRI";

    @Autowired
    private LimitLadderService limitLadderService;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "连板梯队归档", CRON,
                "收盘后把涨停/炸板/跌停池按日写入 limit_pool_daily（每天 1 个交易日）", this::doArchive);
    }

    @Scheduled(cron = CRON)
    public void archiveToday() {
        taskRegistry.run(KEY, this::doArchive);
    }

    private void doArchive() {
        Map<String, Object> r = limitLadderService.archive(null, 1);
        log.info("定时任务：连板梯队归档 {}", r);
    }
}
