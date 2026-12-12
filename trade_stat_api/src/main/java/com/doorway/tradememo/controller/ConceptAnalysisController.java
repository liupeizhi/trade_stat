package com.doorway.tradememo.controller;

import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.ConceptAnalysisService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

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

    @ApiOperation(value = "概念概览（涨跌幅/成交额/涨跌家数/领涨股/热度）")
    @GetMapping("/overview")
    public CommonResponse<Map<String, Object>> overview() {
        return new CommonResponse<>(conceptAnalysisService.overview());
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
