package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.TradeDetail;
import com.doorway.tradememo.service.IReportParser;
import com.doorway.tradememo.utils.DateUtils;
import lombok.extern.slf4j.Slf4j;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.joda.time.DateTime;
import org.springframework.stereotype.Service;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 海通证券成交记录解析。
 *
 * 海通导出过两种格式，列顺序完全不同：
 * A) 2022 格式（成交日期 | 成交时间 | 证券代码 | 证券名称 | 操作 | 成交数量 | 成交价格 | 成交金额 | 手续费 | 印花税 | 过户费 | ...）
 * B) 2026 格式（日期 | 成交时间 | 交易类别 | 证券代码 | 证券名称 | 成交价格 | 成交数量 | 证券余额 | 成交金额 | 股东代码 | 市场）
 *
 * 这里改为按表头名称定位列，不再依赖固定下标，并自动选择包含「成交/交易」数据的那张工作表。
 *
 * Note
 * Author:liupz
 * Date:2022/3/26
 */
@Service("haitong")
@Slf4j
public class HaiTongParser implements IReportParser {

    /** 表头别名 -> 逻辑字段 */
    private static final Map<String, String> HEADER_ALIAS = new HashMap<>();

    static {
        // 日期
        HEADER_ALIAS.put("成交日期", "date");
        HEADER_ALIAS.put("日期", "date");
        // 时间
        HEADER_ALIAS.put("成交时间", "time");
        HEADER_ALIAS.put("交易时间", "time");
        // 证券代码
        HEADER_ALIAS.put("证券代码", "code");
        HEADER_ALIAS.put("股票代码", "code");
        // 证券名称
        HEADER_ALIAS.put("证券名称", "name");
        HEADER_ALIAS.put("股票名称", "name");
        // 操作
        HEADER_ALIAS.put("操作", "opt");
        HEADER_ALIAS.put("交易类别", "opt");
        HEADER_ALIAS.put("业务名称", "opt");
        // 成交数量
        HEADER_ALIAS.put("成交数量", "vol");
        HEADER_ALIAS.put("成交股数", "vol");
        // 成交价格
        HEADER_ALIAS.put("成交价格", "price");
        HEADER_ALIAS.put("成交均价", "price");
        // 成交金额
        HEADER_ALIAS.put("成交金额", "amount");
        // 手续费
        HEADER_ALIAS.put("手续费", "commission");
        HEADER_ALIAS.put("佣金", "commission");
        // 印花税
        HEADER_ALIAS.put("印花税", "tax");
        HEADER_ALIAS.put("交易税", "tax");
        // 过户费
        HEADER_ALIAS.put("过户费", "transFee");
        // 其他费
        HEADER_ALIAS.put("其他费", "otherFee");
    }

    @Override
    public List<TradeDetail> parseFile(File tradeFile) throws IOException {
        List<TradeDetail> tradeDetails = new ArrayList<>();

        try (FileInputStream fileInputStream = new FileInputStream(tradeFile);
             Workbook workbook = new XSSFWorkbook(fileInputStream)) {

            Sheet sheet = pickDataSheet(workbook);
            if (sheet == null) {
                throw new IOException("未能在文件中找到海通成交记录工作表");
            }

            Map<String, Integer> columns = resolveColumns(sheet);
            if (columns == null) {
                throw new IOException("海通成交记录表头无法识别，应包含「成交日期」「证券代码」「成交数量」等列");
            }
            log.info("海通成交记录表头解析结果: {}", columns);

            int rows = sheet.getPhysicalNumberOfRows();
            for (int i = 1; i < rows; i++) {
                Row row = sheet.getRow(i);
                if (row == null) {
                    continue;
                }
                TradeDetail tradeDetail = parseRow(row, columns);
                if (tradeDetail != null) {
                    tradeDetails.add(tradeDetail);
                }
            }
        }
        log.info("海通成交记录解析完成, 共 {} 条", tradeDetails.size());
        return tradeDetails;
    }

    /**
     * 选择数据所在的工作表。
     *
     * 同一个文件里可能同时存在两种格式的工作表（例如 Sheet1 是「历史成交」无费用列，
     * Sheet2 是「成交记录」含手续费/印花税/过户费），这里选择字段最完整的那一张。
     */
    private Sheet pickDataSheet(Workbook workbook) {
        Sheet best = null;
        int bestScore = -1;
        for (int s = 0; s < workbook.getNumberOfSheets(); s++) {
            Sheet sheet = workbook.getSheetAt(s);
            if (sheet == null || sheet.getPhysicalNumberOfRows() == 0) {
                continue;
            }
            Map<String, Integer> columns = resolveColumns(sheet);
            if (columns == null) {
                continue;
            }
            if (!columns.containsKey("code")) {
                continue;
            }
            if (!columns.containsKey("vol") && !columns.containsKey("price")) {
                continue;
            }
            // 评分：必需字段越多越优，费用类字段额外加权
            int score = columns.size();
            if (columns.containsKey("commission")) {
                score += 3;
            }
            if (columns.containsKey("tax")) {
                score += 2;
            }
            if (columns.containsKey("transFee")) {
                score += 1;
            }
            if (score > bestScore) {
                bestScore = score;
                best = sheet;
            }
        }
        return best;
    }

