package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.mapper.ConceptMemberMapper;
import lombok.extern.slf4j.Slf4j;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.text.DecimalFormat;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Collections;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 个股基本面 / 财务 / 公告 / 新闻数据抓取（东方财富公开接口）。
 *
 * 只用于给 AI 分析补充上下文：抓不到时返回空，不影响主流程（AI 会明确写「数据不足」）。
 * 结果按股票缓存 30 分钟，避免重复生成报告时反复请求外部接口。
 */
@Slf4j
@Service
public class StockFundamentalService {

    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    private static final long TTL_MS = 30 * 60 * 1000L;
    /** 注入给模型的财务报告期数 */
    private static final int FIN_PERIODS = 4;
    /** 公告 / 新闻条数 */
    private static final int NEWS_LIMIT = 8;
    /** 股东人数单页抓取上限（接口支持 1000，一次可取全量） */
    private static final int HOLDER_PAGE_SIZE = 1000;
    /** 最多翻页数（400+ 期一次就够，留余量） */
    private static final int HOLDER_MAX_PAGES = 5;
    /** 注入提示词的股东人数期数 */
    private static final int HOLDER_PROMPT_PERIODS = 10;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(9, TimeUnit.SECONDS)
            .protocols(java.util.Collections.singletonList(Protocol.HTTP_1_1))
            .build();

    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<String, CacheEntry>();

    @Autowired
    private ConceptMemberMapper conceptMemberMapper;

    @Autowired
    private QuoteBatchService quoteBatchService;

    private static class CacheEntry {
        final long time = System.currentTimeMillis();
        final Map<String, Object> data;

        CacheEntry(Map<String, Object> data) {
            this.data = data;
        }

        boolean expired() {
            return System.currentTimeMillis() - time > TTL_MS;
        }
    }

    // ================================================================
    // 对外接口
    // ================================================================

    /** 结构化快照：profile / financials / announcements / news */
    @SuppressWarnings("unchecked")
    public Map<String, Object> snapshot(String code) {
        CacheEntry e = cache.get(code);
        if (e != null && !e.expired()) {
            return e.data;
        }
        Map<String, Object> data = load(code);
        cache.put(code, new CacheEntry(data));
        return data;
    }

    /** 清掉某只股票的缓存（下次请求重新抓取） */
    public void invalidate(String code) {
        cache.remove(code);
    }

