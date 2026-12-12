package com.doorway.tradememo.task;

import com.doorway.tradememo.service.IPositionService;
import com.doorway.tradememo.service.IStockQuotationService;
import com.doorway.tradememo.service.impl.ScoreBatchService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import com.doorway.tradememo.utils.DateUtils;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;
import org.springframework.util.CollectionUtils;

import java.util.Date;
import java.util.List;

/**
 * 每日持仓计算定时任务。
 *
 * 时间点：**收盘后 15:10**（A 股 15:00 收盘，留 10 分钟等当日收盘价落地）。
 *
 * 历史版本是「每天 00:10 计算昨天」，问题有两个：
 *   1. 分析总览的累计数据（总收益/本周/本月/趋势图）都来自 stock_position_day，
 *      要到第二天凌晨才包含当天 → 白天看到的永远是 T-1 的数；
 *   2. 00:10 计算今天时，今天的行情还没出来，会生成一行 day_profit=0、
 *      收盘价沿用上一交易日的「空行」，污染趋势图。
 *
 * 改为收盘后计算当天，当天收盘后 10 分钟数据就是完整的。
 * 非交易日（周末/节假日）直接跳过，避免生成 0 盈亏的空行。
 */
@Slf4j
@Component
public class ComputePositionTask {

    @Autowired
    private IPositionService positionService;

    @Autowired
    private IStockQuotationService stockQuotationService;

    @Autowired
    private ScoreBatchService scoreBatchService;

    @Autowired
    private TaskRegistry taskRegistry;

    private static final String KEY = "compute_position";
    private static final String CRON = "0 10 15 * * MON-FRI";

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "收盘持仓计算 + 评分", CRON,
                "计算当日持仓盈亏，随后给当日清仓记录评分", this::doCompute);
    }

    @Scheduled(cron = CRON)
    public void computeTodayPosition() {
        taskRegistry.run(KEY, this::doCompute);
    }

    private void doCompute() {
        String today = DateUtils.parseDateToStr(new Date(), DateUtils.DATE_FORMAT_YYYY_MM_DD);

        if (!isTradingDay(today)) {
            log.info("定时任务：{} 非交易日，跳过持仓计算", today);
            return;
        }

        log.info("定时任务：开始计算 {} 的持仓数据", today);
        try {
            positionService.computeDayPosition(today);
            log.info("定时任务：计算完成 {}", today);
        } catch (Exception e) {
            log.error("定时任务：计算失败 {}", today, e);
        }

        // 持仓算完再评分：当日清仓的记录此时已经写入 stock_history_position，
        // 且价格已是收盘价，评分不会随盘中波动漂移
        try {
            scoreBatchService.scoreAfterClose(today);
        } catch (Exception e) {
            log.error("定时任务：收盘后评分失败 {}", today, e);
        }
    }

    /**
     * 是否交易日：用交易日历判断。
     * 日历取不到时不阻塞（返回 true），宁可多算一次也不要漏算。
     */
    private boolean isTradingDay(String day) {
        try {
            List<String> tradeDays = stockQuotationService.getTradeDays();
            if (CollectionUtils.isEmpty(tradeDays)) {
                log.warn("定时任务：交易日历为空，按交易日处理 {}", day);
                return true;
            }
            return tradeDays.contains(day);
        } catch (Exception e) {
            log.warn("定时任务：交易日历获取失败，按交易日处理 {}: {}", day, e.getMessage());
            return true;
        }
    }
}
