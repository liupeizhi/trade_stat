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
 * 新浪财经行情（备用数据源）。
 *
 * 接口：<pre>
 * https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData
 *   ?symbol=sz002275&amp;scale=240&amp;ma=no&amp;datalen=60
 * </pre>
 * 返回 [{day, open, high, low, close, volume}, ...]
 *
 * 限制：
 * - **只提供不复权数据**，因此仅 fqt=0 时可用
 * - 只能按「最近 N 条」取（datalen），不能指定起止日期；这里按区间天数估算 N
 * - datalen 实测 1800 正常，2000 起返回空；超过上限时接口会**截断**成近期一段，
 *   所以超长区间宁可放弃，交给下一个数据源
 */
@Component
@Slf4j
public class SinaQuotationProvider implements QuotationProvider {

    private static final String URL =
            "https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData"
                    + "?symbol=%s&scale=240&ma=no&datalen=%d";

    /** 接口单次上限（实测 1800 可用，2000 返回空） */
    private static final int MAX_DATALEN = 1800;

    @Override
    public String name() {
        return "新浪";
    }

    @Override
    public boolean supports(int fqt) {
        // 新浪这个接口只给不复权数据
        return fqt == 0;
    }

    @Override
    public List<StockQuotation> fetchKline(String code, String start, String end, int fqt) {
        List<StockQuotation> result = new ArrayList<>();
        if (!supports(fqt)) {
            return result;
        }
        String symbol = QuotationSupport.marketPrefix(code) + code;

        // 按自然日跨度估算需要的条数（交易日约占 5/7），再留 20% 余量
        long spanDays;
        try {
            spanDays = ChronoUnit.DAYS.between(LocalDate.parse(start), LocalDate.parse(end)) + 1;
        } catch (Exception e) {
            spanDays = 60;
        }
        int datalen = (int) Math.min(MAX_DATALEN, Math.max(30, Math.ceil(spanDays * 5.0 / 7 * 1.2)));

        // 区间所需条数超过接口上限时，拿到的必然是**被截断**的近期数据，
        // 截断数据会让持仓计算丢掉早期历史。这种情况直接放弃，交给后面的数据源。
        if (spanDays * 5.0 / 7 * 1.2 > MAX_DATALEN) {
            log.debug("[新浪] 请求跨度过长（约需 {} 条 > 上限 {}），跳过 code={}",
                    Math.ceil(spanDays * 5.0 / 7 * 1.2), MAX_DATALEN, code);
            return result;
        }

        String url = String.format(URL, symbol, datalen);

        JSONArray rows = fetchArray(url);
        if (rows == null) {
            log.warn("[新浪] 无响应 code={}", code);
            return result;
        }
        for (int i = 0; i < rows.size(); i++) {
            JSONObject r = rows.getJSONObject(i);
            if (r == null) {
                continue;
            }
            String day = r.getString("day");
            if (day == null || day.compareTo(start) < 0 || day.compareTo(end) > 0) {
                continue;
            }
            result.add(QuotationSupport.build(
                    code, day,
                    QuotationSupport.dec(r.getString("open")),
                    QuotationSupport.dec(r.getString("high")),
                    QuotationSupport.dec(r.getString("low")),
                    QuotationSupport.dec(r.getString("close")),
                    QuotationSupport.dec(r.getString("volume"))
            ));
        }
        return result;
    }

    /** 新浪这个接口返回的是裸 JSON 数组，不是对象，需要单独解析 */
    private JSONArray fetchArray(String url) {
        String body = EastMoneyHttpUtil.getBody(url);
        if (body == null || body.trim().isEmpty()) {
            return null;
        }
        String text = body.trim();
        // 兼容 JSONP 包裹
        if (!text.startsWith("[")) {
            int l = text.indexOf('(');
            int r = text.lastIndexOf(')');
            if (l >= 0 && r > l) {
                text = text.substring(l + 1, r);
            }
        }
        try {
            return JSONArray.parseArray(text);
        } catch (Exception e) {
            log.warn("[新浪] 解析失败: {}", e.getMessage());
            return null;
        }
    }
}
