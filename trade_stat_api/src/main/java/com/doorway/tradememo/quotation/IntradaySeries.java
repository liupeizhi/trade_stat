package com.doorway.tradememo.quotation;

import lombok.Data;

import java.util.ArrayList;
import java.util.List;

/**
 * 单只股票的当日分时序列（分钟级）。
 *
 * 时间 + 价格 + 成交量（手）。盈亏曲线只用价格，分时图要画成交量。
 */
@Data
public class IntradaySeries {

    /** 6 位代码 */
    private String code;

    /** 昨收价（用于计算当日盈亏） */
    private double preClose;

    /** 是否取到了真实分时数据 */
    private boolean available;

    /** 时间点，格式 HH:mm，升序 */
    private List<String> times = new ArrayList<>();

    /** 与 times 一一对应的最新价 */
    private List<Double> prices = new ArrayList<>();

    /** 与 times 一一对应的成交量（手，1 手 = 100 股） */
    private List<Double> volumes = new ArrayList<>();

    /** 数据来源（日志/排查用） */
    private String source;

    /** 该分时数据属于哪个交易日 yyyy-MM-dd（未开盘时是上一个交易日） */
    private String day;

    public void add(String time, double price) {
        add(time, price, 0);
    }

    public void add(String time, double price, double volume) {
        times.add(time);
        prices.add(price);
        volumes.add(volume);
    }

    /** 最新价；无数据时返回昨收 */
    public double latestPrice() {
        int n = prices.size();
        return n == 0 ? preClose : prices.get(n - 1);
    }

    public int size() {
        return times.size();
    }
}
