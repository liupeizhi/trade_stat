package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.AiSetting;
import com.doorway.tradememo.mapper.AiSettingMapper;
import lombok.extern.slf4j.Slf4j;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * AI 厂商配置：多厂商 key + 模型，全局只有一个「当前使用」。
 *
 * 没配置任何厂商时，回退到 application.yml 的 ai.*（默认 DeepSeek）。
 */
@Slf4j
@Service
public class AiSettingService {

    @Autowired
    private AiSettingMapper mapper;

    @Value("${ai.base-url:https://api.deepseek.com/v1}")
    private String defaultBaseUrl;

    @Value("${ai.api-key:}")
    private String defaultApiKey;

    @Value("${ai.model:deepseek-chat}")
    private String defaultModel;

    /** 解析当前生效的配置：DB 里的 active 行优先，否则用 yml 默认值 */
    public AiSetting resolveActive() {
        AiSetting active = mapper.getActive();
        if (active != null && notBlank(active.getApiKey())) {
            if (!notBlank(active.getBaseUrl())) {
                active.setBaseUrl(defaultBaseUrl);
            }
            if (!notBlank(active.getModel())) {
                active.setModel(defaultModel);
            }
            return active;
        }
        // 没有配置或 active 没 key → 用 yml 默认
        AiSetting fallback = new AiSetting();
        fallback.setProvider("default");
        fallback.setBaseUrl(defaultBaseUrl);
        fallback.setApiKey(defaultApiKey);
        fallback.setModel(defaultModel);
        fallback.setActive(0);
        return fallback;
    }

    /** 列表（key 脱敏） */
    public List<Map<String, Object>> listMasked() {
        List<Map<String, Object>> out = new ArrayList<>();
        for (AiSetting s : mapper.list()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("provider", s.getProvider());
            m.put("baseUrl", s.getBaseUrl());
            m.put("model", s.getModel());
            m.put("active", s.getActive() != null && s.getActive() == 1);
            m.put("hasKey", notBlank(s.getApiKey()));
            m.put("apiKeyMasked", mask(s.getApiKey()));
            m.put("updatedTime", s.getUpdatedTime());
            out.add(m);
        }
        return out;
    }

    /**
     * 保存厂商配置。apiKey 为空字符串时保留原 key（前端回显的是脱敏值，不能覆盖）。
     */
    public void save(String provider, String baseUrl, String apiKey, String model) {
        AiSetting existing = mapper.get(provider);
        String key = apiKey == null ? "" : apiKey.trim();
        if (!notBlank(key)) {
            key = existing == null ? null : existing.getApiKey();
        }
        AiSetting s = new AiSetting();
        s.setProvider(provider);
        s.setBaseUrl(notBlank(baseUrl) ? baseUrl.trim() : defaultBaseUrl);
        s.setApiKey(key);
        s.setModel(notBlank(model) ? model.trim() : defaultModel);
        s.setActive(0);
        mapper.upsert(s);
    }

    @Transactional
    public void setActive(String provider) {
        AiSetting s = mapper.get(provider);
        if (s == null) {
            throw new IllegalArgumentException("先保存该厂商配置再设为当前使用");
        }
        if (!notBlank(s.getApiKey())) {
            throw new IllegalArgumentException("该厂商还没有填写 API Key");
        }
        mapper.clearActive();
        mapper.setActive(provider);
    }

