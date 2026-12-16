package com.doorway.tradememo.controller;

import com.doorway.tradememo.domain.StockPosition;
import com.doorway.tradememo.domain.StockPositionDay;
import com.doorway.tradememo.req.StockHistoryPositionQO;
import com.doorway.tradememo.compute.ComputeProgress;
import com.doorway.tradememo.compute.ComputeTaskManager;
import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.resp.PageResponse;
import com.doorway.tradememo.service.IPositionService;
import com.doorway.tradememo.service.impl.HistoryScoreService;
import com.doorway.tradememo.service.impl.IntradayProfitArchiveService;
import com.doorway.tradememo.service.impl.IntradayProfitService;
import com.doorway.tradememo.service.impl.ScoreBatchService;
import com.doorway.tradememo.vo.HistoryScoreVO;
import com.doorway.tradememo.vo.IntradayProfitVO;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import io.swagger.annotations.ApiParam;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 仓位相关信息
 * Author:liupz
 * Date:2022/4/9
 */
@Api(value = "仓位管理", tags = {"仓位管理"})
@RestController
@RequestMapping(value = "/position")
public class PositionController {
    @Autowired
    private IPositionService positionService;

    @Autowired
    private ComputeTaskManager computeTaskManager;

    @Autowired
    private IntradayProfitService intradayProfitService;

    @Autowired
    private IntradayProfitArchiveService intradayProfitArchiveService;

    @Autowired
    private HistoryScoreService historyScoreService;

    @Autowired
    private ScoreBatchService scoreBatchService;

    /**
     * 查询当前仓位
     *
     * @return
     */
    /**
     * 当前持仓的当日分时盈亏（分钟级）。
     * 用于「当前持仓」页面的实时盈亏曲线：当日盈亏 = Σ(该时刻价格 − 昨收) × 持仓数量。
     */
    @ApiOperation(value = "当前持仓当日分时盈亏")
    @GetMapping("/intraday_profit")
    public CommonResponse<IntradayProfitVO> intradayProfit() {
        IntradayProfitVO vo = intradayProfitService.build();
        // 异步落库，不阻塞页面响应
        intradayProfitArchiveService.saveAsync(vo);
        return new CommonResponse<>(vo);
    }

