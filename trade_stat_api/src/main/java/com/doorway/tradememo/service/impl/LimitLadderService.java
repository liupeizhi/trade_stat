package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import lombok.extern.slf4j.Slf4j;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.stereotype.Service;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 连板梯队：东财涨停/跌停/炸板池聚合。
 *
 * - 涨停：getTopicZTPool（lbc=连板数, fund=封单资金, fbt=首封时间, zbc=炸板次数）
 * - 炸板：getTopicZBPool（昨日涨停今日未封住 → boards 由昨日连板+1 推算）
 * - 断板：昨日涨停池与今日涨停/炸板取差集
 * - 跌停：getTopicDTPool（days=连续跌停天数）
 *
 * 免费接口只保留最近约一个月的历史，传入更早日期会返回空；不做 L2 真假封板与概念标签。
 */
@Slf4j
@Service
public class LimitLadderService {

    private static final String UT = "7eea3edcaed734bea9cbfc24409ed989";
    private static final String BASE = "https://push2ex.eastmoney.com/";
    private static final String QUOTE_URL = "https://push2.eastmoney.com/api/qt/ulist.np/get";
    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    private static final long LIVE_TTL_MS = 60_000L;
    private static final long HISTORY_TTL_MS = 5 * 60_000L;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(12, TimeUnit.SECONDS)
            .build();

    private final Map<String, Cache> cache = new ConcurrentHashMap<>();

    private static class Cache {
        final long at = System.currentTimeMillis();
        final boolean live;
        final Map<String, Object> data;

        Cache(boolean live, Map<String, Object> data) {
            this.live = live;
            this.data = data;
        }

        boolean expired() {
            return System.currentTimeMillis() - at > (live ? LIVE_TTL_MS : HISTORY_TTL_MS);
        }
    }

    public Map<String, Object> load(String date, String direction) {
        String dir = "down".equalsIgnoreCase(direction) ? "down" : "up";
        String key = dir + "|" + (date == null ? "" : date);
        Cache c = cache.get(key);
        if (c != null && !c.expired()) {
            return c.data;
        }
        Map<String, Object> data = build(date, dir);
        boolean live = date == null || date.isEmpty();
        cache.put(key, new Cache(live, data));
        return data;
    }

    // ================================================================
    // 组装
    // ================================================================

