package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.StockPosition;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.quotation.IntradayQuotationService;
import com.doorway.tradememo.quotation.IntradaySeries;
import com.doorway.tradememo.quotation.RealtimeQuoteService;
import com.doorway.tradememo.vo.IntradayProfitVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 当前持仓的「当日盈亏」分时曲线。
 *
 * 每个时间点：当日盈亏 = Σ (该时刻价格 − 昨收) × 持仓数量
 *
 * 说明：
 *   - 只按当前持仓计算，不含当天新买入/卖出带来的已实现盈亏（日线口径的 day_profit 才含）
 *   - 某只股票在某个时刻没有成交（停牌/分钟缺失）时，用它最近一次的价格；早于首个点时用昨收
 */
@Service
@Slf4j
public class IntradayProfitService {

    private static final DateTimeFormatter HMS = DateTimeFormatter.ofPattern("HH:mm:ss");

    @Autowired
    private StockPositionMapper stockPositionMapper;

    @Autowired
    private IntradayQuotationService intradayQuotationService;

    @Autowired
    private RealtimeQuoteService realtimeQuoteService;

    /** 分时取数并行度：持仓较多时避免串行等 HTTP */
    private final ExecutorService fetchPool = Executors.newFixedThreadPool(6, r -> {
        Thread t = new Thread(r, "intraday-fetch");
        t.setDaemon(true);
        return t;
    });

    public IntradayProfitVO build() {
        List<StockPosition> positions = stockPositionMapper.getAll();
        if (CollectionUtils.isEmpty(positions)) {
            IntradayProfitVO empty = new IntradayProfitVO();
            empty.setDay(IntradayQuotationService.today());
            empty.setStatus("NO_DATA");
            empty.setUpdatedAt(LocalTime.now().format(HMS));
            return empty;
        }

        String today = IntradayQuotationService.today();
        String status = IntradayQuotationService.marketStatus();
        // 只有盘中才用「今天的实时行情」
        boolean liveDay = "TRADING".equals(status) || "BREAK".equals(status);
        // 收盘后（工作日 15:00 之后）今天已是一个完整交易日，可以展示；否则展示上一个交易日
        boolean todayComplete = "CLOSED".equals(status)
                && LocalDate.now().getDayOfWeek().getValue() <= 5
                && LocalTime.now().isAfter(LocalTime.of(15, 0));
        // 不开盘时取「今天之前」的最近交易日
        String preferBeforeDay = (liveDay || todayComplete) ? null : today;

        IntradayProfitVO vo = buildInternal(positions, today, status, liveDay, preferBeforeDay);

        // 盘中但拿不到今天的数据（节假日/全市场停牌）→ 退回到上一个交易日
        if (liveDay && vo.getTimes().isEmpty()) {
            vo = buildInternal(positions, today, status, false, today);
        }
        return vo;
    }

    private IntradayProfitVO buildInternal(List<StockPosition> positions, String today,
                                           String status, boolean liveDay, String preferBeforeDay) {
        IntradayProfitVO vo = new IntradayProfitVO();
        vo.setDay(today);
        vo.setToday(true);
        vo.setStatus(status);
        vo.setUpdatedAt(LocalTime.now().format(HMS));
        vo.setPositionCount(positions.size());

        // 1) 逐只取分时
        Map<String, IntradaySeries> seriesMap = new LinkedHashMap<>();
        Set<String> union = new TreeSet<>();
        double currentProfit = 0;
        double currentValue = 0;
        double prevCloseProfit = 0;

        // 并行取各股票分时（每只都有 20s 缓存，重复轮询不会再打远程）
        Map<String, CompletableFuture<IntradaySeries>> futures = new LinkedHashMap<>();
        for (StockPosition p : positions) {
            futures.put(p.getCode(), CompletableFuture.supplyAsync(
                    () -> intradayQuotationService.fetch(p.getCode(), preferBeforeDay), fetchPool));
        }

        for (StockPosition p : positions) {
            IntradaySeries series;
            try {
                series = futures.get(p.getCode()).join();
            } catch (Exception e) {
                series = null;
            }
            if (series == null || (!series.isAvailable() && series.getPreClose() <= 0)) {
                vo.getMissing().add(p.getCode());
                if (series == null) {
                    series = new IntradaySeries();
                    series.setCode(p.getCode());
                    series.setAvailable(false);
                }
                // 拿不到昨收时退化为成本价（此时当日盈亏恒为 0，但当前盈亏仍按成本算）
                if (series.getPreClose() <= 0) {
                    series.setPreClose(p.getCost() == null ? 0 : p.getCost().doubleValue());
                }
            }
            // 盘中但接口还没返回今天的分钟线 → 用「上一交易日收盘」当今天的昨收，
            // 并清空旧日期的点，避免昨天的曲线接到今天后面
            if (liveDay && !today.equals(series.getDay())) {
                double prevClose = intradayQuotationService.previousTradingClose(p.getCode(), today);
                if (prevClose <= 0) {
                    prevClose = series.latestPrice();
                }
                series.getTimes().clear();
                series.getPrices().clear();
                series.setPreClose(prevClose);
                series.setDay(today);
            }

            seriesMap.put(p.getCode(), series);
            union.addAll(series.getTimes());

            int vol = p.getVol() == null ? 0 : p.getVol();
            double preClose = series.getPreClose();
            double latest = series.latestPrice();
            double cost = p.getCost() == null ? 0 : p.getCost().doubleValue();

            currentValue += latest * vol;
            currentProfit += (latest - cost) * vol;
            prevCloseProfit += (preClose - cost) * vol;
            vo.getPrices().put(p.getCode(), round(latest));
        }

        // 取到的分时可能来自上一交易日（未开盘/休市）
        for (IntradaySeries s : seriesMap.values()) {
            if (s.getDay() != null) {
                vo.setDay(s.getDay());
                break;
            }
        }
        vo.setToday(vo.getDay().equals(today));

        vo.setCurrentMarketValue(round(currentValue));
        vo.setCurrentProfit(round(currentProfit));
        vo.setPrevCloseProfit(round(prevCloseProfit));

        if (union.isEmpty()) {
            vo.setDayProfit(0);
            return vo;
        }

        // 2) 按时间轴推进：每只股票用「最近一次价格」
        List<String> times = new ArrayList<>(union);
        Map<String, Integer> cursor = new HashMap<>();
        Map<String, Double> lastPrice = new HashMap<>();
        for (Map.Entry<String, IntradaySeries> e : seriesMap.entrySet()) {
            cursor.put(e.getKey(), 0);
            lastPrice.put(e.getKey(), e.getValue().getPreClose());
        }

        int volTotal = positions.stream().mapToInt(p -> p.getVol() == null ? 0 : p.getVol()).sum();
        log.debug("[分时盈亏] {} 个时间点，{} 只股票，总持仓 {}", times.size(), positions.size(), volTotal);

        for (String time : times) {
            double profit = 0;
            for (StockPosition p : positions) {
                String code = p.getCode();
                IntradaySeries s = seriesMap.get(code);
                int idx = cursor.getOrDefault(code, 0);
                while (idx < s.size() && s.getTimes().get(idx).compareTo(time) <= 0) {
                    lastPrice.put(code, s.getPrices().get(idx));
                    idx++;
                }
                cursor.put(code, idx);
                int vol = p.getVol() == null ? 0 : p.getVol();
                profit += (lastPrice.get(code) - s.getPreClose()) * vol;
            }
            vo.getTimes().add(time);
            vo.getProfits().add(round(profit));
        }

        // 2.1) 盘中：用秒级快照把「当前这一刻」补上（东财分钟线最多 1 分钟一次）
        if (liveDay) {
            applyRealtime(vo, positions, seriesMap, today);
        }

        vo.setDayProfit(vo.getProfits().get(vo.getProfits().size() - 1));

        if (vo.getMissing().size() == positions.size()) {
            vo.setStatus("NO_DATA");
        }
        return vo;
    }

