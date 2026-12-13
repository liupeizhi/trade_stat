package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import lombok.extern.slf4j.Slf4j;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 同花顺官方金融数据（fuyao.aicubes.cn）。
 *
 * 认证：Header X-api-key，Key 从环境变量 HITHINK_FINANCE_API_KEY 读取（未配置时整个客户端禁用）。
 * 用于补充东财被限流/缺失的数据：概念目录与成分股、涨停/炸板/跌停池、行情快照。
 * 时区：接口按 Asia/Shanghai 解释日期，本项目传日期时统一用上海零点毫秒戳。
 */
@Slf4j
@Service
public class HithinkClient {

    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

    @Value("${hithink.base-url:https://fuyao.aicubes.cn}")
    private String baseUrl;

    @Value("${hithink.api-key:}")
    private String apiKey;

    /** 没有配置环境变量时，从本地文件读取（默认 ~/.tradestat/hithink.key，权限 600） */
    @Value("${hithink.api-key-file:${user.home}/.tradestat/hithink.key}")
    private String apiKeyFile;

    private volatile String fileKey;

    @org.springframework.beans.factory.annotation.Autowired
    private DataSourceService dataSourceService;

    private String key() {
        try {
            String k = dataSourceService.hithinkKey();
            if (k != null && !k.isEmpty()) {
                return k;
            }
        } catch (Exception ignore) {
        }
        return "";
    }

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build();

    private volatile long catalogAt = 0;
    private volatile Map<String, String> conceptNameToCode = new LinkedHashMap<>();

    public boolean enabled() {
        try {
            if (!dataSourceService.isEnabled("hithink")) {
                return false;
            }
        } catch (Exception ignore) {
        }
        return !key().isEmpty();
    }

    // ================================================================
    // 行情快照
    // ================================================================

