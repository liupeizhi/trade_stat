package com.doorway.tradememo.task;

import com.doorway.tradememo.service.impl.StockInfoSyncService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import com.doorway.tradememo.vo.StockSyncResultVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;

/**
 * 股票基础信息每日同步。
 *
 * 收盘后（16:10）拉一次全量快照，处理：
 *   - 当天新上市的股票
 *   - ST 戴帽 / 摘帽导致的名称变化
 *   - 退市（标记 status=0）
 *
 * 放在收盘后而不是盘中：ST 变更与新股上市都在收盘后由交易所/数据商更新。
 */
@Slf4j
@Component
public class StockInfoSyncTask {

    private static final String KEY = "stock_info_sync";
    private static final String CRON = "0 30 16 * * MON-FRI";

    @Autowired
    private StockInfoSyncService stockInfoSyncService;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "股票基础信息同步", CRON,
                "拉取全量快照，处理新股上市 / ST 更名 / 退市", this::doSync);
    }

    @Scheduled(cron = CRON)
    public void syncDaily() {
        taskRegistry.run(KEY, this::doSync);
    }

    private void doSync() {
        log.info("定时任务：开始同步股票基础信息");
        try {
            StockSyncResultVO r = stockInfoSyncService.syncAll();
            log.info("定时任务：同步完成 快照={} 新增={} 更名={} 退市={} 恢复={} 耗时={}ms",
                    r.getSnapshotTotal(), r.getInserted(), r.getRenamed(),
                    r.getDelisted(), r.getRevived(), r.getCostMs());
            if (r.getRenamed() > 0) {
                log.info("定时任务：更名明细（最多 50 条）{}", r.getRenameDetails());
            }
        } catch (Exception e) {
            log.error("定时任务：股票基础信息同步失败", e);
        }
    }
}
