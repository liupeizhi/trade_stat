package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.IntradayProfitMinute;
import com.doorway.tradememo.mapper.IntradayProfitMinuteMapper;
import com.doorway.tradememo.vo.IntradayProfitVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 分时盈亏持久化：把当前持仓的当日盈亏曲线按分钟写入 intraday_profit_minute。
 *
 * 调用方：当前持仓接口（异步保存，不阻塞响应）+ 每 10 分钟定时任务。
 * 增量策略：同一天第一次保存全量曲线，之后只保存新分钟（含最新一分钟，用于刷新收盘值）。
 */
@Slf4j
@Service
public class IntradayProfitArchiveService {

    @Autowired
    private IntradayProfitMinuteMapper minuteMapper;

    @Autowired
    private IntradayProfitService intradayProfitService;

    /** day → 已保存到的分钟 */
    private final Map<String, String> lastSaved = new ConcurrentHashMap<>();

    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "intraday-profit-archive");
        t.setDaemon(true);
        return t;
    });

    public void saveAsync(IntradayProfitVO vo) {
        if (vo == null) {
            return;
        }
        executor.submit(() -> save(vo));
    }

    /** 定时任务入口：重新计算一次当前曲线并保存 */
    public int archiveNow() {
        try {
            return save(intradayProfitService.build());
        } catch (Exception e) {
            log.warn("[分时盈亏] 归档计算失败 {}", e.getMessage());
            return 0;
        }
    }

    public synchronized int save(IntradayProfitVO vo) {
        try {
            if (vo == null || vo.getDay() == null || CollectionUtils.isEmpty(vo.getTimes())) {
                return 0;
            }
            // 只归档「当天」的曲线：盘前/周末 build() 会返回上一交易日的曲线，
            // 此时若用当前持仓覆盖历史某一天的归档（尤其 15:00 最后一点）会写坏已归档数据。
            if (!vo.isToday()) {
                return 0;
            }
            String day = vo.getDay();
            String last = lastSaved.get(day);
            List<IntradayProfitMinute> rows = new ArrayList<>();
            int n = vo.getTimes().size();
            for (int i = 0; i < n; i++) {
                String time = vo.getTimes().get(i);
                // 第一次全量；之后只补新分钟，并刷新最后一分钟（收盘值可能变化）
                if (last != null && time.compareTo(last) < 0) {
                    continue;
                }
                Double profit = i < vo.getProfits().size() ? vo.getProfits().get(i) : null;
                if (profit == null) {
                    continue;
                }
                IntradayProfitMinute row = new IntradayProfitMinute();
                row.setDay(day);
                row.setMinute(time);
                row.setTotalProfit(bd(profit));
                row.setCurrentProfit(bd(vo.getCurrentProfit()));
                row.setMarketValue(bd(vo.getCurrentMarketValue()));
                row.setPositionCount(vo.getPositionCount());
                rows.add(row);
            }
            if (rows.isEmpty()) {
                return 0;
            }
            for (int i = 0; i < rows.size(); i += 300) {
                minuteMapper.upsertBatch(rows.subList(i, Math.min(i + 300, rows.size())));
            }
            lastSaved.put(day, vo.getTimes().get(n - 1));
            log.debug("[分时盈亏] 已保存 {} 条 day={}", rows.size(), day);
            return rows.size();
        } catch (Exception e) {
            log.warn("[分时盈亏] 保存失败 {}", e.getMessage());
            return 0;
        }
    }

    /** 某个交易日的分时盈亏曲线 */
    public Map<String, Object> history(String day) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("day", day);
        List<String> times = new ArrayList<>();
        List<Double> profits = new ArrayList<>();
        List<Double> marketValues = new ArrayList<>();
        List<Double> currentProfits = new ArrayList<>();
        try {
            for (IntradayProfitMinute m : minuteMapper.listByDay(day)) {
                times.add(m.getMinute());
                profits.add(m.getTotalProfit() == null ? 0 : m.getTotalProfit().doubleValue());
                marketValues.add(m.getMarketValue() == null ? 0 : m.getMarketValue().doubleValue());
                currentProfits.add(m.getCurrentProfit() == null ? 0 : m.getCurrentProfit().doubleValue());
            }
        } catch (Exception e) {
            log.warn("[分时盈亏] 读取失败 day={} {}", day, e.getMessage());
        }
        out.put("times", times);
        out.put("profits", profits);
        out.put("marketValues", marketValues);
        out.put("currentProfits", currentProfits);
        return out;
    }

    public List<String> recentDays(int limit) {
        return minuteMapper.recentDays(Math.min(Math.max(limit, 1), 250));
    }

    private static BigDecimal bd(double v) {
        return BigDecimal.valueOf(v).setScale(2, RoundingMode.HALF_UP);
    }
}
