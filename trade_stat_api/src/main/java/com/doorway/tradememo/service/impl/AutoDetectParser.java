package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.TradeDetail;
import com.doorway.tradememo.exception.ErrorCodeEnum;
import com.doorway.tradememo.exception.ServiceException;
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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 通用成交记录解析器（自动识别列）。
 *
 * 不依赖券商与列顺序，只按表头名称定位列。校验文件必须包含以下必要列：
 *   成交日期、成交时间、证券代码、操作、成交数量、成交价格、手续费、印花税
 *
 * 允许的表头别名（不同券商叫法不同）：
 *   操作      ← 买卖标志 / 交易类别 / 业务名称
 *   手续费    ← 佣金 / 标准手续费
 *   印花税    ← 交易税
 *   成交日期  ← 日期
 *   过户费    ← 可选，缺失按 0 处理
 *
 * 缺失任一必要列时抛出 ServiceException，提示缺少哪几列。
 */
@Service("auto")
@Slf4j
public class AutoDetectParser implements IReportParser {

    /** 逻辑字段 */
    private static final String F_DATE = "date";
    private static final String F_TIME = "time";
    private static final String F_CODE = "code";
    private static final String F_OPT = "opt";
    private static final String F_VOL = "vol";
    private static final String F_PRICE = "price";
    private static final String F_COMMISSION = "commission";
    private static final String F_TAX = "tax";
    private static final String F_TRANS_FEE = "transFee";
    private static final String F_AMOUNT = "amount";
    private static final String F_NAME = "name";

    /** 表头别名 → 逻辑字段 */
    private static final Map<String, String> ALIAS = new LinkedHashMap<>();

    /** 必要字段 → 用于报错时展示的标准列名 */
    private static final Map<String, String> REQUIRED = new LinkedHashMap<>();

    static {
        ALIAS.put("成交日期", F_DATE);
        ALIAS.put("日期", F_DATE);
        ALIAS.put("成交时间", F_TIME);
        ALIAS.put("交易时间", F_TIME);
        ALIAS.put("证券代码", F_CODE);
        ALIAS.put("股票代码", F_CODE);
        ALIAS.put("证券名称", F_NAME);
        ALIAS.put("股票名称", F_NAME);
        ALIAS.put("操作", F_OPT);
        ALIAS.put("买卖标志", F_OPT);
        ALIAS.put("交易类别", F_OPT);
        ALIAS.put("业务名称", F_OPT);
        ALIAS.put("成交数量", F_VOL);
        ALIAS.put("成交股数", F_VOL);
        ALIAS.put("成交价格", F_PRICE);
        ALIAS.put("成交均价", F_PRICE);
        ALIAS.put("成交金额", F_AMOUNT);
        ALIAS.put("手续费", F_COMMISSION);
        ALIAS.put("佣金", F_COMMISSION);
        ALIAS.put("标准手续费", F_COMMISSION);
        ALIAS.put("印花税", F_TAX);
        ALIAS.put("交易税", F_TAX);
        ALIAS.put("过户费", F_TRANS_FEE);

        // 必要列（顺序即报错时的展示顺序）
        REQUIRED.put(F_DATE, "成交日期");
        REQUIRED.put(F_TIME, "成交时间");
        REQUIRED.put(F_CODE, "证券代码");
        REQUIRED.put(F_OPT, "操作");
        REQUIRED.put(F_VOL, "成交数量");
        REQUIRED.put(F_PRICE, "成交价格");
        REQUIRED.put(F_COMMISSION, "手续费");
        REQUIRED.put(F_TAX, "印花税");
    }

    @Override
    public List<TradeDetail> parseFile(File tradeFile) throws IOException {
        List<TradeDetail> result = new ArrayList<>();

        try (FileInputStream in = new FileInputStream(tradeFile);
             Workbook workbook = new XSSFWorkbook(in)) {

            // 选一张包含必要列最多的表
            Sheet sheet = null;
            Map<String, Integer> columns = null;
            List<String> bestMissing = null;

            for (int s = 0; s < workbook.getNumberOfSheets(); s++) {
                Sheet candidate = workbook.getSheetAt(s);
                if (candidate == null || candidate.getPhysicalNumberOfRows() == 0) {
                    continue;
                }
                Map<String, Integer> cols = resolveColumns(candidate);
                if (cols == null) {
                    continue;
                }
                List<String> missing = missingRequired(cols);
                if (missing.isEmpty()) {
                    sheet = candidate;
                    columns = cols;
                    break;
                }
                if (bestMissing == null || missing.size() < bestMissing.size()) {
                    bestMissing = missing;
                    sheet = candidate;
                    columns = cols;
                }
            }

            if (columns == null) {
                throw new ServiceException(ErrorCodeEnum.INVALID_PARAM.getCode(),
                        "文件格式不正确：未找到表头行，无法识别任何列");
            }

            List<String> missing = missingRequired(columns);
            if (!missing.isEmpty()) {
                throw new ServiceException(ErrorCodeEnum.INVALID_PARAM.getCode(),
                        "文件缺少必要列：" + String.join("、", missing));
            }

            log.info("自动识别表头成功，列映射={}", columns);

            int rows = sheet.getPhysicalNumberOfRows();
            int skipped = 0;
            for (int i = 1; i < rows; i++) {
                Row row = sheet.getRow(i);
                if (row == null) {
                    continue;
                }
                TradeDetail td = parseRow(row, columns);
                if (td != null) {
                    result.add(td);
                } else {
                    skipped++;
                }
            }
            if (skipped > 0) {
                log.info("跳过 {} 行无效数据", skipped);
            }
            log.info("解析完成，共 {} 条", result.size());
        }

        return result;
    }

