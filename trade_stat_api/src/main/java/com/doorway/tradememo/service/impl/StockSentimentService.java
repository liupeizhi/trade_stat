package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import lombok.extern.slf4j.Slf4j;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.stereotype.Service;
import org.springframework.web.util.HtmlUtils;

import java.nio.charset.Charset;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 个股舆情：抓取东方财富股吧 + 新浪股吧的近期帖子标题，按关键词统计多空比例。
 *
 * 抓不到 / 被限流时返回空结果并说明原因，不影响 AI 分析主流程。
 * 结果按股票缓存 5 分钟（refresh=1 强制刷新）。
 */
@Slf4j
@Service
public class StockSentimentService {

    private static final String UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    private static final long TTL_MS = 5 * 60 * 1000L;
    private static final int EM_PAGES = 2;
    private static final int SINA_PAGES = 2;

    private static final String[] BULL_WORDS = {
            "看多", "看涨", "看高", "看好", "买入", "加仓", "满仓", "重仓", "抄底", "补仓", "建仓",
            "利好", "大涨", "涨停", "暴涨", "飙升", "拉升", "上攻", "突破", "反弹", "反转", "企稳",
            "走强", "强势", "新高", "起飞", "主升", "牛股", "牛市", "赚钱", "翻倍", "翻番", "发财",
            "低估", "便宜", "机会", "增持", "回购", "分红", "超预期", "预增", "扭亏", "龙头", "补涨",
            "吸筹", "长线", "持有", "价值投资", "高开", "红盘", "收涨", "上涨", "涨了", "会涨", "能涨",
            "要涨", "多头", "冲高", "企稳回升", "强势反弹", "触底", "见底"
    };

    private static final String[] BEAR_WORDS = {
            "看空", "看跌", "看低", "不看好", "卖出", "清仓", "减仓", "割肉", "套牢", "被套", "解套",
            "止损", "利空", "大跌", "暴跌", "跌停", "闪崩", "跳水", "跌破", "破位", "下跌", "跌了",
            "会跌", "能跌", "要跌", "阴跌", "走弱", "垃圾", "骗子", "圈钱", "减持", "质押", "亏损",
            "预亏", "退市", "风险", "泡沫", "高估", "接盘", "韭菜", "诱多", "出货", "砸盘", "崩盘",
            "熊市", "空头", "空单", "绿盘", "收跌", "别买", "别碰", "骗炮", "爆雷", "商誉", "立案",
            "处罚", "违规", "问询", "监管", "解禁", "快跑", "赶紧跑", "危险", "警惕", "崩了", "完了",
            "亏钱", "亏了", "套人", "洗盘", "出货"
    };

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build();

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

    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();

    // ================================================================
    // 对外接口
    // ================================================================

    public Map<String, Object> snapshot(String code) {
        CacheEntry e = cache.get(code);
        if (e != null && !e.expired()) {
            return e.data;
        }
        Map<String, Object> data = load(code);
        cache.put(code, new CacheEntry(data));
        return data;
    }

    public void invalidate(String code) {
        cache.remove(code);
    }

