package com.doorway.tradememo.task;

import com.alibaba.fastjson.JSONObject;
import com.doorway.tradememo.domain.IndustryMember;
import com.doorway.tradememo.mapper.IndustryMemberMapper;
import com.doorway.tradememo.service.impl.HithinkClient;
import com.doorway.tradememo.service.impl.TaskRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import javax.annotation.PostConstruct;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 同花顺二级行业成分同步（约 90 个行业，3 天缓存）。
 *
 * 行业热度依赖「行业 → 成分股」映射，一次同步 90 个请求，约 20 秒；
 * 成分变化不频繁，超过 3 天才重新拉。
 */
@Slf4j
@Component
public class IndustryMemberSyncTask {

    private static final String KEY = "industry_sync";
    private static final String CRON = "0 50 15 * * MON-FRI";

    @Autowired
    private HithinkClient hithinkClient;

    @Autowired
    private IndustryMemberMapper mapper;

    @Autowired
    private TaskRegistry taskRegistry;

    @PostConstruct
    public void init() {
        taskRegistry.register(KEY, "行业成分同步", CRON,
                "同步同花顺二级行业（8811xx/8812xx）成分股，供行业热度计算（3 天缓存）", this::sync);
    }

    @Scheduled(cron = CRON)
    public void scheduled() {
        taskRegistry.run(KEY, this::sync);
    }

    public Map<String, Object> sync() {
        Map<String, Object> r = new LinkedHashMap<>();
        if (!hithinkClient.enabled()) {
            r.put("skipped", "同花顺未启用");
            return r;
        }
        java.util.Date last = mapper.lastUpdate();
        if (last != null && System.currentTimeMillis() - last.getTime() < 3L * 24 * 3600_000) {
            r.put("skipped", "3 天内已同步");
            return r;
        }
        List<JSONObject> catalog = hithinkClient.industryCatalog();
        r.put("industries", catalog.size());
        int members = 0;
        for (JSONObject o : catalog) {
            String code = o.getString("thscode");
            String name = o.getString("name");
            if (code == null) {
                continue;
            }
            List<Map<String, String>> list = hithinkClient.constituents(code);
            if (list.isEmpty()) {
                continue;
            }
            List<IndustryMember> rows = new ArrayList<>(list.size());
            for (Map<String, String> s : list) {
                IndustryMember m = new IndustryMember();
                m.setIndustryCode(code);
                m.setIndustryName(name);
                m.setStockCode(s.get("code"));
                m.setStockName(s.get("name"));
                rows.add(m);
            }
            mapper.deleteByIndustry(code);
            for (int i = 0; i < rows.size(); i += 400) {
                mapper.upsertBatch(rows.subList(i, Math.min(i + 400, rows.size())));
            }
            members += rows.size();
        }
        r.put("members", members);
        log.info("定时任务：行业成分同步完成 industries={} members={}", catalog.size(), members);
        return r;
    }
}
