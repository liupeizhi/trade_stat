package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.mapper.StockInfoMapper;
import com.doorway.tradememo.quotation.QuotationChainService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 缠论解股：封装 chanlun-engine-skill（chan.py 确定性引擎）。
 *
 * 数据由 TradeStat 本地行情链提供（日K前复权，3 年区间），
 * 通过 stdin 把日K JSON 喂给 chanlun/chan_engine.py，返回 chanlun_structure_v1 契约。
 */
@Slf4j
@Service
public class ChanlunService {

    private static final long CACHE_TTL_MS = 5 * 60_000L;
    private static final int MAX_BARS_FOR_CHART = 320;

    private static class CacheEntry {
        final Map<String, Object> data;
        final long at = System.currentTimeMillis();

        CacheEntry(Map<String, Object> data) {
            this.data = data;
        }
    }

    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();

    @Autowired
    private QuotationChainService quotationChainService;

    @Autowired
    private StockInfoMapper stockInfoMapper;

    @Value("${chanlun.script:}")
    private String configuredScript;

    @Value("${chanlun.python:python3}")
    private String pythonBin;

    public Map<String, Object> analyze(String rawCode) {
        String code = normalizeCode(rawCode);
        if (code == null) {
            throw new IllegalArgumentException("请输入 6 位股票代码");
        }
        CacheEntry cached = cache.get(code);
        if (cached != null && System.currentTimeMillis() - cached.at < CACHE_TTL_MS) {
            return cached.data;
        }

        String name = resolveName(code);
        String symbol = code + suffix(code);
        List<Map<String, Object>> rows = fetchBars(code);
        if (rows.size() < 120) {
            throw new IllegalArgumentException("日K数据不足 120 根（当前 " + rows.size() + " 根），无法进行缠论结构计算");
        }
        Map<String, Object> engine = runEngine(symbol, rows);
        if (engine == null) {
            throw new IllegalStateException("缠论引擎未返回结果");
        }
        Object err = engine.get("error");
        if (err != null) {
            throw new IllegalArgumentException(String.valueOf(err));
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("code", code);
        out.put("name", name);
        out.put("symbol", symbol);
        Map<String, Object> meta = engine.get("meta") instanceof Map ? (Map<String, Object>) engine.get("meta") : null;
        out.put("asof", meta == null ? null : meta.get("asof"));
        List<Map<String, Object>> chartBars = rows.size() > MAX_BARS_FOR_CHART
                ? rows.subList(rows.size() - MAX_BARS_FOR_CHART, rows.size()) : rows;
        out.put("bars", chartBars);
        out.put("result", engine);
        out.put("totalBars", rows.size());

        cache.put(code, new CacheEntry(out));
        return out;
    }

    private List<Map<String, Object>> fetchBars(String code) {
        String end = LocalDate.now().toString();
        String start = LocalDate.now().minusDays(1200).toString();
        List<StockQuotation> bars = null;
        try {
            bars = quotationChainService.getKline(code, start, end, 1);
        } catch (Exception e) {
            log.warn("[缠论] 前复权日K获取失败 code={} {}", code, e.getMessage());
        }
        if (CollectionUtils.isEmpty(bars) || bars.size() < 120) {
            try {
                List<StockQuotation> fallback = quotationChainService.getKline(code, start, end, 0);
                if (!CollectionUtils.isEmpty(fallback) && fallback.size() > (bars == null ? 0 : bars.size())) {
                    bars = fallback;
                }
            } catch (Exception e) {
                log.warn("[缠论] 不复权日K兜底失败 code={} {}", code, e.getMessage());
            }
        }
        TreeMap<String, Map<String, Object>> byDay = new TreeMap<>();
        if (bars != null) {
            for (StockQuotation q : bars) {
                if (q == null || q.getDay() == null || q.getDay().length() < 10) {
                    continue;
                }
                double close = q.getClose() == null ? 0 : q.getClose().doubleValue();
                double open = q.getOpen() == null || q.getOpen().doubleValue() <= 0 ? close : q.getOpen().doubleValue();
                double high = q.getHigh() == null || q.getHigh().doubleValue() <= 0 ? close : q.getHigh().doubleValue();
                double low = q.getLow() == null || q.getLow().doubleValue() <= 0 ? close : q.getLow().doubleValue();
                if (close <= 0 || open <= 0 || high <= 0 || low <= 0) {
                    continue;
                }
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("date", q.getDay().substring(0, 10));
                row.put("open", round3(open));
                row.put("high", round3(high));
                row.put("low", round3(low));
                row.put("close", round3(close));
                if (q.getTurnover() != null && q.getTurnover().doubleValue() > 0) {
                    row.put("volume", q.getTurnover().doubleValue());
                }
                if (q.getTurnoverValue() != null && q.getTurnoverValue().doubleValue() > 0) {
                    row.put("amount", q.getTurnoverValue().doubleValue());
                }
                byDay.put(row.get("date").toString(), row);
            }
        }
        return new ArrayList<>(byDay.values());
    }

    private Map<String, Object> runEngine(String symbol, List<Map<String, Object>> rows) {
        String script = resolveScript();
        String input = JSON.toJSONString(rows);
        Process process = null;
        try {
            ProcessBuilder pb = new ProcessBuilder(pythonBin, script, "--stdin-json", "--symbol", symbol);
            pb.directory(new File(script).getParentFile());
            process = pb.start();
            final Process p = process;
            CompletableFuture<String> outFuture = CompletableFuture.supplyAsync(() -> readStream(p.getInputStream()));
            CompletableFuture<String> errFuture = CompletableFuture.supplyAsync(() -> readStream(p.getErrorStream()));
            try (OutputStream os = process.getOutputStream()) {
                os.write(input.getBytes(StandardCharsets.UTF_8));
                os.flush();
            }
            boolean finished = process.waitFor(30, TimeUnit.SECONDS);
            if (!finished) {
                process.destroyForcibly();
                throw new IllegalStateException("缠论引擎计算超时");
            }
            String stdout = outFuture.get(5, TimeUnit.SECONDS);
            String stderr = errFuture.get(5, TimeUnit.SECONDS);
            if (process.exitValue() != 0) {
                JSONObject errJson = null;
                try {
                    errJson = JSON.parseObject(stdout);
                } catch (Exception ignore) {
                }
                if (errJson != null && errJson.get("error") != null) {
                    throw new IllegalArgumentException(String.valueOf(errJson.get("error")));
                }
                log.warn("[缠论] 引擎退出码={} stderr={} stdout={}", process.exitValue(),
                        trim(stderr, 300), trim(stdout, 300));
                throw new IllegalStateException("缠论引擎计算失败：" + trim(stderr.isEmpty() ? stdout : stderr, 200));
            }
            return JSON.parseObject(stdout);
        } catch (IllegalArgumentException | IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("缠论引擎调用失败：" + e.getMessage());
        } finally {
            if (process != null && process.isAlive()) {
                process.destroyForcibly();
            }
        }
    }

    private String resolveScript() {
        List<String> candidates = new ArrayList<>();
        if (configuredScript != null && !configuredScript.trim().isEmpty()) {
            candidates.add(configuredScript.trim());
        }
        String env = System.getenv("CHANLUN_SCRIPT");
        if (env != null && !env.trim().isEmpty()) {
            candidates.add(env.trim());
        }
        String cwd = System.getProperty("user.dir");
        candidates.add(cwd + "/chanlun/chan_engine.py");
        candidates.add(cwd + "/trade_stat_api/chanlun/chan_engine.py");
        candidates.add(cwd + "/../trade_stat_api/chanlun/chan_engine.py");
        for (String c : candidates) {
            File f = new File(c);
            if (f.isFile()) {
                return f.getAbsolutePath();
            }
        }
        throw new IllegalStateException("找不到缠论引擎脚本 chanlun/chan_engine.py");
    }

    private static String readStream(InputStream in) {
        try (InputStream is = in; ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) > 0) {
                bos.write(buf, 0, n);
            }
            return bos.toString(StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return "";
        }
    }

    private String resolveName(String code) {
        try {
            StockInfo info = stockInfoMapper.getByCode(code);
            if (info != null && info.getName() != null) {
                return info.getName().replaceAll("\\s+", "");
            }
        } catch (Exception ignore) {
        }
        return code;
    }

    private static String normalizeCode(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim().toUpperCase();
        if (s.startsWith("SH") || s.startsWith("SZ") || s.startsWith("BJ")) {
            s = s.substring(2);
        }
        if (s.contains(".")) {
            s = s.substring(0, s.indexOf('.'));
        }
        s = s.replaceAll("[^0-9]", "");
        return s.length() == 6 ? s : null;
    }

    private static String suffix(String code) {
        if (code.startsWith("6")) {
            return ".SH";
        }
        if (code.startsWith("0") || code.startsWith("3")) {
            return ".SZ";
        }
        return ".BJ";
    }

    private static double round3(double v) {
        return Math.round(v * 1000.0) / 1000.0;
    }

    private static String trim(String s, int max) {
        if (s == null) {
            return "";
        }
        String t = s.replaceAll("\\s+", " ").trim();
        return t.length() > max ? t.substring(0, max) + "…" : t;
    }
}
