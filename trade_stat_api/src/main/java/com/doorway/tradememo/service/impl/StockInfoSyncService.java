package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.cache.LocalCache;
import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.mapper.StockInfoMapper;
import com.doorway.tradememo.utils.EastMoneyHttpUtil;
import com.doorway.tradememo.utils.PinyinUtil;
import com.doorway.tradememo.vo.StockSyncResultVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 股票基础信息同步。
 *
 * 解决的问题：
 *   1. 新上市股票 → 快照里有、库里没有 → INSERT
 *   2. ST 戴帽 / 摘帽（名称变化）→ 库里名称过期 → UPDATE name + spelling
 *   3. 退市 → 快照里消失 → 标记 status=0（保留记录，历史交易仍能显示当时的名称）
 *
 * 做法：从东方财富拿**全量快照**（分页，约 50 次请求覆盖 5000+ 只），
 * 与库里比对后做增量更新。相比旧的 sync()（遍历 000000~999999，一百万次请求）快几个数量级。
 */
@Service
@Slf4j
public class StockInfoSyncService {

    /** 东财行情镜像（轮换使用，降低被限流概率） */
    private static final String[] HOSTS = {
            "push2.eastmoney.com",
            "7.push2.eastmoney.com",
            "82.push2.eastmoney.com"
    };

    /** 「行情中心-沪深京A股」：沪主板 / 科创 / 深主板 / 创业板 / 北交所 */
    private static final String CLIST_PATH =
            "/api/qt/clist/get?pn={pn}&pz={pz}&po=1&np=1&fltt=2&invt=2"
                    + "&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048"
                    + "&fields=f12,f13,f14";

    /** 分页之间的间隔，避免触发限流 */
    private static final long PAGE_DELAY_MS = 250;

    /** 每页条数（东财上限 100） */
    private static final int PAGE_SIZE = 100;
    /** 安全上限，防止接口异常导致死循环 */
    private static final int MAX_PAGES = 200;

    @Autowired
    private StockInfoMapper stockInfoMapper;

    @Autowired
    private HithinkClient hithinkClient;

    @Autowired
    private QuoteBatchService quoteBatchService;

    /** 同花顺兜底快照的最少条数，低于该值视为不完整，放弃同步避免误标退市 */
    private static final int HITHINK_MIN_SNAPSHOT = 3000;

    /**
     * 全量同步 A 股基础信息。
     *
     * @return 同步结果（新增/更名/退市数量）
     */
    public StockSyncResultVO syncAll() {
        return syncAll(false);
    }