    /** 拼成提示词里的数据块（各段缺失时自动省略） */
    public String promptBlock(String code) {
        Map<String, Object> data;
        try {
            data = snapshot(code);
        } catch (Exception e) {
            log.warn("[AI分析] 外部数据抓取失败 code={} err={}", code, e.getMessage());
            return "";
        }
        StringBuilder sb = new StringBuilder();

        Map<String, Object> profile = (Map<String, Object>) data.get("profile");
        if (profile != null && !profile.isEmpty()) {
            sb.append("【基本面与估值】（来源：东方财富公开行情接口）\n");
            sb.append("公司：").append(str(profile.get("name"))).append("（").append(code).append("）");
            appendIf(sb, "｜行业：", profile.get("industry"));
            appendIf(sb, "｜地区：", profile.get("region"));
            sb.append('\n');
            appendIf(sb, "概念板块：", profile.get("concepts"));
            if (profile.get("concepts") != null) {
                sb.append('\n');
            }
            List<String> metrics = new ArrayList<String>();
            Double totalMv = toDouble(profile.get("totalMv"));
            Double floatMv = toDouble(profile.get("floatMv"));
            Double pe = toDouble(profile.get("pe"));
            Double pb = toDouble(profile.get("pb"));
            Double roe = toDouble(profile.get("roe"));
            if (totalMv != null) {
                metrics.add("总市值 " + num(totalMv) + " 亿元");
            }
            if (floatMv != null) {
                metrics.add("流通市值 " + num(floatMv) + " 亿元");
            }
            if (pe != null) {
                metrics.add("市盈率(动) " + num(pe));
            }
            if (pb != null) {
                metrics.add("市净率 " + num(pb));
            }
            if (roe != null) {
                metrics.add("ROE " + num(roe) + "%");
            }
            if (!metrics.isEmpty()) {
                sb.append(String.join("｜", metrics)).append('\n');
            }
            sb.append('\n');
        }

        List<Map<String, Object>> fins = (List<Map<String, Object>>) data.get("financials");
        if (fins != null && !fins.isEmpty()) {
            sb.append("【财务数据】最近 ").append(fins.size())
                    .append(" 个报告期（来源：东方财富财务指标；金额单位：亿元）\n");
            for (Map<String, Object> f : fins) {
                sb.append("- ").append(str(f.get("period"))).append('：');
                List<String> parts = new ArrayList<String>();
                addMoney(parts, "营收", f.get("revenue"));
                addRatio(parts, "营收同比", f.get("revenueYoy"));
                addMoney(parts, "归母净利", f.get("netProfit"));
                addRatio(parts, "净利同比", f.get("netProfitYoy"));
                addRatio(parts, "毛利率", f.get("grossMargin"));
                addRatio(parts, "净利率", f.get("netMargin"));
                addRatio(parts, "ROE", f.get("roe"));
                addRatio(parts, "资产负债率", f.get("debtRatio"));
                addPlain(parts, "EPS", f.get("eps"));
                addPlain(parts, "每股经营现金流", f.get("cashPerShare"));
                sb.append(String.join("，", parts)).append('\n');
            }
            sb.append('\n');
        }

        List<Map<String, Object>> anns = (List<Map<String, Object>>) data.get("announcements");
        if (anns != null && !anns.isEmpty()) {
            sb.append("【近期公告】（来源：东方财富公告接口）\n");
            for (Map<String, Object> a : anns) {
                sb.append("- ").append(str(a.get("date"))).append(' ').append(str(a.get("title")));
                Object col = a.get("column");
                if (col != null && !String.valueOf(col).isEmpty()) {
                    sb.append("（").append(col).append("）");
                }
                sb.append('\n');
            }
            sb.append('\n');
        }

        List<Map<String, Object>> news = (List<Map<String, Object>>) data.get("news");
        if (news != null && !news.isEmpty()) {
            sb.append("【近期新闻标题与摘要】（来源：东方财富资讯搜索）\n");
            for (Map<String, Object> n : news) {
                sb.append("- ").append(str(n.get("date"))).append(' ').append(str(n.get("title")));
                Object content = n.get("content");
                if (content != null && !String.valueOf(content).isEmpty()) {
                    sb.append("：").append(content);
                }
                sb.append('\n');
            }
            sb.append('\n');
        }

        List<Map<String, Object>> allHolders = (List<Map<String, Object>>) data.get("shareholders");
        if (allHolders != null && !allHolders.isEmpty()) {
            List<Map<String, Object>> holders = allHolders.subList(0,
                    Math.min(HOLDER_PROMPT_PERIODS, allHolders.size()));
            sb.append("【股东人数】最近 ").append(holders.size())
                    .append(" 期（来源：东方财富股东户数；户均持股市值单位：万元）\n");
            int up = 0;
            int down = 0;
            for (Map<String, Object> h : holders) {
                Double ratio = toDouble(h.get("changeRatio"));
                if (ratio != null) {
                    if (ratio > 0) {
                        up++;
                    } else if (ratio < 0) {
                        down++;
                    }
                }
            }
            Map<String, Object> latest = holders.get(0);
            Map<String, Object> earliest = holders.get(holders.size() - 1);
            Double firstNum = toDouble(earliest.get("holders"));
            Double lastNum = toDouble(latest.get("holders"));
            if (firstNum != null && lastNum != null && firstNum > 0) {
                sb.append("区间汇总：").append(str(earliest.get("period"))).append(" → ")
                        .append(str(latest.get("period"))).append("，股东户数 ")
                        .append(fmtCount(firstNum)).append(" → ").append(fmtCount(lastNum))
                        .append("（").append(String.format("%+.1f", (lastNum / firstNum - 1) * 100)).append("%）");
                Double firstPrice = toDouble(earliest.get("price"));
                Double lastPrice = toDouble(latest.get("price"));
                if (firstPrice != null && lastPrice != null && firstPrice > 0) {
                    sb.append("，同期股价 ").append(num(firstPrice)).append(" → ").append(num(lastPrice))
                            .append("（").append(String.format("%+.1f", (lastPrice / firstPrice - 1) * 100)).append("%）");
                }
                sb.append("；环比增加 ").append(up).append(" 期、减少 ").append(down).append(" 期\n");
            }
            for (Map<String, Object> h : holders) {
                sb.append("- ").append(str(h.get("period"))).append("：股东户数 ")
                        .append(fmtCount(toDouble(h.get("holders"))));
                Double ratio = toDouble(h.get("changeRatio"));
                Double change = toDouble(h.get("change"));
                if (ratio != null) {
                    sb.append("（环比 ").append(String.format("%+.2f", ratio)).append("%");
                    if (change != null) {
                        sb.append("，").append(change > 0 ? "+" : "").append(fmtCount(change)).append(" 户");
                    }
                    sb.append("）");
                }
                Double avgShares = toDouble(h.get("avgShares"));
                if (avgShares != null) {
                    sb.append("，户均持股 ").append(fmtCount(avgShares)).append(" 股");
                }
                Double avgAmount = toDouble(h.get("avgAmount"));
                if (avgAmount != null) {
                    sb.append("，户均持股市值 ").append(num(avgAmount / 10000)).append(" 万元");
                }
                Double price = toDouble(h.get("price"));
                if (price != null) {
                    sb.append("，股价 ").append(num(price));
                }
                Object focus = h.get("focus");
                if (focus != null && !String.valueOf(focus).isEmpty()) {
                    sb.append("，筹码状态：").append(focus);
                }
                sb.append('\n');
            }
            sb.append('\n');
        }
        return sb.toString();
    }

