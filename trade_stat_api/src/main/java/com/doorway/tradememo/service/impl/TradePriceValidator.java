package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.StockIntradayMinute;
import com.doorway.tradememo.mapper.StockDailyKlineMapper;
import com.doorway.tradememo.mapper.StockIntradayMinuteMapper;
import com.doorway.tradememo.quotation.IntradayQuotationService;
import com.doorway.tradememo.quotation.IntradaySeries;
import com.doorway.tradememo.exception.ErrorCodeEnum;
import com.doorway.tradememo.exception.ServiceException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

/**
 * 交易记录价格校验：填写价格需与交易时间点对应的真实价格一致（时间允许 ±1 分钟，价格允许 ±1%）。
 *
 * 真实价格取数顺序：
 * 1. 本地分时归档 stock_intraday_minute（某日某股分钟价）
 * 2. 实时分时接口 IntradayQuotationService.fetchDays（东财 trends2 近 5 日 1 分钟线 / 新浪 5 分钟线兜底）
 * 3. 分钟数据不可用时退回当日日 K 区间校验（最低价 ±1% ~ 最高价 ±1%）
 */
@Slf4j
@Service
public class TradePriceValidator {

    private static final ZoneId BEIJING = ZoneId.of("Asia/Shanghai");
    private static final int TIME_TOLERANCE_MIN = 1;
    private static final double PRICE_TOLERANCE = 0.01;

    @Autowired
    private StockIntradayMinuteMapper minuteMapper;

    @Autowired
    private IntradayQuotationService intradayQuotationService;

    @Autowired
    private StockDailyKlineMapper klineMapper;

    public void validate(String code, java.util.Date tradeTime, BigDecimal price) {
        if (code == null || code.trim().isEmpty() || tradeTime == null || price == null) {
            return;
        }
        Double p = price.doubleValue();
        if (!Double.isFinite(p) || p <= 0) {
            return;
        }
        LocalDateTime ldt = LocalDateTime.ofInstant(Instant.ofEpochMilli(tradeTime.getTime()), BEIJING);
        String day = ldt.toLocalDate().toString();
        int targetMin = ldt.getHour() * 60 + ldt.getMinute();
        String hhmm = String.format("%02d:%02d", ldt.getHour(), ldt.getMinute());

        // 1. 本地归档分钟线
        List<double[]> points = new ArrayList<>();
        try {
            List<StockIntradayMinute> rows = minuteMapper.listByDay(code, day);
            if (!CollectionUtils.isEmpty(rows)) {
                for (StockIntradayMinute r : rows) {
                    Double rp = toDouble(r.getPrice());
                    Integer m = parseMinute(r.getMinute());
                    if (rp != null && rp > 0 && m != null) {
                        points.add(new double[]{m, rp});
                    }
                }
            }
        } catch (Exception e) {
            log.warn("[交易校验] 读取分时归档失败 code={} day={} {}", code, day, e.getMessage());
        }

        // 2. 实时分时接口（近 5 个交易日）
        if (points.isEmpty()) {
            try {
                List<IntradaySeries> days = intradayQuotationService.fetchDays(code, 6);
                if (!CollectionUtils.isEmpty(days)) {
                    for (IntradaySeries s : days) {
                        if (!day.equals(s.getDay())) {
                            continue;
                        }
                        for (int i = 0; i < s.getTimes().size(); i++) {
                            Integer m = parseMinute(s.getTimes().get(i));
                            double rp = s.getPrices().get(i) == null ? 0 : s.getPrices().get(i);
                            if (m != null && rp > 0) {
                                points.add(new double[]{m, rp});
                            }
                        }
                        break;
                    }
                }
            } catch (Exception e) {
                log.warn("[交易校验] 获取实时分时失败 code={} day={} {}", code, day, e.getMessage());
            }
        }

        if (!points.isEmpty()) {
            List<double[]> candidates = new ArrayList<>();
            for (double[] pt : points) {
                if (Math.abs(pt[0] - targetMin) <= TIME_TOLERANCE_MIN) {
                    candidates.add(pt);
                }
            }
            if (!candidates.isEmpty()) {
                candidates.sort(Comparator.comparingDouble(c -> Math.abs(c[0] - targetMin)));
                boolean matched = false;
                for (double[] c : candidates) {
                    if (withinTolerance(p, c[1])) {
                        matched = true;
                        break;
                    }
                }
                if (!matched) {
                    double real = candidates.get(0)[1];
                    throw mismatch(price, day, hhmm, real);
                }
                return;
            }
            // 有当日分时但距离交易时间超过 ±1 分钟（如午休/非交易时段），继续走日 K 兜底
        }

        // 3. 日 K 区间兜底（没有分钟数据时至少校验价格在当日真实波动区间内）
        try {
            Map<String, Object> bar = klineMapper.dayBar(code, day);
            if (bar != null) {
                Double low = toDouble(bar.get("low"));
                Double high = toDouble(bar.get("high"));
                Double close = toDouble(bar.get("close"));
                if (low != null && high != null && low > 0 && high > 0) {
                    double lo = low * (1 - PRICE_TOLERANCE);
                    double hi = high * (1 + PRICE_TOLERANCE);
                    if (p < lo || p > hi) {
                        String range = String.format("%.2f ~ %.2f%s", low, high,
                                close == null ? "" : String.format("，收盘 %.2f", close));
                        throw new ServiceException(ErrorCodeEnum.INVALID_PARAM.getCode(),
                                "成交价格 " + fmtPrice(price) + " 与 " + day + " 真实行情不符（当日价格区间 " + range
                                        + "，允许误差 ±1%）");
                    }
                    return;
                }
            }
        } catch (ServiceException e) {
            throw e;
        } catch (Exception e) {
            log.warn("[交易校验] 读取日K失败 code={} day={} {}", code, day, e.getMessage());
        }

        // 没有任何可用行情数据时放行（避免数据源故障阻断交易记录录入）
        log.warn("[交易校验] 无该股票该日行情，跳过价格校验 code={} day={} time={}", code, day, hhmm);
    }

