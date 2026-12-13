package com.doorway.tradememo.controller;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.MarketDashboardService;
import com.doorway.tradememo.service.impl.TaskRegistry;
import com.doorway.tradememo.task.KlineBackfillTask;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 市场看板：每日市场快照 + 自定义布局。
 */
@Api(value = "市场看板", tags = {"市场看板"})
@RestController
@RequestMapping("/market_dashboard")
public class MarketDashboardController {

    @Autowired
    private MarketDashboardService marketDashboardService;

    @Autowired
    private KlineBackfillTask klineBackfillTask;

    @Autowired
    private TaskRegistry taskRegistry;

    @ApiOperation(value = "市场看板（date 为空取最新；refresh=1 重新计算）")
    @GetMapping
    public CommonResponse<Map<String, Object>> get(
            @RequestParam(value = "date", required = false) String date,
            @RequestParam(value = "refresh", defaultValue = "0") Integer refresh) {
        return new CommonResponse<>(marketDashboardService.get(date, refresh != null && refresh == 1));
    }

    @ApiOperation(value = "已有快照的交易日")
    @GetMapping("/dates")
    public CommonResponse<List<String>> dates(@RequestParam(value = "limit", defaultValue = "120") Integer limit) {
        return new CommonResponse<>(marketDashboardService.dates(limit == null ? 120 : limit));
    }

    @ApiOperation(value = "自定义布局")
    @GetMapping("/layout")
    public CommonResponse<JSONArray> layout() {
        return new CommonResponse<>(JSON.parseArray(marketDashboardService.layout()));
    }

    @ApiOperation(value = "保存自定义布局")
    @PostMapping("/layout")
    public CommonResponse<Boolean> saveLayout(@RequestBody Map<String, Object> body) {
        Object layout = body.get("layout");
        return new CommonResponse<>(marketDashboardService.saveLayout(JSON.toJSONString(layout)));
    }

    @ApiOperation(value = "趋势/实用监控指标明细")
    @GetMapping("/trend_detail")
    public CommonResponse<Map<String, Object>> trendDetail(
            @RequestParam("metric") String metric,
            @RequestParam(value = "day", required = false) String day,
            @RequestParam(value = "limit", defaultValue = "200") Integer limit) {
        return new CommonResponse<>(marketDashboardService.trendDetail(metric, day, limit == null ? 200 : limit));
    }

    @ApiOperation(value = "情绪评分口径")
    @GetMapping("/emotion_config")
    public CommonResponse<Map<String, Object>> emotionConfig() {
        return new CommonResponse<>(marketDashboardService.emotionConfig());
    }

    @ApiOperation(value = "保存情绪评分口径（并用当天快照指标立即重算）")
    @PostMapping("/emotion_config")
    public CommonResponse<Map<String, Object>> saveEmotionConfig(@RequestBody Map<String, Object> body) {
        return new CommonResponse<>(marketDashboardService.saveEmotionConfig(body));
    }

    @ApiOperation(value = "行业成分股（下钻）")
    @GetMapping("/industry_stocks")
    public CommonResponse<List<Map<String, Object>>> industryStocks(
            @RequestParam("code") String code) {
        return new CommonResponse<>(marketDashboardService.industryStocks(code));
    }

    @ApiOperation(value = "全市场日K覆盖情况")
    @GetMapping("/kline/status")
    public CommonResponse<Map<String, Object>> klineStatus() {
        return new CommonResponse<>(marketDashboardService.klineStatus());
    }

    @ApiOperation(value = "补全市场日K历史（同步，每批最多 2000 只）")
    @PostMapping("/kline/backfill")
    public CommonResponse<Map<String, Object>> klineBackfill(
            @RequestParam(value = "limit", defaultValue = "300") Integer limit) {
        return new CommonResponse<>(klineBackfillTask.run(limit == null ? 300 : limit));
    }

    @ApiOperation(value = "重新同步行业成分（异步任务）")
    @PostMapping("/industry/refresh")
    public CommonResponse<Boolean> industryRefresh() {
        return new CommonResponse<>(taskRegistry.trigger("industry_sync"));
    }

    @ApiOperation(value = "恢复默认布局")
    @PostMapping("/layout/reset")
    public CommonResponse<Boolean> resetLayout() {
        marketDashboardService.saveLayout(marketDashboardService.defaultLayout());
        return new CommonResponse<>(true);
    }
}
