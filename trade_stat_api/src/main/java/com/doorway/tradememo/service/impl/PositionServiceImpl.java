package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.compute.ComputeProgress;
import com.doorway.tradememo.compute.ComputeProgressListener;
import com.doorway.tradememo.domain.StockHistoryPosition;
import com.doorway.tradememo.domain.StockPosition;
import com.doorway.tradememo.domain.StockPositionDay;
import com.doorway.tradememo.domain.TradeDetail;
import com.doorway.tradememo.mapper.StockHistoryPositionMapper;
import com.doorway.tradememo.mapper.StockPositionDayMapper;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.mapper.TradeDetailMapper;
import com.doorway.tradememo.req.StockHistoryPositionQO;
import com.doorway.tradememo.resp.PageResponse;
import com.doorway.tradememo.quotation.RealtimeQuoteService;
import com.doorway.tradememo.service.IPositionService;
import com.doorway.tradememo.service.IStockQuotationService;
import com.doorway.tradememo.utils.ComputeProfitDay;
import com.doorway.tradememo.utils.CostResp;
import com.doorway.tradememo.utils.DateUtils;
import com.doorway.tradememo.vo.TradeDetailVO;
import com.github.pagehelper.Page;
import com.github.pagehelper.PageHelper;

import lombok.extern.slf4j.Slf4j;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.CollectionUtils;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;

/**
 * Note
 * Author:liupz
 * Date:2022/4/9
 */
@Slf4j 
@Service
public class PositionServiceImpl implements IPositionService {

    @Autowired
    private StockPositionMapper stockPositionMapper;

    @Autowired
    private StockPositionDayMapper stockPositionDayMapper;


    @Autowired
    private StockHistoryPositionMapper stockHistoryPositionMapper;

    @Autowired
    private TradeDetailMapper tradeDetailMapper;

    @Autowired
    private IStockQuotationService quotation;

    @Autowired
    private RealtimeQuoteService realtimeQuoteService;

    @Autowired
    private TransactionTemplate transactionTemplate;

    @Autowired
    private StockHistoryPositionMapper historyPositionMapper;

    @Autowired
    private WatchlistService watchlistService;


    /** java.util.Date -> LocalDate（按系统时区） */
    private static java.time.LocalDate toLocalDate(Date date) {
        return date.toInstant().atZone(java.time.ZoneId.systemDefault()).toLocalDate();
    }

    @SuppressWarnings("null")
    @Override
    public List<StockPosition> getCurrentPositions() {
        List<StockPosition> all = stockPositionMapper.getAll();

        // 清仓当天保留的 0 股行：只在「清仓日就是今天」时展示，次日自动隐藏
        // （0 股行本身会在下一次计算时被 deleteZeroVol 清理掉）
        List<StockPosition> stockPositions = new ArrayList<>();
        for (StockPosition p : all) {
            if (p.getVol() != null && p.getVol() == 0) {
                Date close = historyPositionMapper.getLastCloseTime(p.getCode());
                if (close == null || !toLocalDate(close).equals(java.time.LocalDate.now())) {
                    continue;
                }
            }
            stockPositions.add(p);
        }

        // 价格批量取腾讯快照（一次 HTTP），缺的再逐只回退到分钟线最新价。
        // 逐只走 getLatestPrice 时每只都要打东财 trends2、失败还要重试 10 天，
        // 10 只股票实测要 36 秒，页面一直卡在「加载中」。
        List<String> codes = new ArrayList<>();
        for (StockPosition p : stockPositions) {
            codes.add(p.getCode());
        }
        Map<String, RealtimeQuoteService.Snapshot> snaps = new HashMap<>();
        if (!codes.isEmpty()) {
            try {
                snaps = realtimeQuoteService.fetchAll(codes);
            } catch (Exception e) {
                log.warn("[持仓] 批量快照失败，回退逐只取价: {}", e.getMessage());
            }
        }

        for (StockPosition stockPosition : stockPositions) {
            RealtimeQuoteService.Snapshot snap = snaps.get(stockPosition.getCode());
            Double price = snap != null && snap.getPrice() > 0
                    ? snap.getPrice()
                    : quotation.getLatestPrice(stockPosition.getCode());
            stockPosition.setPrice(BigDecimal.valueOf(price));
            
            List<TradeDetail> tradeDetails = tradeDetailMapper.getByCode(stockPosition.getCode());

            // 上次清仓时间：以「清仓记录表」为准。
            // 旧实现是从交易的 term 标记反推，但 term 是历史遗留字段——
            // 曾经误判过一次清仓就会永久留下标记（002298 的 2026-05-20 就是这样，
            // 实际持仓从未归零），导致成本、建仓时间全部错位。
            Date lastClearTime = historyPositionMapper.getLastCloseTime(stockPosition.getCode());

            // 建仓时间：term为空的最早交易时间（= 当前持仓周期的第一笔）
            Date buildPositionTime = null;
            for (TradeDetail detail : tradeDetails) {
                if (detail.getTerm() == null) {
                    if (buildPositionTime == null || detail.getTradeTime().before(buildPositionTime)) {
                        buildPositionTime = detail.getTradeTime();
                    }
                }
            }
            stockPosition.setLastClearTime(lastClearTime);
            stockPosition.setBuildPositionTime(buildPositionTime);

            // 当期成本：只算上一次清仓之后的成交（本轮内的卖出盈亏要算，
            // 以前清仓轮次的盈亏不算）。stock_position.cost 是全历史口径。
            stockPosition.setTermCost(computeTermCost(tradeDetails, lastClearTime));

            // 当前成本直接取计算任务产出的 stock_position.cost
            // （= stock_position_day.avg_cost，按持仓周期累计的加权成本）。
            // 旧实现按「上次清仓之后重新累加」计算，既依赖不可靠的 term 标记，
            // 卖出金额还错把手续费加了回去。
            stockPosition.setCurrentCost(stockPosition.getCost());
        }
        return stockPositions;
    }
    
