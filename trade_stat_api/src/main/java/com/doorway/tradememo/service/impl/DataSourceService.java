package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.DataSourceSetting;
import com.doorway.tradememo.mapper.DataSourceSettingMapper;
import lombok.extern.slf4j.Slf4j;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 数据源统一管理：开关 + Key 配置 + 连通性测试。
 *
 * 免费源（东财/腾讯/新浪/同花顺网页/搜狐）默认开启；同花顺官方数据需要 Key。
 * 关闭某个源后，相关降级链会跳过它；HithinkClient 读取这里的 Key 与开关。
 */
@Slf4j
@Service
public class DataSourceService {

    public static class Def {
        public final String key;
        public final String name;
        public final String category;
        public final boolean keyRequired;
        public final String description;
        public final String capabilities;

        Def(String key, String name, String category, boolean keyRequired, String description, String capabilities) {
            this.key = key;
            this.name = name;
            this.category = category;
            this.keyRequired = keyRequired;
            this.description = description;
            this.capabilities = capabilities;
        }
    }

    private static final List<Def> DEFS = new ArrayList<>();

    static {
        DEFS.add(new Def("eastmoney", "东方财富", "免费", false,
                "主行情源：日K、分时、板块、涨停池、财务、股东、公告、新闻、股票列表",
                "日K · 分时 · 板块 · 涨停池 · 财务/股东 · 公告/新闻"));
        DEFS.add(new Def("tencent", "腾讯", "免费", false,
                "行情备用与秒级快照：日K第 2 优先级、qt 实时价、代码检索",
                "日K备用 · 实时快照 · 代码检索"));
        DEFS.add(new Def("sina", "新浪", "免费", false,
                "日K第 3 优先级、分时备用（只提供不复权数据）",
                "日K备用 · 分时备用"));
        DEFS.add(new Def("ths_web", "同花顺网页", "免费", false,
                "日K第 4 优先级（d.10jqka.com.cn）",
                "日K备用"));
        DEFS.add(new Def("hithink", "同花顺金融数据（官方）", "需 Key", true,
                "官方 A 股数据：批量快照、概念目录/成分股、涨停/炸板/跌停池（东财失败时兜底）",
                "官方快照 · 概念成分 · 涨停池兜底"));
        DEFS.add(new Def("sohu", "搜狐", "免费", false,
                "新股日历（IPO 日历）",
                "新股日历"));
    }

    @Autowired
    private DataSourceSettingMapper mapper;

    @Value("${hithink.api-key:}")
    private String hithinkEnvKey;

    @Value("${hithink.api-key-file:${user.home}/.tradestat/hithink.key}")
    private String hithinkKeyFile;

    private volatile String hithinkFileKey;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build();

    /** 开关缓存（5 秒），保存后立即失效 */
    private final Map<String, Boolean> enabledCache = new ConcurrentHashMap<>();
    private volatile long cacheAt = 0;

    public List<Map<String, Object>> list() {
        Map<String, DataSourceSetting> map = new LinkedHashMap<>();
        try {
            for (DataSourceSetting s : mapper.list()) {
                map.put(s.getSourceKey(), s);
            }
        } catch (Exception e) {
            log.warn("[数据源] 读取配置失败 {}", e.getMessage());
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Def d : DEFS) {
            DataSourceSetting s = map.get(d.key);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("key", d.key);
            m.put("name", d.name);
            m.put("category", d.category);
            m.put("keyRequired", d.keyRequired);
            m.put("description", d.description);
            m.put("capabilities", d.capabilities);
            m.put("enabled", s == null || s.getEnabled() == null || s.getEnabled() == 1);
            String effectiveKey = d.keyRequired ? hithinkKey() : (s == null ? null : s.getApiKey());
            m.put("hasKey", effectiveKey != null && !effectiveKey.trim().isEmpty());
            m.put("apiKeyMasked", mask(effectiveKey));
            m.put("updatedTime", s == null ? null : s.getUpdatedTime());
            out.add(m);
        }
        return out;
    }

    public boolean isEnabled(String key) {
        long now = System.currentTimeMillis();
        if (now - cacheAt > 5000) {
            enabledCache.clear();
            cacheAt = now;
        }
        Boolean cached = enabledCache.get(key);
        if (cached != null) {
            return cached;
        }
        boolean enabled = true;
        try {
            DataSourceSetting s = mapper.get(key);
            if (s != null && s.getEnabled() != null) {
                enabled = s.getEnabled() == 1;
            }
        } catch (Exception ignore) {
        }
        enabledCache.put(key, enabled);
        return enabled;
    }

    /** Key：库里配置优先；没有返回空串（由调用方决定是否回退环境变量/文件） */
    public String apiKey(String key) {
        try {
            DataSourceSetting s = mapper.get(key);
            if (s != null && s.getApiKey() != null) {
                return s.getApiKey().trim();
            }
        } catch (Exception ignore) {
        }
        return "";
    }

