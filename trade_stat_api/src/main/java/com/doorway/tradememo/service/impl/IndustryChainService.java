package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.IndustryMember;
import com.doorway.tradememo.domain.StockDailyMetric;
import com.doorway.tradememo.mapper.IndustryMemberMapper;
import com.doorway.tradememo.mapper.StockDailyMetricMapper;
import lombok.extern.slf4j.Slf4j;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 产业链与行业地位数据（供 AI 个股分析报告的「产业链分析」模块使用）。
 *
 * 数据来源：
 *   - 所属行业与同行业成员：同花顺二级行业成分（industry_member）
 *   - 市值 / 市值排名 / 市值占比：最新交易日行情快照（stock_daily_metric）
 *   - 同行业主要公司营收：东方财富数据中心财务指标（批量一次请求，带内存缓存）
 *
 * 市占率为「同行业市值前 N 家 + 本公司」样本口径的营收占比估算，非官方统计口径，
 * 报告与前端展示需明确注明，避免被误读为精确市场份额。
 */
@Slf4j
@Service
public class IndustryChainService {

    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    /** 同行对比最多纳入的样本公司数（按总市值排序） */
    private static final int TOP_PEERS = 10;
    /** 营收数据缓存时长 */
    private static final long REV_CACHE_TTL_MS = 30 * 60 * 1000L;

    @Autowired
    private IndustryMemberMapper industryMemberMapper;

    @Autowired
    private StockDailyMetricMapper stockDailyMetricMapper;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(9, TimeUnit.SECONDS)
            .build();

    private final Map<String, RevCache> revCache = new ConcurrentHashMap<String, RevCache>();

    private static class RevCache {
        final long time = System.currentTimeMillis();
        final Map<String, List<Map<String, Object>>> data;

        RevCache(Map<String, List<Map<String, Object>>> data) {
            this.data = data;
        }

        boolean expired() {
            return System.currentTimeMillis() - time > REV_CACHE_TTL_MS;
        }
    }

    private static class Peer {
        String code;
        String name;
        Double totalMv;
        Double floatMv;
        boolean target;
    }

    // ================================================================
    // 对外接口
    // ================================================================

