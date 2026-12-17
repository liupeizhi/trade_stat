package com.doorway.tradememo.controller;

import com.doorway.tradememo.domain.StockAnalysisReport;
import com.doorway.tradememo.domain.StockCorporateAction;
import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.StockAnalysisService;
import com.doorway.tradememo.service.impl.CorporateActionService;
import com.doorway.tradememo.service.impl.StockFundamentalService;
import com.doorway.tradememo.service.impl.StockSentimentService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.util.List;
import java.util.Map;

/**
 * AI 个股分析：关键价位 + 流式四维分析 + 报告持久化。
 *
 * 参考 tick-stock-panel 的 /stock-analysis，按 TradeStat 的数据与前端栈重新实现。
 */
@Api(value = "AI个股分析", tags = {"AI个股分析"})
@Slf4j
@RestController
@RequestMapping("/stock_analysis")
public class StockAnalysisController {

    @Autowired
    private StockAnalysisService stockAnalysisService;

    @Autowired
    private StockFundamentalService stockFundamentalService;

    @Autowired
    private CorporateActionService corporateActionService;

    @Autowired
    private StockSentimentService stockSentimentService;

    @ApiOperation(value = "关键价位（支撑/压力/枢轴/斐波那契/整数关口 + 布林带/ATR 序列）")
    @GetMapping("/levels")
    public CommonResponse<Map<String, Object>> levels(@RequestParam("code") String code,
                                                      @RequestParam(value = "days", defaultValue = "120") Integer days) {
        corporateActionService.checkDaily(code);
        return new CommonResponse<>(stockAnalysisService.levels(code, days == null ? 120 : days));
    }

    @ApiOperation(value = "排雷量化数据（半年波动 / 微盘 / 破位 / 利空命中）")
    @GetMapping("/risk")
    public CommonResponse<Map<String, Object>> risk(@RequestParam("code") String code) {
        return new CommonResponse<>(stockAnalysisService.risk(code));
    }

    @ApiOperation(value = "个股舆情：股吧评论抓取与多空比例")
    @GetMapping("/sentiment")
    public CommonResponse<Map<String, Object>> sentiment(@RequestParam("code") String code,
                                                         @RequestParam(value = "refresh", defaultValue = "0") Integer refresh) {
        if (refresh != null && refresh == 1) {
            stockSentimentService.invalidate(code);
        }
        return new CommonResponse<>(stockSentimentService.snapshot(code));
    }

    @ApiOperation(value = "近期分红送转/除权事件")
    @GetMapping("/corporate_actions")
    public CommonResponse<List<StockCorporateAction>> corporateActions(
            @RequestParam("code") String code,
            @RequestParam(value = "days", defaultValue = "180") Integer days) {
        corporateActionService.checkDaily(code);
        return new CommonResponse<>(corporateActionService.recent(code, days == null ? 180 : days));
    }

    @ApiOperation(value = "立即检查当前持仓的分红/除权事件（与 09:20 定时任务同逻辑）")
    @PostMapping("/corporate_actions/check_positions")
    public CommonResponse<Integer> checkPositionActions() {
        return new CommonResponse<>(corporateActionService.checkActivePositions());
    }

    @ApiOperation(value = "AI 分析用的外部数据（基本面/财务/公告/新闻）")
    @GetMapping("/fundamentals")
    public CommonResponse<Map<String, Object>> fundamentals(@RequestParam("code") String code,
                                                            @RequestParam(value = "refresh", defaultValue = "0") Integer refresh) {
        if (refresh != null && refresh == 1) {
            stockFundamentalService.invalidate(code);
        }
        return new CommonResponse<>(stockFundamentalService.snapshot(code));
    }

    /**
     * AI 四维分析，NDJSON 流式返回：
     * {"type":"meta",...} / {"type":"delta","content":"..."} / {"type":"error"} / {"type":"done"}
     */
    @ApiOperation(value = "AI个股分析（流式）")
    @PostMapping(value = "/analyze", produces = "application/x-ndjson;charset=UTF-8")
    public StreamingResponseBody analyze(@RequestBody AnalyzeRequest req) {
        return out -> stockAnalysisService.streamAnalyze(req.getCode(), req.getFocus(), out);
    }

    @ApiOperation(value = "AI 报告追问对话（基于报告正文，流式 NDJSON）")
    @PostMapping(value = "/chat", produces = "application/x-ndjson;charset=UTF-8")
    public StreamingResponseBody chat(@RequestBody ChatRequest req) {
        final List<Map<String, String>> history = new java.util.ArrayList<>();
        if (req.getHistory() != null) {
            for (ChatMessage m : req.getHistory()) {
                if (m == null || m.getContent() == null) {
                    continue;
                }
                Map<String, String> item = new java.util.LinkedHashMap<>();
                item.put("role", m.getRole());
                item.put("content", m.getContent());
                history.add(item);
            }
        }
        return out -> stockAnalysisService.streamChat(
                req.getCode(), req.getName(), req.getReportContent(), req.getQuestion(), history, out);
    }

    @ApiOperation(value = "历史分析报告")
    @GetMapping("/reports")
    public CommonResponse<List<StockAnalysisReport>> reports(
            @RequestParam(value = "limit", defaultValue = "100") Integer limit) {
        return new CommonResponse<>(stockAnalysisService.listReports(limit == null ? 100 : limit));
    }

    @ApiOperation(value = "保存分析报告")
    @PostMapping("/reports")
    public CommonResponse<StockAnalysisReport> saveReport(@RequestBody StockAnalysisReport report) {
        return new CommonResponse<>(stockAnalysisService.saveReport(report));
    }

    @ApiOperation(value = "删除分析报告")
    @DeleteMapping("/reports/{id}")
    public CommonResponse<Boolean> deleteReport(@PathVariable("id") String id) {
        return new CommonResponse<>(stockAnalysisService.deleteReport(id));
    }

    /** AI 报告追问请求体 */
    public static class ChatRequest {
        private String code;
        private String name;
        private String reportContent;
        private String question;
        private List<ChatMessage> history;

        public String getCode() {
            return code;
        }

        public void setCode(String code) {
            this.code = code;
        }

        public String getName() {
            return name;
        }

        public void setName(String name) {
            this.name = name;
        }

        public String getReportContent() {
            return reportContent;
        }

        public void setReportContent(String reportContent) {
            this.reportContent = reportContent;
        }

        public String getQuestion() {
            return question;
        }

        public void setQuestion(String question) {
            this.question = question;
        }

        public List<ChatMessage> getHistory() {
            return history;
        }

        public void setHistory(List<ChatMessage> history) {
            this.history = history;
        }
    }

    /** 追问历史消息 */
    public static class ChatMessage {
        private String role;
        private String content;

        public String getRole() {
            return role;
        }

        public void setRole(String role) {
            this.role = role;
        }

        public String getContent() {
            return content;
        }

        public void setContent(String content) {
            this.content = content;
        }
    }

    /** AI 分析请求体 */
    public static class AnalyzeRequest {
        private String code;
        private String focus;

        public String getCode() {
            return code;
        }

        public void setCode(String code) {
            this.code = code;
        }

        public String getFocus() {
            return focus;
        }

        public void setFocus(String focus) {
            this.focus = focus;
        }
    }
}
