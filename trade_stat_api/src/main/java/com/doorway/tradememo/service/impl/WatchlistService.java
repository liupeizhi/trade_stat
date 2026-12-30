package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.IndustryMember;
import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.domain.StockWatchlist;
import com.doorway.tradememo.domain.StockWatchlistHistory;
import com.doorway.tradememo.mapper.StockInfoMapper;
import com.doorway.tradememo.mapper.StockWatchlistMapper;
import com.doorway.tradememo.mapper.StockWatchlistHistoryMapper;
import com.doorway.tradememo.mapper.IndustryMemberMapper;
import lombok.extern.slf4j.Slf4j;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;


import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * 自选股：列表 + 批量实时行情。
 *
 * 行情走东财 ulist 批量接口（一次最多 80 只），失败时仍返回自选列表（价格为空）。
 */
@Slf4j
@Service
public class WatchlistService {

    /** ulist 批量行情：主站偶发断连，备用 push2his */
    private static final String[] QUOTE_HOSTS = {
            "https://push2.eastmoney.com/api/qt/ulist.np/get",
            "https://push2his.eastmoney.com/api/qt/ulist.np/get"
    };
    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build();

    @Autowired
    private StockWatchlistMapper watchlistMapper;

    @Autowired
    private StockWatchlistHistoryMapper historyMapper;

    @Autowired
    private StockInfoMapper stockInfoMapper;

    @Autowired
    private IndustryMemberMapper industryMemberMapper;

    @Autowired
    private DataSourceService dataSourceService;

