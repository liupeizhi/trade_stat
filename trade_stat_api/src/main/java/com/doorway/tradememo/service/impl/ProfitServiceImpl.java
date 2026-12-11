package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.StockPosition;
import com.doorway.tradememo.domain.StockPositionDay;
import com.doorway.tradememo.domain.StockQuotation;
import com.doorway.tradememo.mapper.StockConditionMapper;
import com.doorway.tradememo.mapper.StockPositionDayMapper;
import com.doorway.tradememo.mapper.StockPositionMapper;
import com.doorway.tradememo.mapper.TradeDetailMapper;
import com.doorway.tradememo.service.IHoldDaysService;
import com.doorway.tradememo.vo.StockStatVO;
import com.doorway.tradememo.service.IProfitService;
import com.doorway.tradememo.service.IStockQuotationService;
import com.doorway.tradememo.utils.DateUtils;
import com.doorway.tradememo.vo.ProfitVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.util.*;

/**
 * Note
 * Author:liupz
 * Date:2022/4/9
 */
@Slf4j
@Service
public class ProfitServiceImpl implements IProfitService {
    @Autowired
    private StockPositionDayMapper stockPositionDayMapper;
    @Autowired
    private StockPositionMapper stockPositionMapper;
    @Autowired
    IStockQuotationService stockQuotationService;
    @Autowired
    StockConditionMapper stockConditionMapper;
    @Autowired
    TradeDetailMapper tradeDetailMapper;
    @Autowired
    IHoldDaysService holdDaysService;


    @Override
    public ProfitVO getBeforeTodayProfits() {
        Double total = stockPositionDayMapper.getTotalProfit();
        ProfitVO profitVO = new ProfitVO();
        if(total!=null) {
            profitVO.setProfit(total);
        }
        return profitVO;
    }

    @Override
    public ProfitVO getTodayProfits() {
        List<StockPosition> stockPositions = stockPositionMapper.getAll();
        ProfitVO profitVO = new ProfitVO();
        double profit = 0;
        for (StockPosition stockPosition : stockPositions) {
            Double price = stockQuotationService.getLatestPrice(stockPosition.getCode());
            profit += (price - stockPosition.getCost().doubleValue()) * stockPosition.getVol();
        }
        profitVO.setProfit(profit);
        return profitVO;
    }

    @Override
    public ProfitVO getThisWeekProfit() {
        String firstDay = DateUtils.parseDateToStr(DateUtils.getFirstDayOfWeek(new Date()), DateUtils.DATE_FORMAT_YYYY_MM_DD);
        ProfitVO today = new ProfitVO();
        List<StockPositionDay> stockPositionDays = stockPositionDayMapper.getAfterDay(firstDay);
        for (StockPositionDay day : stockPositionDays) {
            today.setProfit(today.getProfit() + day.getDayProfit().doubleValue());
        }

        return today;
    }

    @Override
    public ProfitVO getThisMonthProfit() {
        ProfitVO today = new ProfitVO();
        String firstDay = DateUtils.parseDateToStr(new Date(), "yyyy-MM-01");

        List<StockPositionDay> stockPositionDays = stockPositionDayMapper.getAfterDay(firstDay);
        for (StockPositionDay day : stockPositionDays) {
            today.setProfit(today.getProfit() + day.getDayProfit().doubleValue());
        }

        return today;
    }

    @Override
    public Map<String, Double> getProfitCalendar(String unit, String start, String end) {
        // 按日汇总即可：月/年用日数据累加，范围不大（十年也就两千多行）
        Map<String, Double> result = new TreeMap<>();
        if (start == null || end == null) {
            return result;
        }
        String u = unit == null ? "day" : unit;
        List<Map<String, Object>> rows = stockPositionDayMapper.sumProfitByDay(start, end);
        for (Map<String, Object> row : rows) {
            Object dayObj = row.get("day");
            if (dayObj == null) {
                continue;
            }
            String day = dayObj.toString();
            double profit = row.get("profit") == null ? 0 : Double.parseDouble(row.get("profit").toString());
            String key;
            if ("month".equals(u)) {
                key = day.length() >= 7 ? day.substring(0, 7) : day;
            } else if ("year".equals(u)) {
                key = day.length() >= 4 ? day.substring(0, 4) : day;
            } else {
                key = day;
            }
            result.merge(key, profit, Double::sum);
        }
        return result;
    }