    /** 给 AI 提示词用的舆情数据块（缺失时返回空串） */
    public String promptBlock(Map<String, Object> snap) {
        if (snap == null) {
            return "";
        }
        int total = intVal(snap.get("total"));
        if (total == 0) {
            Object msg = snap.get("message");
            return "【舆情数据】暂未抓取到股吧评论" + (msg == null ? "" : "（" + msg + "）") + "\n\n";
        }
        StringBuilder sb = new StringBuilder();
        sb.append("【舆情数据】（来源：东方财富股吧 + 新浪股吧 + 腾讯自选股近期帖子，共 ").append(total)
                .append(" 条；后端按关键词分类多空，仅供参考）\n");
        sb.append("- 多空统计：看多 ").append(intVal(snap.get("bullish"))).append(" 条（")
                .append(fmtPct(snap.get("bullPct"))).append("）、中性 ").append(intVal(snap.get("neutral"))).append(" 条（")
                .append(fmtPct(snap.get("neutralPct"))).append("）、看空 ").append(intVal(snap.get("bearish"))).append(" 条（")
                .append(fmtPct(snap.get("bearPct"))).append("）；多空比（看多/(看多+看空)）")
                .append(fmtPct(snap.get("bullRatio"))).append("，舆情倾向：").append(snap.get("label")).append("\n");
        Object platforms = snap.get("platforms");
        if (platforms instanceof List) {
            for (Object o : (List<?>) platforms) {
                Map<?, ?> p = (Map<?, ?>) o;
                sb.append("- ").append(p.get("name")).append("：").append(intVal(p.get("count"))).append(" 条");
                if (Boolean.TRUE.equals(p.get("available"))) {
                    sb.append("（看多 ").append(intVal(p.get("bullish")))
                            .append(" / 中性 ").append(intVal(p.get("neutral")))
                            .append(" / 看空 ").append(intVal(p.get("bearish"))).append("）");
                } else if (p.get("message") != null) {
                    sb.append("（").append(p.get("message")).append("）");
                }
                sb.append("\n");
            }
        }
        Object kw = snap.get("keywords");
        if (kw instanceof Map) {
            Map<?, ?> km = (Map<?, ?>) kw;
            List<?> bullKw = (List<?>) km.get("bullish");
            List<?> bearKw = (List<?>) km.get("bearish");
            if (bullKw != null && !bullKw.isEmpty()) {
                sb.append("- 高频看多词：").append(joinKw(bullKw)).append("\n");
            }
            if (bearKw != null && !bearKw.isEmpty()) {
                sb.append("- 高频看空词：").append(joinKw(bearKw)).append("\n");
            }
        }
        Object samples = snap.get("samples");
        if (samples instanceof List && !((List<?>) samples).isEmpty()) {
            sb.append("- 代表性帖子标题（最多 15 条，只能引用这些标题，不得编造）：\n");
            for (Object o : (List<?>) samples) {
                Map<?, ?> p = (Map<?, ?>) o;
                String s = String.valueOf(p.get("sentiment"));
                String tag = "bull".equals(s) ? "看多" : "bear".equals(s) ? "看空" : "中性";
                sb.append("  - [").append(tag).append("] ").append(p.get("title"))
                        .append("（").append(p.get("platformName"));
                Object time = p.get("time");
                if (time != null && !String.valueOf(time).isEmpty()) {
                    sb.append(' ').append(time);
                }
                sb.append("）\n");
            }
        }
        sb.append("\n");
        return sb.toString();
    }

    // ================================================================
    // 抓取
    // ================================================================