    /**
     * @param dryRun true 时只比对不落库（用于上线前预览会改哪些）
     */
    public StockSyncResultVO syncAll(boolean dryRun) {
        long start = System.currentTimeMillis();
        StockSyncResultVO result = new StockSyncResultVO();

        // ===== 1. 拉取远程快照 =====
        Map<String, RemoteStock> snapshot = fetchSnapshot();
        result.setSnapshotTotal(snapshot.size());
        if (snapshot.isEmpty()) {
            log.warn("同步中止：未获取到任何远程标的");
            return result;
        }

        // ===== 2. 读库并建立 key=code|market 的索引（只比对股票类） =====
        List<StockInfo> all = stockInfoMapper.getAll();
        Map<String, StockInfo> dbIndex = new HashMap<>();
        for (StockInfo s : all) {
            if (isStockType(s.getType())) {
                dbIndex.put(key(s.getCode(), s.getMarket()), s);
            }
        }

        // ===== 3. 逐条比对 =====
        List<StockInfo> toInsert = new ArrayList<>();
        List<StockInfo> toUpdateName = new ArrayList<>();
        List<Integer> toDelist = new ArrayList<>();
        List<Integer> toRevive = new ArrayList<>();
        java.util.Set<String> seen = new java.util.HashSet<>();

        for (Map.Entry<String, RemoteStock> e : snapshot.entrySet()) {
            String k = e.getKey();
            RemoteStock remote = e.getValue();
            seen.add(k);
            StockInfo db = dbIndex.get(k);

            if (db == null) {
                // 新上市
                StockInfo fresh = new StockInfo();
                fresh.setCode(remote.code);
                fresh.setName(remote.name);
                fresh.setSpelling(PinyinUtil.firstLetters(remote.name));
                fresh.setMarket(remote.market);
                fresh.setType(remote.type);
                fresh.setStatus(1);
                toInsert.add(fresh);
                result.setInserted(result.getInserted() + 1);
                continue;
            }

            boolean nameChanged = !remote.name.equals(normalizeName(db.getName()));
            boolean wasDelisted = db.getStatus() != null && db.getStatus() == 0;

            if (nameChanged) {
                // ST 戴帽/摘帽、更名 → 更新名称与拼音
                String oldName = db.getName();
                db.setName(remote.name);
                db.setSpelling(PinyinUtil.firstLetters(remote.name));
                db.setStatus(1);
                toUpdateName.add(db);
                result.addRename(db.getCode(), oldName, remote.name);
            } else if (wasDelisted) {
                // 之前标为退市，本次又出现在快照 → 恢复
                toRevive.add(db.getId());
                result.setRevived(result.getRevived() + 1);
            }
        }

        // 快照中没有的股票 → 疑似退市（保留记录，供历史交易显示名称）
        for (Map.Entry<String, StockInfo> e : dbIndex.entrySet()) {
            StockInfo db = e.getValue();
            if (seen.contains(e.getKey())) {
                continue;
            }
            // 只对「快照覆盖到的代码段」判定退市，避免误伤 B 股等未纳入快照的品种
            if (!coveredBySnapshot(db.getCode(), db.getMarket())) {
                continue;
            }
            if (db.getStatus() == null || db.getStatus() == 1) {
                toDelist.add(db.getId());
                result.addDelisted(db.getCode(), db.getName());
            }
        }

        // ===== 4. 落库（dryRun 只统计不写） =====
        if (dryRun) {
            result.setCostMs(System.currentTimeMillis() - start);
            log.info("[dryRun] 快照 {}，待新增 {}，待更名 {}，待标退市 {}，待恢复 {}",
                    result.getSnapshotTotal(), toInsert.size(), toUpdateName.size(),
                    toDelist.size(), toRevive.size());
            return result;
        }

        if (!toInsert.isEmpty()) {
            for (int i = 0; i < toInsert.size(); i += 500) {
                stockInfoMapper.saveBatch(toInsert.subList(i, Math.min(toInsert.size(), i + 500)));
            }
        }
        for (StockInfo s : toUpdateName) {
            stockInfoMapper.updateNameAndStatus(s);
        }
        if (!toDelist.isEmpty()) {
            for (int i = 0; i < toDelist.size(); i += 500) {
                stockInfoMapper.markDelisted(toDelist.subList(i, Math.min(toDelist.size(), i + 500)));
            }
        }
        if (!toRevive.isEmpty()) {
            for (int i = 0; i < toRevive.size(); i += 500) {
                stockInfoMapper.markNormal(toRevive.subList(i, Math.min(toRevive.size(), i + 500)));
            }
        }

        // ===== 5. 清空搜索缓存，下次搜索自动重新加载 =====
        LocalCache.STOCK_KEYWORD_CACHE.invalidateAll();
        LocalCache.STOCK_INFO_CACHE.invalidateAll();

        result.setCostMs(System.currentTimeMillis() - start);
        log.info("标的同步完成：快照 {} 只，新增 {}，更名 {}，退市 {}，恢复 {}，耗时 {}ms",
                result.getSnapshotTotal(), result.getInserted(), result.getRenamed(),
                result.getDelisted(), result.getRevived(), result.getCostMs());
        return result;
    }

    /** 是否股票类（参与同步比对）。基金/债券/指数暂不参与，避免误标退市 */
    private boolean isStockType(String type) {
        return "GP-A".equals(type) || "GP-A-KCB".equals(type) || "GP-B".equals(type);
    }

    /**
     * 该代码是否在快照覆盖范围内。
     *
     * 快照只取 A 股（沪深主板/创业板/科创板 + 北交所），
     * 因此 B 股（深 200xxx / 沪 900xxx）等未纳入的品种不能判退市，否则会被误标。
     */
    private boolean coveredBySnapshot(String code, String market) {
        if (code == null || code.length() < 2) {
            return false;
        }
        String p = code.substring(0, 2);
        if ("sz".equals(market)) {
            // 深市 A 股：000/001/002/003 主板、300/301 创业板（不含 200 深B）
            return "00".equals(p) || "30".equals(p);
        }
        if ("sh".equals(market)) {
            // 沪市 A 股：600/601/603/605 主板、688 科创板（不含 900 沪B）
            return "60".equals(p) || "68".equals(p);
        }
        if ("bj".equals(market)) {
            return true;
        }
        return false;
    }