    /**
     * 根据首行表头定位各逻辑字段的列下标。返回 null 表示该行不是成交记录表头。
     */
    private Map<String, Integer> resolveColumns(Sheet sheet) {
        Row header = sheet.getRow(sheet.getFirstRowNum());
        if (header == null) {
            return null;
        }
        Map<String, Integer> columns = new HashMap<>();
        int cells = header.getPhysicalNumberOfCells();
        for (int c = 0; c < cells; c++) {
            Cell cell = header.getCell(c);
            if (cell == null) {
                continue;
            }
            String title = cellToString(cell).trim();
            String field = HEADER_ALIAS.get(title);
            if (field != null && !columns.containsKey(field)) {
                columns.put(field, c);
            }
        }
        if (columns.isEmpty()) {
            return null;
        }
        // 至少要能定位日期/代码/数量中的两项才算识别成功
        int matched = 0;
        if (columns.containsKey("date")) matched++;
        if (columns.containsKey("code")) matched++;
        if (columns.containsKey("vol")) matched++;
        if (columns.containsKey("price")) matched++;
        return matched >= 2 ? columns : null;
    }

    private TradeDetail parseRow(Row row, Map<String, Integer> columns) {
        TradeDetail tradeDetail = new TradeDetail();
        tradeDetail.setId(UUID.randomUUID().toString().replaceAll("-", ""));

        // 成交时间
        Date tTime = parseTradeTime(row, columns);
        if (tTime == null) {
            log.info("没有找到时间, 跳过该行");
            return null;
        }
        tradeDetail.setTradeTime(tTime);

        // 股票代码
        String code = getString(row, columns.get("code"));
        if (code.isEmpty()) {
            log.info("没有找到股票代码, 跳过该行");
            return null;
        }
        tradeDetail.setCode(code.replaceAll("\\.0", "").trim());

        // 操作方向：包含「买」为买入，「卖」为卖出；兼容「证券买入」等表述
        String opt = getString(row, columns.get("opt"));
        tradeDetail.setOpt(opt.contains("买") || opt.contains("申购"));

        // 成交数量
        Integer vol = getInt(row, columns.get("vol"));
        if (vol == null || vol <= 0) {
            log.info("交易量不合法, 跳过该行");
            return null;
        }
        tradeDetail.setVol(vol);

        // 成交价格
        BigDecimal price = getDecimal(row, columns.get("price"));
        if (price == null) {
            // 退而求其次：用成交金额 / 成交数量
            BigDecimal amount = getDecimal(row, columns.get("amount"));
            if (amount != null && vol > 0) {
                price = amount.divide(BigDecimal.valueOf(vol), 4, BigDecimal.ROUND_HALF_UP);
            } else {
                log.info("没有找到成交价格, 跳过该行");
                return null;
            }
        }
        tradeDetail.setPrice(price);

        // 手续费 / 印花税 / 过户费：缺失时按 0 处理（买入通常没有印花税）
        tradeDetail.setCommission(orZero(getDecimal(row, columns.get("commission"))));
        tradeDetail.setTax(orZero(getDecimal(row, columns.get("tax"))));
        tradeDetail.setTransFee(orZero(getDecimal(row, columns.get("transFee"))));

        return tradeDetail;
    }

    private Date parseTradeTime(Row row, Map<String, Integer> columns) {
        String date = getString(row, columns.get("date"));
        String time = getString(row, columns.get("time"));
        if (date.isEmpty()) {
            return null;
        }
        // 2026 格式的成交时间带毫秒（14:32:51.83），先截断
        if (time.contains(".")) {
            time = time.substring(0, time.indexOf('.'));
        }
        // 部分导出文件的日期本身就是 2026-11-27 这种带横线的格式
        String normalizedDate = date.replace("-", "").replace("/", "");
        if (normalizedDate.length() != 8) {
            return null;
        }
        if (time.isEmpty()) {
            time = "00:00:00";
        }
        return DateUtils.parseStrToDate(normalizedDate + " " + time,
                DateUtils.DATE_TIME_FORMAT_YYYYMMDD_HH_MI_SS);
    }

    private BigDecimal orZero(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    private String getString(Row row, Integer columnIndex) {
        if (columnIndex == null) {
            return "";
        }
        Cell cell = row.getCell(columnIndex);
        if (cell == null) {
            return "";
        }
        return cellToString(cell).trim();
    }

    private Integer getInt(Row row, Integer columnIndex) {
        BigDecimal value = getDecimal(row, columnIndex);
        return value == null ? null : value.intValue();
    }

    private BigDecimal getDecimal(Row row, Integer columnIndex) {
        if (columnIndex == null) {
            return null;
        }
        Cell cell = row.getCell(columnIndex);
        if (cell == null) {
            return null;
        }
        try {
            return new BigDecimal(cellToString(cell).trim().replace(",", ""));
        } catch (NumberFormatException e) {
            log.info("单元格不是合法数字: {}", cellToString(cell));
            return null;
        }
    }

    /**
     * 统一读取单元格内容，避免 numeric/string/formula 类型导致的 IllegalStateException。
     */
    private String cellToString(Cell cell) {
        try {
            int type = cell.getCellType();
            if (type == Cell.CELL_TYPE_STRING) {
                return cell.getStringCellValue();
            }
            if (type == Cell.CELL_TYPE_NUMERIC) {
                if (DateUtil.isCellDateFormatted(cell)) {
                    return new DateTime(cell.getDateCellValue()).toString("yyyyMMdd");
                }
                double value = cell.getNumericCellValue();
                if (value == Math.floor(value) && !Double.isInfinite(value)) {
                    return String.valueOf((long) value);
                }
                return String.valueOf(value);
            }
            if (type == Cell.CELL_TYPE_BOOLEAN) {
                return String.valueOf(cell.getBooleanCellValue());
            }
            if (type == Cell.CELL_TYPE_FORMULA) {
                try {
                    return String.valueOf(cell.getNumericCellValue());
                } catch (Exception e) {
                    return cell.getStringCellValue();
                }
            }
            return "";
        } catch (Exception e) {
            return "";
        }
    }
}
