package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.StockCorporateAction;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.mapper.StockCorporateActionMapper;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.quotation.QuotationChainService;
import lombok.extern.slf4j.Slf4j;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 分红送转 / 除权除息事件检测。
 *
 * 每只股票每天第一次查询行情时查一次东财分红送转接口：
 * - 记录近 30 天「已除权」和未来 30 天「将要除权」的事件
 * - 一旦发现当天之前刚发生的除权事件，清掉该股的 fqt=1（前复权）缓存并强制刷新最近 10 个交易日的不复权行情
 *
 * 说明：产品统一用不复权数据，历史价格不会因为分红而变化，所以「刷新」主要是保证
 * 最近几根 K 线与除权后的最新口径一致，并让后续任何前复权请求重新取到新因子。
 */
@Slf4j
@Service
public class CorporateActionService {

    /** 事件窗口：往前 30 天（已发生）、往后 30 天（已公告） */
    private static final int LOOKBACK_DAYS = 30;
    private static final int LOOKAHEAD_DAYS = 30;
    /** 检测到除权后刷新最近 N 个交易日 */
    private static final int REFRESH_DAYS = 10;

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(6, TimeUnit.SECONDS)
            .build();

    /** code → 最近一次检测日期（进程内幂等，重启后重新检测一次） */
    private final Map<String, LocalDate> checked = new ConcurrentHashMap<>();

    @Autowired
    private StockCorporateActionMapper actionMapper;

    @Autowired
    private StockConditionMapper stockConditionMapper;

    @Autowired
    private QuotationChainService quotationChainService;

    @Autowired
    private StockPositionMapper stockPositionMapper;

    @Autowired
    private com.doorway.tradememo.service.impl.DataSourceService dataSourceService;

    /**
     * 每天第一次查询该股票时调用；失败不阻塞行情（下次查询会重试）。
     */
    public void checkDaily(String code) {
        if (code == null || code.trim().isEmpty() || !dataSourceService.isEnabled("eastmoney")) {
            return;
        }
        LocalDate today = LocalDate.now();
        LocalDate last = checked.get(code);
        if (today.equals(last)) {
            return;
        }
        List<StockCorporateAction> events = fetch(code);
        if (events == null) {
            // 网络失败：不标记，允许下次重试
            return;
        }
        checked.put(code, today);

        boolean occurred = false;
        for (StockCorporateAction e : events) {
            LocalDate ex = parse(e.getExDate());
            if (ex == null) {
                continue;
            }
            if (ex.isBefore(today.minusDays(LOOKBACK_DAYS)) || ex.isAfter(today.plusDays(LOOKAHEAD_DAYS))) {
                continue;
            }
            int inserted = actionMapper.insertIgnore(e);
            if (inserted > 0 && !ex.isAfter(today)) {
                occurred = true;
                log.info("[除权检测] {} 新增除权事件 {} {}", code, e.getExDate(), e.getPlanProfile());
            }
        }

        if (occurred) {
            try {
                stockConditionMapper.deleteAdjusted(code);
            } catch (Exception ex) {
                log.warn("[除权检测] 清理前复权缓存失败 code={} {}", code, ex.getMessage());
            }
            try {
                quotationChainService.refreshRecent(code, REFRESH_DAYS);
                log.info("[除权检测] {} 已强制刷新最近 {} 个交易日行情", code, REFRESH_DAYS);
            } catch (Exception ex) {
                log.warn("[除权检测] 刷新最近行情失败 code={} {}", code, ex.getMessage());
            }
        }
    }