    public Map<String, Map<String, Object>> snapshot(List<String> codes) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        if (!enabled() || CollectionUtils.isEmpty(codes)) {
            return out;
        }
        int from = 0;
        while (from < codes.size()) {
            int to = Math.min(from + 200, codes.size());
            StringBuilder q = new StringBuilder();
            for (int i = from; i < to; i++) {
                if (q.length() > 0) {
                    q.append(',');
                }
                q.append(thscode(codes.get(i)));
            }
            JSONObject data = get("/api/a-share/prices/snapshot", map("thscodes", q.toString()));
            if (data != null) {
                JSONArray items = data.getJSONArray("item");
                if (items != null) {
                    for (int i = 0; i < items.size(); i++) {
                        JSONObject o = items.getJSONObject(i);
                        String ticker = o.getString("ticker");
                        if (ticker == null) {
                            continue;
                        }
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("quoteName", o.getString("name"));
                        m.put("price", o.getDouble("last_price"));
                        m.put("pct", o.getDouble("price_change_ratio_pct"));
                        m.put("volume", o.getLong("volume"));
                        m.put("amount", o.getDouble("turnover"));
                        m.put("open", o.getDouble("open_price"));
                        m.put("high", o.getDouble("high_price"));
                        m.put("low", o.getDouble("low_price"));
                        m.put("preClose", o.getDouble("prev_price"));
                        out.put(ticker, m);
                    }
                }
            }
            from = to;
        }
        return out;
    }

    /** 指数快照（A股指数域，thscode 如 000001.SH / 399001.SZ） */
    public List<JSONObject> indexSnapshot(List<String> thscodes) {
        List<JSONObject> out = new ArrayList<>();
        if (!enabled() || CollectionUtils.isEmpty(thscodes)) {
            return out;
        }
        StringBuilder q = new StringBuilder();
        for (String c : thscodes) {
            if (q.length() > 0) {
                q.append(',');
            }
            q.append(c);
        }
        JSONObject data = get("/api/a-share-index/prices/snapshot", map("thscodes", q.toString()));
        JSONArray items = data == null ? null : data.getJSONArray("item");
        if (items != null) {
            for (int i = 0; i < items.size(); i++) {
                out.add(items.getJSONObject(i));
            }
        }
        return out;
    }

    /** 全市场 A 股快照（分页 500/页，约 5600 只 → 12 次请求） */
    public List<JSONObject> allMarketSnapshot() {
        List<JSONObject> out = new ArrayList<>();
        if (!enabled()) {
            return out;
        }
        int offset = 0;
        int total = Integer.MAX_VALUE;
        int pageSize = 500;
        while (offset < total && offset < 20000) {
            JSONObject data = get("/api/a-share/prices/snapshot",
                    map("limit", String.valueOf(pageSize), "offset", String.valueOf(offset)));
            if (data == null) {
                break;
            }
            total = data.getIntValue("total");
            JSONArray items = data.getJSONArray("item");
            if (items == null || items.isEmpty()) {
                break;
            }
            for (int i = 0; i < items.size(); i++) {
                out.add(items.getJSONObject(i));
            }
            offset += items.size();
            sleep(60);
        }
        return out;
    }

    /** 批量历史日 K（最多 10 只/次，前复权），返回每组 {thscode, item:[{date_ms, close_price, ...}]} */
    public List<JSONObject> historicalBatch(List<String> codes, long startMs, long endMs) {
        List<JSONObject> out = new ArrayList<>();
        if (!enabled() || CollectionUtils.isEmpty(codes)) {
            return out;
        }
        StringBuilder q = new StringBuilder();
        for (String c : codes) {
            if (q.length() > 0) {
                q.append(',');
            }
            q.append(thscode(c));
        }
        JSONObject data = get("/api/a-share/prices/historical-batch", map(
                "thscodes", q.toString(),
                "interval", "1d",
                "start", String.valueOf(startMs),
                "end", String.valueOf(endMs),
                "adjust", "none"));
        JSONArray groups = data == null ? null : data.getJSONArray("item");
        if (groups != null) {
            for (int i = 0; i < groups.size(); i++) {
                out.add(groups.getJSONObject(i));
            }
        }
        return out;
    }

    /** 同花顺二级行业目录（8811xx / 8812xx，约 90 个） */
    public List<JSONObject> industryCatalog() {
        List<JSONObject> out = new ArrayList<>();
        if (!enabled()) {
            return out;
        }
        JSONObject data = get("/api/a-share-index/catalog/ths-index-list", map("tag", "industry"));
        JSONArray items = data == null ? null : data.getJSONArray("item");
        if (items == null) {
            return out;
        }
        for (int i = 0; i < items.size(); i++) {
            JSONObject o = items.getJSONObject(i);
            String code = o.getString("thscode");
            if (code == null) {
                continue;
            }
            if (code.startsWith("8811") || code.startsWith("8812")) {
                out.add(o);
            }
        }
        return out;
    }

    // ================================================================
    // 概念目录 / 成分股
    // ================================================================

    /** 概念名 → 同花顺指数代码（概念 + 行业目录，名称做归一化匹配） */
    public String conceptCode(String name) {
        if (!enabled() || name == null) {
            return null;
        }
        ensureCatalog();
        return conceptNameToCode.get(normalize(name));
    }

    public List<Map<String, String>> constituents(String thscode) {
        List<Map<String, String>> out = new ArrayList<>();
        if (!enabled() || thscode == null) {
            return out;
        }
        JSONObject data = get("/api/a-share-index/constituents/ths-stock-list", map("thscode", thscode));
        if (data == null) {
            return out;
        }
        JSONArray items = data.getJSONArray("item");
        if (items == null) {
            return out;
        }
        for (int i = 0; i < items.size(); i++) {
            JSONObject o = items.getJSONObject(i);
            String ticker = o.getString("ticker");
            if (ticker == null) {
                continue;
            }
            Map<String, String> m = new LinkedHashMap<>();
            m.put("code", ticker);
            m.put("name", o.getString("name"));
            out.add(m);
        }
        return out;
    }

    private void ensureCatalog() {
        if (System.currentTimeMillis() - catalogAt < 3600_000L) {
            return;
        }
        Map<String, String> map = new LinkedHashMap<>();
        for (String tag : new String[]{"cn_concept", "industry"}) {
            JSONObject data = get("/api/a-share-index/catalog/ths-index-list", map("tag", tag));
            if (data == null) {
                continue;
            }
            JSONArray items = data.getJSONArray("item");
            if (items == null) {
                continue;
            }
            for (int i = 0; i < items.size(); i++) {
                JSONObject o = items.getJSONObject(i);
                String name = o.getString("name");
                String code = o.getString("thscode");
                if (name != null && code != null) {
                    map.putIfAbsent(normalize(name), code);
                }
            }
        }
        if (!map.isEmpty()) {
            conceptNameToCode = map;
            catalogAt = System.currentTimeMillis();
        }
    }

    // ================================================================
    // 涨停 / 炸板 / 跌停池（转为与东财池相同的 JSON 结构）
    // ================================================================

    public List<JSONObject> ztPool(String yyyymmdd) {
        return pool("/api/a-share/special-data/limit-up-pool", yyyymmdd, "ZT");
    }

    public List<JSONObject> zbPool(String yyyymmdd) {
        return pool("/api/a-share/special-data/limit-break-pool", yyyymmdd, "ZB");
    }

    public List<JSONObject> dtPool(String yyyymmdd) {
        return pool("/api/a-share/special-data/limit-down-pool", yyyymmdd, "DT");
    }

    private List<JSONObject> pool(String path, String yyyymmdd, String type) {
        List<JSONObject> out = new ArrayList<>();
        if (!enabled()) {
            return out;
        }
        JSONObject data = get(path, map("date_ms", String.valueOf(dateMs(yyyymmdd))));
        if (data == null) {
            return out;
        }
        JSONArray items = data.getJSONArray("item");
        if (items == null) {
            return out;
        }
        for (int i = 0; i < items.size(); i++) {
            JSONObject o = items.getJSONObject(i);
            String code = o.getString("ticker");
            if (code == null) {
                continue;
            }
            JSONObject p = new JSONObject();
            p.put("c", code);
            p.put("n", o.getString("name"));
            Double price = o.getDouble("last_price");
            if (price != null) {
                p.put("p", (int) Math.round(price * 1000));
            }
            p.put("zdp", o.getDoubleValue("price_change_ratio_pct"));
            if ("ZT".equals(type)) {
                p.put("lbc", Math.max(1, o.getIntValue("continue_day_cnt")));
                p.put("fund", o.getDoubleValue("seal_money"));
                p.put("fbt", timeToInt(o.getString("limit_up_time")));
                p.put("zbc", o.getIntValue("open_times"));
                p.put("reason", o.getString("limit_up_reason"));
            } else if ("ZB".equals(type)) {
                p.put("fbt", timeToInt(o.getString("first_seal_time")));
                p.put("lbt", timeToInt(o.getString("last_seal_time")));
                p.put("zbc", Math.max(1, o.getIntValue("open_times")));
            } else {
                p.put("days", 1);
                p.put("fbt", timeToInt(o.getString("first_limit_time")));
                p.put("lbt", timeToInt(o.getString("last_limit_time")));
            }
            out.add(p);
        }
        return out;
    }

    private static long dateMs(String yyyymmdd) {
        LocalDate d = LocalDate.parse(yyyymmdd, java.time.format.DateTimeFormatter.BASIC_ISO_DATE);
        return d.atStartOfDay(ZoneId.of("Asia/Shanghai")).toInstant().toEpochMilli();
    }

    private static int timeToInt(String hhmm) {
        if (hhmm == null) {
            return 0;
        }
        try {
            String[] p = hhmm.trim().split(":");
            int h = Integer.parseInt(p[0]);
            int m = p.length > 1 ? Integer.parseInt(p[1]) : 0;
            return h * 10000 + m * 100;
        } catch (Exception e) {
            return 0;
        }
    }

    private static String normalize(String name) {
        String s = name.replaceAll("\\s+", "");
        for (String w : new String[]{"概念", "板块", "指数", "服务", "行业"}) {
            s = s.replace(w, "");
        }
        return s;
    }

    // ================================================================
    // HTTP
    // ================================================================

    private JSONObject get(String path, Map<String, String> params) {
        HttpUrl.Builder b = HttpUrl.parse(baseUrl + path).newBuilder();
        for (Map.Entry<String, String> e : params.entrySet()) {
            b.addQueryParameter(e.getKey(), e.getValue());
        }
        Request request = new Request.Builder()
                .url(b.build())
                .header("X-api-key", key())
                .header("User-Agent", UA)
                .get()
                .build();
        for (int attempt = 1; attempt <= 2; attempt++) {
            try (Response resp = client.newCall(request).execute()) {
                if (resp.isSuccessful() && resp.body() != null) {
                    JSONObject root = JSON.parseObject(resp.body().string());
                    if (root != null && root.getIntValue("code") == 0) {
                        return root.getJSONObject("data");
                    }
                    if (root != null && root.getIntValue("code") == 4001) {
                        log.warn("[同花顺] 限流 {}", path);
                    } else if (root != null) {
                        log.warn("[同花顺] 业务错误 code={} path={} msg={}",
                                root.getIntValue("code"), path, root.getString("message"));
                        if (root.getIntValue("code") < 4000) {
                            return null;
                        }
                    }
                }
            } catch (Exception e) {
                log.debug("[同花顺] 请求失败 {} {}", path, e.getMessage());
            }
            sleep(300);
        }
        return null;
    }

    private static Map<String, String> map(String... kv) {
        Map<String, String> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            m.put(kv[i], kv[i + 1]);
        }
        return m;
    }

    private static String thscode(String code) {
        if (code == null) {
            return "";
        }
        String c = code.trim();
        if (c.contains(".")) {
            return c;
        }
        if (c.startsWith("6")) {
            return c + ".SH";
        }
        if (c.startsWith("4") || c.startsWith("8") || c.startsWith("92")) {
            return c + ".BJ";
        }
        return c + ".SZ";
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
