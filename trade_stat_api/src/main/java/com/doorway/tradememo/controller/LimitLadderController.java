package com.doorway.tradememo.controller;

import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.LimitLadderService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 连板梯队：涨停/炸板/断板、跌停/止跌/翘板 按连板数分组。
 */
@Api(value = "连板梯队", tags = {"连板梯队"})
@RestController
@RequestMapping("/limit_ladder")
public class LimitLadderController {

    @Autowired
    private LimitLadderService limitLadderService;

    @ApiOperation(value = "归档连板梯队原始池（day 指定单日；否则补最近 days 个交易日）")
    @PostMapping("/archive")
    public CommonResponse<Map<String, Object>> archive(
            @RequestParam(value = "day", required = false) String day,
            @RequestParam(value = "days", defaultValue = "30") Integer days) {
        return new CommonResponse<>(limitLadderService.archive(day, days == null ? 30 : days));
    }

    @ApiOperation(value = "连板梯队（date 为空取最新交易日；direction=up|down）")
    @GetMapping
    public CommonResponse<Map<String, Object>> ladder(
            @RequestParam(value = "date", required = false) String date,
            @RequestParam(value = "direction", defaultValue = "up") String direction) {
        return new CommonResponse<>(limitLadderService.load(date, direction));
    }
}
