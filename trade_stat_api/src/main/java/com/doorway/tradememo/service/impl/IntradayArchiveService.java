package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.StockIntradayMinute;
import com.doorway.tradememo.mapper.StockIntradayMinuteMapper;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.mapper.TradeDetailMapper;
import com.doorway.tradememo.quotation.IntradayQuotationService;
import com.doorway.tradememo.quotation.IntradaySeries;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 分钟分时归档：把当天分时落库，之后可回看历史某天的分时。
 *
 * 股票池 = 当前持仓 + 近 90 天有成交的股票（避免全市场 5000 只每天各拉一次）。
 * 也可通过接口指定单只股票手动补归档（仅能补数据源还留存的最近 5 个交易日）。
 */
@Slf4j
@Service
public class IntradayArchiveService {

    /** 股票池回看天数：近 N 天有交易的股票 */
    private static final int POOL_LOOKBACK_DAYS = 90;

    @Autowired
    private IntradayQuotationService intradayQuotationService;

    @Autowired
    private StockIntradayMinuteMapper minuteMapper;

    @Autowired
    private TradeDetailMapper tradeDetailMapper;

    @Autowired
    private StockPositionMapper stockPositionMapper;

    /**
     * 归档某个交易日的分时。
     *
     * @param day  交易日 yyyy-MM-dd；为空表示今天
     * @param code 只归档这一只（为空则按股票池）
     * @return 统计信息 day / codes / archivedCodes / rows / skipped
     */
    public Map<String, Object> archive(String day, String code) {
        String target = (day == null || day.trim().isEmpty()) ? LocalDate.now().toString() : day.trim();
        boolean isToday = target.equals(LocalDate.now().toString());

        List<String> codes;
        if (code != null && !code.trim().isEmpty()) {
            codes = new ArrayList<>();
            codes.add(code.trim());
        } else {
            codes = resolveCodes();
        }

        int archived = 0;
        int rows = 0;
        int skipped = 0;
        for (String c : codes) {
            IntradaySeries series = null;
            try {
                if (isToday) {
                    series = intradayQuotationService.fetch(c);
                } else {
                    // 取「目标日之后」的最近一个交易日，即目标日（仅限数据源留存的 5 日窗口）
                    series = intradayQuotationService.fetch(c, LocalDate.parse(target).plusDays(1).toString());
                }
            } catch (Exception e) {
                log.warn("[分时归档] 取数失败 code={} day={} {}", c, target, e.getMessage());
            }
            if (series == null || !series.isAvailable() || series.size() == 0 || !target.equals(series.getDay())) {
                skipped++;
                continue;
            }
            try {
                List<StockIntradayMinute> list = new ArrayList<>(series.size());
                for (int i = 0; i < series.size(); i++) {
                    StockIntradayMinute m = new StockIntradayMinute();
                    m.setCode(c);
                    m.setDay(target);
                    m.setMinute(series.getTimes().get(i));
                    m.setPrice(series.getPrices().get(i));
                    m.setPreClose(series.getPreClose());
                    Double vol = series.getVolumes().get(i);
                    m.setVolume(vol == null ? null : Math.round(vol));
                    list.add(m);
                }
                if (!list.isEmpty()) {
                    minuteMapper.upsertBatch(list);
                    rows += list.size();
                    archived++;
                }
            } catch (Exception e) {
                log.warn("[分时归档] 写库失败 code={} day={} {}", c, target, e.getMessage());
                skipped++;
            }
            sleepQuietly(80);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("day", target);
        out.put("codes", codes.size());
        out.put("archivedCodes", archived);
        out.put("rows", rows);
        out.put("skipped", skipped);
        log.info("[分时归档] day={} 股票池={} 成功={} 行数={} 跳过={}", target, codes.size(), archived, rows, skipped);
        return out;
    }

    /** 已归档的交易日（倒序），供前端日期选择 */
    public List<String> listDays(String code) {
        return minuteMapper.listDays(code);
    }

    /** 读取某只股票某个归档日的分时；没有数据时 available=false */
    public IntradaySeries load(String code, String day) {
        List<StockIntradayMinute> rows = minuteMapper.listByDay(code, day);
        IntradaySeries series = new IntradaySeries();
        series.setCode(code);
        series.setDay(day);
        series.setSource("归档");
        if (CollectionUtils.isEmpty(rows)) {
            series.setAvailable(false);
            return series;
        }
        Double preClose = rows.get(0).getPreClose();
        series.setPreClose(preClose == null ? 0 : preClose);
        for (StockIntradayMinute m : rows) {
            if (m.getPrice() == null || m.getPrice() <= 0) {
                continue;
            }
            series.add(m.getMinute(), m.getPrice(), m.getVolume() == null ? 0 : m.getVolume());
        }
        series.setAvailable(series.size() > 0);
        return series;
    }

    /** 股票池：当前持仓 + 近 90 天有成交 */
    private List<String> resolveCodes() {
        Set<String> set = new LinkedHashSet<>();
        try {
            Set<String> positions = stockPositionMapper.getPositionCodes();
            if (!CollectionUtils.isEmpty(positions)) {
                set.addAll(positions);
            }
        } catch (Exception e) {
            log.warn("[分时归档] 读取持仓失败 {}", e.getMessage());
        }
        String from = LocalDate.now().minusDays(POOL_LOOKBACK_DAYS).toString();
        try {
            List<String> recent = tradeDetailMapper.getRecentCodes(from);
            if (!CollectionUtils.isEmpty(recent)) {
                set.addAll(recent);
            }
        } catch (Exception e) {
            log.warn("[分时归档] 读取近期成交失败 {}", e.getMessage());
        }
        return new ArrayList<>(set);
    }

    private static void sleepQuietly(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