    /**
     * 测试模型连接：用当前表单值（未保存也可）发一次最小的非流式 chat/completions 请求。
     *
     * - baseUrl / model / apiKey 留空时，依次回退到该厂商已保存值、yml 默认值
     * - 返回结构固定：{ ok, provider, baseUrl, model, status, latencyMs, message, reply }
     * - 任何失败（含 401/429/超时/网络错误）都以 ok=false + 可读 message 返回，不抛 500
     */
    public Map<String, Object> testConnection(String provider, String baseUrl, String apiKey, String model) {
        String p = provider == null ? "" : provider.trim();
        AiSetting saved = p.isEmpty() ? null : mapper.get(p);

        String url = notBlank(baseUrl) ? baseUrl.trim()
                : (saved != null && notBlank(saved.getBaseUrl()) ? saved.getBaseUrl().trim() : defaultBaseUrl);
        String key = notBlank(apiKey) ? apiKey.trim()
                : (saved != null && notBlank(saved.getApiKey()) ? saved.getApiKey().trim() : "");
        String mdl = notBlank(model) ? model.trim()
                : (saved != null && notBlank(saved.getModel()) ? saved.getModel().trim() : defaultModel);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", false);
        out.put("provider", p.isEmpty() ? "default" : p);
        out.put("baseUrl", url);
        out.put("model", mdl);

        if (!notBlank(url)) {
            out.put("message", "请填写 Base URL");
            return out;
        }
        if (!notBlank(mdl)) {
            out.put("message", "请填写或选择模型");
            return out;
        }
        if (!notBlank(key)) {
            out.put("message", "未配置 API Key");
            return out;
        }

        JSONObject body = new JSONObject(true);
        body.put("model", mdl);
        JSONArray messages = new JSONArray();
        JSONObject msg = new JSONObject(true);
        msg.put("role", "user");
        msg.put("content", "ping");
        messages.add(msg);
        body.put("messages", messages);
        body.put("max_tokens", 8);
        body.put("stream", false);

        OkHttpClient client = new OkHttpClient.Builder()
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .writeTimeout(10, TimeUnit.SECONDS)
                .callTimeout(35, TimeUnit.SECONDS)
                .build();
        Request request = new Request.Builder()
                .url(trimSlash(url) + "/chat/completions")
                .addHeader("Authorization", "Bearer " + key)
                .post(RequestBody.create(JSON_TYPE, body.toJSONString()))
                .build();

        long start = System.currentTimeMillis();
        try (Response response = client.newCall(request).execute()) {
            int status = response.code();
            ResponseBody rb = response.body();
            String text = rb == null ? "" : rb.string();
            out.put("status", status);
            out.put("latencyMs", (int) (System.currentTimeMillis() - start));
            if (response.isSuccessful()) {
                out.put("ok", true);
                out.put("reply", extractReply(text));
                out.put("message", "连接成功，模型已响应");
            } else {
                out.put("message", "HTTP " + status + "：" + extractError(text));
            }
            return out;
        } catch (Exception e) {
            out.put("latencyMs", (int) (System.currentTimeMillis() - start));
            String detail = e.getMessage() == null ? "" : " " + e.getMessage();
            out.put("message", "连接失败：" + e.getClass().getSimpleName() + detail);
            return out;
        }
    }

    private static final MediaType JSON_TYPE = MediaType.parse("application/json; charset=utf-8");

    private static String extractError(String text) {
        if (!notBlank(text)) {
            return "接口无返回内容";
        }
        try {
            JSONObject obj = JSON.parseObject(text);
            if (obj != null) {
                Object err = obj.get("error");
                if (err instanceof JSONObject) {
                    String m = ((JSONObject) err).getString("message");
                    if (notBlank(m)) {
                        return m;
                    }
                } else if (err instanceof String && notBlank((String) err)) {
                    return (String) err;
                }
                String m = obj.getString("message");
                if (notBlank(m)) {
                    return m;
                }
            }
        } catch (Exception ignore) {
            // 非 JSON 响应，截断原文返回
        }
        String s = text.replaceAll("\\s+", " ").trim();
        return s.length() > 200 ? s.substring(0, 200) + "…" : s;
    }

    private static String extractReply(String text) {
        try {
            JSONObject obj = JSON.parseObject(text);
            JSONArray choices = obj == null ? null : obj.getJSONArray("choices");
            if (choices != null && !choices.isEmpty()) {
                JSONObject c = choices.getJSONObject(0);
                JSONObject m = c == null ? null : c.getJSONObject("message");
                String content = m == null ? null : m.getString("content");
                if (notBlank(content)) {
                    String s = content.replaceAll("\\s+", " ").trim();
                    return s.length() > 80 ? s.substring(0, 80) + "…" : s;
                }
            }
        } catch (Exception ignore) {
            // 忽略解析失败
        }
        return null;
    }

    private static String trimSlash(String s) {
        String r = s == null ? "" : s.trim();
        while (r.endsWith("/")) {
            r = r.substring(0, r.length() - 1);
        }
        return r;
    }

    private static boolean notBlank(String s) {
        return s != null && !s.trim().isEmpty();
    }

    private static String mask(String key) {
        if (key == null || key.isEmpty()) {
            return "";
        }
        if (key.length() <= 8) {
            return "****";
        }
        return key.substring(0, 3) + "****" + key.substring(key.length() - 4);
    }
}
