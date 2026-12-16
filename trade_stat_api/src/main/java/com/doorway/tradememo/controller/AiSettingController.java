package com.doorway.tradememo.controller;

import com.doorway.tradememo.domain.AiSetting;
import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.AiSettingService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * AI 厂商设置：多厂商 key / base url / 模型，选择当前使用。
 */
@Api(value = "AI设置", tags = {"AI设置"})
@RestController
@RequestMapping("/ai")
public class AiSettingController {

    @Autowired
    private AiSettingService aiSettingService;

    @ApiOperation(value = "AI 厂商配置列表（key 脱敏）+ 当前生效配置")
    @GetMapping("/settings")
    public CommonResponse<Map<String, Object>> settings() {
        Map<String, Object> out = new LinkedHashMap<>();
        List<Map<String, Object>> list = aiSettingService.listMasked();
        out.put("list", list);
        AiSetting active = aiSettingService.resolveActive();
        Map<String, Object> cur = new LinkedHashMap<>();
        cur.put("provider", active.getProvider());
        cur.put("baseUrl", active.getBaseUrl());
        cur.put("model", active.getModel());
        cur.put("hasKey", active.getApiKey() != null && !active.getApiKey().trim().isEmpty());
        out.put("active", cur);
        return new CommonResponse<>(out);
    }

    @ApiOperation(value = "保存厂商配置（apiKey 传空表示保留原值）")
    @PostMapping("/settings")
    public CommonResponse<Boolean> save(@RequestBody SaveRequest req) {
        if (req.getProvider() == null || req.getProvider().trim().isEmpty()) {
            throw new IllegalArgumentException("provider 不能为空");
        }
        aiSettingService.save(req.getProvider().trim(), req.getBaseUrl(), req.getApiKey(), req.getModel());
        return new CommonResponse<>(true);
    }

    @ApiOperation(value = "设为当前使用")
    @PostMapping("/settings/active")
    public CommonResponse<Boolean> setActive(@RequestBody ActiveRequest req) {
        aiSettingService.setActive(req.getProvider());
        return new CommonResponse<>(true);
    }

    @ApiOperation(value = "测试模型连接（可测未保存的表单值；apiKey 留空时用已保存的 Key）")
    @PostMapping("/settings/test")
    public CommonResponse<Map<String, Object>> test(@RequestBody SaveRequest req) {
        return new CommonResponse<>(aiSettingService.testConnection(
                req.getProvider(), req.getBaseUrl(), req.getApiKey(), req.getModel()));
    }

    public static class SaveRequest {
        private String provider;
        private String baseUrl;
        private String apiKey;
        private String model;

        public String getProvider() { return provider; }
        public void setProvider(String provider) { this.provider = provider; }
        public String getBaseUrl() { return baseUrl; }
        public void setBaseUrl(String baseUrl) { this.baseUrl = baseUrl; }
        public String getApiKey() { return apiKey; }
        public void setApiKey(String apiKey) { this.apiKey = apiKey; }
        public String getModel() { return model; }
        public void setModel(String model) { this.model = model; }
    }

    public static class ActiveRequest {
        private String provider;

        public String getProvider() { return provider; }
        public void setProvider(String provider) { this.provider = provider; }
    }
}
