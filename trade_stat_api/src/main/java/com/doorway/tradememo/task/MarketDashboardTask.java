package com.doorway.tradememo.task;

import com.alibaba.fastjson.JSON;
import com.doorway.tradememo.mapper.MarketDashboardMapper;
import com.doorway.tradememo.service.impl.MarketDashboardService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.Map;

/**
 * 收盘后生成市场看板快照（15:40）。
 */
@Slf4j
@Component
public class MarketDashboardTask {

    private static final String KEY = "market_dashboard";
    private static final String CRON = "0 40 15 * * MON-FRI";

    @Autowired
    private MarketDashboardService marketDashboardService;

    @Autowired
    private MarketDashboardMapper mapper;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "市场看板快照", CRON,
                "收盘后计算指数/涨跌分布/涨跌停/概念热度并写入 market_dashboard_daily", this::doSnapshot);
    }

    @Scheduled(cron = CRON)
    public void snapshot() {
        taskRegistry.run(KEY, this::doSnapshot);
    }

    private void doSnapshot() {
        LocalDate d = LocalDate.now();
        while (d.getDayOfWeek() == DayOfWeek.SATURDAY || d.getDayOfWeek() == DayOfWeek.SUNDAY) {
            d = d.minusDays(1);
        }
        String day = d.toString();
        Map<String, Object> data = marketDashboardService.compute(day);
        mapper.save(day, JSON.toJSONString(data));
        log.info("定时任务：市场看板快照完成 day={} breadth={} limit={}", day,
                data.get("breadth"), data.get("limit"));
    }
}