    private boolean withinTolerance(double price, double real) {
        return real > 0 && Math.abs(price - real) <= real * PRICE_TOLERANCE + 1e-9;
    }

    private ServiceException mismatch(BigDecimal price, String day, String hhmm, double real) {
        double diffPct = Math.abs(price.doubleValue() - real) / real * 100;
        String msg = String.format("成交价格 %s 与 %s %s 附近真实价格 %.2f 不符（偏差 %.2f%%，允许 ±1%%、时间 ±1 分钟）",
                fmtPrice(price), day, hhmm, real, diffPct);
        return new ServiceException(ErrorCodeEnum.INVALID_PARAM.getCode(), msg);
    }

    private static String fmtPrice(BigDecimal price) {
        return price.stripTrailingZeros().toPlainString();
    }

    /** "HH:mm" / "HH:mm:ss" / "yyyy-MM-dd HH:mm" → 当日分钟数 */
    static Integer parseMinute(String s) {
        if (s == null) {
            return null;
        }
        String t = s.trim();
        int sp = t.indexOf(' ');
        if (sp >= 0) {
            t = t.substring(sp + 1);
        }
        String[] parts = t.split(":");
        if (parts.length < 2) {
            return null;
        }
        try {
            int h = Integer.parseInt(parts[0].trim());
            int m = Integer.parseInt(parts[1].trim());
            if (h < 0 || h > 23 || m < 0 || m > 59) {
                return null;
            }
            return h * 60 + m;
        } catch (Exception e) {
            return null;
        }
    }

    private static Double toDouble(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number) {
            return ((Number) v).doubleValue();
        }
        try {
            return Double.parseDouble(String.valueOf(v));
        } catch (Exception e) {
            return null;
        }
    }
}
