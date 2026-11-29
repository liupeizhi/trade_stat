package com.doorway.tradememo.quotation;

import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.utils.EastMoneyHttpUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/**
 * 同花顺行情（备用数据源）。
 *
 * 接口：<pre>
 * http://d.10jqka.com.cn/v6/line/hs_002275/01/last.js
 * </pre>
 * 返回 JSONP：<pre>
 * quotebridge_v6_line_hs_002275_01_last({
 *   "start":"20090710","num":140,"total":4213,
 *   "data":"20260507,14.17,14.21,13.89,13.95,2658300,38423597.00,0.477,,,0;..."
 * })
 * </pre>
 * 每条：日期(YYYYMMDD), 开, 高, 低, 收, 成交量(股), 成交额(元), 换手率%, ...
 *
 * 限制：
 * - `last.js` 只给最近约 140 个交易日（约 7 个月），区间更早时返回能覆盖的部分
 * - 路径中的 `01` 表示不复权（`02` 前复权、`03` 后复权，视同花顺版本而定）
 */
@Component
@Slf4j
public class ThsQuotationProvider implements QuotationProvider {

    private static final String URL = "http://d.10jqka.com.cn/v6/line/hs_%s/%s/last.js";

    @Override
    public String name() {
        return "同花顺";
    }

    @Override
    public boolean supports(int fqt) {
        return fqt == 0 || fqt == 1 || fqt == 2;
    }

    private String fqPath(int fqt) {
        // 01=不复权 02=前复权 03=后复权
        return fqt == 1 ? "02" : fqt == 2 ? "03" : "01";
    }

    @Override
    public List<StockQuotation> fetchKline(String code, String start, String end, int fqt) {
        List<StockQuotation> result = new ArrayList<>();
        if (!supports(fqt)) {
            return result;
        }
        String url = String.format(URL, code, fqPath(fqt));
        JSONObject root = EastMoneyHttpUtil.getJson(url);
        if (root == null) {
            log.warn("[同花顺] 无响应 code={}", code);
            return result;
        }
        String data = root.getString("data");
        if (data == null || data.isEmpty()) {
            return result;
        }

        String startCompact = QuotationSupport.compact(start);
        String endCompact = QuotationSupport.compact(end);

        for (String record : data.split(";")) {
            if (record.isEmpty()) {
                continue;
            }
            String[] f = record.split(",");
            if (f.length < 6) {
                continue;
            }
            String dayCompact = f[0].trim();
            String day = QuotationSupport.dash(dayCompact);
            if (day == null || day.length() != 10) {
                continue;
            }
            // 用紧凑格式比较，避免格式差异导致漏判
            if (dayCompact.compareTo(startCompact) < 0 || dayCompact.compareTo(endCompact) > 0) {
                continue;
            }
            // 日期不能晚于今天（接口末条可能含当日占位）
            if (day.compareTo(LocalDate.now().toString()) > 0) {
                continue;
            }
            result.add(QuotationSupport.build(
                    code, day,
                    QuotationSupport.dec(f[1]),   // open
                    QuotationSupport.dec(f[2]),   // high
                    QuotationSupport.dec(f[3]),   // low
                    QuotationSupport.dec(f[4]),   // close
                    QuotationSupport.dec(f[5])    // volume(股)
            ));
        }
        return result;
    }
}