    /**
     * 遍历当前持仓做一次检测（盘前定时任务 + 手动触发共用）。
     *
     * @return 持仓股票数
     */
    public int checkActivePositions() {
        java.util.Set<String> codes;
        try {
            codes = stockPositionMapper.getActivePositionCodes();
        } catch (Exception e) {
            log.warn("[除权检测] 读取持仓失败 {}", e.getMessage());
            return 0;
        }
        if (CollectionUtils.isEmpty(codes)) {
            return 0;
        }
        int checkedCount = 0;
        for (String code : codes) {
            try {
                checkDaily(code);
                checkedCount++;
            } catch (Exception e) {
                log.warn("[除权检测] 检查失败 code={} {}", code, e.getMessage());
            }
            try {
                Thread.sleep(150);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        log.info("[除权检测] 持仓检查完成 {} 只", checkedCount);
        return codes.size();
    }

    /** 最近 N 天的除权事件（用于提示词/展示） */
    public List<StockCorporateAction> recent(String code, int days) {
        try {
            return actionMapper.listSince(code, LocalDate.now().minusDays(days).toString());
        } catch (Exception e) {
            return new ArrayList<>();
        }
    }

    /** 拼进 AI 提示词的除权信息块（没有事件则返回空串） */
    public String promptBlock(String code, int days) {
        List<StockCorporateAction> list = recent(code, days);
        if (CollectionUtils.isEmpty(list)) {
            return "";
        }
        StringBuilder sb = new StringBuilder("【近期分红送转】（影响价格连续性，技术指标需注意除权缺口）\n");
        for (StockCorporateAction a : list) {
            sb.append("- ").append(a.getExDate()).append(' ');
            if (a.getPlanProfile() != null && !a.getPlanProfile().isEmpty()) {
                sb.append(a.getPlanProfile());
            } else {
                if (a.getCashDivPer10() != null) {
                    sb.append("每10股派").append(a.getCashDivPer10()).append("元 ");
                }
                if (a.getBonusRatioPer10() != null) {
                    sb.append("每10股送转").append(a.getBonusRatioPer10()).append("股");
                }
            }
            sb.append('\n');
        }
        sb.append('\n');
        return sb.toString();
    }

    // ================================================================
    // 数据抓取
    // ================================================================

    private List<StockCorporateAction> fetch(String code) {
        HttpUrl url = HttpUrl.parse("https://datacenter-web.eastmoney.com/api/data/v1/get")
                .newBuilder()
                .addQueryParameter("reportName", "RPT_SHAREBONUS_DET")
                .addQueryParameter("columns", "SECURITY_CODE,EX_DIVIDEND_DATE,PRETAX_BONUS_RMB,"
                        + "BONUS_RATIO,BONUS_IT_RATIO,IMPL_PLAN_PROFILE,REPORT_DATE,ASSIGN_PROGRESS")
                .addQueryParameter("filter", "(SECURITY_CODE=\"" + code + "\")")
                .addQueryParameter("pageNumber", "1")
                .addQueryParameter("pageSize", "10")
                .addQueryParameter("sortColumns", "EX_DIVIDEND_DATE")
                .addQueryParameter("sortTypes", "-1")
                .addQueryParameter("source", "WEB")
                .addQueryParameter("client", "WEB")
                .build();
        JSONObject json = getJson(url.toString());
        if (json == null) {
            json = getJson(url.toString());
        }
        if (json == null) {
            return null;
        }
        JSONObject result = json.getJSONObject("result");
        if (result == null) {
            return new ArrayList<>();
        }
        JSONArray rows = result.getJSONArray("data");
        if (rows == null) {
            return new ArrayList<>();
        }
        List<StockCorporateAction> out = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            JSONObject r = rows.getJSONObject(i);
            if (r == null) {
                continue;
            }
            String progress = r.getString("ASSIGN_PROGRESS");
            if (progress != null && progress.contains("不分配")) {
                continue;
            }
            String ex = r.getString("EX_DIVIDEND_DATE");
            if (ex == null || ex.length() < 10) {
                continue;
            }
            StockCorporateAction a = new StockCorporateAction();
            a.setCode(code);
            a.setExDate(ex.substring(0, 10));
            a.setCashDivPer10(toDecimal(r.get("PRETAX_BONUS_RMB")));
            BigDecimal bonus = toDecimal(r.get("BONUS_RATIO"));
            if (bonus == null) {
                bonus = toDecimal(r.get("BONUS_IT_RATIO"));
            }
            a.setBonusRatioPer10(bonus);
            a.setPlanProfile(trim(r.getString("IMPL_PLAN_PROFILE"), 250));
            String report = r.getString("REPORT_DATE");
            a.setReportDate(report != null && report.length() >= 10 ? report.substring(0, 10) : null);
            out.add(a);
        }
        return out;
    }

    private JSONObject getJson(String url) {
        Request request = new Request.Builder()
                .url(url)
                .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
                        + " (KHTML, like Gecko) Chrome/120.0 Safari/537.36")
                .header("Referer", "https://data.eastmoney.com/")
                .get()
                .build();
        try (Response resp = client.newCall(request).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                return null;
            }
            return JSON.parseObject(resp.body().string());
        } catch (Exception e) {
            log.debug("[除权检测] 请求失败 code={} {}", url, e.getMessage());
            return null;
        }
    }

    private static LocalDate parse(String day) {
        try {
            return LocalDate.parse(day);
        } catch (Exception e) {
            return null;
        }
    }

    private static BigDecimal toDecimal(Object v) {
        if (v == null) {
            return null;
        }
        try {
            return new BigDecimal(String.valueOf(v));
        } catch (Exception e) {
            return null;
        }
    }

    private static String trim(String s, int max) {
        if (s == null) {
            return null;
        }
        return s.length() > max ? s.substring(0, max) : s;
    }
}