    // ================================================================
    // 抓取
    // ================================================================

    @SuppressWarnings("unchecked")
    private Map<String, Object> load(String code) {
        Map<String, Object> data = new LinkedHashMap<String, Object>();
        Map<String, Object> profile = fetchProfile(code);
        data.put("profile", profile);
        data.put("financials", fetchFinancials(code));
        data.put("announcements", fetchAnnouncements(code));
        data.put("shareholders", fetchShareholders(code));
        // 用公司名搜索资讯，比用代码更准；再按名称过滤一次
        String name = profile == null ? null : (String) profile.get("name");
        data.put("news", fetchNews(name == null || name.isEmpty() ? code : name, name));
        return data;
    }

    /** 基本面 + 实时估值：push2 行情接口（stock/get 失败时用 ulist 兜底，概念缺失时用本地概念成分兜底） */
    private Map<String, Object> fetchProfile(String code) {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        try {
            JSONObject json = null;
            // 东财 push2 偶发直接断连，主站失败时换备用域名重试
            for (String host : new String[]{"push2", "push2delay", "push2his"}) {
                json = getJsonWithRetry("https://" + host + ".eastmoney.com/api/qt/stock/get?secid=" + secid(code)
                        + "&fields=f57,f58,f84,f85,f116,f117,f127,f128,f129,f162,f167,f173");
                if (json != null && json.getJSONObject("data") != null) {
                    break;
                }
            }
            if (json != null) {
                JSONObject d = json.getJSONObject("data");
                if (d != null) {
                    putIfValue(out, "name", cleanName(d.getString("f58")));
                    putIfValue(out, "industry", dash(d.getString("f127")));
                    putIfValue(out, "region", dash(d.getString("f128")));
                    putIfValue(out, "concepts", dash(d.getString("f129")));
                    // 元 → 亿元
                    Double totalMv = scale(d.get("f116"), 1e8);
                    Double floatMv = scale(d.get("f117"), 1e8);
                    if (totalMv != null) {
                        out.put("totalMv", totalMv);
                    }
                    if (floatMv != null) {
                        out.put("floatMv", floatMv);
                    }
                    // 接口里 PE / PB 放大了 100 倍
                    Double pe = scale(d.get("f162"), 100);
                    Double pb = scale(d.get("f167"), 100);
                    if (pe != null) {
                        out.put("pe", pe);
                    }
                    if (pb != null) {
                        out.put("pb", pb);
                    }
                    Double roe = toDouble(d.get("f173"));
                    if (roe != null) {
                        out.put("roe", round2(roe));
                    }
                }
            }
        } catch (Exception e) {
            log.debug("[AI分析] 基本面抓取失败 code={} {}", code, e.getMessage());
        }

        // 兜底：stock/get 被限流时用 QuoteBatchService（东财 ulist → 腾讯 → 同花顺）取名称 / 市值 / PE / PB / 行业
        if (!out.containsKey("totalMv") || !out.containsKey("name")) {
            try {
                Map<String, Map<String, Object>> quotes = quoteBatchService.fetch(Collections.singletonList(code));
                Map<String, Object> q = quotes == null ? null : quotes.get(code);
                if (q != null) {
                    if (!out.containsKey("name") && q.get("quoteName") != null) {
                        putIfValue(out, "name", cleanName(String.valueOf(q.get("quoteName"))));
                    }
                    if (!out.containsKey("industry") && q.get("industry") != null) {
                        putIfValue(out, "industry", dash(String.valueOf(q.get("industry"))));
                    }
                    if (!out.containsKey("totalMv")) {
                        Double mv = toDouble(q.get("marketCap"));
                        if (mv != null && mv > 0) {
                            out.put("totalMv", round2(mv / 1e8));
                        }
                    }
                    if (!out.containsKey("floatMv")) {
                        Double mv = toDouble(q.get("floatCap"));
                        if (mv != null && mv > 0) {
                            out.put("floatMv", round2(mv / 1e8));
                        }
                    }
                    if (!out.containsKey("pe")) {
                        Double pe = toDouble(q.get("pe"));
                        if (pe != null && pe > 0) {
                            out.put("pe", round2(pe));
                        }
                    }
                    if (!out.containsKey("pb")) {
                        Double pb = toDouble(q.get("pb"));
                        if (pb != null && pb > 0) {
                            out.put("pb", round2(pb));
                        }
                    }
                }
            } catch (Exception e) {
                log.debug("[AI分析] 批量行情兜底失败 code={} {}", code, e.getMessage());
            }
        }

        // 概念板块：东财缺失时用本地概念成分表兜底（concept_member + concept_daily 名称）
        if (!out.containsKey("concepts")) {
            try {
                List<String> names = conceptMemberMapper.listConceptNamesByStock(code);
                if (names != null && !names.isEmpty()) {
                    List<String> clean = new ArrayList<String>();
                    for (String n : names) {
                        if (n != null && !n.trim().isEmpty()) {
                            clean.add(n.trim());
                        }
                    }
                    if (!clean.isEmpty()) {
                        out.put("concepts", String.join("、", clean));
                    }
                }
            } catch (Exception e) {
                log.debug("[AI分析] 本地概念兜底失败 code={} {}", code, e.getMessage());
            }
        }
        return out;
    }

