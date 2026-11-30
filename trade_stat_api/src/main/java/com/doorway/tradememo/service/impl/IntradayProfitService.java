package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.StockPosition;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.quotation.IntradayQuotationService;
import com.doorway.tradememo.quotation.IntradaySeries;
import com.doorway.tradememo.vo.IntradayProfitVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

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

    /** 分时取数并行度：持仓较多时避免串行等 HTTP */
    private final ExecutorService fetchPool = Executors.newFixedThreadPool(6, r -> {
        Thread t = new Thread(r, "intraday-fetch");
        t.setDaemon(true);
        return t;
    });

    public IntradayProfitVO build() {
        List<StockPosition> positions = stockPositionMapper.getAll();

        String today = IntradayQuotationService.today();
        String status = IntradayQuotationService.marketStatus();

        IntradayProfitVO vo = new IntradayProfitVO();
        vo.setDay(today);
        vo.setToday(true);
        vo.setStatus(status);
        vo.setUpdatedAt(LocalTime.now().format(HMS));
        vo.setPositionCount(positions.size());

        if (CollectionUtils.isEmpty(positions)) {
            vo.setStatus("NO_DATA");
            return vo;
        }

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
                    () -> intradayQuotationService.fetch(p.getCode()), fetchPool));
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
            seriesMap.put(p.getCode(), series);
            union.addAll(series.getTimes());

            int vol = p.getVol() == null ? 0 : p.getVol();
            double preClose = series.getPreClose();
            double latest = series.latestPrice();
            double cost = p.getCost() == null ? 0 : p.getCost().doubleValue();

            currentValue += latest * vol;
            currentProfit += (latest - cost) * vol;
            prevCloseProfit += (preClose - cost) * vol;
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

        vo.setDayProfit(vo.getProfits().get(vo.getProfits().size() - 1));

        if (vo.getMissing().size() == positions.size()) {
            vo.setStatus("NO_DATA");
        }
        return vo;
    }

    private static double round(double v) {
        return Math.round(v * 100) / 100.0;
    }
}