    private Map<String, Object> build(String dateParam, String direction) {
        boolean down = "down".equals(direction);
        String date = dateParam == null ? null : dateParam.replace("-", "").trim();
        if (date != null && date.length() != 8) {
            throw new IllegalArgumentException("日期格式应为 yyyy-MM-dd 或 yyyyMMdd");
        }

        String api = down ? "getTopicDTPool" : "getTopicZTPool";
        String sort = down ? "fund:asc" : "fbt:asc";
        Pool main;
        String target;
        if (date != null) {
            target = date;
            main = fetchPool(api, target, sort);
            if (main == null) {
                throw new IllegalArgumentException("行情接口暂时不可用，请稍后重试");
            }
        } else {
            // 不传日期：从今天往回找第一个有数据的交易日（周末/节假日自动跳过）
            main = null;
            target = null;
            java.time.LocalDate d = java.time.LocalDate.now();
            for (int i = 0; i < 10; i++) {
                if (d.getDayOfWeek() != java.time.DayOfWeek.SATURDAY
                        && d.getDayOfWeek() != java.time.DayOfWeek.SUNDAY) {
                    String ds = d.format(DateTimeFormatter.BASIC_ISO_DATE);
                    Pool p = fetchPool(api, ds, sort);
                    if (p != null && !p.items.isEmpty()) {
                        main = p;
                        // 周末请求时接口会返回上一个交易日，用 qdate 校正展示日期
                        target = p.qdate != null ? p.qdate : ds;
                        break;
                    }
                }
                d = d.minusDays(1);
            }
            if (main == null || target == null) {
                throw new IllegalArgumentException("暂无可用的交易日数据");
            }
            if (!target.equals(d.format(DateTimeFormatter.BASIC_ISO_DATE))) {
                // qdate 与候选日不同（周末/节假日），按真实日期重取一次，保证池子与日期一致
                Pool exact = fetchPool(api, target, sort);
                if (exact != null) {
                    main = exact;
                }
            }
        }

        // 双方向计数（前端始终同时显示涨跌停数量）
        int upCount;
        int downCount;
        if (down) {
            downCount = main.items.size();
            Pool upPool = fetchPool("getTopicZTPool", target, "fbt:asc");
            upCount = upPool == null ? 0 : upPool.items.size();
        } else {
            upCount = main.items.size();
            Pool downPool = fetchPool("getTopicDTPool", target, "fund:asc");
            downCount = downPool == null ? 0 : downPool.items.size();
        }

        String prevDate = previousTradingDate(target, down);
        Map<String, JSONObject> prevMap = new LinkedHashMap<>();
        if (prevDate != null) {
            Pool prev = fetchPool(down ? "getTopicDTPool" : "getTopicZTPool", prevDate,
                    down ? "fund:asc" : "fbt:asc");
            if (prev != null) {
                for (JSONObject o : prev.items) {
                    prevMap.put(str(o, "c"), o);
                }
            }
        }

        List<Map<String, Object>> stocks = new ArrayList<>();
        Set<String> todayCodes = new LinkedHashSet<>();

        for (JSONObject o : main.items) {
            String code = str(o, "c");
            if (code == null) {
                continue;
            }
            todayCodes.add(code);
            Map<String, Object> s = baseStock(o);
            s.put("status", down ? "limit_down" : "limit_up");
            s.put("boards", down ? intVal(o, "days", 1) : Math.max(intVal(o, "lbc", 1), 1));
            Object zttj = o.get("zttj");
            if (zttj instanceof JSONObject) {
                s.put("ztDays", ((JSONObject) zttj).getInteger("days"));
                s.put("ztCount", ((JSONObject) zttj).getInteger("ct"));
            }
            stocks.add(s);
        }

        int brokenCount = 0;
        int failedCount = 0;

        if (!down) {
            Pool zb = fetchPool("getTopicZBPool", target, "fbt:asc");
            if (zb != null) {
                for (JSONObject o : zb.items) {
                    String code = str(o, "c");
                    if (code == null) {
                        continue;
                    }
                    todayCodes.add(code);
                    Map<String, Object> s = baseStock(o);
                    s.put("status", "broken");
                    JSONObject prev = prevMap.get(code);
                    // 炸板：昨日 N 连板 → 今日冲 N+1 未封住，记 N+1 板；昨日没涨停的首板炸板记 1
                    int boards = prev == null ? 1 : Math.max(intVal(prev, "lbc", 1) + 1, 2);
                    s.put("boards", boards);
                    s.put("brokenTimes", intVal(o, "zbc", 0));
                    stocks.add(s);
                    brokenCount++;
                }
            }
            // 断板：昨日涨停、今日既没封住也没炸板（直接走弱）
            List<String> failedCodes = new ArrayList<>();
            for (String code : prevMap.keySet()) {
                if (!todayCodes.contains(code)) {
                    failedCodes.add(code);
                }
            }
            Map<String, double[]> quotes = fetchQuotes(failedCodes);
            for (String code : failedCodes) {
                JSONObject prev = prevMap.get(code);
                Map<String, Object> s = new LinkedHashMap<>();
                s.put("code", code);
                s.put("name", str(prev, "n"));
                s.put("status", "failed");
                s.put("boards", Math.max(intVal(prev, "lbc", 1) + 1, 2));
                s.put("industry", str(prev, "hybk"));
                s.put("boardType", boardType(code));
                Object zttj = prev.get("zttj");
                if (zttj instanceof JSONObject) {
                    s.put("ztDays", ((JSONObject) zttj).getInteger("days"));
                    s.put("ztCount", ((JSONObject) zttj).getInteger("ct"));
                }
                double[] q = quotes.get(code);
                if (q != null) {
                    s.put("price", round(q[0]));
                    s.put("changePct", round(q[1]));
                }
                stocks.add(s);
                failedCount++;
            }
        } else {
            // 跌停方向：昨日跌停、今日未跌停 → 翘板（收涨）或止跌
            List<String> rest = new ArrayList<>();
            for (String code : prevMap.keySet()) {
                if (!todayCodes.contains(code)) {
                    rest.add(code);
                }
            }
            Map<String, double[]> quotes = fetchQuotes(rest);
            for (String code : rest) {
                JSONObject prev = prevMap.get(code);
                double[] q = quotes.get(code);
                double pct = q == null ? 0 : q[1];
                Map<String, Object> s = new LinkedHashMap<>();
                s.put("code", code);
                s.put("name", str(prev, "n"));
                s.put("status", pct > 0 ? "recovery" : "failed");
                s.put("boards", Math.max(intVal(prev, "days", 1) + 1, 2));
                s.put("industry", str(prev, "hybk"));
                s.put("boardType", boardType(code));
                if (q != null) {
                    s.put("price", round(q[0]));
                    s.put("changePct", round(pct));
                }
                stocks.add(s);
                if (pct > 0) {
                    brokenCount++;
                } else {
                    failedCount++;
                }
            }
        }

        // 梯队分组（连板数从高到低）
        Map<Integer, List<Map<String, Object>>> byBoards = new LinkedHashMap<>();
        for (Map<String, Object> s : stocks) {
            int b = s.get("boards") instanceof Number ? ((Number) s.get("boards")).intValue() : 1;
            byBoards.computeIfAbsent(b, k -> new ArrayList<>()).add(s);
        }
        List<Integer> boardKeys = new ArrayList<>(byBoards.keySet());
        boardKeys.sort(Comparator.reverseOrder());

        List<Map<String, Object>> tiers = new ArrayList<>();
        for (Integer b : boardKeys) {
            List<Map<String, Object>> list = byBoards.get(b);
            list.sort((a, c) -> {
                int sa = statusOrder((String) a.get("status"));
                int sc = statusOrder((String) c.get("status"));
                if (sa != sc) {
                    return Integer.compare(sa, sc);
                }
                double fa = a.get("sealFund") instanceof Number ? ((Number) a.get("sealFund")).doubleValue() : 0;
                double fc = c.get("sealFund") instanceof Number ? ((Number) c.get("sealFund")).doubleValue() : 0;
                return Double.compare(fc, fa);
            });
            Map<String, Object> tier = new LinkedHashMap<>();
            tier.put("boards", b);
            tier.put("label", tierLabel(b, down));
            tier.put("count", list.size());
            tier.put("stocks", list);
            tiers.add(tier);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", formatDate(target));
        out.put("latestDate", formatDate(main.qdate == null ? target : main.qdate));
        out.put("direction", direction);
        Map<String, Object> counts = new LinkedHashMap<>();
        counts.put("up", upCount);
        counts.put("down", downCount);
        out.put("counts", counts);
        out.put("tiers", tiers);
        out.put("brokenCount", brokenCount);
        out.put("failedCount", failedCount);
        out.put("total", stocks.size());
        return out;
    }

    private static int statusOrder(String status) {
        if ("limit_up".equals(status) || "limit_down".equals(status)) {
            return 0;
        }
        if ("broken".equals(status) || "recovery".equals(status)) {
            return 1;
        }
        return 2;
    }

    private static String tierLabel(int boards, boolean down) {
        if (down) {
            return boards <= 1 ? "首跌" : boards + "连跌";
        }
        return boards <= 1 ? "首板" : boards + "连板";
    }

    private Map<String, Object> baseStock(JSONObject o) {
        String code = str(o, "c");
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("code", code);
        s.put("name", str(o, "n"));
        s.put("price", round(intVal(o, "p", 0) / 1000.0));
        s.put("changePct", round(dblVal(o, "zdp", 0)));
        s.put("industry", str(o, "hybk"));
        s.put("boardType", boardType(code));
        s.put("sealFund", dblVal(o, "fund", 0));
        s.put("firstSealTime", fmtSealTime(intVal(o, "fbt", 0)));
        s.put("lastSealTime", fmtSealTime(intVal(o, "lbt", 0)));
        s.put("brokenTimes", intVal(o, "zbc", 0));
        s.put("limitStatDays", 0);
        return s;
    }

    // ================================================================
    // 数据抓取
    // ================================================================

    private static class Pool {
        String qdate;
        List<JSONObject> items = new ArrayList<>();
    }

    private Pool fetchPool(String api, String date, String sort) {
        Pool pool = new Pool();
        HttpUrl.Builder b = HttpUrl.parse(BASE + api).newBuilder()
                .addQueryParameter("ut", UT)
                .addQueryParameter("dpt", "wz.ztzt")
                .addQueryParameter("Pageindex", "0")
                .addQueryParameter("pagesize", "500")
                .addQueryParameter("sort", sort);
        if (date != null) {
            b.addQueryParameter("date", date);
        }
        b.addQueryParameter("_", String.valueOf(System.currentTimeMillis()));
        JSONObject root = getJson(b.build().toString());
        if (root == null) {
            return null;
        }
        JSONObject data = root.getJSONObject("data");
        if (data == null) {
            // 历史日期无数据
            pool.qdate = null;
            return pool;
        }
        pool.qdate = data.getString("qdate");
        JSONArray arr = data.getJSONArray("pool");
        if (arr != null) {
            for (int i = 0; i < arr.size(); i++) {
                JSONObject o = arr.getJSONObject(i);
                if (o != null) {
                    pool.items.add(o);
                }
            }
        }
        return pool;
    }

    /** 批量取现价/涨跌幅（断板、止跌、翘板在池子里没有当日行情） */
    private Map<String, double[]> fetchQuotes(List<String> codes) {
        Map<String, double[]> out = new LinkedHashMap<>();
        if (codes == null || codes.isEmpty()) {
            return out;
        }
        int from = 0;
        while (from < codes.size()) {
            int to = Math.min(from + 80, codes.size());
            List<String> batch = codes.subList(from, to);
            StringBuilder secids = new StringBuilder();
            for (String code : batch) {
                if (secids.length() > 0) {
                    secids.append(',');
                }
                secids.append(marketPrefix(code)).append('.').append(code);
            }
            HttpUrl url = HttpUrl.parse(QUOTE_URL).newBuilder()
                    .addQueryParameter("secids", secids.toString())
                    .addQueryParameter("fields", "f2,f3,f12")
                    .addQueryParameter("ut", "fa5fd1943c7b386f172d6893dbfba10b")
                    .build();
            JSONObject root = getJson(url.toString());
            if (root != null) {
                JSONObject data = root.getJSONObject("data");
                JSONArray diff = data == null ? null : data.getJSONArray("diff");
                if (diff != null) {
                    for (int i = 0; i < diff.size(); i++) {
                        JSONObject o = diff.getJSONObject(i);
                        String code = o.getString("f12");
                        double price = o.getDoubleValue("f2") / 100.0;
                        double pct = o.getDoubleValue("f3") / 100.0;
                        if (code != null) {
                            out.put(code, new double[]{price, pct});
                        }
                    }
                }
            }
            from = to;
            sleepQuietly(60);
        }
        return out;
    }

    /** 上一个交易日：跳过周末；再逐日回退直到池子非空（最多 10 天） */
    private String previousTradingDate(String target, boolean down) {
        try {
            LocalDate d = LocalDate.parse(target, DateTimeFormatter.BASIC_ISO_DATE);
            for (int i = 0; i < 10; i++) {
                d = d.minusDays(1);
                if (d.getDayOfWeek() == DayOfWeek.SATURDAY || d.getDayOfWeek() == DayOfWeek.SUNDAY) {
                    continue;
                }
                String ds = d.format(DateTimeFormatter.BASIC_ISO_DATE);
                Pool p = fetchPool(down ? "getTopicDTPool" : "getTopicZTPool", ds,
                        down ? "fund:asc" : "fbt:asc");
                if (p != null && !p.items.isEmpty()) {
                    return ds;
                }
            }
        } catch (Exception e) {
            log.debug("[连板梯队] 计算上一交易日失败 {}", e.getMessage());
        }
        return null;
    }

    private JSONObject getJson(String url) {
        Request request = new Request.Builder()
                .url(url)
                .header("User-Agent", UA)
                .header("Referer", "https://quote.eastmoney.com/ztb/detail")
                .get()
                .build();
        try (Response resp = client.newCall(request).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                return null;
            }
            return JSON.parseObject(resp.body().string());
        } catch (Exception e) {
            log.debug("[连板梯队] 请求失败 {} {}", url, e.getMessage());
            return null;
        }
    }