    /** 最近 4 个报告期的财务指标 */
    private List<Map<String, Object>> fetchFinancials(String code) {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        try {
            HttpUrl url = HttpUrl.parse("https://datacenter-web.eastmoney.com/api/data/v1/get")
                    .newBuilder()
                    .addQueryParameter("reportName", "RPT_F10_FINANCE_MAINFINADATA")
                    .addQueryParameter("columns", "REPORT_DATE_NAME,REPORT_TYPE,TOTALOPERATEREVE,TOTALOPERATEREVETZ,"
                            + "PARENTNETPROFIT,PARENTNETPROFITTZ,XSMLL,XSJLL,ROEJQ,ZCFZL,EPSJB,MGJYXJJE")
                    .addQueryParameter("filter", "(SECUCODE=\"" + secucode(code) + "\")")
                    .addQueryParameter("pageNumber", "1")
                    .addQueryParameter("pageSize", String.valueOf(FIN_PERIODS))
                    .addQueryParameter("sortColumns", "REPORT_DATE")
                    .addQueryParameter("sortTypes", "-1")
                    .addQueryParameter("source", "WEB")
                    .addQueryParameter("client", "WEB")
                    .build();
            JSONObject json = getJsonWithRetry(url.toString());
            if (json == null) {
                return out;
            }
            JSONObject result = json.getJSONObject("result");
            if (result == null) {
                return out;
            }
            JSONArray rows = result.getJSONArray("data");
            if (rows == null) {
                return out;
            }
            for (int i = 0; i < rows.size(); i++) {
                JSONObject r = rows.getJSONObject(i);
                Map<String, Object> m = new LinkedHashMap<String, Object>();
                m.put("period", r.getString("REPORT_DATE_NAME"));
                m.put("revenue", scale(r.get("TOTALOPERATEREVE"), 1e8));
                m.put("revenueYoy", toDouble(r.get("TOTALOPERATEREVETZ")));
                m.put("netProfit", scale(r.get("PARENTNETPROFIT"), 1e8));
                m.put("netProfitYoy", toDouble(r.get("PARENTNETPROFITTZ")));
                m.put("grossMargin", toDouble(r.get("XSMLL")));
                m.put("netMargin", toDouble(r.get("XSJLL")));
                m.put("roe", toDouble(r.get("ROEJQ")));
                m.put("debtRatio", toDouble(r.get("ZCFZL")));
                m.put("eps", toDouble(r.get("EPSJB")));
                m.put("cashPerShare", toDouble(r.get("MGJYXJJE")));
                out.add(m);
            }
        } catch (Exception e) {
            log.debug("[AI分析] 财务数据抓取失败 code={} {}", code, e.getMessage());
        }
        return out;
    }

