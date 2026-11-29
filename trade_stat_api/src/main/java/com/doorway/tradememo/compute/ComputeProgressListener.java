package com.doorway.tradememo.compute;

/**
 * 计算进度回调。
 * 由 ComputeProfitDay 在每只股票开始时回调，用于更新 {@link ComputeProgress}。
 */
public interface ComputeProgressListener {

    /** 无操作实现（同步调用时使用） */
    ComputeProgressListener NOOP = (done, total, code) -> {
    };

    /**
     * @param done  已处理完的股票数
     * @param total 总股票数
     * @param code  当前正在处理的股票代码
     */
    void onCodeStart(int done, int total, String code);
}