    @Override
    public List<StockStatVO> getStockStats() {
        Map<String, Double> profits = getStockProfits();
        Map<String, Integer> holdDays = holdDaysService.getAllStockHoldDays();
        Map<String, StockStatVO> stats = new LinkedHashMap<>();
        for (Map<String, Object> row : tradeDetailMapper.getStockTradeStats()) {
            String code = String.valueOf(row.get("code"));
            StockStatVO vo = new StockStatVO();
            vo.setCode(code);
            vo.setTradeCount(row.get("cnt") == null ? 0 : Integer.parseInt(row.get("cnt").toString()));
            double buy = row.get("buy_amt") == null ? 0 : Double.parseDouble(row.get("buy_amt").toString());
            double sell = row.get("sell_amt") == null ? 0 : Double.parseDouble(row.get("sell_amt").toString());
            vo.setTurnover(buy + sell);
            vo.setCommission(row.get("commission") == null ? 0 : Double.parseDouble(row.get("commission").toString()));
            vo.setTax(row.get("tax") == null ? 0 : Double.parseDouble(row.get("tax").toString()));
            vo.setFees(row.get("fees") == null ? 0 : Double.parseDouble(row.get("fees").toString()));
            stats.put(code, vo);
        }
        // 持仓天数 / 盈亏可能来自没有成交的代码（理论上不会），统一补进去
        for (Map.Entry<String, Integer> e : holdDays.entrySet()) {
            stats.computeIfAbsent(e.getKey(), k -> {
                StockStatVO vo = new StockStatVO();
                vo.setCode(k);
                return vo;
            }).setHoldDays(e.getValue());
        }
        for (Map.Entry<String, Double> e : profits.entrySet()) {
            StockStatVO vo = stats.computeIfAbsent(e.getKey(), k -> {
                StockStatVO v = new StockStatVO();
                v.setCode(k);
                return v;
            });
            vo.setProfit(e.getValue());
        }
        return new ArrayList<>(stats.values());
    }

    @Override
    public Map<String, Double> getStockProfits() {
        List<Map<String, Object>> maps = stockPositionDayMapper.getStockProfits();
        Map<String, Double> profits = new HashMap<>();
        maps.forEach(m -> {
            profits.put(m.get("code").toString(), Double.parseDouble(m.get("profit").toString()));
        });
        return profits;
    }


    @Override
    public Map<String, ProfitVO> getStockPeriodProfits(String code, String period, String start, String end) {
        List<Map<String, Object>> maps = stockPositionDayMapper.getStockPeriodProfits(period, code, start, end);
        Map<String, ProfitVO> profits = new TreeMap<>();
        double total = 0;
        for (Map<String, Object> m : maps) {
            Double profit = Double.parseDouble(m.get("profit").toString());
            ProfitVO profitVO = new ProfitVO();
            total += profit;
            profitVO.setProfit(profit);
            profitVO.setSumProfit(total);
            if(profit!=0&&m.containsKey("time")) {
                profits.put(m.get("time").toString(), profitVO);
            }
        }
        return profits;
    }

