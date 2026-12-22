package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.HotStockRank;
import com.doorway.tradememo.mapper.HotStockRankMapper;
import lombok.extern.slf4j.Slf4j;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 人气热股：东方财富 / 同花顺 / 百度股市通 / 财联社 / 腾讯自选股 / 新浪财经 /
 * 淘股吧 / 雪球 / 开盘啦 / 大智慧 / 通达信。
 *
 * - 实时抓取各平台热股榜（最多 100 只），内存缓存 60 秒；
 * - 每次抓取成功写入当天快照 hot_stock_rank；
 * - 平台接口失败时回退到最近一次快照。
 *
 * 各平台公开数据口径不同：东财为股吧人气榜、同花顺为热榜、百度为热股榜；
 * 财联社为涨停/连板/炸板池人气股，腾讯自选股为热门板块领涨股，新浪财经为 A 股成交热度榜。
 */
@Slf4j
@Service
public class HotStockService {

    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    private static final MediaType JSON_TYPE = MediaType.parse("application/json; charset=utf-8");
    private static final ZoneId BJ = ZoneId.of("Asia/Shanghai");
    private static final DateTimeFormatter DT_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private static final long CACHE_TTL_MS = 60_000L;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build();

    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();

    private static final List<Map<String, Object>> PLATFORMS = new ArrayList<>();

    static {
        PLATFORMS.add(platformDef("eastmoney", "东方财富", "东方财富股吧人气榜 Top 100", "人气"));
        PLATFORMS.add(platformDef("ths", "同花顺", "同花顺热榜（今日）Top 100", "热度"));
        PLATFORMS.add(platformDef("baidu", "百度股市通", "百度股市通热股榜 Top 100", "热度"));
        PLATFORMS.add(platformDef("cls", "财联社", "财联社热门概念/行业板块领涨股 Top 100（去重）", "板块涨幅"));
        PLATFORMS.add(platformDef("tencent", "腾讯自选股", "腾讯自选股热门板块领涨股 Top 100（按板块热度排序）", "板块涨幅"));
        PLATFORMS.add(platformDef("sina", "新浪财经", "新浪财经 A 股成交热度榜 Top 100（按成交额排序）", "成交额"));
        PLATFORMS.add(platformDef("tgb", "淘股吧", "淘股吧人气榜（1小时榜）Top 50", "人气值"));
        PLATFORMS.add(platformDef("xueqiu", "雪球", "雪球热股榜（人气榜）", "热度"));
        PLATFORMS.add(platformDef("kpl", "开盘啦", "开盘啦盘中人气榜 Top 50", "人气"));
        PLATFORMS.add(platformDef("dzh", "大智慧", "大智慧热股榜 Top 100", "热度"));
        PLATFORMS.add(platformDef("tdx", "通达信", "通达信热搜榜 Top 100", "热度"));
    }