    /**
     * 当期成本（本轮建仓的保本价）。
     *
     * 口径与 stock_position.cost 相同，只是起始点不同：
     *   (当期买入额 + 当期费用 − 当期卖出额) / 当前股数
     * 只累计「上一次清仓之后」的成交，以前清仓轮次的盈亏不再影响当前持仓。
     *
     * 注意：本轮内的卖出盈亏**要算进来**（002298 首次建仓至今没清过仓，
     * 中途卖掉的 268 万股亏了 57 万，这些亏损摊到剩下 4,707 股上，
     * 保本价 123.84 —— 这就是这只股票的「当期」成本，不能改成移动加权）。
     *
     * 费用：买入的佣金/过户费/印花税计入支出；卖出的费用也计入支出（与计算任务一致）。
     * 卖出量超过持仓时按全部卖出处理。
     */
    private BigDecimal computeTermCost(List<TradeDetail> trades, Date lastClearTime) {
        double expend = 0;
        double income = 0;
        int vol = 0;
        for (TradeDetail td : trades) {
            if (td.getTradeTime() == null || td.getPrice() == null || td.getVol() == null) {
                continue;
            }
            // 上一次清仓（含）之前的成交属于历史周期
            if (lastClearTime != null && !td.getTradeTime().after(lastClearTime)) {
                continue;
            }
            double price = td.getPrice().doubleValue();
            double fee = 0;
            if (td.getCommission() != null) fee += td.getCommission().doubleValue();
            if (td.getTransFee() != null) fee += td.getTransFee().doubleValue();
            if (td.getTax() != null) fee += td.getTax().doubleValue();

            if (Boolean.TRUE.equals(td.getOpt())) {
                vol += td.getVol();
                expend += td.getVol() * price + fee;
            } else {
                int sellVol = Math.min(td.getVol(), vol);
                if (sellVol <= 0) {
                    continue;
                }
                vol -= sellVol;
                income += sellVol * price;
                expend += fee;
            }
        }
        if (vol <= 0) {
            return BigDecimal.ZERO;
        }
        return BigDecimal.valueOf((expend - income) / vol).setScale(4, RoundingMode.HALF_UP);
    }

    @Override
    public void computeAllDayPosition() {
        computeAllDayPosition(ComputeProgressListener.NOOP, null);
    }

