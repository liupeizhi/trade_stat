package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.StockPosition;
import com.doorway.tradememo.domain.TradeDetail;
import com.doorway.tradememo.service.IPositionService;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.mapper.TradeDetailMapper;
import com.doorway.tradememo.quotation.IntradayQuotationService;
import com.doorway.tradememo.quotation.IntradaySeries;
import com.doorway.tradememo.quotation.RealtimeQuoteService;
import com.doorway.tradememo.vo.IntradayProfitVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 当前持仓的「当日盈亏」分时曲线。
 *
 * <h3>口径（含当天买卖、新建仓、清仓）</h3>
 * <pre>
 * 当日盈亏 = Σ [ 当前持仓 × 现价 − 昨收持仓 × 昨收 − 今日买入金额 + 今日卖出金额 ]
 * </pre>
 * 推导：把「昨收时的持仓市值」当作基准，今天的每一笔买入是追加投入、每一笔卖出是收回现金，
 * 于是当日盈亏 = 期末持仓市值 − 期初持仓市值 − 买入投入 + 卖出回款。
 * 买卖金额都含手续费/印花税/过户费。
 *
 * 覆盖的场景：
 * <ul>
 *   <li>无交易：退化为 (现价 − 昨收) × 持仓 —— 与旧口径一致</li>
 *   <li>今天买入：新买的部分按「买入价」计成本，而不是按昨收（新建仓同理，昨收持仓为 0）</li>
 *   <li>今天卖出：卖出部分按「卖出价」结算，已实现盈亏计入当日（清仓后仍计入，不会凭空消失）</li>
 * </ul>
 *
 * 时间轴上按「该时刻之前已发生的成交」滚动计算，所以 09:30 买入前的点不会被算进那笔买入。
 */
@Service
@Slf4j
public class IntradayProfitService {

    private static final DateTimeFormatter HMS = DateTimeFormatter.ofPattern("HH:mm:ss");
    private static final DateTimeFormatter HM = DateTimeFormatter.ofPattern("HH:mm");

    @Autowired
    private StockPositionMapper stockPositionMapper;

    @Autowired
    private TradeDetailMapper tradeDetailMapper;

    @Autowired
    private IntradayQuotationService intradayQuotationService;

    @Autowired
    private RealtimeQuoteService realtimeQuoteService;

    @Autowired
    private IPositionService positionService;

    /** 分时取数并行度：持仓较多时避免串行等 HTTP */
    private final ExecutorService fetchPool = Executors.newFixedThreadPool(6, r -> {
        Thread t = new Thread(r, "intraday-fetch");
        t.setDaemon(true);
        return t;
    });

    /** 单只股票的滚动状态 */
    private static class CodeState {
        String code;
        /** 昨收 */
        double preClose;
        /** 昨收时的持仓（= 当前持仓 − 今日买入 + 今日卖出） */
        int prevVol;
        /** 当前持仓 */
        int curVol;
        /** 成本价（当前周期） */
        double cost;
        /** 今日成交（按时间升序） */
        List<TradeDetail> trades = new ArrayList<>();
        IntradaySeries series;

        // 滚动游标
        int seriesIdx;
        int tradeIdx;
        double lastPrice;
        int bought;
        int sold;
        double cashOut;
        double cashIn;

        void reset() {
            seriesIdx = 0;
            tradeIdx = 0;
            lastPrice = preClose;
            bought = 0;
            sold = 0;
            cashOut = 0;
            cashIn = 0;
        }