    /**
     * 计算个股的产业链与行业地位快照。任何异常都会降级为 available=false，不影响 AI 分析主流程。
     */
    public Map<String, Object> snapshot(String code) {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("available", false);
        out.put("code", code);
        if (code == null || code.trim().isEmpty()) {
            return out;
        }
        try {
            List<IndustryMember> mine = industryMemberMapper.listByStockCodes(Collections.singletonList(code));
            IndustryMember self = null;
            if (mine != null) {
                for (IndustryMember m : mine) {
                    if (code.equals(m.getStockCode())) {
                        self = m;
                        break;
                    }
                }
            }
            if (self == null || self.getIndustryCode() == null) {
                out.put("message", "暂无该股票的同花顺行业归属（行业成分尚未同步或在行业样本之外）");
                return out;
            }
            String industryCode = self.getIndustryCode();
            String industryName = self.getIndustryName();
            List<IndustryMember> members = industryMemberMapper.listByIndustry(industryCode);
            if (members == null || members.isEmpty()) {
                out.put("message", "行业成分数据为空");
                return out;
            }

            String dataDay = null;
            Map<String, StockDailyMetric> metricMap = new HashMap<String, StockDailyMetric>();
            try {
                dataDay = stockDailyMetricMapper.maxDay();
                if (dataDay != null) {
                    for (StockDailyMetric m : stockDailyMetricMapper.listByDay(dataDay)) {
                        if (m.getCode() != null) {
                            metricMap.put(m.getCode(), m);
                        }
                    }
                }
            } catch (Exception e) {
                log.debug("[产业链] 行情指标读取失败 code={} {}", code, e.getMessage());
            }

            // 建立同行业公司列表
            List<Peer> peers = new ArrayList<Peer>();
            Peer target = null;
            double industryTotalMv = 0;
            int mvCount = 0;
            for (IndustryMember m : members) {
                if (m.getStockCode() == null) {
                    continue;
                }
                Peer p = new Peer();
                p.code = m.getStockCode();
                p.name = m.getStockName() == null || m.getStockName().trim().isEmpty() ? p.code : m.getStockName().trim();
                StockDailyMetric mt = metricMap.get(p.code);
                if (mt != null) {
                    p.totalMv = dbl(mt.getTotalMv());
                    p.floatMv = dbl(mt.getFloatMv());
                }
                if (p.totalMv != null && p.totalMv > 0) {
                    industryTotalMv += p.totalMv;
                    mvCount++;
                }
                p.target = code.equals(p.code);
                if (p.target) {
                    target = p;
                }
                peers.add(p);
            }
            if (target == null) {
                target = new Peer();
                target.code = code;
                target.name = self.getStockName();
                target.target = true;
                peers.add(target);
            }

            Comparator<Peer> byMvDesc = Comparator
                    .comparingDouble((Peer p) -> p.totalMv == null ? -1d : p.totalMv)
                    .reversed()
                    .thenComparing(p -> p.code == null ? "" : p.code);
            peers.sort(byMvDesc);

            Integer rankInIndustry = null;
            int rankedCount = 0;
            for (Peer p : peers) {
                if (p.totalMv != null && p.totalMv > 0) {
                    rankedCount++;
                }
            }
            if (target.totalMv != null && target.totalMv > 0) {
                for (int i = 0; i < peers.size(); i++) {
                    if (peers.get(i).target) {
                        rankInIndustry = i + 1;
                        break;
                    }
                }
            }

            // 选取同行样本：市值前 9 + 本公司（若本公司不在前 10 内），最多 10 家
            List<Peer> sample = new ArrayList<Peer>();
            for (Peer p : peers) {
                if (sample.size() >= TOP_PEERS - 1) {
                    break;
                }
                sample.add(p);
            }
            boolean targetInSample = false;
            for (Peer p : sample) {
                if (p.target) {
                    targetInSample = true;
                    break;
                }
            }
            if (!targetInSample) {
                sample.add(target);
            } else if (sample.size() < TOP_PEERS) {
                // 本公司已在前 9 内，可再补第 10 家
                for (Peer p : peers) {
                    if (sample.size() >= TOP_PEERS) {
                        break;
                    }
                    if (!sample.contains(p)) {
                        sample.add(p);
                    }
                }
            }

            // 拉取样本公司最新报告期营收
            List<String> sampleCodes = new ArrayList<String>();
            for (Peer p : sample) {
                if (p.code != null) {
                    sampleCodes.add(p.code);
                }
            }
            Map<String, List<Map<String, Object>>> revByCode = fetchRevenues(sampleCodes);

            String period = null;
            List<Map<String, Object>> targetRows = revByCode.get(code);
            if (targetRows != null && !targetRows.isEmpty()) {
                period = str(targetRows.get(0).get("period"));
            }
            if (period == null) {
                for (List<Map<String, Object>> rows : revByCode.values()) {
                    if (rows != null && !rows.isEmpty()) {
                        period = str(rows.get(0).get("period"));
                        break;
                    }
                }
            }

            // 先为样本中每家公司选择统一报告期的营收
            Map<String, Double> revMap = new HashMap<String, Double>();
            Map<String, Double> yoyMap = new HashMap<String, Double>();
            Map<String, String> periodMap = new HashMap<String, String>();
            double sampleTotalRev = 0;
            int sampleCount = 0;
            for (String c : sampleCodes) {
                List<Map<String, Object>> rows = revByCode.get(c);
                if (rows == null || rows.isEmpty()) {
                    continue;
                }
                Map<String, Object> picked = null;
                if (period != null) {
                    for (Map<String, Object> r : rows) {
                        if (period.equals(str(r.get("period")))) {
                            picked = r;
                            break;
                        }
                    }
                }
                if (picked == null) {
                    picked = rows.get(0);
                }
                Double rev = dbl(picked.get("revenue"));
                if (rev == null) {
                    continue;
                }
                revMap.put(c, rev);
                yoyMap.put(c, dbl(picked.get("revenueYoy")));
                periodMap.put(c, str(picked.get("period")));
                sampleTotalRev += rev;
                sampleCount++;
            }

            Double companyRev = revMap.get(code);
            Double sharePct = null;
            if (companyRev != null && sampleTotalRev > 0) {
                sharePct = round2(companyRev / sampleTotalRev * 100.0);
            }
            Integer rankInSample = null;
            if (companyRev != null) {
                int better = 0;
                for (Map.Entry<String, Double> e : revMap.entrySet()) {
                    if (!e.getKey().equals(code) && e.getValue() != null && e.getValue() > companyRev) {
                        better++;
                    }
                }
                rankInSample = better + 1;
            }

            // 输出同行列表
            List<Map<String, Object>> peerRows = new ArrayList<Map<String, Object>>();
            for (Peer p : sample) {
                Map<String, Object> row = new LinkedHashMap<String, Object>();
                row.put("code", p.code);
                row.put("name", p.name);
                row.put("totalMv", round2OrNull(p.totalMv));
                row.put("floatMv", round2OrNull(p.floatMv));
                row.put("mvSharePct", industryTotalMv > 0 && p.totalMv != null
                        ? round2(p.totalMv / industryTotalMv * 100.0) : null);
                Double rev = revMap.get(p.code);
                row.put("revenue", round2OrNull(rev));
                row.put("revenueYoy", round2OrNull(yoyMap.get(p.code)));
                row.put("period", periodMap.get(p.code));
                row.put("revenueSharePct", sampleTotalRev > 0 && rev != null
                        ? round2(rev / sampleTotalRev * 100.0) : null);
                row.put("isTarget", p.target);
                peerRows.add(row);
            }

            Map<String, Object> industry = new LinkedHashMap<String, Object>();
            industry.put("code", industryCode);
            industry.put("name", industryName);
            industry.put("peerCount", members.size());

            Map<String, Object> valuation = new LinkedHashMap<String, Object>();
            valuation.put("totalMv", round2OrNull(target.totalMv));
            valuation.put("floatMv", round2OrNull(target.floatMv));
            valuation.put("industryTotalMv", round2(industryTotalMv));
            valuation.put("rankInIndustry", rankInIndustry);
            valuation.put("rankedCount", rankedCount);
            valuation.put("sharePct", industryTotalMv > 0 && target.totalMv != null
                    ? round2(target.totalMv / industryTotalMv * 100.0) : null);

            Map<String, Object> revenue = new LinkedHashMap<String, Object>();
            revenue.put("period", period);
            revenue.put("companyRevenue", round2OrNull(companyRev));
            revenue.put("companyRevenueYoy", round2OrNull(yoyMap.get(code)));
            revenue.put("sampleCount", sampleCount);
            revenue.put("sampleTotalRevenue", sampleCount > 0 ? round2(sampleTotalRev) : null);
            revenue.put("sharePct", sharePct);
            revenue.put("rankInSample", rankInSample);

            out.put("available", true);
            out.put("dataDay", dataDay);
            out.put("industry", industry);
            out.put("valuation", valuation);
            out.put("revenue", revenue);
            out.put("peers", peerRows);
            out.put("methodNote", "市占率为同行业主要公司（按总市值取靠前公司并包含本公司，共 " + sample.size() + " 家样本）最新报告期营收样本口径估算，非官方统计口径");
            log.info("[产业链] code={} industry={} rank={}/{} share={}% revShare={}% sample={}",
                    code, industryName, rankInIndustry, rankedCount,
                    valuation.get("sharePct"), sharePct, sampleCount);
            return out;
        } catch (Exception e) {
            log.warn("[产业链] 计算失败 code={} {}", code, e.getMessage());
            out.put("available", false);
            out.put("message", "产业链数据计算失败：" + e.getMessage());
            return out;
        }
    }