    /**
     * 全量计算（带进度回调）。
     *
     * 关键改动（阶段一）：
     *   1. **先计算、后清表**：计算阶段纯内存运算，期间旧数据仍可正常读取；
     *   2. 「清表 + 写入」包在同一个事务里，失败自动回滚，杜绝数据丢失；
     *   3. 计算耗时很长（十几分钟），不放在事务内，避免长时间持锁。
     */
    @Override
    public void computeAllDayPosition(ComputeProgressListener listener, ComputeProgress progress) {
        ComputeProgressListener l = listener == null ? ComputeProgressListener.NOOP : listener;

        if (progress != null) {
            progress.setPhase("读取交易记录");
        }
        List<TradeDetail> allTrades = tradeDetailMapper.getAllTrades();

        if (progress != null) {
            progress.addLog("读取交易记录 " + (allTrades == null ? 0 : allTrades.size()) + " 条");
        }
        if (CollectionUtils.isEmpty(allTrades)) {
            throw new IllegalStateException("没有任何交易记录，无法计算");
        }

        // ① 事务外：纯计算
        CostResp costResp = ComputeProfitDay.computeStockProfitDays(allTrades, quotation, l);

        // ② 事务内：原子替换（先删后写，失败回滚）
        if (progress != null) {
            progress.setPhase("写入数据库");
        }
        transactionTemplate.executeWithoutResult(status -> {
            stockPositionDayMapper.deleteAll();
            stockPositionMapper.deleteAll();
            stockHistoryPositionMapper.deleteAll();
            saveData(costResp, progress);
        });
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public List<TradeDetail> computeAllDayPositions(List<String> codes) {
        stockPositionDayMapper.deleteByCodes(codes);

        stockHistoryPositionMapper.deleteByCodes(codes);

        stockPositionMapper.deleteByCodes(codes);

        CostResp costResp = ComputeProfitDay.computeStockProfitDays(tradeDetailMapper.getByCodes(codes), quotation);

        saveData(costResp);

        return costResp.getErrors();

    }

    /** 单批写入行数：避免单条 INSERT 过大（全量约 32 万行 → 单条 SQL 可达 60MB，超过 max_allowed_packet） */
    private static final int SAVE_BATCH_SIZE = 500;

    private void saveData(CostResp costResp) {
        saveData(costResp, null);
    }

    private void saveData(CostResp costResp, ComputeProgress progress) {
        List<TradeDetail> tradeDetails = costResp.getUpdates();
        List<StockPosition> stockPositions = costResp.getCurrentStockPositions();

        List<StockHistoryPosition> stockHistoryPositions = costResp.getStockHistoryPositions();

        Map<String, List<StockPositionDay>> stockPositionDayMap = costResp.getStockPositionDayMap();

        for (TradeDetail td : tradeDetails) {
            tradeDetailMapper.modifySelective(td);
        }

        if (!org.springframework.util.CollectionUtils.isEmpty(stockPositions)) {
            for (StockPosition sp : stockPositions) {
                StockPosition exist = stockPositionMapper.getByCode(sp.getCode());
                // 本行已经落库（含当天清仓的 vol=0 行），不要再按 clearCodes 删除
                costResp.getClearCodes().remove(sp.getCode());
                if (exist != null) {
                    exist.setCost(sp.getCost());
                    exist.setVol(sp.getVol());
                    stockPositionMapper.modify(exist);
                } else {
                    stockPositionMapper.save(sp);
                }
            }
        }

        if(!CollectionUtils.isEmpty(costResp.getClearCodes())){
            stockPositionMapper.deleteByCodes(costResp.getClearCodes());
        }

        if (!org.springframework.util.CollectionUtils.isEmpty(stockHistoryPositions)) {
            for (int i = 0; i < stockHistoryPositions.size(); i += SAVE_BATCH_SIZE) {
                stockHistoryPositionMapper.saveBatch(
                        stockHistoryPositions.subList(i, Math.min(stockHistoryPositions.size(), i + SAVE_BATCH_SIZE)));
            }
            // 历史清仓（含本次新清仓）自动加入自选并标记「持有过」
            Set<String> heldCodes = new LinkedHashSet<>();
            for (StockHistoryPosition h : stockHistoryPositions) {
                if (h.getCode() != null && !h.getCode().trim().isEmpty()) {
                    heldCodes.add(h.getCode().trim());
                }
            }
            for (String heldCode : heldCodes) {
                try {
                    watchlistService.addHeld(heldCode);
                } catch (Exception e) {
                    log.warn("[自选股] 清仓自动加入失败 code={} {}", heldCode, e.getMessage());
                }
            }
            // 给整轮成交补打 term 标记：增量计算只读得到窗口内的成交，
            // 早几天的买入会漏标，历史清仓页按 term 取点就会缺标记
            for (StockHistoryPosition h : stockHistoryPositions) {
                if (h.getCode() == null || h.getTerm() == null || h.getCloseTime() == null) {
                    continue;
                }
                // 起点用「上一周期的平仓时间」而不是本周期记录的 open_time：
                // 增量计算时 open_time 可能取到窗口内的第一笔（比真实建仓晚），
                // 用上一周期平仓时间才能把整轮成交都标上
                Date from = historyPositionMapper.getPrevCloseTime(h.getCode(), h.getCloseTime());
                if (from == null) {
                    from = new Date(0L);
                }
                tradeDetailMapper.tagTermByRange(h.getCode(), h.getTerm(), from, h.getCloseTime());
            }
        }
        if (!CollectionUtils.isEmpty(stockPositionDayMap)) {
            List<StockPositionDay> all = new ArrayList<>();
            for (String day : stockPositionDayMap.keySet()) {
                all.addAll(stockPositionDayMap.get(day));
            }
            // 分批写入：全量时约 32 万行，一次性拼 SQL 会达 60MB，逼近 max_allowed_packet(64MB)
            for (int i = 0; i < all.size(); i += SAVE_BATCH_SIZE) {
                stockPositionDayMapper.saveBatch(
                        new ArrayList<>(all.subList(i, Math.min(all.size(), i + SAVE_BATCH_SIZE))));
            }
            if (progress != null) {
                progress.setPositionDayRows(progress.getPositionDayRows() + all.size());
            }
        }
        if (progress != null) {
            progress.setHistoryRows(progress.getHistoryRows() + stockHistoryPositions.size());
            progress.setTradeUpdates(progress.getTradeUpdates() + tradeDetails.size());
        }
    }

    @Override
    public void computeCodePosition(String code, String startDay) {
        StockPositionDay stockPositionDay = null;
        List<TradeDetail> tradeDetails = null;
        if (StringUtils.hasLength(startDay)) {

            stockPositionMapper.deleteByCode(code);
            stockPositionDayMapper.deleteAfterDayByCode(code, startDay);
            stockHistoryPositionMapper.deleteAfterDayByCode(code, startDay);

            String maxDay = stockPositionDayMapper.getMaxDayBeforeDay(DateUtils.preDay(startDay));
            stockPositionDay = stockPositionDayMapper.getByDayAndCodeEqual(maxDay, code);
            tradeDetails = tradeDetailMapper.getTradesAfterDayAndCode(DateUtils.parseStrToDate(startDay, DateUtils.DATE_FORMAT_YYYY_MM_DD), code);
        } else {
            stockPositionMapper.deleteByCode(code);
            stockPositionDayMapper.deleteByCode(code);
            stockHistoryPositionMapper.deleteByCode(code);
            tradeDetails = tradeDetailMapper.getByCode(code);
        }

        CostResp costResp = ComputeProfitDay.computeStockProfitDays(code, startDay, null, stockPositionDay, tradeDetails, quotation);


        saveData(costResp);
    }

    @Override
    public void computeDayPosition(String startDay) {
        computeDayPosition(startDay, ComputeProgressListener.NOOP, null);
    }

    /** 增量计算（从 startDay 起，含当天）+ 进度回调 */
    @Override
    public void computeDayPosition(String startDay, ComputeProgressListener listener, ComputeProgress progress) {
        ComputeProgressListener l = listener == null ? ComputeProgressListener.NOOP : listener;
        if (progress != null) {
            progress.setPhase("读取交易记录");
        }
        Map<String, List<TradeDetail>> stockPositionDays = new HashMap<>();
        List<TradeDetail> tradeDetails = null;
        if (StringUtils.hasLength(startDay)) {
            tradeDetails = tradeDetailMapper.getTradesAfterDay(DateUtils.parseStrToDate(startDay, DateUtils.DATE_FORMAT_YYYY_MM_DD));
            Set<String> codes = stockPositionMapper.getPositionCodes();

            //聚合某日后各股票的交易记录
            for (TradeDetail td : tradeDetails) {
                codes.add(td.getCode());
                if (stockPositionDays.containsKey(td.getCode())) {
                    stockPositionDays.get(td.getCode()).add(td);
                } else {
                    List<TradeDetail> tds = new ArrayList<>();
                    tds.add(td);
                    stockPositionDays.put(td.getCode(), tds);
                }
            }


            // 先清掉之前清仓留下的 0 股行；当天清仓的股票在下面会重新写成 0 股
            stockPositionMapper.deleteZeroVol();

            String maxDay = stockPositionDayMapper.getMaxDayBeforeDay(DateUtils.preDay(startDay));
            int total = codes.size();
            int done = 0;
            for (String code : codes) {
                l.onCodeStart(done, total, code);
                if (progress != null) {
                    progress.setTotalCodes(total);
                    progress.setDoneCodes(done);
                    progress.setCurrentCode(code);
                    progress.setPercent(total == 0 ? 0 : (int) (done * 100L / total));
                    progress.setPhase("计算持仓");
                }

                CostResp costResp = ComputeProfitDay.computeStockProfitDays(code, startDay, null, stockPositionDayMapper.getByDayAndCodeEqual(maxDay, code), stockPositionDays.get(code), quotation);

                // 每只股票的「删除旧数据 + 写入新数据」放在同一个事务里，失败只影响这一只
                transactionTemplate.executeWithoutResult(st ->
                        {
                            stockPositionDayMapper.deleteAfterDayByCode(code, startDay);
                            stockHistoryPositionMapper.deleteAfterDayByCode(code, startDay);
                            saveData(costResp, progress);
                        });
                done++;
            }
            if (progress != null) {
                progress.setPercent(100);
                progress.setDoneCodes(total);
            }
        }
    }


    @Override
    public List<StockPositionDay> historyDayPosition(String day) {
        return stockPositionDayMapper.getByDay(stockPositionDayMapper.getMaxDayBeforeDay(day));
    }

    @Override
    public Map<String, StockPositionDay> historyCodePosition(String code) {
        Map<String, StockPositionDay> history = new TreeMap<>();
        List<StockPositionDay> stockPositionDays = stockPositionDayMapper.getByDay(code);
        for(StockPositionDay day:stockPositionDays){
            history.put(day.getDay(),day);
        }
        return history;
    }

    @Override
    public StockPositionDay historyPositionByCode(String day, String code) {
        return stockPositionDayMapper.getByDayAndCodeEqual(stockPositionDayMapper.getMaxDayBeforeDay(day), code);
    }

    @Override
    public PageResponse<TradeDetailVO> getTermTrades(StockHistoryPositionQO detail, Integer pageNo, Integer pageSize, String sortField, String sortOrder) {

        PageHelper.startPage(pageNo, pageSize);

        List<StockHistoryPosition> stockProfits = null;

        // 列名映射：驼峰转下划线
        Map<String, String> sortMap = new HashMap<>();
        if (sortField != null && sortOrder != null) {
            String columnName = camelToSnake(sortField);
            sortMap.put(columnName, sortOrder);
        } else {
            sortMap.put("close_time", "desc");
        }

        stockProfits = stockHistoryPositionMapper.queryAndOrder(detail, sortMap);

        Page<StockHistoryPosition> page = (Page<StockHistoryPosition>) stockProfits;
        List<TradeDetailVO> tradeDetailVOS = new ArrayList<>();
        List<TradeDetail> tradeDetails = tradeDetailMapper.getAllTrades();
        Map<String, List<TradeDetail>> detailMap = new HashMap<>();
        tradeDetails.forEach(td -> {
            if (detailMap.containsKey(td.getTerm() + td.getCode())) {
                detailMap.get(td.getTerm() + td.getCode()).add(td);
            } else {
                List<TradeDetail> tradeDetails1 = new ArrayList<>();
                tradeDetails1.add(td);
                detailMap.put(td.getTerm() + td.getCode(), tradeDetails1);
            }
        });
        for (StockHistoryPosition stockProfit : stockProfits) {
            TradeDetail tradeDetail = new TradeDetail();
            tradeDetail.setTerm(stockProfit.getTerm());


            TradeDetailVO tradeDetailVO = new TradeDetailVO();
            tradeDetailVO.setTerm(stockProfit.getTerm());
            if (stockProfit.getScore() != null) {
                tradeDetailVO.setScore(stockProfit.getScore().doubleValue());
            }
            tradeDetailVO.setCode(stockProfit.getCode());
            tradeDetailVO.setCount(stockProfit.getTradeCount());
            tradeDetailVO.setOpenTime(stockProfit.getOpenTime());
            tradeDetailVO.setCloseTime(stockProfit.getCloseTime());
            tradeDetailVO.setExpend(stockProfit.getExpend());
            tradeDetailVO.setIncome(stockProfit.getIncome());
            tradeDetailVO.setHoldDays(stockProfit.getHoldTime());
            tradeDetailVO.setDetails(detailMap.get(stockProfit.getTerm() + stockProfit.getCode()));
            if (stockProfit.getProfit() != null) {
                tradeDetailVO.setProfit(stockProfit.getProfit().doubleValue());
            }
            if (stockProfit.getProfitRate() != null) {
                tradeDetailVO.setProfitRate(stockProfit.getProfitRate().doubleValue());
            }
            tradeDetailVOS.add(tradeDetailVO);

        }

        return new PageResponse<>(tradeDetailVOS, page.getPageNum(), page.getTotal());
    }

    /**
     * 驼峰命名转下划线命名
     */
    private String camelToSnake(String str) {
        if (str == null || str.isEmpty()) {
            return str;
        }
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < str.length(); i++) {
            char c = str.charAt(i);
            if (Character.isUpperCase(c)) {
                if (i > 0) {
                    result.append('_');
                }
                result.append(Character.toLowerCase(c));
            } else {
                result.append(c);
            }
        }
        return result.toString();
    }


}
