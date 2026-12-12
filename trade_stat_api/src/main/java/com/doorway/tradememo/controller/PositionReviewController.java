package com.doorway.tradememo.controller;

import com.doorway.tradememo.domain.PositionReviewReport;
import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.PositionReviewService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/**
 * 清仓交易 AI 复盘：查询已保存报告 + NDJSON 流式生成。
 */
@Api(value = "清仓交易AI复盘", tags = {"清仓交易AI复盘"})
@RestController
@RequestMapping("/position/review")
public class PositionReviewController {

    @Autowired
    private PositionReviewService positionReviewService;

    @ApiOperation(value = "已保存的复盘（没有返回 null）")
    @GetMapping
    public CommonResponse<PositionReviewReport> get(@RequestParam("code") String code,
                                                    @RequestParam("openTime") String openTime) {
        return new CommonResponse<>(positionReviewService.get(code, openTime));
    }

    /** NDJSON：meta / delta / error / done，完成后自动保存 */
    @ApiOperation(value = "生成清仓复盘（流式）")
    @PostMapping(value = "/analyze", produces = "application/x-ndjson;charset=UTF-8")
    public StreamingResponseBody analyze(@RequestBody ReviewRequest req) {
        return out -> positionReviewService.streamReview(req.getCode(), req.getTerm(), out);
    }

    public static class ReviewRequest {
        private String code;
        private String term;

        public String getCode() {
            return code;
        }

        public void setCode(String code) {
            this.code = code;
        }

        public String getTerm() {
            return term;
        }

        public void setTerm(String term) {
            this.term = term;
        }
    }
}