        /** 把游标推进到 time（HH:mm） */
        void advanceTo(String time) {
            if (series != null) {
                while (seriesIdx < series.size() && series.getTimes().get(seriesIdx).compareTo(time) <= 0) {
                    lastPrice = series.getPrices().get(seriesIdx);
                    seriesIdx++;
                }
            }
            while (tradeIdx < trades.size()) {
                TradeDetail td = trades.get(tradeIdx);
                String tt = td.getTradeTime() == null ? "00:00" : HM.format(td.getTradeTime().toInstant()
                        .atZone(java.time.ZoneId.systemDefault()).toLocalTime());
                if (tt.compareTo(time) > 0) {
                    break;
                }
                int vol = td.getVol() == null ? 0 : td.getVol();
                double price = td.getPrice() == null ? 0 : td.getPrice().doubleValue();
                double fee = fee(td);
                if (Boolean.TRUE.equals(td.getOpt())) {
                    bought += vol;
                    cashOut += vol * price + fee;
                } else {
                    sold += vol;
                    cashIn += vol * price - fee;
                }
                tradeIdx++;
            }
        }

        /** 当前时刻的当日盈亏 */
        double dayProfitAt() {
            int vol = prevVol + bought - sold;
            return vol * lastPrice - prevVol * preClose - cashOut + cashIn;
        }

        static double fee(TradeDetail td) {
            double f = 0;
            if (td.getCommission() != null) {
                f += td.getCommission().doubleValue();
            }
            if (td.getTax() != null) {
                f += td.getTax().doubleValue();
            }
            if (td.getTransFee() != null) {
                f += td.getTransFee().doubleValue();
            }
            return f;
        }
    }

    /**
     * 计算当日实时盈亏：按今日已录入的买卖记录重算持仓/当日持仓，再构建最新分时盈亏。
     * 用于「当前持仓」页「计算当日盈亏」按钮（录入一批买入/卖出记录后即时生效）。
     */
    public IntradayProfitVO computeToday() {
        String today = IntradayQuotationService.today();
        String status = IntradayQuotationService.marketStatus();
        if ("PRE_OPEN".equals(status)) {
            throw new IllegalArgumentException("尚未开盘（09:30 后可用）");
        }
        java.time.DayOfWeek dow = LocalDate.now().getDayOfWeek();
        if (dow == java.time.DayOfWeek.SATURDAY || dow == java.time.DayOfWeek.SUNDAY) {
            throw new IllegalArgumentException("今天休市，无需计算当日盈亏；历史重算请到「系统设置 → 交易计算」");
        }

        List<StockPosition> positions = stockPositionMapper.getAll();
        List<TradeDetail> todayTrades = loadTodayTrades(today);
        Set<String> codes = new LinkedHashSet<>();
        for (StockPosition p : positions) {
            if (p.getCode() != null) {
                codes.add(p.getCode());
            }
        }
        for (TradeDetail td : todayTrades) {
            if (td.getCode() != null) {
                codes.add(td.getCode());
            }
        }
        if (codes.isEmpty()) {
            throw new IllegalArgumentException("当前没有持仓，也没有今日成交记录");
        }

        // 校验今天是否有真实行情（防止节假日/无行情时把今日持仓写成 dayProfit=0）
        boolean anyToday = false;
        try {
            Map<String, RealtimeQuoteService.Snapshot> snaps = realtimeQuoteService.fetchAll(new ArrayList<>(codes));
            if (snaps != null) {
                for (RealtimeQuoteService.Snapshot sc : snaps.values()) {
                    if (sc != null && today.equals(sc.getDay())) {
                        anyToday = true;
                        break;
                    }
                }
            }
        } catch (Exception e) {
            log.warn("[分时盈亏] 计算前行情校验失败: {}", e.getMessage());
        }
        if (!anyToday) {
            throw new IllegalArgumentException("今天休市或暂无实时行情，无法计算当日盈亏");
        }

        // 1) 按「昨日持仓 + 今日全部成交」重算当前持仓与当日持仓（含当天清仓）
        positionService.computeDayPosition(today);

        // 2) 重新构建当日分时盈亏曲线
        IntradayProfitVO vo = build();
        log.info("[分时盈亏] 计算当日盈亏完成 day={} dayProfit={} 持仓数={} 今日成交={}",
                vo.getDay(), vo.getDayProfit(), vo.getPositionCount(), todayTrades.size());
        return vo;
    }