    private static Map<String, Object> platformDef(String key, String name, String desc, String heatLabel) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("key", key);
        m.put("name", name);
        m.put("description", desc);
        m.put("heatLabel", heatLabel);
        return m;
    }

    private static class CacheEntry {
        final List<Map<String, Object>> items;
        final long at;
        final String day;
        final String updatedTime;

        CacheEntry(List<Map<String, Object>> items, long at, String day, String updatedTime) {
            this.items = items;
            this.at = at;
            this.day = day;
            this.updatedTime = updatedTime;
        }
    }

    @Autowired
    private HotStockRankMapper rankMapper;

    public List<Map<String, Object>> platforms() {
        return PLATFORMS;
    }

    private Map<String, Object> platform(String key) {
        for (Map<String, Object> p : PLATFORMS) {
            if (key.equals(p.get("key"))) {
                return p;
            }
        }
        return null;
    }

    public Map<String, Object> load(String platformKey, boolean refresh) {
        String key = platformKey == null ? "eastmoney" : platformKey.trim();
        Map<String, Object> def = platform(key);
        if (def == null) {
            throw new IllegalArgumentException("未知平台: " + platformKey);
        }
        CacheEntry ce = cache.get(key);
        List<Map<String, Object>> items = null;
        String source;
        String day;
        String updatedTime;
        String error = null;

        if (!refresh && ce != null && System.currentTimeMillis() - ce.at < CACHE_TTL_MS && !ce.items.isEmpty()) {
            items = ce.items;
            source = "cache";
            day = ce.day;
            updatedTime = ce.updatedTime;
        } else {
            List<Map<String, Object>> live = null;
            try {
                live = fetch(key);
            } catch (Exception e) {
                error = e.getMessage();
                log.warn("[人气热股] 抓取失败 platform={} {}", key, e.getMessage());
            }
            if (live != null && !live.isEmpty()) {
                items = live;
                source = "live";
                day = LocalDate.now(BJ).toString();
                updatedTime = LocalDateTime.now(BJ).format(DT_FMT);
                CacheEntry fresh = new CacheEntry(items, System.currentTimeMillis(), day, updatedTime);
                cache.put(key, fresh);
                persist(key, day, items);
            } else {
                // 实时失败：优先读当天/最近一次数据库快照
                items = loadSnapshot(key);
                source = "snapshot";
                if (!items.isEmpty()) {
                    day = lastDay;
                    updatedTime = lastUpdated;
                    if (error == null) {
                        error = "实时接口暂不可用，已展示最近快照";
                    }
                } else if (ce != null && !ce.items.isEmpty()) {
                    items = ce.items;
                    day = ce.day;
                    updatedTime = ce.updatedTime;
                    source = "cache";
                    error = "实时接口暂不可用，已展示缓存";
                } else {
                    day = LocalDate.now(BJ).toString();
                    updatedTime = null;
                    error = "实时接口暂不可用，暂无历史快照";
                }
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("platform", key);
        out.put("name", def.get("name"));
        out.put("description", def.get("description"));
        out.put("heatLabel", def.get("heatLabel"));
        out.put("day", day);
        out.put("updatedTime", updatedTime);
        out.put("source", source);
        out.put("items", items == null ? new ArrayList<>() : items);
        out.put("count", items == null ? 0 : items.size());
        if (error != null) {
            out.put("error", error);
        }
        return out;
    }

    /**
     * 单只股票在全部平台的排名对比。
     * 使用各平台当前列表（命中内存缓存 / 快照兜底），未上榜平台 rank 为 null。
     */
    public Map<String, Object> compare(String code) {
        String c = normalizeCode(code);
        if (c == null) {
            throw new IllegalArgumentException("股票代码无效: " + code);
        }
        // 并发取各平台列表，避免一次对比串行等待多个外部接口
        List<java.util.concurrent.CompletableFuture<Map<String, Object>>> futures = new ArrayList<>();
        for (final Map<String, Object> def : PLATFORMS) {
            final String key = String.valueOf(def.get("key"));
            futures.add(java.util.concurrent.CompletableFuture.supplyAsync(() -> {
                try {
                    return load(key, false);
                } catch (Exception e) {
                    Map<String, Object> empty = new LinkedHashMap<>();
                    empty.put("platform", key);
                    empty.put("items", new ArrayList<>());
                    empty.put("count", 0);
                    empty.put("error", e.getMessage());
                    return empty;
                }
            }));
        }
        String name = null;
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int i = 0; i < futures.size(); i++) {
            Map<String, Object> def = PLATFORMS.get(i);
            Map<String, Object> data;
            try {
                data = futures.get(i).join();
            } catch (Exception e) {
                data = new LinkedHashMap<>();
                data.put("items", new ArrayList<>());
            }
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> items = (List<Map<String, Object>>) data.get("items");
            if (items == null) {
                items = new ArrayList<>();
            }
            Map<String, Object> hit = null;
            for (Map<String, Object> it : items) {
                if (c.equals(it.get("code"))) {
                    hit = it;
                    break;
                }
            }
            String itemName = hit == null ? null : strVal(hit.get("name"));
            if (name == null && itemName != null && !itemName.isEmpty()) {
                name = itemName;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("key", def.get("key"));
            row.put("name", def.get("name"));
            row.put("description", def.get("description"));
            row.put("heatLabel", def.get("heatLabel"));
            row.put("day", data.get("day"));
            row.put("updatedTime", data.get("updatedTime"));
            row.put("source", data.get("source"));
            row.put("total", items.size());
            row.put("listed", hit != null);
            row.put("rank", hit == null ? null : hit.get("rank"));
            row.put("price", hit == null ? null : hit.get("price"));
            row.put("pct", hit == null ? null : hit.get("pct"));
            row.put("heatText", hit == null ? null : hit.get("heatText"));
            row.put("rankChg", hit == null ? null : hit.get("rankChg"));
            row.put("industry", hit == null ? null : hit.get("industry"));
            row.put("concepts", hit == null ? null : hit.get("concepts"));
            row.put("tag", hit == null ? null : hit.get("tag"));
            if (data.get("error") != null) {
                row.put("error", data.get("error"));
            }
            rows.add(row);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("code", c);
        out.put("name", name);
        out.put("platforms", rows);
        return out;
    }

    public Map<String, Object> refreshAll() {
        Map<String, Object> out = new LinkedHashMap<>();
        long start = System.currentTimeMillis();
        for (Map<String, Object> p : PLATFORMS) {
            String key = String.valueOf(p.get("key"));
            try {
                Map<String, Object> r = load(key, true);
                out.put(key, r.get("count"));
            } catch (Exception e) {
                log.warn("[人气热股] 归档失败 platform={} {}", key, e.getMessage());
                out.put(key, 0);
            }
        }
        out.put("durationMs", System.currentTimeMillis() - start);
        return out;
    }

    private String lastDay;
    private String lastUpdated;

    private List<Map<String, Object>> loadSnapshot(String platform) {
        List<Map<String, Object>> out = new ArrayList<>();
        lastDay = null;
        lastUpdated = null;
        try {
            String day = rankMapper.latestDay(platform);
            if (day == null || day.isEmpty()) {
                return out;
            }
            List<HotStockRank> rows = rankMapper.listByDay(platform, day);
            if (CollectionUtils.isEmpty(rows)) {
                return out;
            }
            Date maxTime = null;
            for (HotStockRank r : rows) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("rank", r.getRankNo());
                m.put("code", r.getCode());
                m.put("name", r.getName());
                m.put("price", r.getPrice());
                m.put("pct", r.getPct());
                m.put("heatText", r.getHeatText());
                m.put("rankChg", r.getRankChg());
                m.put("industry", r.getIndustry());
                m.put("concepts", r.getConcepts());
                m.put("tag", r.getTag());
                if (r.getExtra() != null && !r.getExtra().isEmpty()) {
                    m.put("extra", r.getExtra());
                }
                out.add(m);
                if (r.getFetchedTime() != null && (maxTime == null || r.getFetchedTime().after(maxTime))) {
                    maxTime = r.getFetchedTime();
                }
            }
            lastDay = day;
            if (maxTime != null) {
                lastUpdated = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss").format(maxTime);
            }
        } catch (Exception e) {
            log.warn("[人气热股] 读取快照失败 platform={} {}", platform, e.getMessage());
        }
        return out;
    }

    private void persist(String platform, String day, List<Map<String, Object>> items) {
        if (CollectionUtils.isEmpty(items)) {
            return;
        }
        try {
            Date now = new Date();
            List<HotStockRank> rows = new ArrayList<>();
            for (Map<String, Object> m : items) {
                HotStockRank r = new HotStockRank();
                r.setPlatform(platform);
                r.setDay(day);
                r.setRankNo(intVal(m.get("rank")));
                r.setCode(strVal(m.get("code")));
                r.setName(strVal(m.get("name")));
                r.setPrice(dblVal(m.get("price")));
                r.setPct(dblVal(m.get("pct")));
                r.setHeatText(strVal(m.get("heatText")));
                r.setRankChg(m.get("rankChg") == null ? null : intVal(m.get("rankChg")));
                r.setIndustry(strVal(m.get("industry")));
                r.setConcepts(strVal(m.get("concepts")));
                r.setTag(strVal(m.get("tag")));
                r.setExtra(strVal(m.get("extra")));
                r.setFetchedTime(now);
                rows.add(r);
            }
            rankMapper.deleteDay(platform, day);
            for (int i = 0; i < rows.size(); i += 100) {
                rankMapper.saveBatch(rows.subList(i, Math.min(rows.size(), i + 100)));
            }
        } catch (Exception e) {
            log.warn("[人气热股] 保存快照失败 platform={} {}", platform, e.getMessage());
        }
    }

    // ================================================================
    // 各平台抓取
    // ================================================================

    private List<Map<String, Object>> fetch(String platform) {
        switch (platform) {
            case "eastmoney":
                return fetchEastMoney();
            case "ths":
                return fetchThs();
            case "baidu":
                return fetchBaidu();
            case "cls":
                return fetchCls();
            case "tencent":
                return fetchTencent();
            case "sina":
                return fetchSina();
            case "tgb":
                return fetchTgb();
            case "xueqiu":
                return fetchXueqiu();
            case "kpl":
                return fetchKpl();
            case "dzh":
                return fetchDzh();
            case "tdx":
                return fetchTdx();
            default:
                return new ArrayList<>();
        }
    }

    /** 东方财富股吧人气榜 */
    private List<Map<String, Object>> fetchEastMoney() {
        List<Map<String, Object>> out = new ArrayList<>();
        JSONObject body = new JSONObject(true);
        body.put("appId", "appId01");
        body.put("globalId", "786e4c21-70dc-475a-80f1-0b3c8f0d4f4d");
        body.put("marketType", "");
        body.put("pageNo", 1);
        body.put("pageSize", 100);
        Request req = new Request.Builder()
                .url("https://emappdata.eastmoney.com/stockrank/getAllCurrentList")
                .header("User-Agent", UA)
                .header("Referer", "https://guba.eastmoney.com/rank/")
                .post(RequestBody.create(JSON_TYPE, body.toJSONString()))
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONObject root = JSON.parseObject(text);
        JSONArray data = root == null ? null : root.getJSONArray("data");
        if (data == null) {
            return out;
        }
        int rank = 1;
        for (int i = 0; i < data.size() && out.size() < 100; i++) {
            JSONObject o = data.getJSONObject(i);
            if (o == null) {
                continue;
            }
            String sc = o.getString("sc");
            String code = normalizeCode(sc);
            if (code == null) {
                continue;
            }
            Integer rk = o.getInteger("rk");
            Map<String, Object> m = item(rk == null ? rank : rk, code, null, null, null, null,
                    o.getInteger("hisRc"), null, null, null, null);
            out.add(m);
            rank++;
        }
        enrichQuotes(out);
        return out;
    }

    /** 同花顺热榜（今日） */
    private List<Map<String, Object>> fetchThs() {
        List<Map<String, Object>> out = new ArrayList<>();
        Request req = new Request.Builder()
                .url("https://dq.10jqka.com.cn/fuyao/hot_list_data/out/hot_list/v1/stock?stock_type=a&type=day&list_type=normal")
                .header("User-Agent", UA)
                .header("Referer", "https://eq.10jqka.com.cn/")
                .get()
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONObject root = JSON.parseObject(text);
        JSONObject data = root == null ? null : root.getJSONObject("data");
        JSONArray list = data == null ? null : data.getJSONArray("stock_list");
        if (list == null) {
            return out;
        }
        int idx = 1;
        for (int i = 0; i < list.size() && out.size() < 100; i++) {
            JSONObject o = list.getJSONObject(i);
            if (o == null) {
                continue;
            }
            String code = normalizeCode(o.getString("code"));
            if (code == null) {
                continue;
            }
            JSONObject tag = o.getJSONObject("tag");
            String concepts = null;
            String popTag = null;
            if (tag != null) {
                JSONArray ct = tag.getJSONArray("concept_tag");
                if (ct != null && !ct.isEmpty()) {
                    List<String> parts = new ArrayList<>();
                    for (int j = 0; j < ct.size(); j++) {
                        parts.add(ct.getString(j));
                    }
                    concepts = String.join(" / ", parts);
                }
                popTag = tag.getString("popularity_tag");
            }
            Integer order = o.getInteger("order");
            Map<String, Object> m = item(order == null ? idx : order, code, o.getString("name"), null,
                    o.get("rise_and_fall") == null ? null : dblVal(o.get("rise_and_fall")),
                    formatNumber(o.get("rate")), o.getInteger("hot_rank_chg"), null, concepts, popTag, null);
            out.add(m);
            idx++;
        }
        enrichQuotes(out);
        return out;
    }

    /** 百度股市通热股榜 */
    private List<Map<String, Object>> fetchBaidu() {
        List<Map<String, Object>> out = new ArrayList<>();
        Request req = new Request.Builder()
                .url("https://finance.pae.baidu.com/vapi/v1/hotrank?tn=wisexmlnew&dsp=iphone&product=stock&market=ab&pn=0&rn=100")
                .header("User-Agent", UA)
                .header("Referer", "https://gushitong.baidu.com/")
                .get()
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONObject root = JSON.parseObject(text);
        JSONObject result = root == null ? null : root.getJSONObject("Result");
        JSONArray body = result == null ? null : result.getJSONArray("body");
        if (body == null) {
            return out;
        }
        int idx = 1;
        int positiveHeat = 0;
        for (int i = 0; i < body.size() && out.size() < 100; i++) {
            JSONArray a = body.getJSONArray(i);
            if (a == null || a.size() < 5) {
                continue;
            }
            String full = a.getString(4);
            String code = normalizeCode(full);
            if (code == null) {
                continue; // 跳过美股等非 A 股代码
            }
            Double pct = parsePercent(a.getString(1));
            Double heat = dblVal(a.get(2));
            if (heat != null && heat > 0) {
                positiveHeat++;
            }
            String heatText = formatNumber(a.get(2));
            String industry = a.getString(3);
            String name = a.getString(0);
            Map<String, Object> m = item(idx, code, name, null, pct, heatText, null, industry, null, null, null);
            out.add(m);
            idx++;
        }
        // 盘前/接口重置时会返回按代码倒序、热度全 0 的占位列表，视为无效，触发快照兜底
        if (out.isEmpty() || positiveHeat == 0) {
            return new ArrayList<>();
        }
        enrichQuotes(out);
        return out;
    }

    /** 财联社热门概念/行业板块领涨股（按板块涨幅排序，去重取前 100） */
    private List<Map<String, Object>> fetchCls() {
        List<Map<String, Object>> out = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        String[][] specs = {{"concept", "4"}, {"industry", "2"}};
        for (String[] spec : specs) {
            JSONObject root = clsGet("/web_quote/plate/plate_list",
                    mapOf("type", spec[0], "way", "change", "rever", "1", "page", spec[1]));
            JSONObject data = root == null ? null : root.getJSONObject("data");
            JSONArray plates = data == null ? null : data.getJSONArray("plate_data");
            if (plates == null) {
                continue;
            }
            for (int i = 0; i < plates.size() && out.size() < 100; i++) {
                JSONObject p = plates.getJSONObject(i);
                if (p == null) {
                    continue;
                }
                JSONObject fs = p.getJSONObject("first_stock");
                if (fs == null) {
                    continue;
                }
                String code = normalizeCode(fs.getString("secu_code"));
                if (code == null || !seen.add(code)) {
                    continue;
                }
                String plateName = p.getString("secu_name");
                Double plateChange = dblVal(p.get("change"));
                Double pct = dblVal(fs.get("change"));
                if (pct != null && Math.abs(pct) <= 2) {
                    pct = pct * 100;
                }
                Map<String, Object> m = item(out.size() + 1, code, fs.getString("secu_name"),
                        dblVal(fs.get("last_px")), pct,
                        plateChange == null ? null : String.format("%+.2f%%", plateChange * 100),
                        null, plateName, plateName, "热门板块领涨", null);
                out.add(m);
            }
        }
        enrichQuotes(out);
        return out;
    }

    /** 腾讯自选股热门板块领涨股（按板块涨幅排序，去重取前 100） */
    private List<Map<String, Object>> fetchTencent() {
        List<Map<String, Object>> out = new ArrayList<>();
        Request req = new Request.Builder()
                .url("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/mktHs/rank?l=200&p=1&t=01/averatio")
                .header("User-Agent", UA)
                .header("Referer", "https://stockapp.finance.qq.com/")
                .get()
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONObject root = JSON.parseObject(text);
        JSONArray data = root == null ? null : root.getJSONArray("data");
        if (data == null) {
            return out;
        }
        Set<String> seen = new LinkedHashSet<>();
        int rank = 1;
        for (int i = 0; i < data.size() && out.size() < 100; i++) {
            JSONObject o = data.getJSONObject(i);
            if (o == null) {
                continue;
            }
            String code = normalizeCode(o.getString("nzg_code"));
            if (code == null || !seen.add(code)) {
                continue;
            }
            String boardName = o.getString("bd_name");
            Double boardPct = dblVal(o.get("bd_zdf"));
            Map<String, Object> m = item(rank++, code, o.getString("nzg_name"),
                    dblVal(o.get("nzg_zxj")), dblVal(o.get("nzg_zdf")),
                    boardPct == null ? null : String.format("%+.2f%%", boardPct),
                    null, boardName, boardName, "领涨板块", null);
            out.add(m);
        }
        return out;
    }

    /** 新浪财经 A 股成交热度榜（按成交额） */
    private List<Map<String, Object>> fetchSina() {
        List<Map<String, Object>> out = new ArrayList<>();
        Request req = new Request.Builder()
                .url("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData"
                        + "?page=1&num=100&sort=amount&asc=0&node=hs_a")
                .header("User-Agent", UA)
                .header("Referer", "https://finance.sina.com.cn/")
                .get()
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONArray data = JSON.parseArray(text);
        if (data == null) {
            return out;
        }
        int rank = 1;
        for (int i = 0; i < data.size() && out.size() < 100; i++) {
            JSONObject o = data.getJSONObject(i);
            if (o == null) {
                continue;
            }
            String code = normalizeCode(o.getString("code"));
            if (code == null) {
                continue;
            }
            Double amount = dblVal(o.get("amount"));
            Double turnover = dblVal(o.get("turnoverratio"));
            String tag = turnover == null ? null : String.format("换手 %.2f%%", turnover);
            Map<String, Object> m = item(rank++, code, o.getString("name"), dblVal(o.get("trade")),
                    dblVal(o.get("changepercent")),
                    amount == null ? null : String.format("%.2f 亿", amount / 1e8),
                    null, null, null, tag, null);
            out.add(m);
        }
        return out;
    }

    private JSONObject clsGet(String path, Map<String, String> extra) {
        try {
            Map<String, String> params = new TreeMap<>();
            params.putAll(extra);
            params.put("app", "CailianpressWeb");
            params.put("os", "web");
            params.put("sv", "8.7.9");
            StringBuilder qs = new StringBuilder();
            for (Map.Entry<String, String> e : params.entrySet()) {
                if (qs.length() > 0) {
                    qs.append('&');
                }
                qs.append(e.getKey()).append('=').append(e.getValue());
            }
            String sign = md5(sha1(qs.toString()));
            String url = "https://x-quote.cls.cn" + path + "?" + qs + "&sign=" + sign;
            Request req = new Request.Builder()
                    .url(url)
                    .header("User-Agent", UA)
                    .header("Referer", "https://www.cls.cn/")
                    .get()
                    .build();
            String text = execute(req);
            return text == null ? null : JSON.parseObject(text);
        } catch (Exception e) {
            log.debug("[人气热股] 财联社请求失败 {}", e.getMessage());
            return null;
        }
    }

    private static String sha1(String s) {
        return digest("SHA-1", s);
    }

    private static String md5(String s) {
        return digest("MD5", s);
    }

    private static String digest(String alg, String s) {
        try {
            MessageDigest md = MessageDigest.getInstance(alg);
            byte[] bytes = md.digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : bytes) {
                sb.append(String.format("%02x", b & 0xff));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** 淘股吧人气榜（1小时榜） */
    private List<Map<String, Object>> fetchTgb() {
        List<Map<String, Object>> out = new ArrayList<>();
        Request req = new Request.Builder()
                .url("https://www.tgb.cn/new/nrnt/getNoticeStock?type=H")
                .header("User-Agent", UA)
                .header("Referer", "https://www.tgb.cn/new/nrnt/toPopularityBoard")
                .header("X-Requested-With", "XMLHttpRequest")
                .get()
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONObject root = JSON.parseObject(text);
        JSONArray dto = root == null ? null : root.getJSONArray("dto");
        if (dto == null) {
            return out;
        }
        int idx = 1;
        for (int i = 0; i < dto.size() && out.size() < 50; i++) {
            JSONObject o = dto.getJSONObject(i);
            if (o == null) {
                continue;
            }
            String code = normalizeCode(o.getString("fullCode"));
            if (code == null) {
                continue;
            }
            Integer rank = o.getInteger("ranking");
            StringBuilder concepts = new StringBuilder();
            JSONArray gn = o.getJSONArray("gnList");
            if (gn != null) {
                for (int j = 0; j < gn.size(); j++) {
                    JSONObject g = gn.getJSONObject(j);
                    if (g == null || g.getString("gnName") == null) {
                        continue;
                    }
                    if (concepts.length() > 0) {
                        concepts.append(" / ");
                    }
                    concepts.append(g.getString("gnName").trim());
                }
            }
            String tag = o.getString("linkingBoard");
            String reason = o.getString("reason");
            if (reason != null) {
                reason = reason.replaceAll("\\s+", " ").trim();
                if (reason.length() > 60) {
                    reason = reason.substring(0, 60) + "…";
                }
                if (!reason.isEmpty()) {
                    tag = tag == null || tag.isEmpty() ? reason : tag + " · " + reason;
                }
            }
            Map<String, Object> m = item(rank == null ? idx : rank, code, o.getString("stockName"),
                    null, null, formatNumber(o.get("popularValue")), null, null,
                    concepts.length() == 0 ? null : concepts.toString(), tag, null);
            out.add(m);
            idx++;
        }
        enrichQuotes(out);
        return out;
    }

    /** 雪球热股榜（通过公开匿名代理获取，雪球原接口需要登录 Cookie） */
    private List<Map<String, Object>> fetchXueqiu() {
        List<Map<String, Object>> out = new ArrayList<>();
        Request req = new Request.Builder()
                .url("http://wzslinker.top/companys/api-proxy.php?type=xueqiu&size=100&_type=10&_=1")
                .header("User-Agent", UA)
                .get()
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONObject root = JSON.parseObject(text);
        JSONObject data = root == null ? null : root.getJSONObject("data");
        JSONArray items = data == null ? null : data.getJSONArray("items");
        if (items == null) {
            return out;
        }
        int rank = 1;
        for (int i = 0; i < items.size() && out.size() < 100; i++) {
            JSONObject o = items.getJSONObject(i);
            if (o == null) {
                continue;
            }
            String code = normalizeCode(o.getString("code") != null ? o.getString("code") : o.getString("symbol"));
            if (code == null) {
                continue;
            }
            Double value = dblVal(o.get("value"));
            Double rawPct = dblVal(o.get("percent"));
            Double rawPrice = dblVal(o.get("current"));
            Map<String, Object> m = item(rank++, code, o.getString("name"),
                    rawPrice == null || rawPrice <= 0 ? null : rawPrice,
                    rawPct == null || rawPct == 0 ? null : rawPct,
                    value == null || value <= 0 ? null : formatNumber(value),
                    o.getInteger("rank_change"), null, null, null, null);
            out.add(m);
        }
        enrichQuotes(out);
        return out;
    }

    /** 开盘啦盘中人气榜 */
    private List<Map<String, Object>> fetchKpl() {
        List<Map<String, Object>> out = new ArrayList<>();
        Request req = new Request.Builder()
                .url("https://apphq.longhuvip.com/w1/api/index.php?Order=1&a=GetHotPHB&st=50&apiv=w29&Type=1&c=StockBidYiDong&PhoneOSNew=1&DeviceID=20ad85ca-becb-3bed-b3d4-30032a0f5923")
                .header("User-Agent", "Dalvik/2.1.0 (Linux; U; Android 14; V2178A Build/UP1A.231005.007)")
                .header("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
                .get()
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONObject root = JSON.parseObject(text);
        JSONArray list = root == null ? null : root.getJSONArray("List");
        if (list == null) {
            return out;
        }
        for (int i = 0; i < list.size() && out.size() < 50; i++) {
            JSONArray row = list.getJSONArray(i);
            if (row == null || row.size() < 3) {
                continue;
            }
            String code = normalizeCode(row.getString(0));
            if (code == null) {
                continue;
            }
            Integer rank = row.size() >= 5 ? row.getInteger(4) : null;
            Map<String, Object> m = item(rank == null || rank <= 0 ? out.size() + 1 : rank,
                    code, row.getString(1), null, dblVal(row.get(2)), null, null, null, null, null, null);
            out.add(m);
        }
        enrichQuotes(out);
        return out;
    }

    /** 大智慧热股榜（imsearch 热搜榜按小时） */
    private List<Map<String, Object>> fetchDzh() {
        List<Map<String, Object>> out = new ArrayList<>();
        Request req = new Request.Builder()
                .url("https://imsearch.dzh.com.cn/stock/top?size=100&type=0&time=h")
                .header("User-Agent", UA)
                .header("Referer", "https://www.dzh.com.cn/")
                .get()
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONObject root = JSON.parseObject(text);
        JSONArray result = root == null ? null : root.getJSONArray("result");
        if (result == null) {
            return out;
        }
        int rank = 1;
        for (int i = 0; i < result.size() && out.size() < 100; i++) {
            JSONObject o = result.getJSONObject(i);
            if (o == null || o.isEmpty()) {
                continue;
            }
            String full = o.keySet().iterator().next();
            String code = normalizeCode(full);
            if (code == null) {
                continue;
            }
            Double heat = dblVal(o.get(full));
            Map<String, Object> m = item(rank++, code, null, null, null, formatNumber(heat),
                    null, null, null, null, null);
            out.add(m);
        }
        enrichQuotes(out);
        return out;
    }

    /** 通达信热搜榜（公开代理返回的表格数据：表头 + 数据行） */
    private List<Map<String, Object>> fetchTdx() {
        List<Map<String, Object>> out = new ArrayList<>();
        Request req = new Request.Builder()
                .url("http://wzslinker.top/companys/api-proxy.php?type=tdx")
                .header("User-Agent", UA)
                .get()
                .build();
        String text = execute(req);
        if (text == null) {
            return out;
        }
        JSONArray root = JSON.parseArray(text);
        if (root == null) {
            return out;
        }
        Map<String, Integer> col = null;
        for (int i = 0; i < root.size() && out.size() < 100; i++) {
            JSONArray row = root.getJSONArray(i);
            if (row == null || row.isEmpty()) {
                continue;
            }
            if (col == null) {
                Map<String, Integer> maybe = new LinkedHashMap<>();
                for (int j = 0; j < row.size(); j++) {
                    String h = row.getString(j);
                    if (h != null && !h.isEmpty()) {
                        maybe.put(h, j);
                    }
                }
                if (maybe.containsKey("sec_code")) {
                    col = maybe;
                }
                continue;
            }
            String code = normalizeCode(getCell(row, col.get("sec_code")));
            if (code == null) {
                continue;
            }
            String name = getCell(row, col.get("stock_name"));
            Double pct = dblVal(getCell(row, col.get("chg")));
            Double price = dblVal(getCell(row, col.get("now_price")));
            Double heat = dblVal(getCell(row, col.get("totalCount")));
            Integer rank = null;
            Double rk = dblVal(getCell(row, col.get("ranking")));
            if (rk != null && rk > 0) {
                rank = rk.intValue();
            }
            StringBuilder concepts = new StringBuilder();
            String gnbk = getCell(row, col.get("gnbk"));
            if (gnbk != null && gnbk.startsWith("[")) {
                try {
                    JSONArray arr = JSON.parseArray(gnbk);
                    if (arr != null) {
                        for (int j = 0; j < arr.size() && j < 3; j++) {
                            JSONObject g = arr.getJSONObject(j);
                            if (g != null && g.getString("name") != null) {
                                if (concepts.length() > 0) {
                                    concepts.append(" / ");
                                }
                                concepts.append(g.getString("name"));
                            }
                        }
                    }
                } catch (Exception ignore) {
                }
            }
            String reason = getCell(row, col.get("reason"));
            if (reason != null) {
                reason = reason.replaceAll("\\s+", " ").trim();
                if (reason.length() > 60) {
                    reason = reason.substring(0, 60) + "…";
                }
            }
            String board = getCell(row, col.get("riseDay"));
            String tag = board != null && !board.isEmpty() ? board : reason;
            if (board != null && !board.isEmpty() && reason != null && !reason.isEmpty()) {
                tag = board + " · " + reason;
            }
            Map<String, Object> m = item(rank == null ? out.size() + 1 : rank, code, name,
                    price, pct, heat == null ? null : formatNumber(heat), null, null,
                    concepts.length() == 0 ? null : concepts.toString(), tag, null);
            out.add(m);
        }
        enrichQuotes(out);
        return out;
    }

    private static String getCell(JSONArray row, Integer index) {
        if (row == null || index == null || index < 0 || index >= row.size()) {
            return null;
        }
        String s = row.getString(index);
        return s == null ? null : s.trim();
    }

    // ================================================================
    // 行情补齐 / 工具
    // ================================================================

    private void enrichQuotes(List<Map<String, Object>> items) {
        if (CollectionUtils.isEmpty(items)) {
            return;
        }
        List<String> codes = new ArrayList<>();
        for (Map<String, Object> m : items) {
            String code = strVal(m.get("code"));
            if (code != null && !codes.contains(code)) {
                codes.add(code);
            }
        }
        Map<String, Map<String, Object>> quotes = fetchTencentQuotes(codes);
        for (Map<String, Object> m : items) {
            String code = strVal(m.get("code"));
            Map<String, Object> q = code == null ? null : quotes.get(code);
            if (q == null) {
                continue;
            }
            if (strVal(m.get("name")) == null || String.valueOf(m.get("name")).isEmpty()) {
                m.put("name", q.get("name"));
            }
            if (m.get("price") == null) {
                m.put("price", q.get("price"));
            }
            if (m.get("pct") == null) {
                m.put("pct", q.get("pct"));
            }
        }
    }

    private Map<String, Map<String, Object>> fetchTencentQuotes(List<String> codes) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        int from = 0;
        while (from < codes.size()) {
            int to = Math.min(from + 50, codes.size());
            StringBuilder q = new StringBuilder();
            for (int i = from; i < to; i++) {
                if (q.length() > 0) {
                    q.append(',');
                }
                String c = codes.get(i);
                q.append(marketPrefix(c)).append(c);
            }
            Request req = new Request.Builder()
                    .url("https://qt.gtimg.cn/q=" + q)
                    .header("User-Agent", UA)
                    .header("Referer", "https://gu.qq.com/")
                    .get()
                    .build();
            try (Response resp = client.newCall(req).execute()) {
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
                        String code = f[2];
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("name", f[1].replaceAll("\\s+", ""));
                        m.put("price", num(f[3]));
                        m.put("pct", num(f[32]));
                        out.put(code, m);
                    }
                }
            } catch (Exception e) {
                log.debug("[人气热股] 腾讯行情失败 {}", e.getMessage());
            }
            from = to;
        }
        return out;
    }

    private String execute(Request req) {
        try (Response resp = client.newCall(req).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                log.debug("[人气热股] HTTP {} {}", resp.code(), req.url());
                return null;
            }
            return resp.body().string();
        } catch (Exception e) {
            log.debug("[人气热股] 请求失败 {} {}", req.url(), e.getMessage());
            return null;
        }
    }

    private static Map<String, Object> item(int rank, String code, String name, Double price, Double pct,
                                            String heatText, Integer rankChg, String industry,
                                            String concepts, String tag, String extra) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("rank", rank);
        m.put("code", code);
        m.put("name", name);
        m.put("price", price == null ? null : round2(price));
        m.put("pct", pct == null ? null : round2(pct));
        m.put("heatText", heatText);
        m.put("rankChg", rankChg);
        m.put("industry", industry);
        m.put("concepts", concepts);
        m.put("tag", tag);
        m.put("extra", extra);
        return m;
    }

    private static Map<String, String> mapOf(String... kv) {
        Map<String, String> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            m.put(kv[i], kv[i + 1]);
        }
        return m;
    }

    private static String normalizeCode(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim().toUpperCase();
        // 百度/美股带后缀，如 002384.SZ / 600183.SS / NVDA.O
        if (s.contains(".")) {
            int dot = s.indexOf('.');
            String suffix = s.substring(dot + 1);
            if (!("SZ".equals(suffix) || "SS".equals(suffix) || "SH".equals(suffix) || "BJ".equals(suffix))) {
                return null;
            }
            s = s.substring(0, dot);
        }
        if (s.startsWith("SH") || s.startsWith("SZ") || s.startsWith("BJ")) {
            s = s.substring(2);
        }
        s = s.replaceAll("[^0-9]", "");
        if (s.length() != 6) {
            return null;
        }
        return s;
    }

    private static String marketPrefix(String code) {
        if (code == null) {
            return "sh";
        }
        if (code.startsWith("6")) {
            return "sh";
        }
        if (code.startsWith("8") || code.startsWith("4") || code.startsWith("92")) {
            return "bj";
        }
        return "sz";
    }

    private static String formatNumber(Object v) {
        Double d = dblVal(v);
        if (d == null) {
            String s = v == null ? null : String.valueOf(v).trim();
            return s == null || s.isEmpty() ? null : s;
        }
        double dv = d.doubleValue();
        double abs = Math.abs(dv);
        if (abs >= 1e8) {
            return String.format("%.2f亿", dv / 1e8);
        }
        if (abs >= 1e4) {
            return String.format("%.1f万", dv / 1e4);
        }
        if (abs == Math.rint(abs)) {
            return String.valueOf((long) dv);
        }
        return String.format("%.2f", d);
    }

    private static Double parsePercent(String s) {
        if (s == null) {
            return null;
        }
        String t = s.replace("%", "").replace("+", "").trim();
        try {
            return Double.parseDouble(t);
        } catch (Exception e) {
            return null;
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

    private static Double dblVal(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return Double.isFinite(d) ? d : null;
        }
        return num(String.valueOf(v));
    }

    private static Integer intVal(Object v) {
        if (v == null) {
            return 0;
        }
        if (v instanceof Number) {
            return ((Number) v).intValue();
        }
        Double d = dblVal(v);
        return d == null ? 0 : d.intValue();
    }

    private static String strVal(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }
}
