package com.doorway.tradememo.quotation;

import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.mapper.StockDailyKlineMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 行情服务 —— 本地缓存 + 多数据源降级链。
 *
 * 取数流程：
 * <pre>
 *   1. 查 stock_condition（本地库，按 code+day+fqt 唯一）
 *   2. 历史区间（end &lt; 今天）命中缓存 → 直接返回，不再联网
 *   3. 未命中 / 涉及当天 → 按优先级依次尝试：东方财富 → 腾讯 → 新浪 → 同花顺
 *   4. 拿到数据后 upsert 落库，并返回
 * </pre>
 *
 * 降级的意义：东财限流时（实测约 30% 概率 502）自动切到备用源，接口不再报错或返回空。
 */
@Service
@Slf4j
public class QuotationChainService {

    /** 整条降级链的最大尝试轮数（应对东方财富偶发 502/空响应） */
    private static final int CHAIN_RETRY = 3;

    /** 最近交易日缓存：避免每只股票都去请求一次交易日历 */
    private volatile String lastTradingDay;
    private volatile long lastTradingDayAt;
    private static final long TRADE_DAY_TTL_MS = 60 * 60 * 1000L;

    @Autowired
    private StockConditionMapper stockConditionMapper;

    @Autowired
    private StockDailyKlineMapper dailyKlineMapper;

    /** 数据源按优先级注入（Spring 会按 List 注入顺序，与声明顺序一致） */
    @Autowired
    private List<QuotationProvider> providers;

    @Autowired
    private com.doorway.tradememo.service.impl.DataSourceService dataSourceService;

    /**
     * 取日 K 线（优先本地缓存，缺失再联网并按优先级降级）。
     *
     * @param code  6 位代码
     * @param start yyyy-MM-dd
     * @param end   yyyy-MM-dd
     * @param fqt   0=不复权 1=前复权 2=后复权
     */
    public List<StockQuotation> getKline(String code, String start, String end, int fqt) {
        if (code == null || start == null || end == null) {
            return new ArrayList<>();
        }

        String today = LocalDate.now().toString();
        if (end.compareTo(today) >= 0) {
            // 请求区间含「今天」：今天的日 K 是盘中实时变化的，
            // 缓存里可能只是早上某个时点的快照（曾导致收盘计算用的还是 09:39 的价格）。
            // 所以历史段走缓存、今天这段必须回源刷新。
            return getKlineIncludingToday(code, start, end, fqt, today);
        }

        // 1) 先看本地缓存，并用全市场日K（stock_daily_kline）补齐最近缺失的尾部
        List<StockQuotation> cached = stockConditionMapper.getByStartEndFqt(code, start, end, fqt);
        cached = mergeLocalDailyKline(code, start, end, fqt, cached);

        // 2) 缓存**完整覆盖**所请求的起止范围 → 直接返回
        //    只判断「非空」是不够的：之前只为窄区间取过行情时，缓存里只有一部分，
        //    直接返回会让调用方以为这段历史就这么多（曾导致持仓计算出错）
        if (coversRequested(cached, start, end)) {
            log.debug("[行情] 命中缓存 code={} {}~{} fqt={} 条数={}", code, start, end, fqt, cached.size());
            return cached;
        }

        // 3) 联网拉取（降级链）
        List<StockQuotation> remote = fetchWithFallback(code, start, end, fqt);
        if (!CollectionUtils.isEmpty(remote)) {
            saveQuietly(remote, fqt);
            // 重新读库，保证返回的是合并后的完整序列（含此前缓存的部分）
            List<StockQuotation> merged = stockConditionMapper.getByStartEndFqt(code, start, end, fqt);
            return mergeLocalDailyKline(code, start, end, fqt, CollectionUtils.isEmpty(merged) ? remote : merged);
        }

        // 4) 全部数据源都失败 → 有缓存就返回缓存
        if (!CollectionUtils.isEmpty(cached)) {
            log.warn("[行情] 所有数据源均失败，返回缓存 code={} {}~{} 条数={}", code, start, end, cached.size());
            return cached;
        }
        log.error("[行情] 所有数据源均失败且无缓存 code={} {}~{} fqt={}", code, start, end, fqt);
        return new ArrayList<>();
    }

