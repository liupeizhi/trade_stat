package com.doorway.tradememo.controller;

import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.StockScreenerService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 选股器：全 A 股条件选股（预置条件 + 自然语言条件 + 大模型复核）。
 */
@Api(value = "选股器", tags = {"选股器"})
@RestController
@RequestMapping("/screener")
public class StockScreenerController {

    @Autowired
    private StockScreenerService stockScreenerService;

    @ApiOperation(value = "预置选股条件列表")
    @GetMapping("/presets")
    public CommonResponse<List<Map<String, Object>>> presets() {
        return new CommonResponse<>(stockScreenerService.presets());
    }

    @ApiOperation(value = "保存预置条件显示顺序")
    @PostMapping("/preset_order")
    public CommonResponse<List<String>> savePresetOrder(@RequestBody Map<String, Object> body) {
        List<String> order = new ArrayList<>();
        Object raw = body == null ? null : body.get("order");
        if (raw instanceof List) {
            for (Object o : (List<?>) raw) {
                if (o != null) {
                    order.add(String.valueOf(o));
                }
            }
        }
        return new CommonResponse<>(stockScreenerService.savePresetOrder(order));
    }

    @ApiOperation(value = "执行选股（presetId 预置条件 / query 自然语言 / rules 结构化）")
    @PostMapping("/run")
    public CommonResponse<Map<String, Object>> run(@RequestBody Map<String, Object> body) {
        return new CommonResponse<>(stockScreenerService.run(body));
    }
}
