package com.doorway.tradememo.service.impl;

import com.doorway.tradememo.domain.AiSetting;
import com.doorway.tradememo.mapper.AiSettingMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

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
