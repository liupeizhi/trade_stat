package com.doorway.tradememo.task;

import com.doorway.tradememo.service.impl.StockScreenerService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;
import java.util.Map;

/** 收盘后预计算全市场选股特征并持久化，选股器直接读缓存快速筛选。 */
@Slf4j
@Component
public class ScreenerCacheTask {

    private static final String KEY = "screener_cache";
    private static final String CRON = "0 45 15 * * MON-FRI";

    @Autowired
    private StockScreenerService stockScreenerService;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "选股器特征缓存", CRON,
                "收盘后计算全市场选股特征并写入 screener_feature_snapshot，选股器直接读缓存加速", this::refresh);
    }

    @Scheduled(cron = CRON)
    public void scheduled() {
        taskRegistry.run(KEY, this::refresh);
    }

    private void refresh() {
        Map<String, Object> r = stockScreenerService.refreshCache();
        log.info("定时任务：选股器特征缓存刷新 {}", r);
    }
}
