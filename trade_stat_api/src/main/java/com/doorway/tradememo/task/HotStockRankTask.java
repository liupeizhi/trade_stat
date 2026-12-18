package com.doorway.tradememo.task;

import com.doorway.tradememo.service.impl.HotStockService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;
import java.util.Map;

/** 收盘后归档各平台人气热股 Top 100，供页面缓存/兜底与历史查看。 */
@Slf4j
@Component
public class HotStockRankTask {

    private static final String KEY = "hot_stock_rank";
    private static final String CRON = "0 35 15 * * MON-FRI";

    @Autowired
    private HotStockService hotStockService;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "人气热股归档", CRON,
                "抓取各平台人气热股 Top 100 并写入 hot_stock_rank 日快照", this::doArchive);
    }

    @Scheduled(cron = CRON)
    public void archiveToday() {
        taskRegistry.run(KEY, this::doArchive);
    }

    private void doArchive() {
        Map<String, Object> r = hotStockService.refreshAll();
        log.info("定时任务：人气热股归档 {}", r);
    }
}
