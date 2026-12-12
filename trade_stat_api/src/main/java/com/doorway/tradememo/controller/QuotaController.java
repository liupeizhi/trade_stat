package com.doorway.tradememo.controller;

import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.mapper.TradeDetailMapper;
import com.doorway.tradememo.resp.CommonResponse;
import lombok.extern.slf4j.Slf4j;
import com.doorway.tradememo.service.IStockInfoService;
import com.doorway.tradememo.quotation.IntradayQuotationService;
import com.doorway.tradememo.quotation.IntradaySeries;
import com.doorway.tradememo.quotation.RealtimeQuoteService;
import com.doorway.tradememo.service.IStockQuotationService;
import com.doorway.tradememo.service.impl.CorporateActionService;
import com.doorway.tradememo.service.impl.IntradayArchiveService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * K线数据
 * Author:liupz
 * Date:2022/4/15
 */
@Api(value = "行情数据",tags = {"行情数据"})
@Slf4j
@RestController
@RequestMapping(value = "/quota")
public class QuotaController {

    @Autowired
    private IStockQuotationService stockQuotationService;

    @Autowired
    private RealtimeQuoteService realtimeQuoteService;

    @Autowired
    private IntradayQuotationService intradayQuotationService;

    @Autowired
    private StockConditionMapper stockConditionMapper;

    @Autowired
    private IntradayArchiveService intradayArchiveService;

    @Autowired
    private CorporateActionService corporateActionService;

    /**
     * 单只股票的当日分时（分钟线）：时间 / 价格 / 成交量（手）。
     * 未开盘时返回上一个交易日；数据源 东财 → 新浪。
     */
    @ApiOperation(value="获取股票当日分时数据")
    @GetMapping("/intraday/{code}")
    public CommonResponse<IntradaySeries> intraday(@PathVariable("code") String code) {
        return new CommonResponse<>(intradayQuotationService.fetch(code));
    }

    /**
     * 最近 N 个交易日的分时（按时间升序），用于「5 日」连续走势图。
     * 每天一条 IntradaySeries（times/prices/volumes/preClose）。
     */
    @ApiOperation(value="获取股票最近多日分时数据")
    @GetMapping("/intraday/days/{code}")
    public CommonResponse<List<IntradaySeries>> intradayDays(
            @PathVariable("code") String code,
            @RequestParam(value = "days", required = false, defaultValue = "5") Integer days) {
        return new CommonResponse<>(intradayQuotationService.fetchDays(code, days == null ? 5 : days));
    }

    /**
     * 归档某个交易日的分钟分时。
     * 定时任务每天 15:05 自动调用；也支持手动补归档（数据源只留最近 5 个交易日）。
     */
    @ApiOperation(value="归档分钟分时（day 默认今天，code 可选）")
    @PostMapping("/intraday/archive")
    public CommonResponse<Map<String, Object>> archiveIntraday(
            @RequestParam(value = "day", required = false) String day,
            @RequestParam(value = "code", required = false) String code) {
        return new CommonResponse<>(intradayArchiveService.archive(day, code));
    }

    @ApiOperation(value="已归档分时的交易日（倒序）")
    @GetMapping("/intraday/archive/days/{code}")
    public CommonResponse<List<String>> archiveDays(@PathVariable("code") String code) {
        return new CommonResponse<>(intradayArchiveService.listDays(code));
    }

    @ApiOperation(value="读取某个归档日的分时")
    @GetMapping("/intraday/archive/{code}")
    public CommonResponse<IntradaySeries> archiveDay(@PathVariable("code") String code,
                                                     @RequestParam("day") String day) {
        return new CommonResponse<>(intradayArchiveService.load(code, day));
    }

    /**
     * 区间内的交易日（有行情数据的日期）。盈亏日历用它标记周末/法定节假日休市。
     */
    @ApiOperation(value="获取区间交易日")
    @GetMapping("/trade_days")
    public CommonResponse<List<String>> tradeDays(@RequestParam("start") String start,
                                                  @RequestParam("end") String end) {
        return new CommonResponse<>(stockConditionMapper.getTradeDaysBetween(start, end));
    }

    @ApiOperation(value="获取股票日K线数据")
    @GetMapping("/kline/day")
    public CommonResponse<List<StockQuotation>> klineDayData(@RequestParam("code") String code, @RequestParam("start") String start, @RequestParam("end") String end) {
        // 每天第一次查这只股票：检测分红/除权，必要时刷新最近行情
        corporateActionService.checkDaily(code);
        return new CommonResponse<>(stockQuotationService.getStockDayKlineByRange(code,start,end,0));
    }


    @ApiOperation(value="获取某日行情")
    @GetMapping("/data/{code}/{day}")
    public CommonResponse<StockQuotation> getQuotationByCodeDay(@PathVariable("code")String code, @PathVariable("day")String day)  {
        return new CommonResponse<>(stockQuotationService.getStockQuotationAtDay(code,day));
    }

    @ApiOperation(value="获取最新行情")
    @GetMapping("/data/latest/{code}")
    public CommonResponse<Double> getLatestQuotationByCodeDay(@PathVariable("code")String code)  {
        return new CommonResponse<>(stockQuotationService.getLatestPrice(code));
    }

    /**
     * 实时最新价（买卖表单选中股票后回显价格用）。
     *
     * 优先腾讯秒级快照（2 秒缓存、一次一只），取不到再退化为分钟线的最新价。
     */
    @ApiOperation(value="获取实时最新价")
    @GetMapping("/price/latest/{code}")
    public CommonResponse<Double> getRealtimePrice(@PathVariable("code") String code) {
        double price = 0;
        try {
            java.util.Map<String, RealtimeQuoteService.Snapshot> snaps =
                    realtimeQuoteService.fetchAll(java.util.Collections.singletonList(code));
            RealtimeQuoteService.Snapshot s = snaps.get(code);
            if (s != null && s.getPrice() > 0) {
                price = s.getPrice();
            }
        } catch (Exception e) {
            log.warn("[实时价] 快照失败 code={}: {}", code, e.getMessage());
        }
        if (price <= 0) {
            price = stockQuotationService.getLatestPrice(code);
        }
        return new CommonResponse<>(price);
    }



}