    /**
     * 拼成 AI 提示词的数据块；无数据时也会明确提示「不得编造同行/市占率数据」。
     */
    @SuppressWarnings("unchecked")
    public String promptBlock(Map<String, Object> data) {
        StringBuilder sb = new StringBuilder();
        sb.append("【产业链与行业地位数据】（来源：同花顺二级行业成分 + 本地行情快照 + 东方财富财报）\n");
        if (data == null || !Boolean.TRUE.equals(data.get("available"))) {
            Object msg = data == null ? null : data.get("message");
            sb.append("暂未获取到该股票的同行业成分/营收数据");
            if (msg != null && !String.valueOf(msg).isEmpty()) {
                sb.append("（").append(msg).append("）");
            }
            sb.append("。产业链上下游可结合公司所属行业/概念与公开常识分析，但同行排名、市占率等数字必须写「数据不足」，严禁编造。\n\n");
            return sb.toString();
        }
        Map<String, Object> industry = (Map<String, Object>) data.get("industry");
        Map<String, Object> val = (Map<String, Object>) data.get("valuation");
        Map<String, Object> rev = (Map<String, Object>) data.get("revenue");
        List<Map<String, Object>> peers = (List<Map<String, Object>>) data.get("peers");

        if (industry != null) {
            sb.append("所属行业：").append(industry.get("name"))
                    .append("（同花顺二级行业，行业代码 ").append(industry.get("code"))
                    .append("，行业内公司 ").append(industry.get("peerCount")).append(" 家）\n");
        }
        if (data.get("dataDay") != null) {
            sb.append("行情数据日期：").append(data.get("dataDay")).append('\n');
        }
        if (val != null) {
            sb.append("市值地位：总市值 ").append(numOrDash(val.get("totalMv"))).append(" 亿元");
            if (val.get("floatMv") != null) {
                sb.append("（流通市值 ").append(numOrDash(val.get("floatMv"))).append(" 亿元）");
            }
            if (val.get("rankInIndustry") != null) {
                sb.append("；行业内市值排名 第 ").append(val.get("rankInIndustry")).append("/")
                        .append(val.get("rankedCount")).append(" 名");
            }
            if (val.get("sharePct") != null) {
                sb.append("；市值占行业合计 ").append(val.get("sharePct")).append("%（行业合计 ")
                        .append(numOrDash(val.get("industryTotalMv"))).append(" 亿元）");
            }
            sb.append('\n');
        }
        if (rev != null) {
            sb.append("营收与市占率（样本口径估算，非官方统计）：");
            if (rev.get("period") != null) {
                sb.append("报告期 ").append(rev.get("period")).append("；");
            }
            if (rev.get("companyRevenue") != null) {
                sb.append("公司营收 ").append(numOrDash(rev.get("companyRevenue"))).append(" 亿元");
                if (rev.get("companyRevenueYoy") != null) {
                    sb.append("（同比 ").append(fmtSigned(rev.get("companyRevenueYoy"))).append("%）");
                }
                sb.append("；");
            }
            if (rev.get("sharePct") != null) {
                sb.append("营收占样本合计 ").append(rev.get("sharePct")).append("%");
                if (rev.get("rankInSample") != null) {
                    sb.append("，样本内排名 第 ").append(rev.get("rankInSample")).append("/")
                            .append(rev.get("sampleCount"));
                }
                sb.append("（样本 ").append(rev.get("sampleCount")).append(" 家，样本合计营收 ")
                        .append(numOrDash(rev.get("sampleTotalRevenue"))).append(" 亿元）");
            } else {
                sb.append("同行业营收数据暂未获取，市占率只能说明数据不足，不得编造");
            }
            sb.append('\n');
        }
        if (peers != null && !peers.isEmpty()) {
            sb.append("同行业主要公司（按总市值排序，含本公司标记）：\n");
            for (Map<String, Object> p : peers) {
                sb.append("- ").append(p.get("code")).append(' ').append(p.get("name"));
                if (Boolean.TRUE.equals(p.get("isTarget"))) {
                    sb.append("（本公司）");
                }
                sb.append(" | 总市值 ").append(numOrDash(p.get("totalMv"))).append(" 亿元");
                sb.append(" | 市值占行业 ").append(numOrDash(p.get("mvSharePct"))).append("%");
                if (p.get("revenue") != null) {
                    sb.append(" | 营收 ").append(numOrDash(p.get("revenue"))).append(" 亿元");
                    if (p.get("revenueYoy") != null) {
                        sb.append("（同比 ").append(fmtSigned(p.get("revenueYoy"))).append("%）");
                    }
                    sb.append(" | 营收占样本 ").append(numOrDash(p.get("revenueSharePct"))).append("%");
                } else {
                    sb.append(" | 营收 暂无");
                }
                sb.append('\n');
            }
        }
        if (data.get("methodNote") != null) {
            sb.append("口径说明：").append(data.get("methodNote")).append("。报告中引用市占率时必须注明为样本口径估算。\n");
        }
        sb.append('\n');
        return sb.toString();
    }

