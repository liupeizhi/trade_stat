package com.doorway.tradememo.task;

import com.doorway.tradememo.service.impl.IntradayArchiveService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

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

    @Autowired
    private IntradayArchiveService intradayArchiveService;

    @Scheduled(cron = "0 5 15 * * MON-FRI")
    public void archiveToday() {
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