    @ApiOperation(value = "计算当日实时盈亏（录入买卖记录后点击：重算持仓 + 当日分时盈亏）")
    @PostMapping("/compute_today")
    public CommonResponse<java.util.Map<String, Object>> computeToday() {
        IntradayProfitVO vo = intradayProfitService.computeToday();
        try {
            intradayProfitArchiveService.save(vo);
        } catch (Exception e) {
            // 归档失败不影响本次计算结果
        }
        java.util.Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("day", vo.getDay());
        out.put("status", vo.getStatus());
        out.put("dayProfit", vo.getDayProfit());
        out.put("currentProfit", vo.getCurrentProfit());
        out.put("currentMarketValue", vo.getCurrentMarketValue());
        out.put("positionCount", vo.getPositionCount());
        out.put("updatedAt", vo.getUpdatedAt());
        out.put("computedAt", java.time.LocalDateTime.now()
                .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
        return new CommonResponse<>(out);
    }

    @ApiOperation(value = "已归档的分时盈亏交易日（倒序）")
    @GetMapping("/intraday_profit/days")
    public CommonResponse<List<String>> intradayProfitDays(
            @RequestParam(value = "limit", defaultValue = "120") Integer limit) {
        return new CommonResponse<>(intradayProfitArchiveService.recentDays(limit == null ? 120 : limit));
    }

    @ApiOperation(value = "某个交易日已归档的分时盈亏曲线")
    @GetMapping("/intraday_profit/history")
    public CommonResponse<java.util.Map<String, Object>> intradayProfitHistory(
            @RequestParam("day") String day) {
        return new CommonResponse<>(intradayProfitArchiveService.history(day));
    }

    /**
     * 历史清仓交易的评分（新版口径：超额收益/收益率/风险/执行质量/绝对盈亏/成本）。
     */
    @ApiOperation(value = "历史清仓交易评分")
    @GetMapping("/history_score")
    public CommonResponse<HistoryScoreVO> historyScore(@RequestParam("code") String code,
                                                       @RequestParam("term") String term) {
        return new CommonResponse<>(historyScoreService.score(code, term));
    }

    /**
     * 提交批量评分任务（异步，前端轮询 /position/score/progress）。
     *
     * @param mode all=全部重算 / missing=只算缺失或口径过期 / recent=近 N 天
     */
    @ApiOperation(value = "批量评分（异步）")
    @PostMapping("/score/async")
    public CommonResponse<ComputeProgress> submitScore(
            @RequestParam(value = "mode", defaultValue = "missing") String mode,
            @RequestParam(value = "days", required = false, defaultValue = "90") Integer days) {
        if (scoreBatchService.isRunning()) {
            CommonResponse<ComputeProgress> resp = new CommonResponse<>(scoreBatchService.getProgress());
            resp.setCode(2);
            resp.setMessage("已有评分任务在执行，请等待完成");
            return resp;
        }
        return new CommonResponse<>(scoreBatchService.submit(mode, days));
    }

    @ApiOperation(value = "查询评分任务进度")
    @GetMapping("/score/progress")
    public CommonResponse<ComputeProgress> scoreProgress() {
        return new CommonResponse<>(scoreBatchService.getProgress());
    }

    /** 单笔重新评分并写库（历史清仓弹窗里的「重算」按钮） */
    @ApiOperation(value = "单笔重新评分")
    @PostMapping("/score/recalculate")
    public CommonResponse<HistoryScoreVO> recalculateScore(@RequestParam("code") String code,
                                                           @RequestParam("term") String term) {
        HistoryScoreVO vo = historyScoreService.score(code, term);
        if (vo == null) {
            CommonResponse<HistoryScoreVO> resp = new CommonResponse<>(null);
            resp.setCode(2);
            resp.setMessage("未找到该笔记录");
            return resp;
        }
        com.doorway.tradememo.domain.StockHistoryPosition h = new com.doorway.tradememo.domain.StockHistoryPosition();
        h.setCode(code);
        h.setTerm(term);
        scoreBatchService.scoreOne(h);
        return new CommonResponse<>(vo);
    }

    @ApiOperation(value = "获取当前仓位")
    @GetMapping("/current_positions")
    public CommonResponse<List<StockPosition>> currentPositions() {
        return new CommonResponse<List<StockPosition>>(positionService.getCurrentPositions());
    }


    /**
     * 查询历史清仓交易仓位
     *
     * @param detail
     * @param pageSize
     * @param pageNo
     * @param sortField
     * @param sortOrder
     * @return
     */
    @ApiOperation(value = "查询历史清仓信息")
    @PostMapping("/stock_history_positions")
    public PageResponse details(
            @RequestBody StockHistoryPositionQO detail,
            @RequestParam(value = "pageSize", required = false, defaultValue = "10")
            @ApiParam(value = "每页记录数")
                    Integer pageSize,
            @RequestParam(value = "pageNo", required = false, defaultValue = "1")
            @ApiParam(value = "第几页")
                    Integer pageNo,
            @RequestParam(value = "field", required = false, defaultValue = "closeTime")
            @ApiParam(value = "根据哪个字段排序")
                    String sortField,
            @RequestParam(value = "order", required = false, defaultValue = "desc")
            @ApiParam(value = "如何排序，asc:升序，desc：降序")
                    String sortOrder) {
        if (StringUtils.hasLength(detail.getCode())) {
            detail.setCode(detail.getCode().substring(0, 6));
        }

        return positionService.getTermTrades(detail, pageNo, pageSize, sortField, sortOrder);
    }


    /**
     * 查看某交易日的仓位
     *
     * @return
     */
    @ApiOperation(value = "查询某天某股票的持仓情况")
    @GetMapping("/day_position")
    public CommonResponse<StockPositionDay> dayHistory(@RequestParam("code")
                                                       @ApiParam(value = "股票代码")
                                                               String code,
                                                       @RequestParam("startDay")
                                                       @ApiParam(value = "哪一天")
                                                               String day) {
        return new CommonResponse<>(positionService.historyPositionByCode(day,code));
    }


    /**
     * 计算区间内的所有交易日的仓位
     *
     * @param start
     * @return
     */
    @ApiOperation(value = "计算某日后某只股票的收益")
    @GetMapping("/compute")
    public CommonResponse computeStockPositionDay(@RequestParam(value = "start")
                                                  @ApiParam(value = "开始日期：yyyy-MM-dd")
                                                          String start,
                                                  @RequestParam(value = "code", required = false)
                                                  @ApiParam(value = "股票代码")
                                                          String code) {
        if (StringUtils.hasLength(code)) {
            positionService.computeCodePosition(code, start);
        } else {
            positionService.computeDayPosition(start);
        }
        return new CommonResponse();
    }

    /**
     * 计算区间内的所有交易日的仓位
     *
     * @return
     */
    @ApiOperation(value = "计算所有股票所有交易日的仓位")
    @GetMapping("/computeAll")
    public CommonResponse computeStockPositionDay() {
        positionService.computeAllDayPosition();
        return new CommonResponse();
    }

    // ==================== 异步计算（供「系统设置 → 交易计算」页面使用）====================

    /**
     * 提交计算任务。立即返回，前端轮询 /position/compute/progress 查看进度。
     *
     * @param mode     all=全量（等价 /position/computeAll）；from=从 startDay 起（等价 /position/compute?start=）
     * @param startDay mode=from 时必填，格式 yyyy-MM-dd（含当天）
     */
    @ApiOperation(value = "提交交易计算任务（异步）")
    @PostMapping("/compute/async")
    public CommonResponse<ComputeProgress> submitCompute(
            @RequestParam(value = "mode", defaultValue = "all") String mode,
            @RequestParam(value = "startDay", required = false) String startDay) {

        if (computeTaskManager.isRunning()) {
            CommonResponse<ComputeProgress> resp = new CommonResponse<>(computeTaskManager.getProgress());
            resp.setCode(2);
            resp.setMessage("已有计算任务在执行，请等待完成");
            return resp;
        }

        boolean from = "from".equalsIgnoreCase(mode);
        if (from && !StringUtils.hasLength(startDay)) {
            CommonResponse<ComputeProgress> resp = new CommonResponse<>(null);
            resp.setCode(2);
            resp.setMessage("按日期计算时必须提供 startDay");
            return resp;
        }
        ComputeProgress p = computeTaskManager.submit(
                from ? ComputeProgress.Mode.FROM : ComputeProgress.Mode.ALL,
                from ? startDay : null);
        return new CommonResponse<>(p);
    }

    /** 查询当前/最近一次计算任务进度 */
    @ApiOperation(value = "查询交易计算进度")
    @GetMapping("/compute/progress")
    public CommonResponse<ComputeProgress> computeProgress() {
        return new CommonResponse<>(computeTaskManager.getProgress());
    }
}
