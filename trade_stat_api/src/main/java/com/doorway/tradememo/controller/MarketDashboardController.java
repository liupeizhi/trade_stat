package com.doorway.tradememo.controller;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.MarketDashboardService;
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

    @ApiOperation(value = "恢复默认布局")
    @PostMapping("/layout/reset")
    public CommonResponse<Boolean> resetLayout() {
        marketDashboardService.saveLayout(marketDashboardService.defaultLayout());
        return new CommonResponse<>(true);
    }
}
