package com.doorway.tradememo.vo;

import lombok.Data;

import java.util.ArrayList;
import java.util.List;

/**
 * 标的同步结果。
 */
@Data
public class StockSyncResultVO {

    /** 快照中的标的总数 */
    private int snapshotTotal;

    /** 新增（新上市） */
    private int inserted;

    /** 更名（ST 戴帽/摘帽等），含名称变化的明细 */
    private int renamed;

    /** 标记为疑似退市 */
    private int delisted;

    /** 之前标记退市、本次又出现 → 恢复正常 */
    private int revived;

    /** 耗时毫秒 */
    private long costMs;

    /** 更名明细（便于核对） */
    private List<String> renameDetails = new ArrayList<>();

    /** 标记退市明细 */
    private List<String> delistedDetails = new ArrayList<>();

    public void addRename(String code, String oldName, String newName) {
        this.renamed++;
        if (renameDetails.size() < 50) {
            renameDetails.add(code + " " + oldName + " → " + newName);
        }
    }

    public void addDelisted(String code, String name) {
        this.delisted++;
        if (delistedDetails.size() < 50) {
            delistedDetails.add(code + " " + name);
        }
    }
}
