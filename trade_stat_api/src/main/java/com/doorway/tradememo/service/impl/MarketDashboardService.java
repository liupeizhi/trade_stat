package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.ConceptDaily;
import com.doorway.tradememo.mapper.ConceptDailyMapper;
import com.doorway.tradememo.mapper.MarketDashboardMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 市场看板：指数、涨跌分布、涨跌停与连板、成交额、概念热度。
 *
 * 数据源：同花顺官方（指数快照 + 全市场快照 + 涨停/炸板/跌停池）+ 本地 concept_daily。
 * 每个交易日一条快照（market_dashboard_daily），页面默认读最新一条；refresh=1 才重新计算。
 */
@Slf4j
@Service
public class MarketDashboardService {

    private static final String[][] INDICES = {
            {"000001.SH", "上证指数"},
            {"399001.SZ", "深证成指"},
            {"399006.SZ", "创业板指"},
            {"000688.SH", "科创50"}
    };

    private static final String DEFAULT_LAYOUT =
            "[{\"i\":\"indices\",\"w\":12},{\"i\":\"kpi\",\"w\":12},{\"i\":\"breadth\",\"w\":6},"
                    + "{\"i\":\"limit\",\"w\":6},{\"i\":\"concept\",\"w\":12}]";

    @Autowired
    private HithinkClient hithinkClient;

    @Autowired
    private MarketDashboardMapper mapper;

    @Autowired
    private ConceptDailyMapper conceptDailyMapper;

    // ================================================================
    // 查询 / 计算
    // ================================================================

    public Map<String, Object> get(String dateParam, boolean refresh) {
        String date = normalizeDate(dateParam);
        if (date != null) {
            String json = mapper.get(date);
            if (json == null) {
                Map<String, Object> empty = new LinkedHashMap<>();
                empty.put("date", date);
                empty.put("empty", true);
                empty.put("message", "该日期暂无市场看板快照");
                return empty;
            }
            Map<String, Object> data = JSON.parseObject(json, Map.class);
            data.put("empty", false);
            data.put("availableDates", mapper.recentDays(120));
            return data;
        }

        String expected = dataDay();
        String latest = mapper.latestDay();
        if (!refresh && latest != null && latest.equals(expected)) {
            Map<String, Object> data = JSON.parseObject(mapper.get(latest), Map.class);
            data.put("empty", false);
            data.put("availableDates", mapper.recentDays(120));
            return data;
        }
        Map<String, Object> data = compute(expected);
        mapper.save(expected, JSON.toJSONString(data));
        data.put("empty", false);
        data.put("availableDates", mapper.recentDays(120));
        return data;
    }

    public List<String> dates(int limit) {
        return mapper.recentDays(Math.min(Math.max(limit, 1), 250));
    }

    public Map<String, Object> compute(String day) {
        if (!hithinkClient.enabled()) {
            throw new IllegalArgumentException("同花顺官方数据源未启用或未配置 Key，无法计算市场看板");
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", day);
        out.put("time", LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));

        // ===== 指数 =====
        List<String> codes = new ArrayList<>();
        for (String[] it : INDICES) {
            codes.add(it[0]);
        }
        List<JSONObject> idx = hithinkClient.indexSnapshot(codes);
        Map<String, JSONObject> idxMap = new LinkedHashMap<>();
        for (JSONObject o : idx) {
            idxMap.put(o.getString("thscode"), o);
        }
        List<Map<String, Object>> indices = new ArrayList<>();
        for (String[] it : INDICES) {
            JSONObject o = idxMap.get(it[0]);
            if (o == null) {
                continue;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", it[0]);
            m.put("name", it[1]);
            m.put("price", o.getDouble("last_price"));
            m.put("pct", o.getDouble("price_change_ratio_pct"));
            m.put("amount", o.getDouble("turnover"));
            indices.add(m);
        }
        out.put("indices", indices);

        // ===== 全市场涨跌分布 =====
        List<JSONObject> all = hithinkClient.allMarketSnapshot();
        int up = 0;
        int down = 0;
        int flat = 0;
        int strongUp = 0;
        int strongDown = 0;
        double amountSum = 0;
        int[] buckets = new int[9];
        String[] bucketLabels = {"≤ -7%", "-7~-5%", "-5~-3%", "-3~0%", "0", "0~3%", "3~5%", "5~7%", "≥ 7%"};
        for (JSONObject o : all) {
            double pct = o.getDoubleValue("price_change_ratio_pct");
            amountSum += o.getDoubleValue("turnover");
            if (pct > 0.0001) {
                up++;
            } else if (pct < -0.0001) {
                down++;
            } else {
                flat++;
            }
            if (pct >= 3) {
                strongUp++;
            }
            if (pct <= -3) {
                strongDown++;
            }
            int b;
            if (pct <= -7) {
                b = 0;
            } else if (pct <= -5) {
                b = 1;
            } else if (pct <= -3) {
                b = 2;
            } else if (pct < 0) {
                b = 3;
            } else if (pct == 0) {
                b = 4;
            } else if (pct < 3) {
                b = 5;
            } else if (pct < 5) {
                b = 6;
            } else if (pct < 7) {
                b = 7;
            } else {
                b = 8;
            }
            buckets[b]++;
        }
        List<Map<String, Object>> distribution = new ArrayList<>();
        for (int i = 0; i < buckets.length; i++) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("label", bucketLabels[i]);
            m.put("count", buckets[i]);
            distribution.add(m);
        }
        Map<String, Object> breadth = new LinkedHashMap<>();
        breadth.put("up", up);
        breadth.put("down", down);
        breadth.put("flat", flat);
        breadth.put("count", all.size());
        breadth.put("upPct", all.isEmpty() ? 0 : round(up * 100.0 / all.size(), 2));
        breadth.put("strongUp", strongUp);
        breadth.put("strongDown", strongDown);
        breadth.put("distribution", distribution);
        out.put("breadth", breadth);
        out.put("amount", amount(all, amountSum));

        // ===== 涨跌停 / 连板 =====
        List<JSONObject> zt = hithinkClient.ztPool(day.replace("-", ""));
        List<JSONObject> zb = hithinkClient.zbPool(day.replace("-", ""));
        List<JSONObject> dt = hithinkClient.dtPool(day.replace("-", ""));
        int maxBoards = 0;
        Map<Integer, Integer> boardsCount = new LinkedHashMap<>();
        for (JSONObject o : zt) {
            int b = o.getIntValue("lbc");
            maxBoards = Math.max(maxBoards, b);
            boardsCount.merge(b, 1, Integer::sum);
        }
        List<Map<String, Object>> tiers = new ArrayList<>();
        List<Integer> keys = new ArrayList<>(boardsCount.keySet());
        keys.sort(Comparator.reverseOrder());
        for (Integer b : keys) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("boards", b);
            m.put("label", b <= 1 ? "首板" : b + "连板");
            m.put("count", boardsCount.get(b));
            tiers.add(m);
        }
        Map<String, Object> limit = new LinkedHashMap<>();
        limit.put("up", zt.size());
        limit.put("down", dt.size());
        limit.put("broken", zb.size());
        limit.put("maxBoards", maxBoards);
        limit.put("tiers", tiers);
        out.put("limit", limit);