    @Override
    public Map<String, List<ProfitVO>> getStockPositionDays(String code, String start, String end) {

        List<StockPositionDay> maps = stockPositionDayMapper.getBetweenDay(start, end, code);
        Map<String, List<ProfitVO>> profits = new TreeMap<>();
        if (CollectionUtils.isEmpty(maps)) {
            return profits;
        }

        // 交易日历：O(1) 查找（原来是 List.contains，逐行线性扫描上千个日期）
        Set<String> tradeDays = new HashSet<>(stockQuotationService.getTradeDays());
        // 日历拉取失败时不能把全部数据当成「非交易日」过滤掉，退化为「只过滤周末」
        boolean hasCalendar = !tradeDays.isEmpty();
        if (!hasCalendar) {
            log.warn("交易日历不可用，降级为仅过滤周六/周日");
        }

        // 停牌判断所需的行情：一次性批量查库，避免逐行远程请求
        // （原实现对每个 dayProfit==0 的行都调 getStockQuotationAtDay，
        //   而 stock_condition 为空时会退化成逐行远程爬取，这是接口慢到 18~47s 的主因）
        Set<String> quoted = loadQuotedKeys(maps);

        for (StockPositionDay m : maps) {
            if (hasCalendar) {
                if (!tradeDays.contains(m.getDay())) {
                    continue;
                }
            } else if (isWeekend(m.getDay())) {
                // 日历不可用时至少剔除周末，避免时间线出现非交易日
                continue;
            }
            // 仅当库里确有行情数据时才做停牌过滤；没有行情表数据则保留该行
            if (!quoted.isEmpty()
                    && m.getDayProfit() != null
                    && m.getDayProfit().signum() == 0
                    && !quoted.contains(m.getCode() + "|" + m.getDay())) {
                continue;
            }

            ProfitVO vo = new ProfitVO();
            vo.setDay(m.getDay());
            vo.setCode(m.getCode());
            double costValue = m.getAvgCost().doubleValue() * m.getVol();
            vo.setDayProfit(m.getDayProfit().doubleValue());
            vo.setDayProfitRate(costValue == 0 ? 0 : m.getDayProfit().doubleValue() / costValue);

            vo.setProfit(m.getTotalProfit().doubleValue());
            vo.setProfitRate(costValue == 0 ? 0 : m.getTotalProfit().doubleValue() / costValue);

            vo.setPrice(m.getClosePrice().doubleValue());
            vo.setCost(m.getAvgCost().doubleValue());
            vo.setVol(m.getVol());

            profits.computeIfAbsent(m.getDay(), k -> new ArrayList<>()).add(vo);
        }
        return profits;
    }

    /**
     * 批量取出这批持仓行涉及的所有行情记录，用于判断「停牌」。
     * 只查库不远程，且整批一次查询；无数据时返回空集合，调用方据此跳过停牌过滤。
     */
    private Set<String> loadQuotedKeys(List<StockPositionDay> rows) {
        Set<String> codes = new HashSet<>();
        String minDay = null;
        String maxDay = null;
        for (StockPositionDay r : rows) {
            if (r.getCode() != null) {
                codes.add(r.getCode());
            }
            if (r.getDay() != null) {
                if (minDay == null || r.getDay().compareTo(minDay) < 0) {
                    minDay = r.getDay();
                }
                if (maxDay == null || r.getDay().compareTo(maxDay) > 0) {
                    maxDay = r.getDay();
                }
            }
        }
        if (codes.isEmpty() || minDay == null) {
            return new HashSet<>();
        }
        List<StockQuotation> quotations = stockConditionMapper.getByCodesAndRange(codes, minDay, maxDay);
        Set<String> keys = new HashSet<>();
        if (!CollectionUtils.isEmpty(quotations)) {
            for (StockQuotation q : quotations) {
                keys.add(q.getCode() + "|" + q.getDay());
            }
        }
        return keys;
    }



    /** 判断是否周末（yyyy-MM-dd）。用于交易日历不可用时的降级过滤。 */
    private boolean isWeekend(String day) {
        if (day == null || day.length() < 10) {
            return false;
        }
        try {
            java.time.LocalDate d = java.time.LocalDate.parse(day.substring(0, 10));
            java.time.DayOfWeek w = d.getDayOfWeek();
            return w == java.time.DayOfWeek.SATURDAY || w == java.time.DayOfWeek.SUNDAY;
        } catch (Exception e) {
            return false;
        }
    }
}
