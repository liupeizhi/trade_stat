-- AI 厂商配置（新增表，不改动现有数据）
CREATE TABLE IF NOT EXISTS ai_setting (
    provider VARCHAR(32) NOT NULL COMMENT '厂商标识：deepseek/glm/qwen/moonshot/openai/custom',
    base_url VARCHAR(255) NOT NULL COMMENT 'OpenAI 兼容 base url',
    api_key VARCHAR(255) DEFAULT NULL COMMENT 'API Key',
    model VARCHAR(64) NOT NULL COMMENT '模型名',
    active TINYINT NOT NULL DEFAULT 0 COMMENT '是否当前使用（全局只有一个 1）',
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (provider)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI 厂商配置';