    /** 同花顺 Key 的最终生效值：数据库 → 环境变量 → 本地文件 */
    public String hithinkKey() {
        String db = apiKey("hithink");
        if (!db.isEmpty()) {
            return db;
        }
        if (hithinkEnvKey != null && !hithinkEnvKey.trim().isEmpty()) {
            return hithinkEnvKey.trim();
        }
        if (hithinkFileKey != null) {
            return hithinkFileKey;
        }
        try {
            java.nio.file.Path p = java.nio.file.Paths.get(hithinkKeyFile);
            if (java.nio.file.Files.exists(p)) {
                hithinkFileKey = new String(java.nio.file.Files.readAllBytes(p),
                        java.nio.charset.StandardCharsets.UTF_8).trim();
            }
        } catch (Exception ignore) {
        }
        return hithinkFileKey == null ? "" : hithinkFileKey;
    }

    public boolean save(String key, Boolean enabled, String apiKey) {
        if (!exists(key)) {
            return false;
        }
        int en = enabled == null ? 1 : (enabled ? 1 : 0);
        String k = apiKey == null || apiKey.trim().isEmpty() ? null : apiKey.trim();
        mapper.upsert(key, en, k);
        enabledCache.clear();
        cacheAt = 0;
        return true;
    }

    private static boolean exists(String key) {
        for (Def d : DEFS) {
            if (d.key.equals(key)) {
                return true;
            }
        }
        return false;
    }

    // ================================================================
    // 连通性测试
    // ================================================================

    public Map<String, Object> test(String key) {
        long start = System.currentTimeMillis();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("key", key);
        try {
            switch (key) {
                case "eastmoney":
                    ok(out, probeEastMoney());
                    break;
                case "tencent":
                    ok(out, probeTencent());
                    break;
                case "sina":
                    ok(out, probeSina());
                    break;
                case "ths_web":
                    ok(out, probeThsWeb());
                    break;
                case "hithink":
                    ok(out, probeHithink());
                    break;
                case "sohu":
                    ok(out, probeSohu());
                    break;
                default:
                    out.put("ok", false);
                    out.put("message", "未知数据源");
            }
        } catch (Exception e) {
            out.put("ok", false);
            out.put("message", "测试失败：" + e.getMessage());
        }
        out.put("latencyMs", System.currentTimeMillis() - start);
        return out;
    }

    private void ok(Map<String, Object> out, String message) {
        out.put("ok", message == null);
        out.put("message", message == null ? "可用" : message);
    }

    private String probeEastMoney() throws Exception {
        String body = get("https://push2.eastmoney.com/api/qt/stock/get?secid=0.000001&fields=f57,f58,f43", null);
        return body != null && body.contains("\"f57\"") ? null : "无有效返回（可能被限流）";
    }

    private String probeTencent() throws Exception {
        String body = get("https://qt.gtimg.cn/q=sz000001", Charset.forName("GBK"));
        return body != null && body.contains("v_sz000001") ? null : "无有效返回";
    }

    private String probeSina() throws Exception {
        String body = get("https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData"
                + "?symbol=sz000001&scale=5&ma=no&datalen=1", null);
        return body != null && body.contains("day") ? null : "无有效返回";
    }

    private String probeThsWeb() throws Exception {
        String body = get("http://d.10jqka.com.cn/v6/line/hs_000001/01/last.js", Charset.forName("GBK"));
        return body != null && (body.contains("quotebridge") || body.contains("\"total\"")) ? null : "无有效返回";
    }

    private String probeHithink() throws Exception {
        String key = hithinkKey();
        if (key.isEmpty()) {
            return "未配置 API Key";
        }
        String body = get("https://fuyao.aicubes.cn/api/a-share/prices/snapshot?thscodes=600519.SH", null, key);
        if (body == null) {
            return "无响应";
        }
        JSONObject root = JSON.parseObject(body);
        return root != null && root.getIntValue("code") == 0 ? null
                : "业务错误：" + (root == null ? "解析失败" : root.getString("message"));
    }

    private String probeSohu() throws Exception {
        String body = get("https://stock.sohu.com/upload/ipo/new_stock_calendar.shtml", Charset.forName("GBK"));
        return body != null && body.length() > 500 ? null : "无有效返回";
    }

    private String get(String url, Charset charset) throws Exception {
        return get(url, charset, null);
    }

    private String get(String url, Charset charset, String hithinkKey) throws Exception {
        Request.Builder b = new Request.Builder().url(url)
                .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36");
        if (hithinkKey != null) {
            b.header("X-api-key", hithinkKey);
        } else {
            b.header("Referer", "https://quote.eastmoney.com/");
        }
        try (Response resp = client.newCall(b.build()).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                return null;
            }
            return charset == null ? resp.body().string() : new String(resp.body().bytes(), charset);
        }
    }

    private static String mask(String key) {
        if (key == null || key.isEmpty()) {
            return "";
        }
        if (key.length() <= 10) {
            return "****";
        }
        return key.substring(0, 6) + "****" + key.substring(key.length() - 4);
    }
}
