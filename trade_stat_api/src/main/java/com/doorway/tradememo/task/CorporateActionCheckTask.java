package com.doorway.tradememo.task;

import com.doorway.tradememo.service.impl.CorporateActionService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;

/**
 * 盘前检查当前持仓的分红/除权事件（09:20，开盘前 10 分钟）。
 *
 * 解决「懒检测」的盲区：没打开过的持仓股不会在页面查询时被检测，
 * 这里每天盘前主动遍历一遍持仓，除权当天就能提前清理前复权缓存并刷新最近行情，
 * 避免开盘后看盘才发现缺口/复权因子变化。
 *
 * 每只股票每天只检测一次（CorporateActionService 内部幂等），
 * 与页面查询共用同一份检测状态，不会重复请求。
 */
@Slf4j
@Component
public class CorporateActionCheckTask {

    private static final String KEY = "corporate_action_check";
    private static final String CRON = "0 20 9 * * MON-FRI";

    @Autowired
    private CorporateActionService corporateActionService;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "盘前分红/除权检查", CRON,
                "遍历当前持仓检测分红送转，除权当天清理前复权缓存并刷新最近行情", this::doCheck);
    }

    @Scheduled(cron = CRON)
    public void checkHeldPositions() {
        taskRegistry.run(KEY, this::doCheck);
    }

    private void doCheck() {
        try {
            int total = corporateActionService.checkActivePositions();
            if (total == 0) {
                log.info("定时任务：当前无持仓，跳过分红/除权检查");
            } else {
                log.info("定时任务：盘前分红/除权检查完成，持仓 {} 只", total);
            }
        } catch (Exception e) {
            log.error("定时任务：盘前分红/除权检查异常", e);
        }
    }
}
