package com.doorway.tradememo.task;

import com.doorway.tradememo.service.impl.IntradayProfitArchiveService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;

/**
 * 交易时段每 10 分钟归档当前持仓的分时盈亏（页面不打开也能持续积累）。
 *
 * 收盘后（15:00/15:10）的最后一次运行会把当天曲线补全并刷新到收盘值。
 */
@Slf4j
@Component
public class IntradayProfitArchiveTask {

    private static final String KEY = "intraday_profit_archive";
    private static final String CRON = "0 */10 9-11,13-15 * * MON-FRI";

    @Autowired
    private IntradayProfitArchiveService archiveService;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "分时盈亏归档", CRON,
                "交易时段每 10 分钟把当前持仓的当日盈亏曲线写入 intraday_profit_minute", this::doArchive);
    }

    @Scheduled(cron = CRON)
    public void archive() {
        taskRegistry.run(KEY, this::doArchive);
    }

    private void doArchive() {
        int n = archiveService.archiveNow();
        log.info("定时任务：分时盈亏归档 {} 条", n);
    }
}