    private String key(String code, String market) {
        return code + "|" + market;
    }

    /**
     * 分页拉取东财全量快照。
     * 返回 key = code|market 的映射（同一代码不同市场分开）。
     *
     * 可靠性处理：
     * - 多镜像轮换（东财有 push2 / 7.push2 / 82.push2 等编号镜像）
     * - 每页之间 250ms 间隔，避免触发限流
     * - **任一分页最终失败 → 返回 emptyMap 放弃本次同步**，
     *   绝不用残缺快照去比对，否则会把大量正常股票误标为退市
     */
    private Map<String, RemoteStock> fetchSnapshot() {
        Map<String, RemoteStock> result = fetchEastMoneySnapshot();
        if (!result.isEmpty()) {
            return result;
        }
        // 东财 clist 被限流/封禁时，用同花顺全市场快照兜底（名称同样包含最新更名/ST）
        Map<String, RemoteStock> fallback = fetchHithinkSnapshot();
        if (!fallback.isEmpty()) {
            log.warn("东财快照不可用，已切换同花顺快照兜底：{} 只", fallback.size());
            return fallback;
        }
        return result;
    }

    /**
     * 行情快照兜底（东财 clist 被限流/封禁时使用）：
     *   1. 同花顺全市场快照拿完整代码清单（含最新上市，但不含名称）；
     *   2. 批量行情接口（东财 ulist → 腾讯 qt.gtimg.cn → 同花顺）批量取最新名称。
     * 条数明显不足时放弃，避免把大量正常股票误标退市。
     */
    private Map<String, RemoteStock> fetchHithinkSnapshot() {
        Map<String, RemoteStock> result = new LinkedHashMap<>();
        if (!hithinkClient.enabled()) {
            log.warn("同花顺数据源未启用，无法兜底同步");
            return result;
        }
        List<JSONObject> items = hithinkClient.allMarketSnapshot();
        List<String> codes = new ArrayList<>();
        for (JSONObject item : items) {
            String code = item.getString("ticker");
            if (code != null && !code.trim().isEmpty()) {
                codes.add(code.trim());
            }
        }
        if (codes.size() < HITHINK_MIN_SNAPSHOT) {
            log.warn("同花顺快照不完整（{} 只），放弃本次同步", codes.size());
            return new LinkedHashMap<>();
        }
        Map<String, Map<String, Object>> quotes = quoteBatchService.fetch(codes);
        int unnamed = 0;
        for (JSONObject item : items) {
            String code = item.getString("ticker");
            if (code == null || code.trim().isEmpty()) {
                continue;
            }
            code = code.trim();
            Map<String, Object> q = quotes.get(code);
            Object nameObj = q == null ? null : q.get("quoteName");
            if (nameObj == null || String.valueOf(nameObj).trim().isEmpty()) {
                unnamed++;
                continue;
            }
            RemoteStock rs = new RemoteStock();
            rs.code = code;
            rs.name = normalizeName(String.valueOf(nameObj));
            if (code.startsWith("4") || code.startsWith("8") || code.startsWith("92")) {
                rs.market = "bj";
            } else if (code.startsWith("6")) {
                rs.market = "sh";
            } else {
                rs.market = "sz";
            }
            rs.type = deriveType(code, rs.market);
            result.put(key(rs.code, rs.market), rs);
        }
        if (result.size() < HITHINK_MIN_SNAPSHOT) {
            log.warn("兜底快照名称缺失过多：有效 {} / 候选 {}，放弃本次同步", result.size(), items.size());
            return new LinkedHashMap<>();
        }
        if (unnamed > 0) {
            log.warn("兜底快照有 {} 只未取到名称，已跳过", unnamed);
        }
        return result;
    }