    public Map<String, Object> listWithQuotes() {
        List<StockWatchlist> items = watchlistMapper.list();
        Map<String, Map<String, Object>> quotes = fetchQuotes(items);
        Map<String, String> industryMap = fetchIndustries(items);
        List<Map<String, Object>> list = new ArrayList<>();
        for (StockWatchlist w : items) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", w.getCode());
            m.put("name", w.getName());
            m.put("everHeld", Boolean.TRUE.equals(w.getEverHeld()));
            m.put("industry", industryMap.get(w.getCode()));
            m.put("createdTime", w.getCreatedTime());
            Map<String, Object> q = quotes.get(w.getCode());
            if (q != null) {
                m.putAll(q);
                if (m.get("name") == null) {
                    m.put("name", q.get("quoteName"));
                }
            }
            list.add(m);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("list", list);
        out.put("time", java.time.LocalDateTime.now()
                .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
        return out;
    }

    /** 自选股所属行业（同花顺二级行业） */
    private Map<String, String> fetchIndustries(List<StockWatchlist> items) {
        Map<String, String> out = new LinkedHashMap<>();
        if (CollectionUtils.isEmpty(items)) {
            return out;
        }
        List<String> codes = new ArrayList<>();
        for (StockWatchlist w : items) {
            if (w.getCode() != null && !codes.contains(w.getCode())) {
                codes.add(w.getCode());
            }
        }
        try {
            for (IndustryMember im : industryMemberMapper.listByStockCodes(codes)) {
                if (im.getStockCode() != null && im.getIndustryName() != null) {
                    out.putIfAbsent(im.getStockCode(), im.getIndustryName());
                }
            }
        } catch (Exception e) {
            log.debug("[自选股] 获取行业失败 {}", e.getMessage());
        }
        return out;
    }

    public boolean add(String code, String name) {
        if (code == null || code.trim().isEmpty()) {
            return false;
        }
        String c = code.trim();
        boolean existed = watchlistMapper.get(c) != null;
        watchlistMapper.upsert(c, name == null ? null : name.trim());
        if (!existed) {
            recordHistory(c, "ADD");
        }
        return true;
    }

    /** 清仓/历史清仓自动加入自选，并标记「持有过」；已存在时保留并补标记 */
    public void addHeld(String code) {
        if (code == null || code.trim().isEmpty()) {
            return;
        }
        String c = code.trim();
        boolean existed = watchlistMapper.get(c) != null;
        watchlistMapper.upsertHeld(c, resolveName(c));
        if (!existed) {
            recordHistory(c, "ADD");
        }
    }

    private void recordHistory(String code, String type) {
        try {
            historyMapper.insert(code, type, new Date());
        } catch (Exception e) {
            log.warn("[自选股] 记录历史事件失败 code={} type={} {}", code, type, e.getMessage());
        }
    }

    /** 自选股加入/删除历史（用于日K线标记） */
    public List<Map<String, Object>> events(String code) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (code == null || code.trim().isEmpty()) {
            return out;
        }
        List<StockWatchlistHistory> rows = historyMapper.listByCode(code.trim());
        DateTimeFormatter dt = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss").withZone(ZoneId.of("Asia/Shanghai"));
        DateTimeFormatter day = DateTimeFormatter.ofPattern("yyyy-MM-dd").withZone(ZoneId.of("Asia/Shanghai"));
        for (StockWatchlistHistory h : rows) {
            if (h == null || h.getEventTime() == null || h.getEventType() == null) {
                continue;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", h.getCode());
            m.put("type", h.getEventType());
            m.put("label", "ADD".equalsIgnoreCase(h.getEventType()) ? "加自选" : "删自选");
            m.put("date", day.format(h.getEventTime().toInstant()));
            m.put("time", dt.format(h.getEventTime().toInstant()));
            out.add(m);
        }
        return out;
    }

    /** 存量历史清仓一次性补入自选（幂等） */
    public int syncHeldFromHistory() {
        return watchlistMapper.syncHeldFromHistory();
    }

    private String resolveName(String code) {
        try {
            StockInfo info = stockInfoMapper.getByCode(code);
            if (info != null && info.getName() != null) {
                return info.getName();
            }
        } catch (Exception ignore) {
        }
        return null;
    }

    public boolean remove(String code) {
        if (code == null || code.trim().isEmpty()) {
            return false;
        }
        String c = code.trim();
        boolean existed = watchlistMapper.get(c) != null;
        int n = watchlistMapper.delete(c);
        if (n > 0 && existed) {
            recordHistory(c, "REMOVE");
        }
        return n > 0;
    }

    public boolean contains(String code) {
        return watchlistMapper.get(code) != null;
    }

    private Map<String, Map<String, Object>> fetchQuotes(List<StockWatchlist> items) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        if (CollectionUtils.isEmpty(items)) {
            return out;
        }
        int from = 0;
        while (from < items.size()) {
            int to = Math.min(from + 80, items.size());
            StringBuilder secids = new StringBuilder();
            for (int i = from; i < to; i++) {
                if (secids.length() > 0) {
                    secids.append(',');
                }
                secids.append(marketPrefix(items.get(i).getCode())).append('.').append(items.get(i).getCode());
            }
            boolean ok = false;
            boolean emEnabled = dataSourceService.isEnabled("eastmoney");
            for (String host : emEnabled ? QUOTE_HOSTS : new String[0]) {
                if (ok) {
                    break;
                }
                for (int attempt = 1; attempt <= 2; attempt++) {
                    Map<String, Map<String, Object>> batch = fetchBatch(host, secids.toString());
                    if (!batch.isEmpty()) {
                        out.putAll(batch);
                        ok = true;
                        break;
                    }
                    try {
                        Thread.sleep(120);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                }
            }
            if (!ok) {
                log.warn("[自选股] 东财行情获取失败，尝试腾讯 {}~{}", from, to);
            }
            from = to;
        }
        // 东财整体不可用时（限流/网络），用腾讯快照兜底
        if (out.size() < items.size() && dataSourceService.isEnabled("tencent")) {
            Map<String, Map<String, Object>> tx = fetchTencent(items);
            for (Map.Entry<String, Map<String, Object>> e : tx.entrySet()) {
                out.putIfAbsent(e.getKey(), e.getValue());
            }
        }
        return out;
    }

    /** 腾讯行情兜底：一次最多 50 只，字段与东财口径对齐 */
    private Map<String, Map<String, Object>> fetchTencent(List<StockWatchlist> items) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        int from = 0;
        while (from < items.size()) {
            int to = Math.min(from + 50, items.size());
            StringBuilder q = new StringBuilder();
            for (int i = from; i < to; i++) {
                if (q.length() > 0) {
                    q.append(',');
                }
                q.append(items.get(i).getCode().startsWith("6") ? "sh" : "sz").append(items.get(i).getCode());
            }
            Request request = new Request.Builder()
                    .url("https://qt.gtimg.cn/q=" + q)
                    .header("User-Agent", UA)
                    .get()
                    .build();
            try (Response resp = client.newCall(request).execute()) {
                if (resp.isSuccessful() && resp.body() != null) {
                    String text = new String(resp.body().bytes(), java.nio.charset.Charset.forName("GBK"));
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
                        String code = f[2];
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("quoteName", f[1]);
                        m.put("price", num(f[3]));
                        m.put("pct", num(f[32]));
                        m.put("volume", num(f[6]) * 100);        // 手 → 股
                        m.put("amount", num(f[37]) * 10000);     // 万 → 元
                        m.put("turnoverRate", num(f[38]));
                        m.put("volRatio", f.length > 49 && !f[49].isEmpty() ? num(f[49]) : null);
                        m.put("high", num(f[33]));
                        m.put("low", num(f[34]));
                        m.put("open", num(f[5]));
                        m.put("preClose", num(f[4]));
                        m.put("floatCap", num(f[44]) * 1e8);
                        m.put("marketCap", num(f[45]) * 1e8);
                        out.put(code, m);
                    }
                }
            } catch (Exception e) {
                log.debug("[自选股] 腾讯行情失败 {}", e.getMessage());
            }
            from = to;
        }
        return out;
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

    private Map<String, Map<String, Object>> fetchBatch(String host, String secids) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        String url = host + "?secids=" + secids
                + "&fields=f2,f3,f5,f6,f8,f10,f12,f14,f15,f16,f17,f18,f20,f21"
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
                // ulist 接口的价格/涨跌幅/换手/量比/高低开昨收都放大了 100 倍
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
                out.put(code, q);
            }
        } catch (Exception e) {
            log.debug("[自选股] 行情请求失败 host={} {}", host, e.getMessage());
        }
        return out;
    }

    private static String marketPrefix(String code) {
        if (code == null) {
            return "0";
        }
        return code.startsWith("6") ? "1" : "0";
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

    private static double round(double v) {
        return Math.round(v * 100.0) / 100.0;
    }
}