    /**
     * 强制刷新最近 N 个交易日（忽略缓存），用于除权/分红后校正最近行情。
     * 不复权价格本身不会变，这里主要是把源端最新的几根重新 upsert 一遍。
     */
    public List<StockQuotation> refreshRecent(String code, int tradingDays) {
        if (code == null || code.isEmpty()) {
            return new ArrayList<>();
        }
        String end = LocalDate.now().toString();
        String start = LocalDate.now().minusDays(Math.max(tradingDays, 1) * 2L + 10).toString();
        List<StockQuotation> remote = fetchWithFallback(code, start, end, 0);
        if (!CollectionUtils.isEmpty(remote)) {
            saveQuietly(remote, 0);
        }
        List<StockQuotation> merged = stockConditionMapper.getByStartEndFqt(code, start, end, 0);
        return CollectionUtils.isEmpty(merged) ? remote : merged;
    }

    /**
     * 请求区间包含今天的场景：历史段信缓存，今天这段每次回源。
     */
    private List<StockQuotation> getKlineIncludingToday(String code, String start, String end, int fqt, String today) {
        String yesterday = LocalDate.parse(today).minusDays(1).toString();
        List<StockQuotation> fallback = new ArrayList<>();

        // ① 历史段 [start, 昨天]
        if (start.compareTo(yesterday) <= 0) {
            List<StockQuotation> hist = stockConditionMapper.getByStartEndFqt(code, start, yesterday, fqt);
            hist = mergeLocalDailyKline(code, start, yesterday, fqt, hist);
            if (!coversRequested(hist, start, yesterday)) {
                List<StockQuotation> fetched = fetchWithFallback(code, start, yesterday, fqt);
                if (!CollectionUtils.isEmpty(fetched)) {
                    saveQuietly(fetched, fqt);
                    List<StockQuotation> merged = stockConditionMapper.getByStartEndFqt(code, start, yesterday, fqt);
                    if (!CollectionUtils.isEmpty(merged)) {
                        hist = mergeLocalDailyKline(code, start, yesterday, fqt, merged);
                    }
                }
            }
            if (!CollectionUtils.isEmpty(hist)) {
                fallback.addAll(hist);
            }
        }

        // ② 今天（end 可以晚于今天，取到今天为止）
        String todayEnd = end.compareTo(today) > 0 ? today : end;
        List<StockQuotation> todayQuotes = fetchWithFallback(code, today, todayEnd, fqt);
        if (!CollectionUtils.isEmpty(todayQuotes)) {
            saveQuietly(todayQuotes, fqt);
            log.debug("[行情] 刷新今日日K code={} 条数={}", code, todayQuotes.size());
        }

        // ③ 以库里的合并结果为准（含今天刚 upsert 的那根），再补本地日K尾部
        List<StockQuotation> merged = stockConditionMapper.getByStartEndFqt(code, start, end, fqt);
        if (!CollectionUtils.isEmpty(merged)) {
            return mergeLocalDailyKline(code, start, end, fqt, merged);
        }
        return mergeLocalDailyKline(code, start, end, fqt, fallback);
    }

    /**
     * 用全市场日K表（stock_daily_kline，每日由市场看板同步全市场）补齐 stock_condition 缺失的日线。
     *
     * 背景：stock_condition 只有被交易计算/手工查询过的股票才有最新数据，
     * 概念分析里点开任意成分股时，缓存可能停在几天前；stock_daily_kline 已覆盖全市场最新交易日。
     * 这里只合并「缓存里缺失、且全市场日K里有效」的交易日（fqt=0 不复权），并顺手落库。
     */
    private List<StockQuotation> mergeLocalDailyKline(String code, String start, String end, int fqt,
                                                       List<StockQuotation> list) {
        List<StockQuotation> base = list == null ? new ArrayList<>() : new ArrayList<>(list);
        if (fqt != 0 || code == null || start == null || end == null) {
            return base;
        }
        try {
            List<Map<String, Object>> rows = dailyKlineMapper.listByCodeRange(code, start, end);
            if (CollectionUtils.isEmpty(rows)) {
                return base;
            }
            Set<String> have = new HashSet<>();
            for (StockQuotation q : base) {
                if (q.getDay() != null) {
                    have.add(q.getDay());
                }
            }
            List<StockQuotation> added = new ArrayList<>();
            for (Map<String, Object> r : rows) {
                String day = r.get("day") == null ? null : String.valueOf(r.get("day"));
                if (day == null || day.isEmpty() || have.contains(day)) {
                    continue;
                }
                BigDecimal open = dec(r.get("open"));
                BigDecimal high = dec(r.get("high"));
                BigDecimal low = dec(r.get("low"));
                BigDecimal close = dec(r.get("close"));
                BigDecimal volume = dec(r.get("volume"));
                BigDecimal amount = dec(r.get("amount"));
                // 跳过停牌/坏数据（开高低收为 0 或价格为 0）
                if (open == null || high == null || low == null || close == null
                        || open.signum() <= 0 || high.signum() <= 0 || low.signum() <= 0 || close.signum() <= 0) {
                    continue;
                }
                StockQuotation q = new StockQuotation();
                q.setId(UUID.randomUUID().toString().replaceAll("-", ""));
                q.setCode(code);
                q.setDay(day);
                q.setOpen(open);
                q.setHigh(high);
                q.setLow(low);
                q.setClose(close);
                q.setTurnover(volume);
                q.setTurnoverValue(amount);
                added.add(q);
                have.add(day);
            }
            if (added.isEmpty()) {
                return base;
            }
            base.addAll(added);
            base.sort(Comparator.comparing(StockQuotation::getDay, Comparator.nullsLast(String::compareTo)));
            // 补昨收/涨跌额/涨跌幅（合并后的序列里向前找上一根收盘价）
            for (int i = 0; i < base.size(); i++) {
                StockQuotation q = base.get(i);
                if (q.getLastClose() == null && i > 0 && base.get(i - 1).getClose() != null) {
                    BigDecimal prev = base.get(i - 1).getClose();
                    q.setLastClose(prev);
                    if (q.getClose() != null && prev.signum() > 0) {
                        BigDecimal diff = q.getClose().subtract(prev);
                        q.setOffsetValue(diff);
                        q.setOffsetRate(diff.divide(prev, 6, RoundingMode.HALF_UP)
                                .multiply(BigDecimal.valueOf(100)).setScale(2, RoundingMode.HALF_UP));
                    }
                }
            }
            // 落库（下次直接命中缓存）；只落新增行避免额外覆盖已有精确字段
            saveQuietly(added, 0);
            return base;
        } catch (Exception e) {
            log.debug("[行情] 合并本地全市场日K失败 code={} {}", code, e.getMessage());
            return base;
        }
    }