    private Map<String, RemoteStock> fetchEastMoneySnapshot() {
        Map<String, RemoteStock> result = new LinkedHashMap<>();
        int page = 1;
        int total = -1;

        while (page <= MAX_PAGES) {
            JSONObject root = fetchPageWithRetry(page);
            if (root == null) {
                log.error("拉取快照失败，page={}；为保证数据一致性，放弃本次同步", page);
                return new LinkedHashMap<>();
            }
            JSONObject data = root.getJSONObject("data");
            if (data == null) {
                log.warn("快照响应无 data 字段，page={}", page);
                break;
            }
            if (total < 0) {
                total = data.getIntValue("total");
                log.info("远程标的总数：{}", total);
            }
            JSONArray diff = data.getJSONArray("diff");
            if (diff == null || diff.isEmpty()) {
                break;
            }

            for (int i = 0; i < diff.size(); i++) {
                JSONObject item = diff.getJSONObject(i);
                String code = item.getString("f12");
                String name = item.getString("f14");
                Integer marketFlag = item.getInteger("f13");
                if (code == null || name == null || name.trim().isEmpty()) {
                    continue;
                }
                RemoteStock rs = new RemoteStock();
                rs.code = code;
                // 东财用全角字母（万科Ａ），库里是半角（万科A）→ 统一转半角再比对，
                // 否则每只带 A/B 的股票都会被误判为「更名」
                rs.name = normalizeName(name);
                // f13: 0=深市, 1=沪市；北交所代码段：43/83/87/88 开头，以及 2024 年起的 920xxx
                if (code.startsWith("4")
                        || code.startsWith("8")
                        || code.startsWith("92")) {
                    rs.market = "bj";
                } else {
                    rs.market = (marketFlag != null && marketFlag == 1) ? "sh" : "sz";
                }
                rs.type = deriveType(code, rs.market);
                result.put(key(rs.code, rs.market), rs);
            }

            if (total > 0 && result.size() >= total) {
                break;
            }
            page++;
            sleepQuietly(PAGE_DELAY_MS);
        }

        // 完整性校验：抓到的数量明显少于 total 说明中途被限流，放弃本次同步
        if (total > 0 && result.size() < total * 0.95) {
            log.error("快照不完整：已抓 {} / 共 {}，放弃本次同步以保证一致性", result.size(), total);
            return new LinkedHashMap<>();
        }
        return result;
    }

    private JSONObject fetchPageWithRetry(int page) {
        for (int attempt = 0; attempt < HOSTS.length * 2; attempt++) {
            String host = HOSTS[attempt % HOSTS.length];
            String url = "https://" + host + CLIST_PATH
                    .replace("{pn}", String.valueOf(page))
                    .replace("{pz}", String.valueOf(PAGE_SIZE));
            JSONObject root = EastMoneyHttpUtil.getJson(url);
            if (root != null) {
                return root;
            }
            log.warn("快照第 {} 页第 {} 次失败（host={}），退避后重试", page, attempt + 1, host);
            sleepQuietly(1200L * (attempt + 1));
        }
        return null;
    }

    private void sleepQuietly(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /**
     * 名称规范化：去掉空格、全角字母/数字/符号转半角。
     *
     * 东财返回「万科Ａ」（全角），库里存的是「万科A」（半角），
     * 不统一会导致每只带后缀字母的股票都被判为更名。
     */
    static String normalizeName(String raw) {
        if (raw == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder(raw.length());
        for (char ch : raw.toCharArray()) {
            if (ch == ' ' || ch == '\u3000') {
                continue;
            }
            // 全角 ！(FF01) ~ ～(FF5E) → 半角 !(21) ~ ~(7E)
            if (ch >= '\uFF01' && ch <= '\uFF5E') {
                sb.append((char) (ch - 0xFEE0));
            } else {
                sb.append(ch);
            }
        }
        return sb.toString().trim();
    }

    /** 按代码段推导类型（与库中既有口径保持一致） */
    private String deriveType(String code, String market) {
        if (code.startsWith("68")) {
            return "GP-A-KCB";
        }
        if ("sh".equals(market) && code.startsWith("900")) {
            return "GP-B";
        }
        if ("sz".equals(market) && code.startsWith("200")) {
            return "GP-B";
        }
        return "GP-A";
    }
    private static class RemoteStock {
        String code;
        String name;
        String market;
        String type;
    }
}