    private Map<String, Object> load(String code) {
        List<Map<String, Object>> posts = new ArrayList<>();
        List<Map<String, Object>> platforms = new ArrayList<>();

        List<Map<String, Object>> em = fetchEastMoney(code);
        posts.addAll(em);
        List<Map<String, Object>> sina = fetchSina(code);
        posts.addAll(sina);
        List<Map<String, Object>> tencent = fetchTencent(code);
        posts.addAll(tencent);
        Map<String, Object> txVotes = fetchTencentVotes(code);

        // 关键词分类 + 关键词频次
        Map<String, Integer> bullKw = new LinkedHashMap<>();
        Map<String, Integer> bearKw = new LinkedHashMap<>();
        int bull = 0;
        int bear = 0;
        int neutral = 0;
        for (Map<String, Object> p : posts) {
            String title = String.valueOf(p.get("title"));
            int b = 0;
            int s = 0;
            for (String w : BULL_WORDS) {
                if (title.contains(w)) {
                    b++;
                    bullKw.merge(w, 1, Integer::sum);
                }
            }
            for (String w : BEAR_WORDS) {
                if (title.contains(w)) {
                    s++;
                    bearKw.merge(w, 1, Integer::sum);
                }
            }
            String sent = b > s ? "bull" : s > b ? "bear" : "neutral";
            p.put("sentiment", sent);
            if ("bull".equals(sent)) {
                bull++;
            } else if ("bear".equals(sent)) {
                bear++;
            } else {
                neutral++;
            }
        }
        if (!em.isEmpty()) {
            platforms.add(platformStat("eastmoney", "东方财富股吧", em, "", true));
        } else {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("key", "eastmoney");
            p.put("name", "东方财富股吧");
            p.put("available", false);
            p.put("count", 0);
            p.put("message", "暂无数据或接口受限");
            platforms.add(p);
        }
        if (!sina.isEmpty()) {
            platforms.add(platformStat("sina", "新浪股吧", sina, "", true));
        } else {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("key", "sina");
            p.put("name", "新浪股吧");
            p.put("available", false);
            p.put("count", 0);
            p.put("message", "暂无数据或接口受限");
            platforms.add(p);
        }
        if (!tencent.isEmpty()) {
            Map<String, Object> tp = platformStat("tencent", "腾讯自选股", tencent, "", true);
            if (txVotes != null) {
                tp.put("votesBull", txVotes.get("kanduo"));
                tp.put("votesBear", txVotes.get("kankong"));
                tp.put("voteSection", txVotes.get("section"));
            }
            platforms.add(tp);
        } else {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("key", "tencent");
            p.put("name", "腾讯自选股");
            p.put("available", false);
            p.put("count", 0);
            p.put("message", "暂无数据或接口受限");
            platforms.add(p);
        }
        int total = posts.size();
        int directional = bull + bear;
        int bullRatio = directional == 0 ? 50 : (int) Math.round(bull * 100.0 / directional);
        String label = bullRatio >= 65 ? "看多" : bullRatio >= 55 ? "偏多" : bullRatio > 45 ? "中性"
                : bullRatio > 35 ? "偏空" : "看空";

        // 代表性帖子：两个平台各取互动量靠前的（东财 10 条 + 新浪 5 条），按发布时间倒序展示
        List<Map<String, Object>> samples = new ArrayList<>();
        samples.addAll(topByEngagement(em, 10));
        samples.addAll(topByEngagement(sina, 5));
        samples.addAll(topByEngagement(tencent, 5));
        samples.sort((a, b) -> String.valueOf(b.get("time")).compareTo(String.valueOf(a.get("time"))));

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("code", code);
        out.put("updatedAt", LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
        out.put("total", total);
        out.put("bullish", bull);
        out.put("bearish", bear);
        out.put("neutral", neutral);
        out.put("bullPct", total == 0 ? 0 : round(bull * 100.0 / total));
        out.put("bearPct", total == 0 ? 0 : round(bear * 100.0 / total));
        out.put("neutralPct", total == 0 ? 0 : round(neutral * 100.0 / total));
        out.put("bullRatio", bullRatio);
        out.put("label", label);
        out.put("platforms", platforms);
        Map<String, Object> kw = new LinkedHashMap<>();
        kw.put("bullish", topKeywords(bullKw));
        kw.put("bearish", topKeywords(bearKw));
        out.put("keywords", kw);
        out.put("samples", samples);
        out.put("posts", posts);
        if (total == 0) {
            out.put("message", "东方财富股吧 / 新浪股吧 / 腾讯自选股均未获取到帖子");
        }
        return out;
    }

    private static List<Map<String, Object>> topByEngagement(List<Map<String, Object>> posts, int n) {
        List<Map<String, Object>> list = new ArrayList<>(posts);
        list.sort((a, b) -> Double.compare(
                numVal(b.get("clicks")) + numVal(b.get("replies")) * 10,
                numVal(a.get("clicks")) + numVal(a.get("replies")) * 10));
        return list.size() > n ? new ArrayList<>(list.subList(0, n)) : list;
    }

    private Map<String, Object> platformStat(String key, String name, List<Map<String, Object>> posts,
                                             String message, boolean available) {
        int bull = 0;
        int bear = 0;
        int neutral = 0;
        long clicks = 0;
        for (Map<String, Object> p : posts) {
            Object s = p.get("sentiment");
            if ("bull".equals(s)) {
                bull++;
            } else if ("bear".equals(s)) {
                bear++;
            } else {
                neutral++;
            }
            clicks += (long) numVal(p.get("clicks"));
        }
        int directional = bull + bear;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("key", key);
        m.put("name", name);
        m.put("available", available);
        m.put("count", posts.size());
        m.put("bullish", bull);
        m.put("bearish", bear);
        m.put("neutral", neutral);
        m.put("bullRatio", directional == 0 ? 50 : (int) Math.round(bull * 100.0 / directional));
        m.put("clicks", clicks);
        if (!available && message != null && !message.isEmpty()) {
            m.put("message", message);
        }
        return m;
    }

    /** 东方财富股吧：webarticlelist 接口，50 条/页 */
    private List<Map<String, Object>> fetchEastMoney(String code) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (int page = 1; page <= EM_PAGES; page++) {
            String url = "https://gbapi.eastmoney.com/webarticlelist/api/Article/Articlelist?code=" + code
                    + "&type=0&sorttype=1&p=" + page + "&ps=50"
                    + "&deviceid=0&userid=0&version=200&product=Guba&plat=Web&ip=1.1.1.1&token=&ctoken=&ut=&source=Web";
            JSONObject json = getJson(url);
            JSONArray re = json == null ? null : json.getJSONArray("re");
            if (re == null || re.isEmpty()) {
                break;
            }
            int before = out.size();
            for (int i = 0; i < re.size(); i++) {
                JSONObject o = re.getJSONObject(i);
                if (o == null) {
                    continue;
                }
                String title = o.getString("post_title");
                if (title == null || title.trim().isEmpty()) {
                    continue;
                }
                Map<String, Object> p = new LinkedHashMap<>();
                p.put("platform", "eastmoney");
                p.put("platformName", "东方财富股吧");
                p.put("title", clean(title));
                p.put("author", o.getString("user_nickname"));
                p.put("time", o.getString("post_publish_time"));
                p.put("clicks", o.getLongValue("post_click_count"));
                p.put("replies", o.getLongValue("post_comment_count"));
                p.put("url", "https://guba.eastmoney.com/news," + code + "," + o.getString("post_id") + ".html");
                out.add(p);
            }
            if (out.size() == before) {
                break;
            }
            sleep(80);
        }
        return out;
    }

