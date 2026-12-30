package com.doorway.tradememo.controller;

import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.WatchlistService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 自选股：列表 + 实时行情、增删、状态查询。
 */
@Api(value = "自选股", tags = {"自选股"})
@RestController
@RequestMapping("/watchlist")
public class WatchlistController {

    @Autowired
    private WatchlistService watchlistService;

    @ApiOperation(value = "自选股列表（含实时行情）")
    @GetMapping
    public CommonResponse<Map<String, Object>> list() {
        return new CommonResponse<>(watchlistService.listWithQuotes());
    }

    @ApiOperation(value = "是否已加入自选")
    @GetMapping("/status")
    public CommonResponse<Boolean> status(@RequestParam("code") String code) {
        return new CommonResponse<>(watchlistService.contains(code));
    }

    @ApiOperation(value = "自选股加入/删除历史（K线标记）")
    @GetMapping("/events")
    public CommonResponse<List<Map<String, Object>>> events(@RequestParam("code") String code) {
        return new CommonResponse<>(watchlistService.events(code));
    }

    @ApiOperation(value = "加入自选")
    @PostMapping
    public CommonResponse<Boolean> add(@RequestBody AddRequest req) {
        return new CommonResponse<>(watchlistService.add(req.getCode(), req.getName()));
    }

    @ApiOperation(value = "移出自选")
    @DeleteMapping("/{code}")
    public CommonResponse<Boolean> remove(@PathVariable("code") String code) {
        return new CommonResponse<>(watchlistService.remove(code));
    }

    public static class AddRequest {
        private String code;
        private String name;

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
    }
}