    // ================================================================
    // 工具
    // ================================================================

    private static String marketPrefix(String code) {
        if (code == null) {
            return "0";
        }
        if (code.startsWith("6")) {
            return "1";
        }
        if (code.startsWith("4") || code.startsWith("8") || code.startsWith("92")) {
            return "0";
        }
        return "0";
    }

    private static String boardType(String code) {
        if (code == null) {
            return "主板";
        }
        if (code.startsWith("688") || code.startsWith("689")) {
            return "科创板";
        }
        if (code.startsWith("300") || code.startsWith("301")) {
            return "创业板";
        }
        if (code.startsWith("4") || code.startsWith("8") || code.startsWith("92")) {
            return "北交所";
        }
        return "主板";
    }

    private static String fmtSealTime(int hhmmss) {
        if (hhmmss <= 0) {
            return null;
        }
        int h = hhmmss / 10000;
        int m = (hhmmss / 100) % 100;
        int s = hhmmss % 100;
        return String.format("%02d:%02d:%02d", h, m, s);
    }

    private static String formatDate(String yyyymmdd) {
        if (yyyymmdd == null || yyyymmdd.length() != 8) {
            return yyyymmdd;
        }
        return yyyymmdd.substring(0, 4) + "-" + yyyymmdd.substring(4, 6) + "-" + yyyymmdd.substring(6, 8);
    }

    private static String str(JSONObject o, String key) {
        if (o == null) {
            return null;
        }
        String v = o.getString(key);
        return v == null || v.isEmpty() ? null : v;
    }

    private static int intVal(JSONObject o, String key, int def) {
        if (o == null) {
            return def;
        }
        Integer v = o.getInteger(key);
        return v == null ? def : v;
    }

    private static double dblVal(JSONObject o, String key, double def) {
        if (o == null) {
            return def;
        }
        Double v = o.getDouble(key);
        return v == null ? def : v;
    }

    private static double round(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private static void sleepQuietly(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