    /** 返回缺失的必要列（按标准列名展示） */
    private List<String> missingRequired(Map<String, Integer> columns) {
        List<String> missing = new ArrayList<>();
        REQUIRED.forEach((field, label) -> {
            if (!columns.containsKey(field)) {
                missing.add(label);
            }
        });
        return missing;
    }

    /** 按表头定位列；返回 null 表示该行不是表头 */
    private Map<String, Integer> resolveColumns(Sheet sheet) {
        Row header = sheet.getRow(sheet.getFirstRowNum());
        if (header == null) {
            return null;
        }
        Map<String, Integer> cols = new LinkedHashMap<>();
        int cells = header.getPhysicalNumberOfCells();
        for (int c = 0; c < cells; c++) {
            Cell cell = header.getCell(c);
            if (cell == null) {
                continue;
            }
            String title = cellToString(cell).replace("\uFEFF", "").trim();
            String field = ALIAS.get(title);
            if (field != null && !cols.containsKey(field)) {
                cols.put(field, c);
            }
        }
        return cols.isEmpty() ? null : cols;
    }

    private TradeDetail parseRow(Row row, Map<String, Integer> columns) {
        TradeDetail td = new TradeDetail();
        td.setId(UUID.randomUUID().toString().replaceAll("-", ""));

        Date tradeTime = parseTradeTime(row, columns);
        if (tradeTime == null) {
            return null;
        }
        td.setTradeTime(tradeTime);

        String code = getString(row, columns.get(F_CODE)).replaceAll("\\.0$", "").trim();
        if (code.isEmpty()) {
            return null;
        }
        td.setCode(code);

        // 操作方向：包含「买」/「申购」为买入
        String opt = getString(row, columns.get(F_OPT));
        td.setOpt(opt.contains("买") || opt.contains("申购"));

        Integer vol = getInt(row, columns.get(F_VOL));
        if (vol == null || vol <= 0) {
            return null;
        }
        td.setVol(vol);

        BigDecimal price = getDecimal(row, columns.get(F_PRICE));
        if (price == null) {
            // 兜底：成交金额 ÷ 数量
            BigDecimal amount = getDecimal(row, columns.get(F_AMOUNT));
            if (amount == null || vol <= 0) {
                return null;
            }
            price = amount.divide(BigDecimal.valueOf(vol), 4, BigDecimal.ROUND_HALF_UP);
        }
        td.setPrice(price);

        td.setCommission(zeroIfNull(getDecimal(row, columns.get(F_COMMISSION))));
        td.setTax(zeroIfNull(getDecimal(row, columns.get(F_TAX))));
        td.setTransFee(zeroIfNull(getDecimal(row, columns.get(F_TRANS_FEE))));

        return td;
    }

    private Date parseTradeTime(Row row, Map<String, Integer> columns) {
        String date = getString(row, columns.get(F_DATE));
        if (date.isEmpty()) {
            return null;
        }
        String normalizedDate = date.replace("-", "").replace("/", "").trim();
        if (normalizedDate.length() != 8) {
            return null;
        }
        String time = normalizeTime(getString(row, columns.get(F_TIME)));
        return DateUtils.parseStrToDate(normalizedDate + " " + time,
                DateUtils.DATE_TIME_FORMAT_YYYYMMDD_HH_MI_SS);
    }

    /**
     * 把各种时间写法统一成 HH:mm:ss。
     *
     * 兼容：
     *   "10:33:38"        → 原样
     *   "10:33:38.123"    → 去掉毫秒
     *   "10333800"        → HHmmssSS，取前 6 位（国信证券就是这种）
     *   "103338"          → HHmmss
     *   "1033"            → HHmm，秒补 0
     */
    private String normalizeTime(String raw) {
        String t = raw == null ? "" : raw.trim();
        if (t.isEmpty()) {
            return "00:00:00";
        }
        if (t.contains(":")) {
            if (t.contains(".")) {
                t = t.substring(0, t.indexOf('.'));
            }
            return t;
        }
        if (t.matches("\\d+")) {
            String d = t;
            if (d.length() >= 8) {
                d = d.substring(0, 6);          // HHmmssSS → HHmmss
            } else if (d.length() == 7) {
                d = ("0" + d).substring(0, 6);
            } else if (d.length() == 5) {
                d = "0" + d;
            } else if (d.length() == 4) {
                d = d + "00";
            }
            if (d.length() == 6) {
                return d.substring(0, 2) + ":" + d.substring(2, 4) + ":" + d.substring(4, 6);
            }
        }
        return "00:00:00";
    }

    private BigDecimal zeroIfNull(BigDecimal v) {
        return v == null ? BigDecimal.ZERO : v;
    }

    private String getString(Row row, Integer idx) {
        if (idx == null) {
            return "";
        }
        Cell cell = row.getCell(idx);
        return cell == null ? "" : cellToString(cell).trim();
    }

    private Integer getInt(Row row, Integer idx) {
        BigDecimal v = getDecimal(row, idx);
        return v == null ? null : v.intValue();
    }

    private BigDecimal getDecimal(Row row, Integer idx) {
        if (idx == null) {
            return null;
        }
        Cell cell = row.getCell(idx);
        if (cell == null) {
            return null;
        }
        String text = cellToString(cell).trim().replace(",", "");
        if (text.isEmpty()) {
            return null;
        }
        try {
            return new BigDecimal(text);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** 统一读取单元格（兼容 POI 3.17 的数字/字符串/公式/日期） */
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
                double v = cell.getNumericCellValue();
                if (v == Math.floor(v) && !Double.isInfinite(v)) {
                    return String.valueOf((long) v);
                }
                return String.valueOf(v);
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