    /** 近期公告 */
    private List<Map<String, Object>> fetchAnnouncements(String code) {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        try {
            String url = "https://np-anotice-stock.eastmoney.com/api/security/ann"
                    + "?sr=-1&page_size=" + NEWS_LIMIT + "&page_index=1&ann_type=A&client_source=web&stock_list=" + code;
            JSONObject json = getJsonWithRetry(url);
            if (json == null) {
                return out;
            }
            JSONObject data = json.getJSONObject("data");
            if (data == null) {
                return out;
            }
            JSONArray list = data.getJSONArray("list");
            if (list == null) {
                return out;
            }
            for (int i = 0; i < list.size(); i++) {
                JSONObject a = list.getJSONObject(i);
                Map<String, Object> m = new LinkedHashMap<String, Object>();
                String date = a.getString("notice_date");
                m.put("date", date != null && date.length() >= 10 ? date.substring(0, 10) : date);
                m.put("title", a.getString("title"));
                JSONArray cols = a.getJSONArray("columns");
                if (cols != null && !cols.isEmpty()) {
                    m.put("column", cols.getJSONObject(0).getString("column_name"));
                }
                out.add(m);
            }
        } catch (Exception e) {
            log.debug("[AI分析] 公告抓取失败 code={} {}", code, e.getMessage());
        }
        return out;
    }

    /** 近 10 期股东户数 */
    private List<Map<String, Object>> fetchShareholders(String code) {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        try {
            HttpUrl url = HttpUrl.parse("https://datacenter-web.eastmoney.com/api/data/v1/get")
                    .newBuilder()
                    .addQueryParameter("reportName", "RPT_F10_EH_HOLDERNUM")
                    .addQueryParameter("columns", "END_DATE,HOLDER_TOTAL_NUM,HOLDER_TOTAL_NUMCHANGE,TOTAL_NUM_RATIO,"
                            + "HOLD_FOCUS,AVG_TOTAL_SHARES,AVG_HOLD_AMT,PRICE,NOTICE_DATE")
                    .addQueryParameter("filter", "(SECUCODE=\"" + secucode(code) + "\")")
                    .addQueryParameter("pageNumber", "1")
                    .addQueryParameter("pageSize", String.valueOf(HOLDER_PAGE_SIZE))
                    .addQueryParameter("sortColumns", "END_DATE")
                    .addQueryParameter("sortTypes", "-1")
                    .addQueryParameter("source", "WEB")
                    .addQueryParameter("client", "WEB")
                    .build();
            JSONObject json = getJsonWithRetry(url.toString());
            if (json == null) {
                return out;
            }
            JSONObject result = json.getJSONObject("result");
            if (result == null) {
                return out;
            }
            JSONArray rows = result.getJSONArray("data");
            if (rows == null) {
                return out;
            }
            appendHolders(out, rows);
            // 接口按 pageSize 分页，正常 1 次取全；极端情况下补翻几页
            Integer pages = result.getInteger("pages");
            if (pages != null && pages > 1) {
                for (int page = 2; page <= Math.min(pages, HOLDER_MAX_PAGES); page++) {
                    sleepQuietly(120);
                    HttpUrl more = url.newBuilder().setQueryParameter("pageNumber", String.valueOf(page)).build();
                    JSONObject j2 = getJsonWithRetry(more.toString());
                    JSONObject r2 = j2 == null ? null : j2.getJSONObject("result");
                    JSONArray rows2 = r2 == null ? null : r2.getJSONArray("data");
                    if (rows2 == null || rows2.isEmpty()) {
                        break;
                    }
                    appendHolders(out, rows2);
                }
            }
        } catch (Exception e) {
            log.debug("[AI分析] 股东人数抓取失败 code={} {}", code, e.getMessage());
        }
        return out;
    }

