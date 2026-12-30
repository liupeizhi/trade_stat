package com.doorway.tradememo.controller;

import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.IndustryAnalysisService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.util.List;
import java.util.Map;

/**
 * 行业分析：同花顺二级行业实时/历史排名 + 成分股 + RPS 轮动。
 */
@Api(value = "行业分析", tags = {"行业分析"})
@RestController
@RequestMapping("/industry_analysis")
public class IndustryAnalysisController {

    @Autowired
    private IndustryAnalysisService industryAnalysisService;

    @ApiOperation(value = "行业概览（date 为空取最新；refresh=1 重新计算）")
    @GetMapping("/overview")
    public CommonResponse<Map<String, Object>> overview(
            @RequestParam(value = "date", required = false) String date,
            @RequestParam(value = "refresh", defaultValue = "0") Integer refresh) {
        return new CommonResponse<>(industryAnalysisService.overview(date, refresh != null && refresh == 1));
    }

    @ApiOperation(value = "已有行情数据的交易日（倒序）")
    @GetMapping("/dates")
    public CommonResponse<List<String>> dates(
            @RequestParam(value = "limit", defaultValue = "120") Integer limit) {
        return new CommonResponse<>(industryAnalysisService.dates(limit == null ? 120 : limit));
    }

    @ApiOperation(value = "行业成分股（sort=pct|amount|turnover）")
    @GetMapping("/stocks")
    public CommonResponse<Map<String, Object>> stocks(
            @RequestParam("code") String code,
            @RequestParam(value = "sort", defaultValue = "pct") String sort,
            @RequestParam(value = "page", defaultValue = "1") Integer page,
            @RequestParam(value = "pageSize", defaultValue = "30") Integer pageSize) {
        return new CommonResponse<>(industryAnalysisService.stocks(code, sort,
                page == null ? 1 : page, pageSize == null ? 30 : pageSize));
    }

    @ApiOperation(value = "行业涨幅 RPS 轮动矩阵（最近 N 个交易日）")
    @GetMapping("/rps")
    public CommonResponse<Map<String, Object>> rps(
            @RequestParam(value = "days", defaultValue = "12") Integer days) {
        return new CommonResponse<>(industryAnalysisService.rps(days == null ? 12 : days));
    }

    /** NDJSON 流：meta / delta / error / done */
    @ApiOperation(value = "AI 行业轮动分析（流式）")
    @PostMapping(value = "/rps/analyze", produces = "application/x-ndjson;charset=UTF-8")
    public StreamingResponseBody analyzeRps(@RequestBody AnalyzeRequest req) {
        return out -> industryAnalysisService.streamRotationAnalyze(
                req.getDays() == null ? 12 : req.getDays(), req.getFocus(), out);
    }

    @ApiOperation(value = "本地聚合回填行业历史（成分股日K聚合，只补缺失行）")
    @PostMapping("/backfill_local")
    public CommonResponse<Map<String, Object>> backfillLocal(
            @RequestParam(value = "days", defaultValue = "30") Integer days) {
        return new CommonResponse<>(industryAnalysisService.backfillLocal(days == null ? 30 : days));
    }

    public static class AnalyzeRequest {
        private Integer days;
        private String focus;

        public Integer getDays() {
            return days;
        }

        public void setDays(Integer days) {
            this.days = days;
        }

        public String getFocus() {
            return focus;
        }

        public void setFocus(String focus) {
            this.focus = focus;
        }
    }
}