    public IntradayProfitVO build() {
        String today = IntradayQuotationService.today();
        String status = IntradayQuotationService.marketStatus();

        // 1) 当前持仓
        List<StockPosition> positions = stockPositionMapper.getAll();
        // 2) 今日成交（含已清仓的股票）
        List<TradeDetail> todayTrades = loadTodayTrades(today);

        if (CollectionUtils.isEmpty(positions) && CollectionUtils.isEmpty(todayTrades)) {
            IntradayProfitVO empty = new IntradayProfitVO();
            empty.setDay(today);
            empty.setStatus("NO_DATA");
            empty.setUpdatedAt(LocalTime.now().format(HMS));
            return empty;
        }

        boolean liveDay = "TRADING".equals(status) || "BREAK".equals(status);
        // 收盘后（工作日 15:00 之后）今天已是一个完整交易日，可以展示；否则展示上一个交易日
        boolean todayComplete = "CLOSED".equals(status)
                && LocalDate.now().getDayOfWeek().getValue() <= 5
                && LocalTime.now().isAfter(LocalTime.of(15, 0));
        String preferBeforeDay = (liveDay || todayComplete) ? null : today;

        IntradayProfitVO vo = buildInternal(positions, todayTrades, today, status, liveDay, preferBeforeDay);

        // 盘中但拿不到今天的数据（节假日/全市场停牌）→ 退回到上一个交易日
        if (liveDay && vo.getTimes().isEmpty()) {
            vo = buildInternal(positions, todayTrades, today, status, false, today);
        }
        return vo;
    }

