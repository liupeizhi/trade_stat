package com.doorway.tradememo.domain;

import lombok.Data;

import java.util.Date;

/**
 * AI 厂商配置（对应 ai_setting 表）。
 */
@Data
public class AiSetting {

    /** deepseek / glm / qwen / moonshot / openai / custom */
    private String provider;

    /** OpenAI 兼容 base url（如 https://api.deepseek.com/v1） */
    private String baseUrl;

    private String apiKey;

    private String model;

    /** 1 = 当前使用 */
    private Integer active;

    private Date updatedTime;
}
