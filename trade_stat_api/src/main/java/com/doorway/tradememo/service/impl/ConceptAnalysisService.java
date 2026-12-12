package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import lombok.extern.slf4j.Slf4j;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 概念分析：东财概念板块（BK 代码）实时快照 + 成分股。
 *
 * - 一次 clist 请求拿全部概念（约 570 个）：涨跌幅、成交额、主力净流入、涨跌家数、领涨股
 * - 选中概念后再拉成分股（约 1 个请求）
 * - 热度分参考 tick-stock-panel：涨幅 + 上涨占比 + 成交额 + 领涨股强度
 */
@Slf4j
@Service
public class ConceptAnalysisService {

    private static final String CLIST = "https://push2.eastmoney.com/api/qt/clist/get";
    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    private static final long TTL_MS = 30_000L;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(12, TimeUnit.SECONDS)
            .build();

    private final Map<String, Cache> cache = new ConcurrentHashMap<>();

    private static class Cache {
        final long at = System.currentTimeMillis();
        final Object data;

        Cache(Object data) {
            this.data = data;
        }

        boolean expired() {
            return System.currentTimeMillis() - at > TTL_MS;
        }
    }

    /** 概念列表 + 市场宽度 */
    @SuppressWarnings("unchecked")
    public Map<String, Object> overview() {
        Cache c = cache.get("overview");
        if (c != null && !c.expired()) {
            return (Map<String, Object>) c.data;
        }
        Map<String, Object> out = new LinkedHashMap<>();
        List<Map<String, Object>> concepts = new ArrayList<>();

        // 接口单页最多返回 100 条，分页取全（约 570 个概念 → 6 页）
        String fields = "f12,f14,f2,f3,f6,f62,f104,f105,f106,f128,f140,f136";
        JSONObject first = clist("m:90+t:3", 1, 100, "f3", fields);
        int totalCount = first == null ? 0 : (int) dbl(first, "total");
        List<JSONObject> rows = new ArrayList<>();
        if (first != null) {
            JSONArray d0 = first.getJSONArray("diff");
            if (d0 != null) {
                for (int i = 0; i < d0.size(); i++) {
                    rows.add(d0.getJSONObject(i));
                }
            }
        }
        int pages = (int) Math.ceil(totalCount / 100.0);
        for (int pn = 2; pn <= pages; pn++) {
            JSONObject page = clist("m:90+t:3", pn, 100, "f3", fields);
            if (page == null) {
                continue;
            }
            JSONArray d = page.getJSONArray("diff");
            if (d != null) {
                for (int i = 0; i < d.size(); i++) {
                    rows.add(d.getJSONObject(i));
                }
            }
            try {
                Thread.sleep(60);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        if (!rows.isEmpty()) {
            for (int i = 0; i < rows.size(); i++) {
                JSONObject o = rows.get(i);
                if (o == null) {
                    continue;
                }
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("code", o.getString("f12"));
                m.put("name", o.getString("f14"));
                m.put("pct", dbl(o, "f3"));
                m.put("amount", dbl(o, "f6"));
                m.put("mainInflow", dbl(o, "f62"));
                int up = (int) dbl(o, "f104");
                int down = (int) dbl(o, "f105");
                int flat = (int) dbl(o, "f106");
                int count = up + down + flat;
                m.put("upCount", up);
                m.put("downCount", down);
                m.put("flatCount", flat);
                m.put("count", count);
                m.put("upRate", count > 0 ? round(up * 100.0 / count, 2) : 0);
                m.put("leaderName", o.getString("f128"));
                m.put("leaderCode", o.getString("f140"));
                m.put("leaderPct", dbl(o, "f136"));

                double pct = dbl(o, "f3");
                double upRate = count > 0 ? up * 1.0 / count : 0;
                double amount = dbl(o, "f6");
                double leaderPct = dbl(o, "f136");
                double heat = (clamp((pct + 2) / 9) * 0.5
                        + clamp((upRate - 0.35) / 0.55) * 0.3
                        + clamp(Math.log1p(Math.max(amount, 0)) / Math.log1p(80_000_000_000d)) * 0.2) * 100;
                double risk = (clamp((-pct + 1) / 8) * 0.65
                        + clamp((0.65 - upRate) / 0.5) * 0.35) * 100;
                m.put("heatScore", round(heat, 1));
                m.put("riskScore", round(risk, 1));
                m.put("leaderScore", round(clamp((leaderPct + 2) / 12) * 100, 1));
                concepts.add(m);
            }
        }

        int upConcepts = 0;
        int downConcepts = 0;
        int flatConcepts = 0;
        for (Map<String, Object> m : concepts) {
            double p = ((Number) m.get("pct")).doubleValue();
            if (p > 0) {
                upConcepts++;
            } else if (p < 0) {
                downConcepts++;
            } else {
                flatConcepts++;
            }
        }

        out.put("time", java.time.LocalDateTime.now()
                .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
        out.put("total", concepts.size());
        out.put("breadth", breadth(upConcepts, downConcepts, flatConcepts));
        out.put("concepts", concepts);
        cache.put("overview", new Cache(out));
        return out;
    }

    /** 某概念成分股（分页 + 排序） */
    @SuppressWarnings("unchecked")
    public Map<String, Object> stocks(String code, String sort, int page, int pageSize) {
        String fid;
        if ("amount".equals(sort)) {
            fid = "f6";
        } else if ("turnover".equals(sort)) {
            fid = "f8";
        } else {
            fid = "f3";
        }
        int pz = Math.min(Math.max(pageSize, 1), 100);
        int pn = Math.max(page, 1);
        String key = "stocks|" + code + "|" + sort + "|" + pn + "|" + pz;
        Cache c = cache.get(key);
        if (c != null && !c.expired()) {
            return (Map<String, Object>) c.data;
        }

        JSONObject data = clist("b:" + code, pn, pz, fid,
                "f2,f3,f5,f6,f8,f9,f10,f12,f14,f20,f21");
        List<Map<String, Object>> list = new ArrayList<>();
        int total = 0;
        if (data != null) {
            total = (int) dbl(data, "total");
            JSONArray diff = data.getJSONArray("diff");
            if (diff != null) {
                for (int i = 0; i < diff.size(); i++) {
                    JSONObject o = diff.getJSONObject(i);
                    if (o == null) {
                        continue;
                    }
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("code", o.getString("f12"));
                    m.put("name", o.getString("f14"));
                    m.put("price", dbl(o, "f2"));
                    m.put("pct", dbl(o, "f3"));
                    m.put("volume", dbl(o, "f5"));
                    m.put("amount", dbl(o, "f6"));
                    m.put("turnoverRate", dbl(o, "f8"));
                    m.put("pe", dbl(o, "f9"));
                    m.put("volRatio", dbl(o, "f10"));
                    m.put("marketCap", dbl(o, "f20"));
                    m.put("floatCap", dbl(o, "f21"));
                    list.add(m);
                }
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("code", code);
        out.put("sort", sort);
        out.put("page", pn);
        out.put("pageSize", pz);
        out.put("total", total);
        out.put("stocks", list);
        cache.put(key, new Cache(out));
        return out;
    }

    // ================================================================
    // 抓取 / 工具
    // ================================================================

    private JSONObject clist(String fs, int pn, int pz, String fid, String fields) {
        // 东财 clist 对参数编码敏感（+ 必须保持字面量），这里手工拼 URL
        String url = CLIST + "?pn=" + pn + "&pz=" + pz + "&po=1&np=1&fltt=2&invt=2"
                + "&fid=" + fid + "&fs=" + fs + "&fields=" + fields
                + "&ut=fa5fd1943c7b386f172d6893dbfba10b";
        JSONObject last = null;
        for (int attempt = 1; attempt <= 2; attempt++) {
            Request request = new Request.Builder()
                    .url(url)
                    .header("User-Agent", UA)
                    .header("Referer", "https://quote.eastmoney.com/")
                    .get()
                    .build();
            try (Response resp = client.newCall(request).execute()) {
                if (!resp.isSuccessful() || resp.body() == null) {
                    log.warn("[概念分析] HTTP 异常 fs={} http={}", fs, resp.code());
                } else {
                    String body = resp.body().string();
                    JSONObject root = JSON.parseObject(body);
                    JSONObject data = root == null ? null : root.getJSONObject("data");
                    if (data != null) {
                        JSONArray diff = data.getJSONArray("diff");
                        if (diff != null && !diff.isEmpty()) {
                            return data;
                        }
                        last = data;
                        log.warn("[概念分析] 空列表 fs={} pn={} total={} len={}", fs, pn, data.get("total"), body.length());
                    } else {
                        log.warn("[概念分析] 返回空数据 fs={} pn={} len={}", fs, pn, body.length() > 200 ? 200 : body.length());
                    }
                }
            } catch (Exception e) {
                log.warn("[概念分析] 请求失败 fs={} pn={} {}", fs, pn, e.getMessage());
            }
            try {
                Thread.sleep(150);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        return last;
    }

    private static Map<String, Object> breadth(int up, int down, int flat) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("up", up);
        m.put("down", down);
        m.put("flat", flat);
        return m;
    }

    /** 东财停牌/无数据的字段是 "-"，不能直接 getDouble */
    private static double dbl(JSONObject o, String key) {
        if (o == null) {
            return 0;
        }
        Object v = o.get(key);
        if (v == null) {
            return 0;
        }
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return Double.isFinite(d) ? d : 0;
        }
        try {
            return Double.parseDouble(String.valueOf(v).trim());
        } catch (Exception e) {
            return 0;
        }
    }

    private static double clamp(double v) {
        if (!Double.isFinite(v)) {
            return 0;
        }
        return Math.max(0, Math.min(1, v));
    }

    private static double round(double v, int digits) {
        double p = Math.pow(10, digits);
        return Math.round(v * p) / p;
    }
}