    private static void appendHolders(List<Map<String, Object>> out, JSONArray rows) {
        for (int i = 0; i < rows.size(); i++) {
            JSONObject r = rows.getJSONObject(i);
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("period", date10(r.getString("END_DATE")));
            m.put("holders", toDouble(r.get("HOLDER_TOTAL_NUM")));
            m.put("change", toDouble(r.get("HOLDER_TOTAL_NUMCHANGE")));
            m.put("changeRatio", toDouble(r.get("TOTAL_NUM_RATIO")));
            m.put("avgShares", toDouble(r.get("AVG_TOTAL_SHARES")));
            m.put("avgAmount", toDouble(r.get("AVG_HOLD_AMT")));
            m.put("price", toDouble(r.get("PRICE")));
            m.put("focus", dash(r.getString("HOLD_FOCUS")));
            m.put("noticeDate", date10(r.getString("NOTICE_DATE")));
            out.add(m);
        }
    }

    private static void sleepQuietly(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** 近期新闻（标题 + 摘要）；keyword 用公司名或代码，name 非空时按名称过滤 */
    private List<Map<String, Object>> fetchNews(String keyword, String name) {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        try {
            JSONObject inner = new JSONObject();
            inner.put("searchScope", "default");
            inner.put("sort", "time");
            inner.put("pageIndex", 1);
            inner.put("pageSize", NEWS_LIMIT);
            inner.put("preTag", "");
            inner.put("postTag", "");
            JSONObject param = new JSONObject();
            param.put("cmsArticleWebOld", inner);
            JSONObject req = new JSONObject();
            req.put("uid", "");
            req.put("keyword", keyword);
            req.put("type", new String[]{"cmsArticleWebOld"});
            req.put("client", "web");
            req.put("clientType", "web");
            req.put("clientVersion", "curr");
            req.put("param", param);

            HttpUrl url = HttpUrl.parse("https://search-api-web.eastmoney.com/search/jsonp")
                    .newBuilder()
                    .addQueryParameter("cb", "cb")
                    .addQueryParameter("param", req.toJSONString())
                    .build();
            JSONObject json = getJsonWithRetry(url.toString());
            if (json == null) {
                return out;
            }
            JSONObject result = json.getJSONObject("result");
            if (result == null) {
                return out;
            }
            JSONArray list = result.getJSONArray("cmsArticleWebOld");
            if (list == null) {
                return out;
            }
            // 标题命中优先，其次摘要命中，避免"行业周报"这类凑数内容排前面
            List<Map<String, Object>> titleHits = new ArrayList<Map<String, Object>>();
            List<Map<String, Object>> contentHits = new ArrayList<Map<String, Object>>();
            for (int i = 0; i < list.size(); i++) {
                JSONObject n = list.getJSONObject(i);
                String title = n.getString("title");
                String rawContent = n.getString("content");
                if (name != null && !name.isEmpty()) {
                    boolean inTitle = title != null && title.contains(name);
                    boolean inContent = rawContent != null && rawContent.contains(name);
                    if (!inTitle && !inContent) {
                        continue;
                    }
                    Map<String, Object> m = toNewsItem(n, title, rawContent);
                    if (inTitle) {
                        titleHits.add(m);
                    } else {
                        contentHits.add(m);
                    }
                } else {
                    titleHits.add(toNewsItem(n, title, rawContent));
                }
            }
            titleHits.addAll(contentHits);
            out.addAll(titleHits);
        } catch (Exception e) {
            log.debug("[AI分析] 新闻抓取失败 keyword={} {}", keyword, e.getMessage());
        }
        return out;
    }

    private static Map<String, Object> toNewsItem(JSONObject n, String title, String rawContent) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        String date = n.getString("date");
        m.put("date", date != null && date.length() >= 10 ? date.substring(0, 10) : date);
        m.put("title", title);
        String content = rawContent;
        if (content != null) {
            content = content.replaceAll("<[^>]+>", "").replaceAll("\\s+", " ").trim();
            if (content.length() > 90) {
                content = content.substring(0, 90) + "…";
            }
        }
        m.put("content", content);
        return m;
    }

