package com.doorway.tradememo.task;

import com.doorway.tradememo.service.impl.IntradayArchiveService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;

import java.util.Map;

/**
 * 收盘后归档当天分时（15:05）。
 *
 * 只归档「当前持仓 + 近 90 天有成交」的股票，避免每天拉全市场。
 * 非交易日（周末/节假日）取不到当天分时，会全部跳过并在日志里体现。
 */
@Slf4j
@Component
public class IntradayArchiveTask {

    private static final String KEY = "intraday_archive";
    private static final String CRON = "0 5 15 * * MON-FRI";

    @Autowired
    private IntradayArchiveService intradayArchiveService;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "分钟分时归档", CRON,
                "收盘后把当天 1 分钟分时落库（当前持仓 + 近 90 天有成交）", this::doArchive);
    }

    @Scheduled(cron = CRON)
    public void archiveToday() {
        taskRegistry.run(KEY, this::doArchive);
    }

    private void doArchive() {
        try {
            Map<String, Object> r = intradayArchiveService.archive(null, null);
            if (Integer.parseInt(String.valueOf(r.get("archivedCodes"))) == 0) {
                log.info("定时任务：今日无分时数据（可能非交易日），跳过归档 {}", r);
            } else {
                log.info("定时任务：分时归档完成 {}", r);
            }
        } catch (Exception e) {
            log.error("定时任务：分时归档失败", e);
        }
    }
}
