package com.doorway.tradememo.task;

import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.StockDailyKline;
import com.doorway.tradememo.mapper.StockDailyKlineMapper;
import com.doorway.tradememo.mapper.MarketUniverseMapper;
import com.doorway.tradememo.service.impl.HithinkClient;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 全市场日 K 历史回填。
 *
 * 新浪/东财单只拉太慢，这里用同花顺 historical-batch（10 只/次）补最近 120 天：
 * - 每个交易日 15:40 的快照任务会把当天日 K 落库；
 * - 新上市/缺失历史的股票，由本任务每 10 分钟补一批（默认 300 只），直到全部 >= 60 根。
 */
@Slf4j
@Component
public class KlineBackfillTask {

    private static final String KEY = "kline_backfill";
    private static final String CRON = "0 */10 * * * *";
    private static final int DEFAULT_LIMIT = 300;

    @Autowired
    private HithinkClient hithinkClient;

    @Autowired
    private StockDailyKlineMapper klineMapper;

    @Autowired
    private MarketUniverseMapper universeMapper;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "全市场日K回填", CRON,
                "用同花顺批量历史 K 线补最近 120 天，每轮 300 只，供趋势强度（MA/新高新低）计算", () -> run(DEFAULT_LIMIT));
    }

    @Scheduled(cron = CRON)
    public void scheduled() {
        taskRegistry.run(KEY, () -> run(DEFAULT_LIMIT));
    }

    /** 同步执行一批，返回统计（手动触发用） */
    public Map<String, Object> run(int limit) {
        Map<String, Object> r = new LinkedHashMap<>();
        if (!hithinkClient.enabled()) {
            r.put("skipped", "同花顺未启用");
            return r;
        }
        if (universeMapper.count() == 0) {
            r.put("skipped", "股票池为空（先生成一次市场看板快照）");
            return r;
        }
        List<String> codes = klineMapper.codesNeedingHistory(Math.max(1, Math.min(limit, 2000)));
        r.put("requested", codes.size());
        if (codes.isEmpty()) {
            r.put("done", true);
            return r;
        }

        long end = LocalDate.now().atStartOfDay(ZoneId.of("Asia/Shanghai")).toInstant().toEpochMilli();
        long start = LocalDate.now().minusDays(160).atStartOfDay(ZoneId.of("Asia/Shanghai")).toInstant().toEpochMilli();

        int ok = 0;
        int bars = 0;
        for (int i = 0; i < codes.size(); i += 10) {
            List<String> part = codes.subList(i, Math.min(i + 10, codes.size()));
            List<JSONObject> groups = hithinkClient.historicalBatch(part, start, end);
            List<StockDailyKline> rows = new ArrayList<>();
            for (JSONObject g : groups) {
                String thscode = g.getString("thscode");
                if (thscode == null) {
                    continue;
                }
                String code = thscode.contains(".") ? thscode.substring(0, thscode.indexOf('.')) : thscode;
                JSONArray items = g.getJSONArray("item");
                if (items == null) {
                    continue;
                }
                for (int j = 0; j < items.size(); j++) {
                    JSONObject bar = items.getJSONObject(j);
                    Long dateMs = bar.getLong("date_ms");
                    if (dateMs == null) {
                        continue;
                    }
                    StockDailyKline k = new StockDailyKline();
                    k.setCode(code);
                    k.setDay(Instant.ofEpochMilli(dateMs).atZone(ZoneId.of("Asia/Shanghai")).toLocalDate().toString());
                    k.setOpen(bd(bar.getDouble("open_price")));
                    k.setHigh(bd(bar.getDouble("high_price")));
                    k.setLow(bd(bar.getDouble("low_price")));
                    k.setClose(bd(bar.getDouble("close_price")));
                    k.setVolume(bd(bar.getDouble("volume")));
                    k.setAmount(bd(bar.getDouble("turnover")));
                    rows.add(k);
                }
                if (!items.isEmpty()) {
                    ok++;
                }
            }
            for (int j = 0; j < rows.size(); j += 400) {
                klineMapper.upsertBatch(rows.subList(j, Math.min(j + 400, rows.size())));
            }
            bars += rows.size();
            sleep(120);
        }
        r.put("codes", ok);
        r.put("bars", bars);
        log.info("定时任务：日K回填完成 codes={} bars={} remaining={}", ok, bars,
                klineMapper.codesNeedingHistory(1).isEmpty() ? 0 : "有");
        return r;
    }

    private static BigDecimal bd(double v) {
        return Double.isFinite(v) ? BigDecimal.valueOf(v) : null;
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