    private IntradayProfitVO buildInternal(List<StockPosition> positions, List<TradeDetail> todayTrades,
                                           String today, String status, boolean liveDay, String preferBeforeDay) {
        IntradayProfitVO vo = new IntradayProfitVO();
        vo.setDay(today);
        vo.setToday(true);
        vo.setStatus(status);
        vo.setUpdatedAt(LocalTime.now().format(HMS));
        vo.setPositionCount(positions.size());

        // 3) 汇总成「每只股票」的滚动状态：当前持仓 ∪ 今日有成交
        Map<String, CodeState> states = new LinkedHashMap<>();
        Map<String, Integer> curVolMap = new LinkedHashMap<>();
        for (StockPosition p : positions) {
            curVolMap.put(p.getCode(), p.getVol() == null ? 0 : p.getVol());
            CodeState st = new CodeState();
            st.code = p.getCode();
            st.curVol = p.getVol() == null ? 0 : p.getVol();
            st.cost = p.getCost() == null ? 0 : p.getCost().doubleValue();
            states.put(p.getCode(), st);
        }
        for (TradeDetail td : todayTrades) {
            String code = td.getCode();
            if (!states.containsKey(code)) {
                // 今天已清仓的股票（不在当前持仓里）：也要算进当日盈亏
                CodeState st = new CodeState();
                st.code = code;
                st.curVol = 0;
                st.cost = 0;
                states.put(code, st);
            }
            states.get(code).trades.add(td);
        }
        for (CodeState st : states.values()) {
            st.trades.sort(Comparator.comparing(t -> t.getTradeTime() == null ? new Date(0) : t.getTradeTime()));
            int bought = 0;
            int sold = 0;
            for (TradeDetail td : st.trades) {
                int v = td.getVol() == null ? 0 : td.getVol();
                if (Boolean.TRUE.equals(td.getOpt())) {
                    bought += v;
                } else {
                    sold += v;
                }
            }
            // 昨收持仓 = 当前持仓 − 今日买入 + 今日卖出
            st.prevVol = Math.max(0, (curVolMap.getOrDefault(st.code, 0)) - bought + sold);
        }

        // 4) 并行取分时
        Map<String, CompletableFuture<IntradaySeries>> futures = new LinkedHashMap<>();
        for (CodeState st : states.values()) {
            futures.put(st.code, CompletableFuture.supplyAsync(
                    () -> intradayQuotationService.fetch(st.code, preferBeforeDay), fetchPool));
        }
        Set<String> union = new TreeSet<>();
        for (CodeState st : states.values()) {
            IntradaySeries series;
            try {
                series = futures.get(st.code).join();
            } catch (Exception e) {
                series = null;
            }
            if (series == null) {
                series = new IntradaySeries();
                series.setCode(st.code);
            }
            // 盘中但接口还没返回今天的分钟线 → 用「上一交易日收盘」当今天的昨收
            if (liveDay && series.getDay() != null && !today.equals(series.getDay())) {
                double prevClose = intradayQuotationService.previousTradingClose(st.code, today);
                series.getTimes().clear();
                series.getPrices().clear();
                series.setPreClose(prevClose > 0 ? prevClose : series.latestPrice());
                series.setDay(today);
            }
            st.series = series;
            st.preClose = series.getPreClose();
            if (!series.isAvailable() && st.prevVol > 0) {
                vo.getMissing().add(st.code);
            }
            union.addAll(series.getTimes());
        }

        // 4.5) 昨收以腾讯快照为准。
        // series 的「上一交易日收盘」走的是日 K 缓存，可能取到更早一天的值
        // （002300 取到 6.69，实际昨收 6.75），个别股票还是 0，
        // 会导致当日涨跌幅算不出来、当日盈亏也偏。
        try {
            Map<String, RealtimeQuoteService.Snapshot> pcSnaps =
                    realtimeQuoteService.fetchAll(new ArrayList<>(states.keySet()));
            for (CodeState st : states.values()) {
                RealtimeQuoteService.Snapshot sc = pcSnaps.get(st.code);
                // 只有当快照与分时序列都是「今天」时才用快照昨收覆盖；
                // 盘前展示上一交易日曲线时快照的 preClose 是今日昨收（=上一日收盘），
                // 直接覆盖会把上一日的盈亏全部抹成 0。
                boolean seriesIsToday = st.series != null && st.series.getDay() != null
                        && today.equals(st.series.getDay());
                if (sc != null && seriesIsToday && today.equals(sc.getDay()) && sc.getPreClose() > 0) {
                    st.preClose = sc.getPreClose();
                }
            }
        } catch (Exception e) {
            log.warn("[分时盈亏] 昨收快照失败: {}", e.getMessage());
        }

        // 5) 当前市值 / 当前盈亏（只统计还在持仓的）
        double currentValue = 0;
        double currentProfit = 0;
        for (StockPosition p : positions) {
            CodeState st = states.get(p.getCode());
            double latest = st.series == null ? st.preClose : st.series.latestPrice();
            int vol = p.getVol() == null ? 0 : p.getVol();
            double cost = p.getCost() == null ? 0 : p.getCost().doubleValue();
            currentValue += latest * vol;
            currentProfit += (latest - cost) * vol;
            vo.getPrices().put(p.getCode(), round(latest));
        }
        vo.setCurrentMarketValue(round(currentValue));
        vo.setCurrentProfit(round(currentProfit));

        // 6) 取到的分时可能来自上一交易日（未开盘/休市）
        for (CodeState st : states.values()) {
            if (st.series != null && st.series.getDay() != null) {
                vo.setDay(st.series.getDay());
                break;
            }
        }
        vo.setToday(vo.getDay().equals(today));

        if (union.isEmpty()) {
            vo.setDayProfit(0);
            return vo;
        }

        // 7) 按时间轴滚动计算
        for (CodeState st : states.values()) {
            st.reset();
        }
        for (String time : union) {
            double profit = 0;
            for (CodeState st : states.values()) {
                st.advanceTo(time);
                profit += st.dayProfitAt();
            }
            vo.getTimes().add(time);
            vo.getProfits().add(round(profit));
        }
        for (CodeState st : states.values()) {
            vo.getTodayProfits().put(st.code, round(st.dayProfitAt()));
            vo.getTodayProfitRates().put(st.code, todayProfitRate(st));
            vo.getPrevCloses().put(st.code, round(st.preClose));
        }
        vo.setDayProfit(vo.getProfits().get(vo.getProfits().size() - 1));

        // 8) 盘中：用秒级快照把「当前这一刻」补上
        if (liveDay) {
            applyRealtime(vo, states, today);
        }

        if (vo.getMissing().size() == states.size()) {
            vo.setStatus("NO_DATA");
        }
        return vo;
    }

