package com.doorway.tradememo.utils;

import cn.hutool.http.HttpRequest;
import cn.hutool.http.HttpResponse;
import com.alibaba.fastjson.JSONObject;
import lombok.extern.slf4j.Slf4j;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 东方财富行情接口访问工具。
 *
 * 东方财富的 push2his 接口会限流，偶发返回 502 / 空响应 / 连接重置，
 * 直接使用会导致 JSON 解析失败，进而让整个持仓计算任务中断。
 * 这里统一处理：重试 + JSONP 解包 + 状态码校验。
 *
 * Note
 * Author:liupz
 */
@Slf4j
public class EastMoneyHttpUtil {

    /** 行情接口的 JSONP 回调名 */
    public static final String KLINE_CB = "jsonp1655635169785";
    public static final String TRENDS_CB = "jsonp1648970963130";

    /** 浏览器 UA，部分网关会拒绝默认的 Java UA */
    private static final String USER_AGENT =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    private static final int MAX_RETRY = 3;
    private static final int RETRY_INTERVAL_MS = 800;

    /** jsonpCallback({...}) 形式 */
    private static final Pattern JSONP_PATTERN = Pattern.compile("^[^(]*\\((.*)\\)[\\s;]*$", Pattern.DOTALL);

    private EastMoneyHttpUtil() {
    }

    /**
     * 请求东方财富接口并返回解析后的 JSON。
     *
     * @param url 完整请求地址（可带 cb=jsonpXXX 参数）
     * @return 解析后的 JSON；多次重试仍失败时返回 null
     */
    public static JSONObject getJson(String url) {
        String body = getBody(url);
        if (body == null) {
            return null;
        }
        return parseJsonp(body);
    }

    /**
     * 请求东方财富接口，返回原始字符串（已解包 JSONP）。
     */
    public static String getBody(String url) {
        Exception lastError = null;
        for (int attempt = 1; attempt <= MAX_RETRY; attempt++) {
            try {
                HttpResponse response = HttpRequest.get(url)
                        .header("User-Agent", USER_AGENT)
                        .header("Referer", "https://quote.eastmoney.com/")
                        .header("Accept", "*/*")
                        .timeout(15000)
                        .execute();

                int status = response.getStatus();
                String body = response.body();
                if (status != 200) {
                    log.warn("东方财富接口返回异常状态码 {} (第{}次尝试): {}", status, attempt, url);
                    lastError = new IllegalStateException("HTTP " + status);
                    sleepBeforeRetry(attempt);
                    continue;
                }
                if (body == null || body.trim().isEmpty()) {
                    log.warn("东方财富接口返回空响应 (第{}次尝试): {}", attempt, url);
                    lastError = new IllegalStateException("empty response");
                    sleepBeforeRetry(attempt);
                    continue;
                }
                return body;
            } catch (Exception e) {
                log.warn("东方财富接口请求失败 (第{}次尝试): {} - {}", attempt, e.getMessage(), url);
                lastError = e;
                sleepBeforeRetry(attempt);
            }
        }
        log.error("东方财富接口重试{}次后仍失败: {} - {}", MAX_RETRY, lastError == null ? "unknown" : lastError.getMessage(), url);
        return null;
    }

    /**
     * 解析 JSONP 包装的响应。如果不是 JSONP 格式，直接按普通 JSON 解析。
     */
    public static JSONObject parseJsonp(String body) {
        if (body == null || body.trim().isEmpty()) {
            return null;
        }
        String text = body.trim();
        Matcher matcher = JSONP_PATTERN.matcher(text);
        if (matcher.matches()) {
            text = matcher.group(1);
        }
        try {
            return JSONObject.parseObject(text);
        } catch (Exception e) {
            log.error("解析东方财富响应失败: {} - 内容前200字符: {}", e.getMessage(), abbreviate(text));
            return null;
        }
    }

    /**
     * 兼容旧写法：拿到 JSONP 字符串后剥离回调包装，返回内部 JSON 字符串。
     * 失败时返回 null，不再抛异常。
     */
    public static String unwrapJsonp(String body, String callbackName) {
        if (body == null || body.trim().isEmpty()) {
            return null;
        }
        String text = body.trim();
        try {
            if (callbackName != null && text.startsWith(callbackName)) {
                return text.substring(callbackName.length() + 1, text.length() - 2);
            }
            Matcher matcher = JSONP_PATTERN.matcher(text);
            if (matcher.matches()) {
                return matcher.group(1);
            }
            return text;
        } catch (Exception e) {
            log.error("剥离JSONP包装失败: {}", e.getMessage());
            return null;
        }
    }

    private static void sleepBeforeRetry(int attempt) {
        if (attempt >= MAX_RETRY) {
            return;
        }
        try {
            Thread.sleep(RETRY_INTERVAL_MS * attempt);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static String abbreviate(String text) {
        if (text == null) {
            return "";
        }
        return text.length() <= 200 ? text : text.substring(0, 200) + "...";
    }
}
