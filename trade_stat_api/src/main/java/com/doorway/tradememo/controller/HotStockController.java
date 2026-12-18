package com.doorway.tradememo.controller;

import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.HotStockService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 人气热股：各平台热股榜 Top 100（实时抓取 + 内存缓存 + 每日快照兜底）。
 */
@Api(value = "人气热股", tags = {"人气热股"})
@RestController
@RequestMapping("/hot_stock")
public class HotStockController {

    @Autowired
    private HotStockService hotStockService;

    @ApiOperation(value = "平台列表")
    @GetMapping("/platforms")
    public CommonResponse<List<Map<String, Object>>> platforms() {
        return new CommonResponse<>(hotStockService.platforms());
    }

    @ApiOperation(value = "同一股票在各平台的排名对比")
    @GetMapping("/compare")
    public CommonResponse<Map<String, Object>> compare(@RequestParam("code") String code) {
        return new CommonResponse<>(hotStockService.compare(code));
    }

    @ApiOperation(value = "平台热股榜 Top 100（refresh=1 强制刷新）")
    @GetMapping
    public CommonResponse<Map<String, Object>> get(
            @RequestParam(value = "platform", defaultValue = "eastmoney") String platform,
            @RequestParam(value = "refresh", defaultValue = "0") Integer refresh) {
        return new CommonResponse<>(hotStockService.load(platform, refresh != null && refresh == 1));
    }
}