    private static BigDecimal dec(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof BigDecimal) {
            return (BigDecimal) v;
        }
        try {
            return new BigDecimal(String.valueOf(v).trim());
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 缓存是否覆盖了请求区间。
     *
     * 起点：缓存最早日不能明显晚于请求起点（放宽 10 天）；
     * 终点：见下方分支；两边都满足才认为完整。
     */
    private boolean coversRequested(List<StockQuotation> cached, String start, String end) {
        if (CollectionUtils.isEmpty(cached)) {
            return false;
        }
        String min = null;
        String max = null;
        for (StockQuotation q : cached) {
            String d = q.getDay();
            if (d == null) {
                continue;
            }
            if (min == null || d.compareTo(min) < 0) {
                min = d;
            }
            if (max == null || d.compareTo(max) > 0) {
                max = d;
            }
        }
        if (min == null || max == null) {
            return false;
        }
        // 起点：缓存最早日不能明显晚于请求起点（放宽 10 天）
        String startBuffer = LocalDate.parse(start).plusDays(10).toString();
        LocalDate endDate = LocalDate.parse(end);
        LocalDate today = LocalDate.now();

        String endBuffer;
        if (endDate.isBefore(today)) {
            // 历史区间：缓存最后一天允许比请求终点早 10 天（停牌/非交易日）
            endBuffer = endDate.minusDays(10).toString();
        } else {
            // 请求到今天：以「最近交易日」为实际终点（周末/节假日不该因此判定缓存失效，
            // 否则每个周末的计算都要把 199 只股票全部重拉一遍，极易触发限流）
            LocalDate lastTd = lastTradingDayDate();
            LocalDate effectiveEnd = lastTd == null || lastTd.isAfter(endDate) ? endDate : lastTd;
            endBuffer = effectiveEnd.minusDays(1).toString();
        }
        return min.compareTo(startBuffer) <= 0 && max.compareTo(endBuffer) >= 0;
    }

    /**
     * 强制回源刷新指定区间（忽略本地缓存覆盖判断），用于补齐本地日K尾部缺失的最近几天。
     */
    public List<StockQuotation> refreshRange(String code, String start, String end, int fqt) {
        List<StockQuotation> remote = fetchWithFallback(code, start, end, fqt);
        if (!CollectionUtils.isEmpty(remote)) {
            saveQuietly(remote, fqt);
        }
        List<StockQuotation> merged = stockConditionMapper.getByStartEndFqt(code, start, end, fqt);
        return CollectionUtils.isEmpty(merged) ? remote : merged;
    }

    /** 按优先级依次尝试各数据源，任一返回非空即用 */
    private List<StockQuotation> fetchWithFallback(String code, String start, String end, int fqt) {
        return fetchWithFallback(orderedProviders(), code, start, end, fqt);
    }

    /**
     * 降级链核心逻辑（可独立测试）。
     *
     * 依次尝试 providers，第一个**完整覆盖**请求区间，或未能完整覆盖但之后各源都失败而它覆盖最多的结果被采用；
     * 依次处理「不支持该复权类型」「返回空」「抛异常」三种情况，继续下一个。
     *
     * 整条链跑完仍没有完整结果时再重跑一轮：东方财富偶发 502/空响应，
     * 一次失败不代表这只股票真的拿不到数据（曾导致 600887 退回同花顺的 140 条近期数据）。
     */
    public List<StockQuotation> fetchWithFallback(List<QuotationProvider> providers,
                                                   String code, String start, String end, int fqt) {
        // 记录「虽然非空但覆盖不全」的结果，兜底用（取历史覆盖最长的）
        List<StockQuotation> partialBest = null;
        String partialBestMin = null;

        for (int attempt = 1; attempt <= CHAIN_RETRY; attempt++) {
            for (QuotationProvider p : providers) {
                if (!p.supports(fqt)) {
                    log.debug("[行情] {} 不支持 fqt={}，跳过", p.name(), fqt);
                    continue;
                }
                try {
                    List<StockQuotation> list = p.fetchKline(code, start, end, fqt);
                    if (CollectionUtils.isEmpty(list)) {
                        log.warn("[行情] {} 返回空，尝试下一个数据源 code={}", p.name(), code);
                        continue;
                    }
                    if (coversRange(list, start, end)) {
                        log.info("[行情] {} 返回 code={} {}~{} 条数={}", p.name(), code, start, end, list.size());
                        return list;
                    }
                    // 起止任一方向覆盖不足（典型：源自身条数上限导致截断）→ 记为兜底，继续找更完整的
                    String minD = minDayOf(list);
                    String maxD = endOf(list);
                    log.warn("[行情] {} 结果不完整 code={} 实际 {}~{}（期望 {}~{}），继续尝试下一个源",
                            p.name(), code, minD, maxD, start, end);
                    // 兜底选「起点最早」的结果（覆盖历史最长），同起点时取条数多的
                    if (partialBest == null
                            || (minD != null && partialBestMin != null && minD.compareTo(partialBestMin) < 0)
                            || (minD != null && partialBestMin != null && minD.equals(partialBestMin)
                                && list.size() > partialBest.size())) {
                        partialBest = list;
                        partialBestMin = minD;
                    }
                } catch (Exception e) {
                    log.warn("[行情] {} 异常，尝试下一个数据源 code={}: {}", p.name(), code, e.getMessage());
                }
            }

            if (attempt < CHAIN_RETRY) {
                log.warn("[行情] 第 {} 轮未取到完整行情，{} ms 后重试 code={} {}~{}", attempt, 1200L * attempt, code, start, end);
                try {
                    Thread.sleep(1200L * attempt);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        }

        if (partialBest != null) {
            log.warn("[行情] 所有数据源均不完整，采用覆盖最长的结果 code={} 条数={}", code, partialBest.size());
        }
        return partialBest == null ? new ArrayList<>() : partialBest;
    }

    /**
     * 结果是否覆盖请求的**起止两端**。
     *
     * 判据（注意方向）：数据源只会返回请求区间内的数据，所以
     *   - 起点：返回的最早日期不能明显晚于请求起点（放宽 10 天，容忍上市/停牌缺口）；
     *   - 终点：返回的最晚日期不能明显早于请求终点（放宽 15 天，容忍周末长假）。
     *
     * 必须同时校验起点：数据源有单次条数上限（新浪 1800 条、腾讯 2000 条），
     * 长区间若只返回「近期一段」，只校验终点会漏判，导致早期历史被静默丢弃
     * （002531 就因此丢了 2022~2024 的行情，持仓少了 877 行）。
     */
    private boolean coversRange(List<StockQuotation> list, String start, String end) {
        String min = minDayOf(list);
        String max = endOf(list);
        if (min == null || max == null) {
            return false;
        }
        String startBuffer = LocalDate.parse(start).plusDays(10).toString();
        String endBuffer = LocalDate.parse(end).minusDays(15).toString();
        return min.compareTo(startBuffer) <= 0 && max.compareTo(endBuffer) >= 0;
    }

    /**
     * 最近交易日（内存缓存 1 小时）。取不到返回 null，调用方退化为按自然日判断。
     */
    private LocalDate lastTradingDayDate() {
        String cached = lastTradingDay;
        if (cached != null && System.currentTimeMillis() - lastTradingDayAt < TRADE_DAY_TTL_MS) {
            return LocalDate.parse(cached);
        }
        List<String> days = new ArrayList<>();
        try {
            days = stockQuotationTradeDays();
        } catch (Exception e) {
            log.debug("[行情] 获取交易日历失败: {}", e.getMessage());
        }
        String max = null;
        for (String d : days) {
            if (d != null && (max == null || d.compareTo(max) > 0)) {
                max = d;
            }
        }
        if (max == null) {
            return cached == null ? null : LocalDate.parse(cached);
        }
        lastTradingDay = max;
        lastTradingDayAt = System.currentTimeMillis();
        return LocalDate.parse(max);
    }

    /** 依次问各数据源要交易日历，取第一个非空结果 */
    private List<String> stockQuotationTradeDays() {
        for (QuotationProvider p : providers) {
            List<String> days = p.fetchTradeDays();
            if (!CollectionUtils.isEmpty(days)) {
                return days;
            }
        }
        return new ArrayList<>();
    }

    private String endOf(List<StockQuotation> list) {
        String max = null;
        for (StockQuotation q : list) {
            String d = q.getDay();
            if (d != null && (max == null || d.compareTo(max) > 0)) {
                max = d;
            }
        }
        return max;
    }

    private String minDayOf(List<StockQuotation> list) {
        String min = null;
        for (StockQuotation q : list) {
            String d = q.getDay();
            if (d != null && (min == null || d.compareTo(min) < 0)) {
                min = d;
            }
        }
        return min;
    }

    /**
     * 数据源优先级：东方财富 → 腾讯 → 新浪 → 同花顺。
     * 显式排序而不是依赖注入顺序，避免改动 Spring 配置时打乱降级链。
     */
    private List<QuotationProvider> orderedProviders() {
        List<QuotationProvider> list = new ArrayList<>();
        for (QuotationProvider p : providers) {
            String key;
            switch (p.name()) {
                case "东方财富":
                    key = "eastmoney";
                    break;
                case "腾讯":
                    key = "tencent";
                    break;
                case "新浪":
                    key = "sina";
                    break;
                case "同花顺":
                    key = "ths_web";
                    break;
                default:
                    key = null;
            }
            if (key == null || dataSourceService.isEnabled(key)) {
                list.add(p);
            }
        }
        list.sort(Comparator.comparingInt(p -> priority(p.name())));
        return list;
    }

    private int priority(String name) {
        switch (name) {
            case "东方财富":
                return 0;
            case "腾讯":
                return 1;
            case "新浪":
                return 2;
            case "同花顺":
                return 3;
            default:
                return 9;
        }
    }

    /** 落库（upsert，靠唯一索引 code+day+fqt 保证幂等），失败不影响返回 */
    private void saveQuietly(List<StockQuotation> list, int fqt) {
        try {
            List<StockQuotation> rows = new ArrayList<>(list.size());
            Set<String> seen = new HashSet<>();
            for (StockQuotation q : list) {
                if (q.getCode() == null || q.getDay() == null) {
                    continue;
                }
                // 停牌日：东财只给收盘价，开/高/低是 "-"（null）。
                // 落库前用 close 补齐，否则持仓计算读到会 NPE。
                if (q.getClose() == null) {
                    continue;
                }
                if (q.getOpen() == null) {
                    q.setOpen(q.getClose());
                }
                if (q.getHigh() == null) {
                    q.setHigh(q.getClose());
                }
                if (q.getLow() == null) {
                    q.setLow(q.getClose());
                }
                // 同一批里可能有重复日期，先去重
                if (!seen.add(q.getCode() + "|" + q.getDay())) {
                    continue;
                }
                rows.add(q);
            }
            for (int i = 0; i < rows.size(); i += 500) {
                stockConditionMapper.upsertBatch(rows.subList(i, Math.min(rows.size(), i + 500)), fqt);
            }
            log.debug("[行情] 已落库 {} 条 fqt={}", rows.size(), fqt);
        } catch (Exception e) {
            log.warn("[行情] 落库失败（不影响本次返回）: {}", e.getMessage());
        }
    }

    /** 交易日历：遍历数据源，取第一个有结果的 */
    public List<String> getTradeDays() {
        for (QuotationProvider p : orderedProviders()) {
            try {
                List<String> days = p.fetchTradeDays();
                if (!CollectionUtils.isEmpty(days)) {
                    log.info("[交易日历] 来源={} 条数={}", p.name(), days.size());
                    return days;
                }
            } catch (Exception e) {
                log.warn("[交易日历] {} 异常: {}", p.name(), e.getMessage());
            }
        }
        return new ArrayList<>();
    }
}
