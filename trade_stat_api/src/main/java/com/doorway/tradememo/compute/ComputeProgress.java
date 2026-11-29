package com.doorway.tradememo.compute;

import lombok.Data;

import java.util.ArrayList;
import java.util.List;

/**
 * 交易计算的实时进度快照（供前端轮询展示）。
 */
@Data
public class ComputeProgress {

    /** 运行状态 */
    public enum Status {
        IDLE, RUNNING, SUCCESS, FAILED
    }

    /** 计算模式 */
    public enum Mode {
        /** 全量：/position/computeAll */
        ALL,
        /** 从某日起：/position/compute?start= */
        FROM
    }

    private String taskId;
    private Mode mode;
    /** 增量计算的起始日期（含），全量时为 null */
    private String startDay;

    private Status status = Status.IDLE;

    /** 当前阶段描述，如「读取交易记录」「计算持仓」「写入数据库」 */
    private String phase;

    /** 本次涉及的总股票数 */
    private int totalCodes;
    /** 已处理股票数 */
    private int doneCodes;
    /** 百分比 0~100 */
    private int percent;
    /** 正在处理的股票代码 */
    private String currentCode;

    /** 起止时间（毫秒时间戳） */
    private long startTime;
    private long endTime;
    private long costMs;

    /** 写入的行数（日持仓/历史持仓/交易更新） */
    private int positionDayRows;
    private int historyRows;
    private int tradeUpdates;

    /** 提示或错误信息 */
    private String message;
    private String error;

    /** 最近若干条日志（给页面展示滚动信息） */
    private List<String> logs = new ArrayList<>();

    public void addLog(String line) {
        logs.add(line);
        if (logs.size() > 200) {
            logs.remove(0);
        }
    }
}
