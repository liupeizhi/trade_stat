package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.doorway.tradememo.compute.ComputeProgress;
import com.doorway.tradememo.domain.StockHistoryPosition;
import com.doorway.tradememo.mapper.StockHistoryPositionMapper;
import com.doorway.tradememo.vo.HistoryScoreVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 批量评分：把评分结果写回 stock_history_position。
 *
 * 触发时机：
 *   1. 收盘后 15:10 定时任务（当日清仓 + 历史遗漏）
 *   2. 「系统设置 → 交易评分」页面手动触发（全部 / 只算缺失 / 近 N 天）
 *
 * 单笔约 11-20ms，421 笔全量约 6 秒，所以做成异步 + 进度轮询。
 */
@Service
@Slf4j
public class ScoreBatchService {

    /** 评分口径版本：模型变更时改这个值，旧分会被识别为「过期」并重算 */
    public static final String VERSION = "v3";

    private static final DateTimeFormatter HMS = DateTimeFormatter.ofPattern("HH:mm:ss");

    @Autowired
    private HistoryScoreService historyScoreService;

    @Autowired
    private StockHistoryPositionMapper historyPositionMapper;

    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "score-task");
        t.setDaemon(true);
        return t;
    });

    private final AtomicReference<ComputeProgress> current = new AtomicReference<>(idle());
    private final AtomicBoolean running = new AtomicBoolean(false);

    private static ComputeProgress idle() {
        ComputeProgress p = new ComputeProgress();
        p.setStatus(ComputeProgress.Status.IDLE);
        p.setPhase("空闲");
        p.setMessage("尚未执行评分");
        return p;
    }

    public ComputeProgress getProgress() {
        return current.get();
    }

    public boolean isRunning() {
        return running.get();
    }

    /**
     * 提交评分任务。
     *
     * @param mode all=全部重算 / missing=只算缺失或过期 / recent=近 N 天
     * @param days recent 模式的天数
     */
    public ComputeProgress submit(String mode, Integer days) {
        if (!running.compareAndSet(false, true)) {
            log.warn("已有评分任务在执行，拒绝重复提交");
            return current.get();
        }

        ComputeProgress p = new ComputeProgress();
        p.setTaskId(UUID.randomUUID().toString().replaceAll("-", "").substring(0, 12));
        p.setStatus(ComputeProgress.Status.RUNNING);
        p.setPhase("准备中");
        p.setStartTime(System.currentTimeMillis());
        p.addLog(LocalTime.now().format(HMS) + " 评分任务已提交：" + mode);
        current.set(p);

        try {
            executor.submit(() -> run(p, mode, days));
        } catch (Exception e) {
            running.set(false);
            p.setStatus(ComputeProgress.Status.FAILED);
            p.setError(e.getMessage());
            log.error("提交评分任务失败", e);
        }
        return p;
    }

    /** 同步评分一批记录（供定时任务直接调用，不走任务队列） */
    public int scoreQuietly(List<StockHistoryPosition> rows) {
        int ok = 0;
        for (StockHistoryPosition h : rows) {
            if (scoreOne(h)) {
                ok++;
            }
        }
        return ok;
    }

    private void run(ComputeProgress p, String mode, Integer days) {
        try {
            List<StockHistoryPosition> rows = pick(mode, days);
            p.setTotalCodes(rows.size());
            p.setPhase("计算评分");
            p.addLog(LocalTime.now().format(HMS) + " 待评分 " + rows.size() + " 笔");

            int done = 0;
            int ok = 0;
            for (StockHistoryPosition h : rows) {
                if (scoreOne(h)) {
                    ok++;
                }
                done++;
                p.setDoneCodes(done);
                p.setPercent(rows.isEmpty() ? 100 : (int) (done * 100L / rows.size()));
                p.setCurrentCode(h.getCode() + " " + h.getTerm());
                if (done % 20 == 0 || done == rows.size()) {
                    p.addLog(LocalTime.now().format(HMS) + " 已评 " + done + "/" + rows.size());
                }
            }

            p.setStatus(ComputeProgress.Status.SUCCESS);
            p.setPercent(100);
            p.setDoneCodes(rows.size());
            p.setPhase("完成");
            p.setMessage("评分完成：成功 " + ok + " / " + rows.size());
            p.addLog(LocalTime.now().format(HMS) + " 完成：成功 " + ok + " 笔");
        } catch (Exception e) {
            p.setStatus(ComputeProgress.Status.FAILED);
            p.setPhase("失败");
            p.setError(e.getClass().getSimpleName() + ": " + e.getMessage());
            p.addLog(LocalTime.now().format(HMS) + " 评分失败：" + e.getMessage());
            log.error("评分任务失败", e);
        } finally {
            p.setEndTime(System.currentTimeMillis());
            p.setCostMs(p.getStartTime() == 0 ? 0 : p.getEndTime() - p.getStartTime());
            p.setCurrentCode(null);
            running.set(false);
        }
    }

    private List<StockHistoryPosition> pick(String mode, Integer days) {
        if ("all".equalsIgnoreCase(mode)) {
            return nullSafe(historyPositionMapper.getAllForScore());
        }
        if ("recent".equalsIgnoreCase(mode)) {
            int n = days == null || days <= 0 ? 90 : days;
            String from = LocalDateTime.now().minusDays(n).toLocalDate().toString();
            List<StockHistoryPosition> all = nullSafe(historyPositionMapper.getAllForScore());
            List<StockHistoryPosition> out = new ArrayList<>();
            for (StockHistoryPosition h : all) {
                if (h.getCloseTime() != null) {
                    String d = h.getCloseTime().toInstant()
                            .atZone(java.time.ZoneId.systemDefault()).toLocalDate().toString();
                    if (d.compareTo(from) >= 0) {
                        out.add(h);
                    }
                }
            }
            return out;
        }
        // 默认 missing
        return nullSafe(historyPositionMapper.findUnscored(VERSION));
    }

    /** 给单笔记录评分并写库 */
    public boolean scoreOne(StockHistoryPosition h) {
        if (h == null || h.getCode() == null || h.getTerm() == null) {
            return false;
        }
        try {
            HistoryScoreVO vo = historyScoreService.score(h.getCode(), h.getTerm());
            if (vo == null) {
                return false;
            }
            Map<String, Object> detail = new LinkedHashMap<>();
            detail.put("dimensionScores", vo.getDimensionScores());
            detail.put("returnRate", vo.getReturnRate());
            detail.put("benchmarkRate", vo.getBenchmarkRate());
            detail.put("excessReturn", vo.getExcessReturn());
            detail.put("maxDrawdown", vo.getMaxDrawdown());
            detail.put("avgMarketValue", vo.getAvgMarketValue());
            detail.put("peakMarketValue", vo.getPeakMarketValue());
            detail.put("feeRatio", vo.getFeeRatio());
            detail.put("tradesPerMonth", vo.getTradesPerMonth());
            detail.put("buyPercentile", vo.getBuyPercentile());
            detail.put("sellPercentile", vo.getSellPercentile());
            detail.put("description", vo.getScoreDescription());

            historyPositionMapper.updateScore(h.getCode(), h.getTerm(),
                    BigDecimal.valueOf(vo.getTotalScore()).setScale(1, RoundingMode.HALF_UP),
                    JSON.toJSONString(detail), VERSION);
            return true;
        } catch (Exception e) {
            log.warn("[评分] 失败 code={} term={}: {}", h.getCode(), h.getTerm(), e.getMessage());
            return false;
        }
    }

    /** 收盘后：先把当日清仓的记录评掉，再补历史遗漏 */
    public void scoreAfterClose(String day) {
        List<StockHistoryPosition> today = nullSafe(historyPositionMapper.getByCloseDay(day));
        int n1 = scoreQuietly(today);

        List<StockHistoryPosition> missing = nullSafe(historyPositionMapper.findUnscored(VERSION));
        List<StockHistoryPosition> rest = new ArrayList<>();
        for (StockHistoryPosition h : missing) {
            if (h.getCloseTime() != null) {
                String d = h.getCloseTime().toInstant()
                        .atZone(java.time.ZoneId.systemDefault()).toLocalDate().toString();
                if (!d.equals(day)) {
                    rest.add(h);
                }
            }
        }
        int n2 = scoreQuietly(rest);
        if (n1 + n2 > 0) {
            log.info("[评分] {} 收盘后评分：当日 {} 笔，补历史 {} 笔", day, n1, n2);
        }
    }

    private static List<StockHistoryPosition> nullSafe(List<StockHistoryPosition> list) {
        return list == null ? new ArrayList<>() : list;
    }
}