    private static double round(double v) {
        return Math.round(v * 100) / 100.0;
    }

    /**
     * 实时覆盖：把腾讯快照的最新价当成「当前分钟」的点。
     *
     * - 快照时间与最后一个分钟点同一分钟 → 替换该点（避免出现两个 09:31）
     * - 否则追加一个新点
     * - 快照不是今天的（休市/跨日）→ 直接跳过
     */
    private void applyRealtime(IntradayProfitVO vo, List<StockPosition> positions,
                               Map<String, IntradaySeries> seriesMap, String today) {
        List<String> codes = new ArrayList<>();
        for (StockPosition p : positions) {
            codes.add(p.getCode());
        }
        Map<String, RealtimeQuoteService.Snapshot> snaps;
        try {
            snaps = realtimeQuoteService.fetchAll(codes);
        } catch (Exception e) {
            log.warn("[分时盈亏] 实时快照失败: {}", e.getMessage());
            return;
        }
        if (snaps.isEmpty()) {
            return;
        }

        // 全是今天的数据才覆盖（休市时快照仍是上一个交易日）
        boolean anyToday = false;
        String minute = null;
        for (RealtimeQuoteService.Snapshot s : snaps.values()) {
            if (today.equals(s.getDay())) {
                anyToday = true;
                if (minute == null && s.getTime() != null && s.getTime().length() >= 5) {
                    minute = s.getTime().substring(0, 5);
                }
            }
        }
        if (!anyToday || minute == null) {
            return;
        }

        List<String> times = vo.getTimes();
        List<Double> profits = vo.getProfits();
        boolean sameMinute = !times.isEmpty() && times.get(times.size() - 1).equals(minute);

        double profit = 0;
        double curProfit = 0;
        double curValue = 0;
        for (StockPosition p : positions) {
            RealtimeQuoteService.Snapshot s = snaps.get(p.getCode());
            IntradaySeries series = seriesMap.get(p.getCode());
            double preClose = series == null ? 0 : series.getPreClose();
            double price = s != null ? s.getPrice() : (series == null ? 0 : series.latestPrice());
            int vol = p.getVol() == null ? 0 : p.getVol();
            double cost = p.getCost() == null ? 0 : p.getCost().doubleValue();
            profit += (price - preClose) * vol;
            curProfit += (price - cost) * vol;
            curValue += price * vol;
            vo.getPrices().put(p.getCode(), round(price));
        }

        if (sameMinute) {
            profits.set(profits.size() - 1, round(profit));
        } else {
            times.add(minute);
            profits.add(round(profit));
        }
        vo.setDayProfit(round(profit));
        vo.setCurrentProfit(round(curProfit));
        vo.setCurrentMarketValue(round(curValue));
        vo.setToday(true);
        vo.setDay(today);
        for (RealtimeQuoteService.Snapshot s : snaps.values()) {
            if (s.getTime() != null) {
                vo.setUpdatedAt(s.getTime());
                break;
            }
        }
    }
}