    private static final Pattern SINA_ROW = Pattern.compile("<tr class=\"\">(.*?)</tr>", Pattern.DOTALL);
    private static final Pattern SINA_TID = Pattern.compile("s=thread&tid=(\\d+)&bid=\\d+");
    private static final Pattern SINA_TITLE = Pattern.compile("linkblack f14\">([^<]+)</a>");
    private static final Pattern SINA_AUTHOR = Pattern.compile("<div class=\"author\"><a[^>]*>([^<]+)</a>");
    private static final Pattern SINA_CLICK = Pattern.compile("<td><span class=\"red\">([^<]+)</span></td>\\s*<td><span class=\"red\">([^<]+)</span></td>");
    private static final Pattern SINA_TIME = Pattern.compile("<td>([^<]+)</td>\\s*$");

    /** 腾讯自选股：webRssService 评论列表（固定 10 条），content 在 subject_dict 里 */
    private List<Map<String, Object>> fetchTencent(String code) {
        List<Map<String, Object>> out = new ArrayList<>();
        String sid = txCode(code);
        String url = "https://proxy.finance.qq.com/group/newstockgroup/webRssService/getWebRssList2?login_type=no"
                + "&_appName=web&stock_id=" + sid + "&openid=anonymous";
        JSONObject json = getTencentJson(url);
        JSONObject data = json == null ? null : json.getJSONObject("data");
        JSONArray rssList = data == null ? null : data.getJSONArray("rss_list");
        JSONObject subjectDict = data == null ? null : data.getJSONObject("subject_dict");
        if (rssList == null || subjectDict == null) {
            return out;
        }
        for (int i = 0; i < rssList.size(); i++) {
            JSONObject r = rssList.getJSONObject(i);
            if (r == null) {
                continue;
            }
            String subjectId = r.getString("subject_id");
            if (subjectId == null) {
                continue;
            }
            Object subjRaw = subjectDict.get(subjectId);
            if (!(subjRaw instanceof JSONObject)) {
                if (subjRaw instanceof Map) {
                    subjRaw = new JSONObject((Map<String, Object>) subjRaw);
                } else {
                    continue;
                }
            }
            JSONObject subj = (JSONObject) subjRaw;
            String title = subj.getString("content");
            if (title == null) {
                title = subj.getString("title");
            }
            if (title == null) {
                continue;
            }
            // 去掉不可见控制字符和 "[sh600519 贵州茅台]" 前缀
            String cleanTitle = title.replaceAll("[\\u0000-\\u001f]", " ")
                    .replaceAll("^\\s*\\[[^\\]]*\\]\\s*", "")
                    .replaceAll("\\s+", " ").trim();
            if (cleanTitle.isEmpty()) {
                continue;
            }
            if (cleanTitle.length() > 160) {
                cleanTitle = cleanTitle.substring(0, 160) + "…";
            }
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("platform", "tencent");
            p.put("platformName", "腾讯自选股");
            p.put("title", cleanTitle);
            p.put("author", r.getString("user_name") != null ? r.getString("user_name") : subj.getString("user_name"));
            p.put("time", normalizeTxTime(r.getString("created_at") != null ? r.getString("created_at") : subj.getString("created_at")));
            p.put("clicks", r.getLongValue("like_num"));
            p.put("replies", r.getLongValue("comment_cnt"));
            p.put("url", "https://gu.qq.com/" + sid + "/gp");
            out.add(p);
        }
        return out;
    }

