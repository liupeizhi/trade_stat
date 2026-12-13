package com.doorway.tradememo.controller;

import com.doorway.tradememo.resp.CommonResponse;
import com.doorway.tradememo.service.impl.DataSourceService;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 数据源管理：开关、Key、连通性测试。
 */
@Api(value = "数据源管理", tags = {"数据源管理"})
@RestController
@RequestMapping("/data_sources")
public class DataSourceController {

    @Autowired
    private DataSourceService dataSourceService;

    @ApiOperation(value = "数据源列表（含开关与 Key 脱敏）")
    @GetMapping
    public CommonResponse<List<Map<String, Object>>> list() {
        return new CommonResponse<>(dataSourceService.list());
    }

    @ApiOperation(value = "保存数据源配置（enabled / apiKey；apiKey 留空不覆盖）")
    @PostMapping("/{key}")
    public CommonResponse<Boolean> save(@PathVariable("key") String key, @RequestBody SaveRequest req) {
        return new CommonResponse<>(dataSourceService.save(key, req.getEnabled(), req.getApiKey()));
    }

    @ApiOperation(value = "测试数据源连通性")
    @PostMapping("/{key}/test")
    public CommonResponse<Map<String, Object>> test(@PathVariable("key") String key) {
        return new CommonResponse<>(dataSourceService.test(key));
    }

    public static class SaveRequest {
        private Boolean enabled;
        private String apiKey;

        public Boolean getEnabled() {
            return enabled;
        }

        public void setEnabled(Boolean enabled) {
            this.enabled = enabled;
        }

        public String getApiKey() {
            return apiKey;
        }

        public void setApiKey(String apiKey) {
            this.apiKey = apiKey;
        }
    }
}
