package com.doorway.tradememo.quotation;

import com.doorway.tradememo.domain.StockQuotation;

import java.util.List;

/**
 * 行情数据源。
 *
 * 每个实现对接一个平台（东方财富 / 腾讯 / 新浪 / 同花顺），
 * 输出统一的 {@link StockQuotation} 列表，由 {@link QuotationChainService} 按优先级调度。
 */
public interface QuotationProvider {

    /** 数据源名称（日志用） */
    String name();

    /**
     * 是否支持该复权类型。
     * 0=不复权，1=前复权，2=后复权。
     */
    boolean supports(int fqt);

    /**
     * 拉取日 K 线。
     *
     * 实现应尽力返回请求区间内的数据；无法覆盖全部区间时返回已有部分（不抛异常）。
     * 真正失败（网络/解析）时返回空列表，由调度器切换到下一个数据源。
     *
     * @param code  6 位股票代码
     * @param start 起始日期 yyyy-MM-dd
     * @param end   结束日期 yyyy-MM-dd
     * @param fqt   复权类型
     */
    List<StockQuotation> fetchKline(String code, String start, String end, int fqt);

    /**
     * 拉取全量交易日历（按升序的 yyyy-MM-dd）。
     * 只有部分数据源提供；不支持的返回 null，调度器会跳过。
     */
    default List<String> fetchTradeDays() {
        return null;
    }

    /**
     * 拉取单只股票的最新价。
     * 不支持的返回 null。
     */
    default Double fetchLatestPrice(String code) {
        return null;
    }
}
