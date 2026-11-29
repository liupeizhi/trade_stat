package com.doorway.tradememo.quotation;

import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.utils.EastMoneyHttpUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/**
 * 腾讯行情（备用数据源）。
 *
 * 接口：<pre>
 * https://web.ifzq.gtimg.cn/appstock/app/fqkline/get
 *   ?param=sz002275,day,2026-01-01,2026-11-29,320,qfq
 * </pre>
 * 返回 data.sz002275.qfqday / hfqday / day，每条为
 * [日期, 开盘, 收盘, 最高, 最低, 成交量]
 *
 * 支持前复权(qfq) / 后复权(hfq) / 不复权(day)，是能力最完整的备用源。
 */
@Component
@Slf4j
public class TencentQuotationProvider implements QuotationProvider {

    private static final String URL =
            "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=%s,day,%s,%s,%d,%s";

    /**
     * 单次最多取多少条。
     *
     * 实测（600789 2012-06-20~2026-11-29）：count=2000 正常返回 2000 条，
     * count=3000/4000 直接返回空 data。所以不能一次要太多，超长区间必须分页。
     */
    private static final int PAGE_SIZE = 2000;

    /** 最多翻几页（2000 条/页 ≈ 8 年，6 页够覆盖 40 年） */
    private static final int MAX_PAGES = 6;

    @Override
    public String name() {
        return "腾讯";
    }

    @Override
    public boolean supports(int fqt) {
        return fqt == 0 || fqt == 1 || fqt == 2;
    }

    @Override
    public List<StockQuotation> fetchKline(String code, String start, String end, int fqt) {
        List<StockQuotation> result = new ArrayList<>();
        if (!supports(fqt)) {
            return result;
        }
        String symbol = QuotationSupport.marketPrefix(code) + code;
        String fq = fqt == 1 ? "qfq" : fqt == 2 ? "hfq" : "";

        // 分页倒着取：接口的 count 超过约 2000 会直接返回空，所以一次只取一页，
        // 拿不到 start 就把 end 往前挪继续翻页。（早期写死 count=640，直接把
        // 002531 的 2022~2024 行情砍掉，导致持仓计算丢两年历史。）
        String cursorEnd = end;
        for (int page = 0; page < MAX_PAGES; page++) {
            if (cursorEnd.compareTo(start) < 0) {
                break;
            }
            List<StockQuotation> chunk = fetchPage(symbol, code, start, cursorEnd, fqt, fq);
            if (chunk.isEmpty()) {
                break;
            }
            // 接口按日期升序返回，前插保证整体仍有序列
            result.addAll(0, chunk);
            String firstDay = chunk.get(0).getDay();
            if (firstDay == null || firstDay.compareTo(start) <= 0) {
                break;
            }
            cursorEnd = LocalDate.parse(firstDay).minusDays(1).toString();
        }
        return result;
    }

    /** 取单页（[start, pageEnd] 内最多 PAGE_SIZE 条） */
    private List<StockQuotation> fetchPage(String symbol, String code, String start, String pageEnd,
                                           int fqt, String fq) {
        List<StockQuotation> page = new ArrayList<>();

        long spanDays;
        try {
            spanDays = ChronoUnit.DAYS.between(LocalDate.parse(start), LocalDate.parse(pageEnd)) + 1;
        } catch (Exception e) {
            spanDays = 365;
        }
        int count = (int) Math.min(PAGE_SIZE, Math.max(30, Math.ceil(spanDays * 5.0 / 7 * 1.2)));

        String url = String.format(URL, symbol, start, pageEnd, count, fq);

        JSONObject root = EastMoneyHttpUtil.getJson(url);
        if (root == null) {
            log.warn("[腾讯] 无响应 code={} {}~{}", code, start, pageEnd);
            return page;
        }
        Object dataObj = root.get("data");
        if (!(dataObj instanceof JSONObject)) {
            return page;
        }
        JSONObject data = (JSONObject) dataObj;
        Object nodeObj = data.get(symbol);
        // 部分标的（尤其 ETF/停牌）返回的是空数组而不是对象，直接跳过避免 ClassCastException
        if (!(nodeObj instanceof JSONObject)) {
            log.debug("[腾讯] {} 无有效节点（{}）", symbol, nodeObj == null ? "null" : nodeObj.getClass().getSimpleName());
            return page;
        }
        JSONObject node = (JSONObject) nodeObj;
        // 键名随复权类型变化：qfqday / hfqday / day
        Object rowsObj = node.get(fqt == 1 ? "qfqday" : fqt == 2 ? "hfqday" : "day");
        if (!(rowsObj instanceof JSONArray)) {
            return page;
        }
        JSONArray rows = (JSONArray) rowsObj;
        for (int i = 0; i < rows.size(); i++) {
            JSONArray r = rows.getJSONArray(i);
            if (r == null || r.size() < 6) {
                continue;
            }
            String day = r.getString(0);
            if (day == null || day.compareTo(start) < 0 || day.compareTo(pageEnd) > 0) {
                continue;
            }
            page.add(QuotationSupport.build(
                    code, day,
                    QuotationSupport.dec(r.getString(1)),   // open
                    QuotationSupport.dec(r.getString(3)),   // high
                    QuotationSupport.dec(r.getString(4)),   // low
                    QuotationSupport.dec(r.getString(2)),   // close
                    QuotationSupport.sharesFromLots(QuotationSupport.dec(r.getString(5)))  // 手 → 股
            ));
        }
        return page;
    }
}