    /**
     * 实时覆盖：把腾讯快照的最新价当成「当前分钟」的点，成交也推进到同一时刻。
     */
    private void applyRealtime(IntradayProfitVO vo, Map<String, CodeState> states, String today) {
        List<String> codes = new ArrayList<>(states.keySet());
        if (codes.isEmpty()) {
            return;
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

        double profit = 0;
        for (CodeState st : states.values()) {
            // 先按分钟线推进（消费 ≤ minute 的成交与行情），再用快照价覆盖 —
            // 顺序反了的话 advanceTo 会用旧的分钟线价格把快照价冲掉
            st.advanceTo(minute);
            RealtimeQuoteService.Snapshot s = snaps.get(st.code);
            if (s != null && s.getPrice() > 0) {
                st.lastPrice = s.getPrice();
                // 昨收以腾讯快照为准：series 的「上一交易日收盘」会拿到更早的缓存值
                // （002300 曾取到 6.69，实际昨收 6.75），个别股票还是 0，
                // 直接导致当日涨跌幅算不出来、当日盈亏也偏。
                if (today.equals(s.getDay()) && s.getPreClose() > 0) {
                    st.preClose = s.getPreClose();
                }
            }
            profit += st.dayProfitAt();
            vo.getTodayProfits().put(st.code, round(st.dayProfitAt()));
            vo.getTodayProfitRates().put(st.code, todayProfitRate(st));
            vo.getPrevCloses().put(st.code, round(st.preClose));
            if (st.curVol > 0) {
                vo.getPrices().put(st.code, round(st.lastPrice));
            }
        }

        // 当前市值/当前盈亏按快照价重算（只含仍在持仓的）
        double currentValue = 0;
        double currentProfit = 0;
        for (CodeState st : states.values()) {
            if (st.curVol <= 0) {
                continue;
            }
            currentValue += st.lastPrice * st.curVol;
            currentProfit += (st.lastPrice - st.cost) * st.curVol;
        }
        vo.setCurrentMarketValue(round(currentValue));
        vo.setCurrentProfit(round(currentProfit));

        List<String> times = vo.getTimes();
        List<Double> profits = vo.getProfits();
        boolean sameMinute = !times.isEmpty() && times.get(times.size() - 1).equals(minute);
        if (sameMinute) {
            profits.set(profits.size() - 1, round(profit));
        } else {
            times.add(minute);
            profits.add(round(profit));
        }
        vo.setDayProfit(round(profit));
        vo.setToday(true);
        vo.setDay(today);
        for (RealtimeQuoteService.Snapshot s : snaps.values()) {
            if (s.getTime() != null) {
                vo.setUpdatedAt(s.getTime());
                break;
            }
        }
    }

    /** 今日全部成交 */
    private List<TradeDetail> loadTodayTrades(String today) {
        try {
            Date start = Timestamp.valueOf(LocalDateTime.parse(today + "T00:00:00"));
            List<TradeDetail> list = tradeDetailMapper.getTradesAfterDay(start);
            return list == null ? new ArrayList<>() : list;
        } catch (Exception e) {
            log.warn("[分时盈亏] 读取今日成交失败: {}", e.getMessage());
            return new ArrayList<>();
        }
    }

    private static double round(double v) {
        return Math.round(v * 100) / 100.0;
    }

    /**
     * 当日盈亏比例 = 当日盈亏 ÷ 昨收持仓市值。
     * 今天新建仓（昨收持仓为 0）时分母退化为当前市值；都为 0 则返回 0。
     */
    private static double todayProfitRate(CodeState st) {
        double base = st.prevVol * st.preClose;
        if (base <= 0) {
            base = st.curVol * st.lastPrice;
        }
        if (base <= 0) {
            return 0;
        }
        double v = st.dayProfitAt() / base;
        return Math.round(v * 10000) / 10000.0;
    }
}
