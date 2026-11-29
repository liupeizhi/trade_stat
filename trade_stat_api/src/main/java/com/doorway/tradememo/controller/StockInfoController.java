package com.doorway.tradememo.controller;

import com.doorway.tradememo.domain.StockInfo;
import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.IStockInfoService;
import com.doorway.tradememo.service.impl.StockInfoSyncService;
import com.doorway.tradememo.vo.StockSyncResultVO;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.apache.ibatis.annotations.Param;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.util.List;

/**
 * Note
 * Author:liupz
 * Date:2022/4/3
 */
@Api(value = "股票数据",tags = {"股票数据"})
@RestController
public class StockInfoController {

    @Autowired
    private IStockInfoService stockInfoService;

    @Autowired
    private StockInfoSyncService stockInfoSyncService;

    @ApiOperation(value="获取所有股票信息")
    @GetMapping("/stockInfo")
    public CommonResponse<List<StockInfo>> stockInfo()  {
        return new CommonResponse<List<StockInfo>>(stockInfoService.getStockInfos());
    }
    @ApiOperation(value="获取历史持仓股票信息")
    @GetMapping("/historyStocks")
    public CommonResponse<List<StockInfo>> historyStocks()  {
        return new CommonResponse<List<StockInfo>>(stockInfoService.historyStocks());
    }

    @ApiOperation(value="根据拼音代码查询股票信息")
    /**
     * 标的搜索 —— 代码 / 名称 / 拼音首字母，分层匹配。
     *
     * 兼容旧调用方：`name` 与 `q` 都接受，任传其一即可。
     *
     * @param name  关键字（旧参数名）
     * @param q     关键字（新参数名，与 tick-stock-panel 的 /instruments/search 对齐）
     * @param limit 返回条数上限，默认 20，最大 50
     * @param types 类型过滤，逗号分隔（GP-A,ETF,ZS...），为空不过滤
     */
    @GetMapping("/suggestStocks")
    public CommonResponse<List<StockInfo>> suggestStock(
            @RequestParam(value = "name", required = false) String name,
            @RequestParam(value = "q", required = false) String q,
            @RequestParam(value = "limit", required = false, defaultValue = "20") Integer limit,
            @RequestParam(value = "types", required = false) String types) {
        String keyword = (q != null && !q.trim().isEmpty()) ? q : name;
        return new CommonResponse<List<StockInfo>>(
                stockInfoService.suggestStock(keyword, limit == null ? 20 : limit, types));
    }


    @GetMapping("/stockInfo.js")
    public String stockInfoJS()  {
        return stockInfoService.getStockInfoJS();
    }

    @GetMapping("/stockInfo/sync")
    public void sync()  {
         stockInfoService.sync();
    }

    @GetMapping("/stockInfo/syncNewStocks")
    public void syncNewStocks() throws IOException {
        stockInfoService.syncNewStocks();
    }

    /**
     * 全量同步 A 股基础信息（推荐）。
     *
     * 解决三类问题：
     *   1. 新上市股票 → 自动 INSERT
     *   2. ST 戴帽/摘帽、更名 → 自动 UPDATE 名称与拼音
     *   3. 退市 → 标记 status=0（保留记录，历史交易仍能显示当时名称）
     *
     * 走东财全量快照（约 50 次分页请求），比旧的 sync()（遍历 100 万个代码）快几个数量级。
     */
    @ApiOperation(value = "全量同步A股基础信息（新增/更名/退市）")
    @PostMapping("/stockInfo/syncAll")
    public CommonResponse<StockSyncResultVO> syncAll(
            @RequestParam(value = "dryRun", required = false, defaultValue = "false") Boolean dryRun) {
        return new CommonResponse<>(stockInfoSyncService.syncAll(Boolean.TRUE.equals(dryRun)));
    }


}
