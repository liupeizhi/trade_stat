package com.doorway.tradememo.quotation;

import lombok.extern.slf4j.Slf4j;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.UUID;

/**
 * 数据源实现共用的小工具。
 */
@Slf4j
public final class QuotationSupport {

    public static final DateTimeFormatter FMT_YMD = DateTimeFormatter.ofPattern("yyyy-MM-dd");
    public static final DateTimeFormatter FMT_YMD_COMPACT = DateTimeFormatter.ofPattern("yyyyMMdd");

    private QuotationSupport() {
    }

    /**
     * 6 位代码 → 市场前缀（sz / sh / bj）。
     *
     * 注意代码段分布（不能只看首字符是不是 6）：
     *   沪市：60/68 股票、51x/52x/56x/58x ETF/LOF、90x B股、000001 等指数另论
     *   深市：00/30 股票、15x/16x 基金、20x B股
     *   北交所：43/83/87/88 开头，以及 2024 年起的 920xxx
     */
    public static String marketPrefix(String code) {
        if (code == null || code.length() < 2) {
            return "sz";
        }
        // 北交所优先判断（92 开头若不先判断会被 9 开头的沪市规则吞掉）
        if (code.startsWith("4") || code.startsWith("8") || code.startsWith("92")) {
            return "bj";
        }
        // 沪市：60/68 股票、5x ETF/LOF、90 B股
        if (code.startsWith("6") || code.startsWith("5") || code.startsWith("9")) {
            return "sh";
        }
        // 其余（00/30 股票、15/16 基金、20 B股）走深市
        return "sz";
    }

    /** 东方财富 secid：1=沪市，0=深市/北交所 */
    public static String eastMoneySecid(String code) {
        return ("sh".equals(marketPrefix(code)) ? "1." : "0.") + code;
    }

    /** yyyy-MM-dd → yyyyMMdd */
    public static String compact(String day) {
        return day == null ? null : day.replace("-", "");
    }

    /** yyyyMMdd → yyyy-MM-dd */
    public static String dash(String day) {
        if (day == null || day.length() != 8) {
            return day;
        }
        return day.substring(0, 4) + "-" + day.substring(4, 6) + "-" + day.substring(6, 8);
    }

    public static String today() {
        return LocalDate.now().format(FMT_YMD);
    }

    public static BigDecimal dec(String v) {
        if (v == null) {
            return null;
        }
        String s = v.trim();
        if (s.isEmpty() || "-".equals(s)) {
            return null;
        }
        try {
            return new BigDecimal(s);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    public static BigDecimal dec(double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) {
            return null;
        }
        return BigDecimal.valueOf(v);
    }

    /**
     * 手 → 股。
     *
     * 东财、腾讯的成交量单位是「手」（1 手 = 100 股），新浪、同花顺是「股」。
     * 库里的 turnover 统一按 **股** 存（与改造前的口径一致：原代码对东财 ×100），
     * 因此东财/腾讯解析时要乘 100，否则同一只股票在不同数据源间会差 100 倍。
     */
    public static BigDecimal sharesFromLots(BigDecimal lots) {
        return lots == null ? null : lots.multiply(BigDecimal.valueOf(100));
    }

    /** 安全除法，分母为 0 返回 0 */
    public static BigDecimal rate(BigDecimal num, BigDecimal den, int scale) {
        if (num == null || den == null || den.signum() == 0) {
            return BigDecimal.ZERO;
        }
        return num.divide(den, scale, RoundingMode.HALF_UP);
    }

    /** 构造一条行情记录（id 用随机值，落库时由唯一索引保证幂等） */
    public static com.doorway.tradememo.domain.StockQuotation build(
            String code, String day,
            BigDecimal open, BigDecimal high, BigDecimal low, BigDecimal close,
            BigDecimal turnover) {
        com.doorway.tradememo.domain.StockQuotation q = new com.doorway.tradememo.domain.StockQuotation();
        q.setId(UUID.randomUUID().toString().replaceAll("-", ""));
        q.setCode(code);
        q.setDay(day);
        q.setOpen(open);
        q.setHigh(high);
        q.setLow(low);
        q.setClose(close);
        q.setTurnover(turnover);
        q.setTurnoverValue(turnover);
        return q;
    }
}
