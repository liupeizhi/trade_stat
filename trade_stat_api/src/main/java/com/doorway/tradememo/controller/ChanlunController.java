package com.doorway.tradememo.controller;

import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.ChanlunService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/** 缠论解股：基于 chanlun-engine-skill 的确定性结构计算。 */
@Api(value = "缠论解股", tags = {"缠论解股"})
@RestController
@RequestMapping("/chanlun")
public class ChanlunController {

    @Autowired
    private ChanlunService chanlunService;

    @ApiOperation(value = "个股缠论结构分析（笔/线段/中枢/买卖点/背驰/操作判定）")
    @GetMapping("/analyze")
    public CommonResponse<Map<String, Object>> analyze(@RequestParam("code") String code) {
        return new CommonResponse<>(chanlunService.analyze(code));
    }
}