    /** 腾讯自选股看多看空投票（近两个月） */
    private Map<String, Object> fetchTencentVotes(String code) {
        String sid = txCode(code);
        String url = "https://proxy.finance.qq.com/group/newstockgroup/webRssService/getAttitudeCount?login_type=no"
                + "&_appName=web&code=" + sid + "&openid=anonymous";
        JSONObject json = getTencentJson(url);
        JSONObject data = json == null ? null : json.getJSONObject("data");
        if (data == null) {
            return null;
        }
        if (data.getLong("kanduo") == null && data.getLong("kankong") == null) {
            return null;
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("kanduo", data.getLongValue("kanduo"));
        m.put("kankong", data.getLongValue("kankong"));
        m.put("section", data.getString("section"));
        return m;
    }

    private static String txCode(String code) {
        if (code == null) {
            return "";
        }
        String prefix = code.startsWith("6") ? "sh"
                : (code.startsWith("4") || code.startsWith("8") || code.startsWith("92")) ? "bj" : "sz";
        return prefix + code;
    }

    /** ISO 时间 2026-12-15T15:10:36+08:00 → 2026-12-15 15:10:36 */
    private static String normalizeTxTime(String raw) {
        if (raw == null) {
            return null;
        }
        String t = raw.trim();
        if (t.length() >= 19 && t.charAt(10) == 'T') {
            return t.substring(0, 10) + " " + t.substring(11, 19);
        }
        return t;
    }

    /** 新浪股吧：服务端渲染 HTML（GBK），30 条/页 */
    private List<Map<String, Object>> fetchSina(String code) {
        List<Map<String, Object>> out = new ArrayList<>();
        String prefix = code.startsWith("6") ? "sh" : (code.startsWith("4") || code.startsWith("8") || code.startsWith("92")) ? "bj" : "sz";
        String name = prefix + code;
        for (int page = 1; page <= SINA_PAGES; page++) {
            String url = "https://guba.sina.com.cn/?s=bar&name=" + name + (page > 1 ? "&page=" + page : "");
            String html = getText(url, Charset.forName("GB18030"));
            if (html == null || html.isEmpty()) {
                break;
            }
            Matcher rm = SINA_ROW.matcher(html);
            int added = 0;
            while (rm.find()) {
                String row = rm.group(1);
                Matcher tm = SINA_TITLE.matcher(row);
                if (!tm.find()) {
                    continue;
                }
                String title = HtmlUtils.htmlUnescape(tm.group(1)).trim();
                if (title.isEmpty()) {
                    continue;
                }
                Map<String, Object> p = new LinkedHashMap<>();
                p.put("platform", "sina");
                p.put("platformName", "新浪股吧");
                p.put("title", clean(title));
                Matcher am = SINA_AUTHOR.matcher(row);
                p.put("author", am.find() ? HtmlUtils.htmlUnescape(am.group(1)).trim() : null);
                Matcher cm = SINA_CLICK.matcher(row);
                long clicks = 0;
                long replies = 0;
                if (cm.find()) {
                    clicks = parseCount(cm.group(1));
                    replies = parseCount(cm.group(2));
                }
                p.put("clicks", clicks);
                p.put("replies", replies);
                Matcher tim = SINA_TIME.matcher(row);
                p.put("time", tim.find() ? normalizeSinaTime(tim.group(1).trim()) : null);
                Matcher tidm = SINA_TID.matcher(row);
                if (tidm.find()) {
                    p.put("url", "https://guba.sina.com.cn/?s=thread&tid=" + tidm.group(1));
                }
                out.add(p);
                added++;
            }
            if (added == 0) {
                break;
            }
            sleep(80);
        }
        return out;
    }

    /** 腾讯自选股接口对 Referer 有校验，必须是 gu.qq.com */
    private JSONObject getTencentJson(String url) {
        Request request = new Request.Builder()
                .url(url)
                .header("User-Agent", UA)
                .header("Referer", "https://gu.qq.com/")
                .header("Origin", "https://gu.qq.com")
                .get()
                .build();
        try (Response resp = client.newCall(request).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                return null;
            }
            String text = new String(resp.body().bytes(), Charset.forName("UTF-8")).trim();
            return JSON.parseObject(text);
        } catch (Exception e) {
            log.debug("[舆情] 腾讯请求失败 url={} err={}", url, e.getMessage());
            return null;
        }
    }