    // ================================================================
    // 营收抓取（东方财富数据中心，批量一次请求，带缓存）
    // ================================================================

    private Map<String, List<Map<String, Object>>> fetchRevenues(List<String> codes) {
        Map<String, List<Map<String, Object>>> out = new HashMap<String, List<Map<String, Object>>>();
        if (codes == null || codes.isEmpty()) {
            return out;
        }
        String cacheKey = new TreeSet<String>(codes).toString();
        RevCache ce = revCache.get(cacheKey);
        if (ce != null && !ce.expired()) {
            return ce.data;
        }
        try {
            StringBuilder in = new StringBuilder();
            for (String c : codes) {
                if (in.length() > 0) {
                    in.append(',');
                }
                in.append("\"").append(secucode(c)).append("\"");
            }
            HttpUrl url = HttpUrl.parse("https://datacenter-web.eastmoney.com/api/data/v1/get")
                    .newBuilder()
                    .addQueryParameter("reportName", "RPT_F10_FINANCE_MAINFINADATA")
                    .addQueryParameter("columns", "SECUCODE,REPORT_DATE,REPORT_DATE_NAME,TOTALOPERATEREVE,TOTALOPERATEREVETZ")
                    .addQueryParameter("filter", "(SECUCODE in (" + in + "))")
                    .addQueryParameter("pageNumber", "1")
                    .addQueryParameter("pageSize", String.valueOf(Math.min(200, codes.size() * 4)))
                    .addQueryParameter("sortColumns", "REPORT_DATE")
                    .addQueryParameter("sortTypes", "-1")
                    .addQueryParameter("source", "WEB")
                    .addQueryParameter("client", "WEB")
                    .build();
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
                JSONObject result = root == null ? null : root.getJSONObject("result");
                JSONArray rows = result == null ? null : result.getJSONArray("data");
                if (rows == null) {
                    return out;
                }
                for (int i = 0; i < rows.size(); i++) {
                    JSONObject r = rows.getJSONObject(i);
                    String secu = r.getString("SECUCODE");
                    if (secu == null) {
                        continue;
                    }
                    String c = secu.contains(".") ? secu.substring(0, secu.indexOf('.')) : secu;
                    List<Map<String, Object>> list = out.get(c);
                    if (list == null) {
                        list = new ArrayList<Map<String, Object>>();
                        out.put(c, list);
                    }
                    if (list.size() >= 4) {
                        continue;
                    }
                    Map<String, Object> row = new LinkedHashMap<String, Object>();
                    row.put("period", r.getString("REPORT_DATE_NAME"));
                    Double revenue = scale(r.get("TOTALOPERATEREVE"), 1e8);
                    row.put("revenue", revenue);
                    row.put("revenueYoy", dbl(r.get("TOTALOPERATEREVETZ")));
                    list.add(row);
                }
            }
        } catch (Exception e) {
            log.debug("[产业链] 同行业营收抓取失败 {}", e.getMessage());
        }
        if (!out.isEmpty()) {
            revCache.put(cacheKey, new RevCache(out));
        }
        return out;
    }

    // ================================================================
    // 工具
    // ================================================================

    private static String secucode(String code) {
        if (code == null) {
            return "";
        }
        if (code.startsWith("6")) {
            return code + ".SH";
        }
        if (code.startsWith("4") || code.startsWith("8") || code.startsWith("92")) {
            return code + ".BJ";
        }
        return code + ".SZ";
    }

    private static Double dbl(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return Double.isNaN(d) || Double.isInfinite(d) ? null : d;
        }
        try {
            String s = String.valueOf(v).trim();
            if (s.isEmpty() || "-".equals(s)) {
                return null;
            }
            return Double.parseDouble(s);
        } catch (Exception e) {
            return null;
        }
    }

    private static Double scale(Object v, double divisor) {
        Double d = dbl(v);
        return d == null ? null : round2(d / divisor);
    }

    private static Double round2OrNull(Double v) {
        return v == null ? null : round2(v);
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private static String str(Object o) {
        return o == null ? "" : String.valueOf(o);
    }

    private static String numOrDash(Object v) {
        Double d = dbl(v);
        if (d == null) {
            return "—";
        }
        String s = String.format("%.2f", d);
        if (s.contains(".")) {
            s = s.replaceAll("0+$", "").replaceAll("\\.$", "");
        }
        return s;
    }

    private static String fmtSigned(Object v) {
        Double d = dbl(v);
        if (d == null) {
            return "—";
        }
        return String.format("%+.2f", d);
    }
}