        // ===== 概念热度 =====
        String conceptDay = conceptDailyMapper.latestDayBefore(day);
        List<Map<String, Object>> concepts = new ArrayList<>();
        if (conceptDay != null) {
            List<ConceptDaily> rows = conceptDailyMapper.listByDay(conceptDay);
            rows.sort((a, b) -> {
                double pa = a.getPct() == null ? 0 : a.getPct().doubleValue();
                double pb = b.getPct() == null ? 0 : b.getPct().doubleValue();
                return Double.compare(pb, pa);
            });
            for (int i = 0; i < Math.min(10, rows.size()); i++) {
                ConceptDaily c = rows.get(i);
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("code", c.getCode());
                m.put("name", c.getName());
                m.put("pct", c.getPct() == null ? null : c.getPct().doubleValue());
                m.put("amount", c.getAmount() == null ? null : c.getAmount().doubleValue());
                concepts.add(m);
            }
        }
        out.put("conceptDay", conceptDay);
        out.put("concepts", concepts);

        return out;
    }

    private Map<String, Object> amount(List<JSONObject> all, double sum) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("total", round(sum, 2));
        m.put("avg", all.isEmpty() ? 0 : round(sum / all.size(), 2));
        return m;
    }

    // ================================================================
    // 布局
    // ================================================================

    public String layout() {
        try {
            String s = mapper.getLayout();
            return s == null || s.trim().isEmpty() ? DEFAULT_LAYOUT : s;
        } catch (Exception e) {
            return DEFAULT_LAYOUT;
        }
    }

    public boolean saveLayout(String layout) {
        if (layout == null || layout.trim().isEmpty() || layout.length() > 10000) {
            return false;
        }
        JSON.parseArray(layout); // 校验 JSON
        mapper.saveLayout(layout.trim());
        return true;
    }

    public String defaultLayout() {
        return DEFAULT_LAYOUT;
    }

    // ================================================================
    // 工具
    // ================================================================

    private static String normalizeDate(String date) {
        if (date == null || date.trim().isEmpty()) {
            return null;
        }
        String d = date.trim().replace("/", "-");
        if (d.length() == 8 && d.chars().allMatch(Character::isDigit)) {
            return d.substring(0, 4) + "-" + d.substring(4, 6) + "-" + d.substring(6, 8);
        }
        return d;
    }

    private static String dataDay() {
        LocalDate d = LocalDate.now();
        LocalTime t = LocalTime.now();
        if (t.isBefore(LocalTime.of(9, 25))) {
            d = d.minusDays(1);
        }
        while (d.getDayOfWeek() == DayOfWeek.SATURDAY || d.getDayOfWeek() == DayOfWeek.SUNDAY) {
            d = d.minusDays(1);
        }
        return d.toString();
    }

    private static double round(double v, int digits) {
        double p = Math.pow(10, digits);
        return Math.round(v * p) / p;
    }
}
