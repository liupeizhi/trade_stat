package com.doorway.tradememo.service;

import com.doorway.tradememo.domain.StockInfo;
import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * 股票基本信息
 * Author:liupz
 * Date:2022/4/3
 */
public interface IStockInfoService {


    /**
     * 获取所有股票信息
     * @return
     */
    List<StockInfo> getStockInfos();

    /**
     * 历史清仓股票
     * @return
     */
    List<StockInfo> historyStocks();

    /**
     * 批量获取股票信息
     * @param codes
     * @return
     */
    List<StockInfo> getStockInfos(List<String> codes);

    /**
     * 模糊查询股票信息（默认 20 条，不过滤类型）
     * @param codeName 关键字：代码 / 名称 / 拼音首字母
     * @return
     */
    List<StockInfo> suggestStock(String codeName);

    /**
     * 分层模糊查询：代码前缀 > 拼音首字母前缀 > 名称前缀 > 包含匹配
     *
     * @param keyword 关键字
     * @param limit   返回上限（1~50）
     * @param types   类型过滤，逗号分隔（如 "GP-A,GP-A-KCB,ETF,ZS"）；为空不过滤
     */
    List<StockInfo> suggestStock(String keyword, int limit, String types);

    /**
     * 获取某天新发行的股票
     * @param day
     * @return
     * @throws IOException
     */
    List<String> getNewStocks(String day) throws IOException;

    /**
     * 获取股票信息
     * @param code
     * @return
     */
    StockInfo getStockInfo(String code);

    /**
     * 同步股票信息
     */
    void sync();

    /**
     * 同步股票信息
     */
    void sync(String code);

    /**
     * 同步当天新发行股票
     * @throws IOException
     */
    void syncNewStocks() throws IOException;

    /**
     * 获取股票信息js文件
     * @return
     */
    String getStockInfoJS();





}
