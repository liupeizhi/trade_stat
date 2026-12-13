package com.doorway.tradememo.quotation;

import cn.hutool.http.HttpRequest;
import cn.hutool.http.HttpResponse;
import lombok.Data;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 实时快照（秒级）。
 *
 * 数据源：腾讯 <pre>https://qt.gtimg.cn/q=sz002298,sh600519</pre>
 * 一次请求可拿多只，字段（~ 分隔）：
 * <pre>
 *   [1] 名称  [2] 代码  [3] 最新价  [4] 昨收  [30] 时间戳 yyyyMMddHHmmss
 * </pre>
 *
 * 用途：给分钟级盈亏曲线补「当前这一刻」的点，让曲线按秒级刷新
 * （东财 trends2 只能给到 1 分钟粒度）。
 */
@Service
@Slf4j
public class RealtimeQuoteService {

    /** 快照缓存：2 秒，避免前端 5 秒轮询时把上游打太狠 */
    private static final long CACHE_TTL_MS = 2_000L;

    /** 单次批量上限（腾讯对单次条数有隐藏限制） */
    private static final int BATCH_SIZE = 50;

    private static final String URL = "https://qt.gtimg.cn/q=";

    @Data
    public static class Snapshot {
        private String code;
        /** 最新价 */
        private double price;
        /** 昨收 */
        private double preClose;
        /** 行情日期 yyyy-MM-dd */
        private String day;
        /** 行情时间 HH:mm:ss */
        private String time;
        /** 快照时间戳（毫秒） */
        private long ts;
    }

    @Autowired
    private com.doorway.tradememo.service.impl.DataSourceService dataSourceService;

    private final Map<String, Cached> cache = new ConcurrentHashMap<>();

    private static class Cached {
        List<String> codes;
        Map<String, Snapshot> data;
        long at;
    }

    /**
     * 批量取快照；取不到的代码不会出现在返回 Map 里。
     */
    public Map<String, Snapshot> fetchAll(List<String> codes) {
        Map<String, Snapshot> result = new LinkedHashMap<>();
        if (CollectionUtils.isEmpty(codes) || !dataSourceService.isEnabled("tencent")) {
            return result;
        }
        for (String code : codes) {
            Cached c = cache.get(code);
            if (c != null && System.currentTimeMillis() - c.at < CACHE_TTL_MS) {
                Snapshot s = c.data.get(code);
                if (s != null) {
                    result.put(code, s);
                }
            }
        }
        List<String> missing = new ArrayList<>();
        for (String code : codes) {
            if (!result.containsKey(code)) {
                missing.add(code);
            }
        }
        if (missing.isEmpty()) {
            return result;
        }

        for (int i = 0; i < missing.size(); i += BATCH_SIZE) {
            List<String> batch = missing.subList(i, Math.min(missing.size(), i + BATCH_SIZE));
            Map<String, Snapshot> fetched = fetchBatch(batch);
            long now = System.currentTimeMillis();
            for (Map.Entry<String, Snapshot> e : fetched.entrySet()) {
                Cached c = new Cached();
                c.codes = batch;
                c.data = fetched;
                c.at = now;
                cache.put(e.getKey(), c);
            }
            result.putAll(fetched);
        }
        return result;
    }

    private Map<String, Snapshot> fetchBatch(List<String> codes) {
        Map<String, Snapshot> result = new LinkedHashMap<>();
        StringBuilder q = new StringBuilder();
        for (String code : codes) {
            if (q.length() > 0) {
                q.append(',');
            }
            q.append(QuotationSupport.marketPrefix(code)).append(code);
        }
        String url = URL + q;
        try (HttpResponse resp = HttpRequest.get(url)
                .header("User-Agent", "Mozilla/5.0")
                .header("Referer", "https://gu.qq.com/")
                .charset("GBK")   // 腾讯返回 GBK，不指定会乱码
                .timeout(6000)
                .execute()) {
            if (resp.getStatus() != 200) {
                log.warn("[实时] 腾讯快照返回 {}", resp.getStatus());
                return result;
            }
            String body = resp.body();
            if (body == null || body.trim().isEmpty()) {
                return result;
            }
            for (String line : body.split(";")) {
                Snapshot s = parse(line);
                if (s != null) {
                    result.put(s.getCode(), s);
                }
            }
        } catch (Exception e) {
            log.warn("[实时] 腾讯快照失败: {}", e.getMessage());
        }
        return result;
    }

    /** 解析 v_sz002298="51~名称~002298~8.54~7.76~..." 一行 */
    private Snapshot parse(String line) {
        int l = line.indexOf('"');
        int r = line.lastIndexOf('"');
        if (l < 0 || r <= l) {
            return null;
        }
        String[] f = line.substring(l + 1, r).split("~");
        if (f.length < 31) {
            return null;
        }
        try {
            Snapshot s = new Snapshot();
            s.setCode(f[2]);
            s.setPrice(Double.parseDouble(f[3]));
            s.setPreClose(Double.parseDouble(f[4]));
            String stamp = f[30];
            if (stamp != null && stamp.length() >= 14) {
                s.setDay(stamp.substring(0, 4) + "-" + stamp.substring(4, 6) + "-" + stamp.substring(6, 8));
                s.setTime(stamp.substring(8, 10) + ":" + stamp.substring(10, 12) + ":" + stamp.substring(12, 14));
            }
            s.setTs(System.currentTimeMillis());
            if (s.getPrice() <= 0) {
                return null;
            }
            return s;
        } catch (Exception e) {
            return null;
        }
    }
}
