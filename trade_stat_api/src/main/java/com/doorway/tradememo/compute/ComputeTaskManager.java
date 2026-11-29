package com.doorway.tradememo.compute;

import com.doorway.tradememo.service.impl.PositionServiceImpl;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 交易计算任务管理：异步执行 + 进度上报。
 *
 * 为什么异步：全量计算涉及 199 只股票、32 万个自然日迭代、数十万行写入，
 * 实测推算需要 15 分钟以上，同步 HTTP 一定会超时。改成「提交任务立即返回，
 * 前端轮询进度」。
 *
 * 同一时间只允许一个任务（计算会清表重建，并发会互相破坏）。
 */
@Service
@Slf4j
public class ComputeTaskManager {

    private static final DateTimeFormatter HMS = DateTimeFormatter.ofPattern("HH:mm:ss");

    @Autowired
    private PositionServiceImpl positionService;

    /** 单线程执行器：保证串行 */
    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "compute-task");
        t.setDaemon(true);
        return t;
    });

    /** 当前（或最近一次）任务进度 */
    private final AtomicReference<ComputeProgress> current = new AtomicReference<>(idle());

    /** 是否已有任务在跑 */
    private final AtomicBoolean running = new AtomicBoolean(false);

    private static ComputeProgress idle() {
        ComputeProgress p = new ComputeProgress();
        p.setStatus(ComputeProgress.Status.IDLE);
        p.setPhase("空闲");
        p.setMessage("尚未执行计算");
        return p;
    }

    /** 查询当前进度 */
    public ComputeProgress getProgress() {
        return current.get();
    }

    /**
     * 提交任务。
     *
     * @param mode     全量 / 从某日起
     * @param startDay 增量起始日期（含），mode=FROM 时必填
     * @return 新建的进度对象；若已有任务在跑，返回当前任务（isRunning 由调用方判断）
     */
    public ComputeProgress submit(ComputeProgress.Mode mode, String startDay) {
        if (!running.compareAndSet(false, true)) {
            log.warn("已有计算任务在执行，拒绝重复提交");
            return current.get();
        }

        ComputeProgress p = new ComputeProgress();
        p.setTaskId(UUID.randomUUID().toString().replaceAll("-", "").substring(0, 12));
        p.setMode(mode);
        p.setStartDay(startDay);
        p.setStatus(ComputeProgress.Status.RUNNING);
        p.setPhase("准备中");
        p.setStartTime(System.currentTimeMillis());
        p.addLog(LocalTime.now().format(HMS) + " 任务已提交 " + (mode == ComputeProgress.Mode.ALL ? "全量计算" : "从 " + startDay + " 起计算"));
        current.set(p);

        try {
            executor.submit(() -> run(p));
        } catch (Exception e) {
            running.set(false);
            p.setStatus(ComputeProgress.Status.FAILED);
            p.setError(e.getMessage());
            log.error("提交计算任务失败", e);
        }
        return p;
    }

    /** 实际执行 */
    private void run(ComputeProgress p) {
        try {
            ComputeProgressListener listener = (done, total, code) -> {
                p.setTotalCodes(total);
                p.setDoneCodes(done);
                p.setCurrentCode(code);
                p.setPercent(total == 0 ? 0 : (int) (done * 100L / total));
                p.setPhase("计算持仓");
                if (done % 10 == 0) {
                    p.addLog(LocalTime.now().format(HMS) + " 已处理 " + done + "/" + total + "，当前 " + code);
                }
            };

            if (p.getMode() == ComputeProgress.Mode.ALL) {
                positionService.computeAllDayPosition(listener, p);
            } else {
                positionService.computeDayPosition(p.getStartDay(), listener, p);
            }

            p.setStatus(ComputeProgress.Status.SUCCESS);
            p.setPercent(100);
            // 回调只在每只股票「开始前」触发，最后一只不会再有回调，这里补齐，避免显示 198/199
            p.setDoneCodes(p.getTotalCodes());
            p.setPhase("完成");
            p.setMessage("计算完成");
            p.addLog(LocalTime.now().format(HMS) + " 计算完成，日持仓 " + p.getPositionDayRows()
                    + " 行，历史持仓 " + p.getHistoryRows() + " 行，交易更新 " + p.getTradeUpdates() + " 条");
            log.info("计算任务完成 taskId={} 耗时={}ms", p.getTaskId(), System.currentTimeMillis() - p.getStartTime());
        } catch (Exception e) {
            p.setStatus(ComputeProgress.Status.FAILED);
            p.setError(e.getClass().getSimpleName() + ": " + e.getMessage());
            p.setPhase("失败");
            p.addLog(LocalTime.now().format(HMS) + " 计算失败：" + e.getMessage());
            log.error("计算任务失败 taskId=" + p.getTaskId(), e);
        } finally {
            p.setEndTime(System.currentTimeMillis());
            p.setCostMs(p.getStartTime() == 0 ? 0 : p.getEndTime() - p.getStartTime());
            p.setCurrentCode(null);
            running.set(false);
        }
    }

    /** 是否有任务在执行 */
    public boolean isRunning() {
        return running.get();
    }
}
