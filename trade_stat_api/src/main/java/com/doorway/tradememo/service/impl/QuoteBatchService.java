package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import lombok.extern.slf4j.Slf4j;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * 批量个股行情：东财 ulist（80 只/批）→ 腾讯 qt.gtimg.cn 兜底（50 只/批）。
 *
 * 用于自选股、概念成分股等「一次要多只股票快照」的场景。
 * 每个代码缓存 25 秒，避免页面轮询/重复查询把上游打挂。
 */
@Slf4j
@Service
public class QuoteBatchService {

    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    private static final String[] EM_HOSTS = {
            "https://push2.eastmoney.com/api/qt/ulist.np/get",
            "https://push2his.eastmoney.com/api/qt/ulist.np/get"
    };
    private static final long TTL_MS = 25_000L;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build();

    private static class Entry {
        final long at = System.currentTimeMillis();
        final Map<String, Object> data;

        Entry(Map<String, Object> data) {
            this.data = data;
        }
    }

    @org.springframework.beans.factory.annotation.Autowired
    private HithinkClient hithinkClient;

    @org.springframework.beans.factory.annotation.Autowired
    private DataSourceService dataSourceService;

    private final Map<String, Entry> cache = new ConcurrentHashMap<>();

    /** 全市场批量拉取并行池：串行 70 批东财 ulist 要 2 分钟左右，并行后十几秒内完成 */
    private final ExecutorService fetchPool = Executors.newFixedThreadPool(8, r -> {
        Thread t = new Thread(r, "quote-batch");
        t.setDaemon(true);
        return t;
    });

    /** 返回 code → 行情（price/pct/amount/turnoverRate/volRatio/high/low/open/preClose/marketCap/floatCap/quoteName） */
    public Map<String, Map<String, Object>> fetch(List<String> codes) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        if (CollectionUtils.isEmpty(codes)) {
            return out;
        }
        List<String> missing = new ArrayList<>();
        for (String code : codes) {
            if (code == null || code.isEmpty()) {
                continue;
            }
            Entry e = cache.get(code);
            if (e != null && System.currentTimeMillis() - e.at < TTL_MS) {
                out.put(code, e.data);
            } else {
                missing.add(code);
            }
        }
        if (missing.isEmpty()) {
            return out;
        }

