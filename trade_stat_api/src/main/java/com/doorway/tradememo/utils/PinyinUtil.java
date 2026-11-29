package com.doorway.tradememo.utils;

import net.sourceforge.pinyin4j.PinyinHelper;
import net.sourceforge.pinyin4j.format.HanyuPinyinCaseType;
import net.sourceforge.pinyin4j.format.HanyuPinyinOutputFormat;
import net.sourceforge.pinyin4j.format.HanyuPinyinToneType;
import net.sourceforge.pinyin4j.format.HanyuPinyinVCharType;

/**
 * 中文名称 → 拼音首字母（用于 stock_info.spelling，供搜索用）。
 *
 * 例：平安银行 → payh，*ST中电 → stzd，万科A → wka
 *
 * 与券商导出文件的 spelling 口径一致：全小写、只取首字母、非汉字原样保留并转小写。
 */
public class PinyinUtil {

    private static final HanyuPinyinOutputFormat FORMAT = new HanyuPinyinOutputFormat();

    static {
        FORMAT.setCaseType(HanyuPinyinCaseType.LOWERCASE);
        FORMAT.setToneType(HanyuPinyinToneType.WITHOUT_TONE);
        FORMAT.setVCharType(HanyuPinyinVCharType.WITH_V);
    }

    private PinyinUtil() {
    }

    /**
     * 取名称的拼音首字母串。多音字取第一个读音（与库中既有数据口径一致）。
     * 非汉字字符（字母/数字/符号/空格）保留并转小写，符号与空格剔除。
     */
    public static String firstLetters(String name) {
        if (name == null || name.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder(name.length());
        for (char ch : name.toCharArray()) {
            if (isChinese(ch)) {
                try {
                    String[] pinyins = PinyinHelper.toHanyuPinyinStringArray(ch, FORMAT);
                    if (pinyins != null && pinyins.length > 0 && !pinyins[0].isEmpty()) {
                        sb.append(pinyins[0].charAt(0));
                        continue;
                    }
                } catch (Exception e) {
                    // 取拼音失败则跳过该字符
                    continue;
                }
                // 汉字但无拼音（生僻字）→ 跳过
                continue;
            }
            // 字母/数字保留（转小写）；空格与其它符号剔除
            if (Character.isLetterOrDigit(ch)) {
                sb.append(Character.toLowerCase(ch));
            }
        }
        return sb.toString();
    }

    private static boolean isChinese(char ch) {
        return ch >= 0x4E00 && ch <= 0x9FFF;
    }
}
