package com.doorway.tradememo.controller;

import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.ConceptAnalysisService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.util.Map;

/**
 * 概念分析：概念板块实时排名 + 成分股。
 */
@Api(value = "概念分析", tags = {"概念分析"})
@RestController
@RequestMapping("/concept_analysis")
public class ConceptAnalysisController {

    @Autowired
    private ConceptAnalysisService conceptAnalysisService;

    @ApiOperation(value = "概念概览（date 为空优先读当日快照；refresh=1 强制回源）")
    @GetMapping("/overview")
    public CommonResponse<Map<String, Object>> overview(
            @RequestParam(value = "date", required = false) String date,
            @RequestParam(value = "refresh", defaultValue = "0") Integer refresh) {
        return new CommonResponse<>(conceptAnalysisService.overview(date, refresh != null && refresh == 1));
    }

    @ApiOperation(value = "已有快照的交易日（倒序）")
    @GetMapping("/dates")
    public CommonResponse<java.util.List<String>> dates(
            @RequestParam(value = "limit", defaultValue = "120") Integer limit) {
        return new CommonResponse<>(conceptAnalysisService.availableDates(limit == null ? 120 : limit));
    }

    @ApiOperation(value = "分批回填概念成分股（limit 默认 100；force=1 时重拉已有成员）")
    @PostMapping("/members/backfill")
    public CommonResponse<Map<String, Object>> backfillMembers(
            @RequestParam(value = "limit", defaultValue = "100") Integer limit,
            @RequestParam(value = "force", defaultValue = "0") Integer force) {
        return new CommonResponse<>(conceptAnalysisService.backfillMembers(
                limit == null ? 100 : limit, force != null && force == 1));
    }

    @ApiOperation(value = "刷新某概念成分股（写入 concept_member）")
    @PostMapping("/members/refresh")
    public CommonResponse<Integer> refreshMembers(@RequestParam("code") String code) {
        return new CommonResponse<>(conceptAnalysisService.refreshMembers(code));
    }

    @ApiOperation(value = "概念涨幅 RPS 轮动矩阵（最近 N 个交易日）")
    @GetMapping("/rps")
    public CommonResponse<Map<String, Object>> rps(
            @RequestParam(value = "days", defaultValue = "12") Integer days) {
        return new CommonResponse<>(conceptAnalysisService.rps(days == null ? 12 : days));
    }

    /** NDJSON 流：meta / delta / error / done */
    @ApiOperation(value = "AI 概念轮动分析（流式）")
    @PostMapping(value = "/rps/analyze", produces = "application/x-ndjson;charset=UTF-8")
    public StreamingResponseBody analyzeRps(@RequestBody AnalyzeRequest req) {
        return out -> conceptAnalysisService.streamRotationAnalyze(
                req.getDays() == null ? 12 : req.getDays(), req.getFocus(), out);
    }

    @ApiOperation(value = "本地聚合回填概念历史（成分股日K聚合，只补缺失行）")
    @PostMapping("/backfill_local")
    public CommonResponse<Map<String, Object>> backfillLocal(
            @RequestParam(value = "days", defaultValue = "30") Integer days) {
        return new CommonResponse<>(conceptAnalysisService.backfillLocal(days == null ? 30 : days));
    }

    @ApiOperation(value = "回填概念历史（逐个概念拉板块日K）")
    @PostMapping("/backfill")
    public CommonResponse<Map<String, Object>> backfill(
            @RequestParam(value = "days", defaultValue = "30") Integer days) {
        return new CommonResponse<>(conceptAnalysisService.backfill(days == null ? 30 : days));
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

    @ApiOperation(value = "概念成分股（sort=pct|amount|turnover）")
    @GetMapping("/stocks")
    public CommonResponse<Map<String, Object>> stocks(
            @RequestParam("code") String code,
            @RequestParam(value = "sort", defaultValue = "pct") String sort,
            @RequestParam(value = "page", defaultValue = "1") Integer page,
            @RequestParam(value = "pageSize", defaultValue = "30") Integer pageSize) {
        return new CommonResponse<>(conceptAnalysisService.stocks(code, sort,
                page == null ? 1 : page, pageSize == null ? 30 : pageSize));
    }
}