    // ================================================================
    // 工具
    // ================================================================

    /** 带一次重试：东财接口偶发 EOF / 断连 */
    private JSONObject getJsonWithRetry(String url) {
        JSONObject json = getJson(url);
        if (json != null) {
            return json;
        }
        try {
            Thread.sleep(150);
        } catch (InterruptedException ignore) {
            Thread.currentThread().interrupt();
        }
        return getJson(url);
    }

    private JSONObject getJson(String url) {
        Request request = new Request.Builder()
                .url(url)
                .header("User-Agent", UA)
                .header("Referer", "https://quote.eastmoney.com/")
                .get()
                .build();
        try (Response resp = client.newCall(request).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                return null;
            }
            String text = resp.body().string().trim();
            // 兼容 jsonp：cb({...}) / cb1({...})
            if (!text.startsWith("{")) {
                int from = text.indexOf('(');
                int to = text.lastIndexOf(')');
                if (from < 0 || to <= from) {
                    return null;
                }
                text = text.substring(from + 1, to);
            }
            return JSON.parseObject(text);
        } catch (Exception e) {
            log.debug("[AI分析] 请求失败 url={} err={}", url, e.getMessage());
            return null;
        }
    }

    private static String secid(String code) {
        return (code != null && code.startsWith("6") ? "1." : "0.") + code;
    }

    private static String secucode(String code) {
        if (code == null) {
            return "";
        }
        if (code.startsWith("6")) {
            return code + ".SH";
        }
        if (code.startsWith("4") || code.startsWith("8")) {
            return code + ".BJ";
        }
        return code + ".SZ";
    }

    /** 东财名字里带空格（如「英 力 特」）→ 去掉 */
    private static String cleanName(String s) {
        return s == null ? null : s.replaceAll("\\s+", "");
    }

    private static String date10(String s) {
        return s != null && s.length() >= 10 ? s.substring(0, 10) : s;
    }

    /** 户数/股数：千分位整数 */
    private static String fmtCount(Double v) {
        if (v == null) {
            return "-";
        }
        return new DecimalFormat("#,##0").format(Math.round(v));
    }

    private static String dash(String s) {
        return s == null || "-".equals(s.trim()) ? null : s.trim();
    }

    private static Double scale(Object v, double divisor) {
        Double d = toDouble(v);
        return d == null ? null : round2(d / divisor);
    }

    private static Double toDouble(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return Double.isNaN(d) || Double.isInfinite(d) ? null : d;
        }
        String s = String.valueOf(v).trim();
        if (s.isEmpty() || "-".equals(s)) {
            return null;
        }
        try {
            return Double.parseDouble(s);
        } catch (Exception e) {
            return null;
        }
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private static String num(double v) {
        DecimalFormat df = new DecimalFormat("0.##");
        return df.format(v);
    }

    private static String str(Object o) {
        return o == null ? "" : String.valueOf(o);
    }

    private static void putIfValue(Map<String, Object> m, String k, String v) {
        if (v != null && !v.isEmpty()) {
            m.put(k, v);
        }
    }

    private static void appendIf(StringBuilder sb, String prefix, Object v) {
        if (v != null && !String.valueOf(v).isEmpty()) {
            sb.append(prefix).append(v);
        }
    }

    private static void addMoney(List<String> parts, String label, Object v) {
        Double d = toDouble(v);
        if (d != null) {
            parts.add(label + " " + num(d) + " 亿");
        }
    }

    private static void addRatio(List<String> parts, String label, Object v) {
        Double d = toDouble(v);
        if (d != null) {
            parts.add(label + " " + num(d) + "%");
        }
    }

    private static void addPlain(List<String> parts, String label, Object v) {
        Double d = toDouble(v);
        if (d != null) {
            parts.add(label + " " + num(d));
        }
    }
}