    private JSONObject getJson(String url) {
        String text = getText(url, Charset.forName("UTF-8"));
        if (text == null) {
            return null;
        }
        try {
            return JSON.parseObject(text);
        } catch (Exception e) {
            return null;
        }
    }

    private String getText(String url, Charset charset) {
        Request request = new Request.Builder()
                .url(url)
                .header("User-Agent", UA)
                .header("Referer", "https://guba.eastmoney.com/")
                .get()
                .build();
        try (Response resp = client.newCall(request).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                return null;
            }
            return new String(resp.body().bytes(), charset);
        } catch (Exception e) {
            log.debug("[舆情] 请求失败 url={} err={}", url, e.getMessage());
            return null;
        }
    }

    // ================================================================
    // 工具
    // ================================================================

    private static List<Map<String, Object>> topKeywords(Map<String, Integer> counts) {
        List<Map.Entry<String, Integer>> list = new ArrayList<>(counts.entrySet());
        list.sort((a, b) -> b.getValue().compareTo(a.getValue()));
        List<Map<String, Object>> out = new ArrayList<>();
        for (int i = 0; i < Math.min(8, list.size()); i++) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("word", list.get(i).getKey());
            m.put("count", list.get(i).getValue());
            out.add(m);
        }
        return out;
    }

    private static String joinKw(List<?> list) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < list.size(); i++) {
            Map<?, ?> m = (Map<?, ?>) list.get(i);
            if (i > 0) {
                sb.append("、");
            }
            sb.append(m.get("word"));
        }
        return sb.toString();
    }

    private static long parseCount(String s) {
        if (s == null) {
            return 0;
        }
        String t = s.trim();
        try {
            if (t.endsWith("万")) {
                return (long) (Double.parseDouble(t.substring(0, t.length() - 1)) * 10000);
            }
            return Long.parseLong(t);
        } catch (Exception e) {
            return 0;
        }
    }

    private static String clean(String s) {
        return s.replaceAll("\\s+", " ").trim();
    }

    /** 新浪股吧时间：今天13:59 / 昨天22:10 / 12-15 10:20 → 统一成 yyyy-MM-dd HH:mm */
    private static String normalizeSinaTime(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        String t = raw.trim();
        java.time.LocalDate today = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai"));
        if (t.startsWith("今天")) {
            String hm = t.substring(2).trim();
            return today + (hm.isEmpty() ? "" : " " + padTime(hm));
        }
        if (t.startsWith("昨天")) {
            String hm = t.substring(2).trim();
            return today.minusDays(1) + (hm.isEmpty() ? "" : " " + padTime(hm));
        }
        Matcher md = Pattern.compile("^(\\d{1,2})-(\\d{1,2})\\s+(\\d{1,2}:\\d{2})$").matcher(t);
        if (md.matches()) {
            String mm = md.group(1).length() == 1 ? "0" + md.group(1) : md.group(1);
            String dd = md.group(2).length() == 1 ? "0" + md.group(2) : md.group(2);
            return today.getYear() + "-" + mm + "-" + dd + " " + padTime(md.group(3));
        }
        Matcher cn = Pattern.compile("^(\\d{1,2})月(\\d{1,2})日(?:\\s+(\\d{1,2}:\\d{2}))?$").matcher(t);
        if (cn.matches()) {
            String mm = cn.group(1).length() == 1 ? "0" + cn.group(1) : cn.group(1);
            String dd = cn.group(2).length() == 1 ? "0" + cn.group(2) : cn.group(2);
            String date = today.getYear() + "-" + mm + "-" + dd;
            return cn.group(3) == null ? date : date + " " + padTime(cn.group(3));
        }
        Matcher mdOnly = Pattern.compile("^(\\d{1,2})-(\\d{1,2})$").matcher(t);
        if (mdOnly.matches()) {
            String mm = mdOnly.group(1).length() == 1 ? "0" + mdOnly.group(1) : mdOnly.group(1);
            String dd = mdOnly.group(2).length() == 1 ? "0" + mdOnly.group(2) : mdOnly.group(2);
            return today.getYear() + "-" + mm + "-" + dd;
        }
        if (t.matches("\\d{1,2}:\\d{2}")) {
            return today + " " + padTime(t);
        }
        return t;
    }

    private static String padTime(String hm) {
        String[] parts = hm.split(":");
        if (parts.length != 2) {
            return hm;
        }
        return (parts[0].length() == 1 ? "0" + parts[0] : parts[0]) + ":" + parts[1];
    }

    private static int intVal(Object v) {
        return v instanceof Number ? ((Number) v).intValue() : 0;
    }

    private static double numVal(Object v) {
        return v instanceof Number ? ((Number) v).doubleValue() : 0;
    }

    private static double round(double v) {
        return Math.round(v * 10.0) / 10.0;
    }

    private static String fmtPct(Object v) {
        if (v == null) {
            return "—";
        }
        return String.format("%.1f%%", ((Number) v).doubleValue());
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