        Map<String, Map<String, Object>> fetched = dataSourceService.isEnabled("eastmoney")
                ? fetchEastMoney(missing) : new LinkedHashMap<>();
        for (Map.Entry<String, Map<String, Object>> e : fetched.entrySet()) {
            cache.put(e.getKey(), new Entry(e.getValue()));
        }
        List<String> stillMissing = new ArrayList<>();
        for (String c : missing) {
            if (fetched.containsKey(c)) {
                out.put(c, fetched.get(c));
            } else {
                stillMissing.add(c);
            }
        }
        if (!stillMissing.isEmpty() && dataSourceService.isEnabled("tencent")) {
            Map<String, Map<String, Object>> tx = fetchTencent(stillMissing);
            for (Map.Entry<String, Map<String, Object>> e : tx.entrySet()) {
                cache.put(e.getKey(), new Entry(e.getValue()));
                out.put(e.getKey(), e.getValue());
                stillMissing.remove(e.getKey());
            }
        }
        // 最后再用同花顺快照补（可能缺少换手/市值字段，但至少保证价格/涨跌幅）
        if (!stillMissing.isEmpty() && hithinkClient.enabled()) {
            Map<String, Map<String, Object>> ths = hithinkClient.snapshot(stillMissing);
            for (Map.Entry<String, Map<String, Object>> e : ths.entrySet()) {
                cache.put(e.getKey(), new Entry(e.getValue()));
                out.put(e.getKey(), e.getValue());
            }
        }
        return out;
    }

    private Map<String, Map<String, Object>> fetchEastMoney(List<String> codes) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        List<CompletableFuture<Map<String, Map<String, Object>>>> futures = new ArrayList<>();
        int from = 0;
        while (from < codes.size()) {
            int to = Math.min(from + 80, codes.size());
            final List<String> sub = new ArrayList<>(codes.subList(from, to));
            futures.add(CompletableFuture.supplyAsync(() -> fetchEastMoneyChunk(sub), fetchPool));
            from = to;
        }
        for (CompletableFuture<Map<String, Map<String, Object>>> f : futures) {
            try {
                out.putAll(f.get(30, TimeUnit.SECONDS));
            } catch (Exception e) {
                log.debug("[批量行情] 东财批次等待失败 {}", e.getMessage());
            }
        }
        return out;
    }

    private Map<String, Map<String, Object>> fetchEastMoneyChunk(List<String> codes) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        String secids = secids(codes);
        for (String host : EM_HOSTS) {
            for (int attempt = 1; attempt <= 2; attempt++) {
                Map<String, Map<String, Object>> batch = fetchEastMoneyBatch(host, secids);
                if (!batch.isEmpty()) {
                    out.putAll(batch);
                    return out;
                }
                sleep(80);
            }
        }
        return out;
    }

    private Map<String, Map<String, Object>> fetchEastMoneyBatch(String host, String secids) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        String url = host + "?secids=" + secids
                + "&fields=f2,f3,f5,f6,f8,f9,f10,f12,f14,f15,f16,f17,f18,f20,f21,f23,f100"
                + "&ut=fa5fd1943c7b386f172d6893dbfba10b";
        Request request = new Request.Builder()
                .url(url)
                .header("User-Agent", UA)
                .header("Referer", "https://quote.eastmoney.com/")
                .get()
                .build();
        try (Response resp = client.newCall(request).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                return out;
            }
            JSONObject root = JSON.parseObject(resp.body().string());
            JSONObject data = root == null ? null : root.getJSONObject("data");
            JSONArray diff = data == null ? null : data.getJSONArray("diff");
            if (diff == null) {
                return out;
            }
            for (int i = 0; i < diff.size(); i++) {
                JSONObject o = diff.getJSONObject(i);
                String code = o.getString("f12");
                if (code == null) {
                    continue;
                }
                Map<String, Object> q = new LinkedHashMap<>();
                String name = o.getString("f14");
                q.put("quoteName", name == null ? null : name.replaceAll("\\s+", ""));
                // 东财 ulist 价格类字段放大 100 倍
                q.put("price", round(dbl(o, "f2") / 100));
                q.put("pct", round(dbl(o, "f3") / 100));
                q.put("volume", dbl(o, "f5"));
                q.put("amount", dbl(o, "f6"));
                q.put("turnoverRate", round(dbl(o, "f8") / 100));
                q.put("volRatio", round(dbl(o, "f10") / 100));
                q.put("high", round(dbl(o, "f15") / 100));
                q.put("low", round(dbl(o, "f16") / 100));
                q.put("open", round(dbl(o, "f17") / 100));
                q.put("preClose", round(dbl(o, "f18") / 100));
                q.put("marketCap", dbl(o, "f20"));
                q.put("floatCap", dbl(o, "f21"));
                double pe = dbl(o, "f9");
                double pb = dbl(o, "f23");
                q.put("pe", pe > 0 ? round(pe / 100) : null);
                q.put("pb", pb > 0 ? round(pb / 100) : null);
                String industry = o.getString("f100");
                q.put("industry", industry == null || industry.isEmpty() ? null : industry);
                out.put(code, q);
            }
        } catch (Exception e) {
            log.debug("[批量行情] 东财失败 host={} {}", host, e.getMessage());
        }
        return out;
    }

    private Map<String, Map<String, Object>> fetchTencent(List<String> codes) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        List<CompletableFuture<Map<String, Map<String, Object>>>> futures = new ArrayList<>();
        int from = 0;
        while (from < codes.size()) {
            int to = Math.min(from + 50, codes.size());
            final List<String> sub = new ArrayList<>(codes.subList(from, to));
            futures.add(CompletableFuture.supplyAsync(() -> fetchTencentChunk(sub), fetchPool));
            from = to;
        }
        for (CompletableFuture<Map<String, Map<String, Object>>> f : futures) {
            try {
                out.putAll(f.get(30, TimeUnit.SECONDS));
            } catch (Exception e) {
                log.debug("[批量行情] 腾讯批次等待失败 {}", e.getMessage());
            }
        }
        return out;
    }

    private Map<String, Map<String, Object>> fetchTencentChunk(List<String> codes) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        StringBuilder q = new StringBuilder();
        for (String code : codes) {
            if (q.length() > 0) {
                q.append(',');
            }
            String prefix = code.startsWith("6") ? "sh"
                    : (code.startsWith("4") || code.startsWith("8") || code.startsWith("92")) ? "bj" : "sz";
            q.append(prefix).append(code);
        }
        Request request = new Request.Builder()
                .url("https://qt.gtimg.cn/q=" + q)
                .header("User-Agent", UA)
                .get()
                .build();
        try (Response resp = client.newCall(request).execute()) {
            if (resp.isSuccessful() && resp.body() != null) {
                String text = new String(resp.body().bytes(), Charset.forName("GBK"));
                for (String line : text.split(";")) {
                    int eq = line.indexOf('=');
                    if (eq < 0) {
                        continue;
                    }
                    String payload = line.substring(eq + 1).replace("\"", "").trim();
                    String[] f = payload.split("~");
                    if (f.length < 50) {
                        continue;
                    }
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("quoteName", f[1]);
                    m.put("price", num(f[3]));
                    m.put("pct", num(f[32]));
                    m.put("volume", num(f[6]) == null ? null : num(f[6]) * 100);
                    m.put("amount", num(f[37]) == null ? null : num(f[37]) * 10000);
                    m.put("turnoverRate", num(f[38]));
                    m.put("volRatio", f.length > 49 ? num(f[49]) : null);
                    m.put("high", num(f[33]));
                    m.put("low", num(f[34]));
                    m.put("open", num(f[5]));
                    m.put("preClose", num(f[4]));
                    m.put("floatCap", num(f[44]) == null ? null : num(f[44]) * 1e8);
                    m.put("marketCap", num(f[45]) == null ? null : num(f[45]) * 1e8);
                    out.put(f[2], m);
                }
            }
        } catch (Exception e) {
            log.debug("[批量行情] 腾讯失败 {}", e.getMessage());
        }
        return out;
    }

    private static String secids(List<String> codes) {
        StringBuilder sb = new StringBuilder();
        for (String code : codes) {
            if (sb.length() > 0) {
                sb.append(',');
            }
            sb.append(code.startsWith("6") ? "1" : "0").append('.').append(code);
        }
        return sb.toString();
    }

    private static double dbl(JSONObject o, String key) {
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

    private static Double num(String s) {
        if (s == null || s.trim().isEmpty() || "-".equals(s.trim())) {
            return null;
        }
        try {
            return Double.parseDouble(s.trim());
        } catch (Exception e) {
            return null;
        }
    }

    private static double round(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
