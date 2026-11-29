package com.doorway.tradememo.task;

import com.doorway.tradememo.service.IPositionService;
import com.doorway.tradememo.utils.DateUtils;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.Date;

@Slf4j
@Component
public class ComputePositionTask {

    @Autowired
    private IPositionService positionService;

    @Scheduled(cron = "0 10 0 * * ?")
    public void computeYesterdayPosition() {
        String yesterday = DateUtils.preDay(DateUtils.parseDateToStr(new Date(), DateUtils.DATE_FORMAT_YYYY_MM_DD));
        log.info("定时任务：开始计算 {} 的持仓数据", yesterday);
        try {
            positionService.computeDayPosition(yesterday);
            log.info("定时任务：计算完成 {}", yesterday);
        } catch (Exception e) {
            log.error("定时任务：计算失败 {}", yesterday, e);
        }
    }
}