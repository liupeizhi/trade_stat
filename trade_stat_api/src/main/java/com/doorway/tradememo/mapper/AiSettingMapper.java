package com.doorway.tradememo.mapper;

import com.doorway.tradememo.domain.AiSetting;
import org.apache.ibatis.annotations.*;
import org.springframework.stereotype.Component;

import java.util.List;

@Mapper
@Component
public interface AiSettingMapper {

    @Select("select * from ai_setting order by updated_time desc")
    List<AiSetting> list();

    @Select("select * from ai_setting where provider = #{provider}")
    AiSetting get(@Param("provider") String provider);

    @Select("select * from ai_setting where active = 1 limit 1")
    AiSetting getActive();

    @Insert("insert into ai_setting (provider, base_url, api_key, model, active) values "
            + "(#{provider}, #{baseUrl}, #{apiKey}, #{model}, #{active}) "
            + "on duplicate key update base_url = values(base_url), api_key = values(api_key), "
            + "model = values(model), updated_time = now()")
    int upsert(AiSetting setting);

    @Update("update ai_setting set active = 0")
    int clearActive();

    @Update("update ai_setting set active = 1 where provider = #{provider}")
    int setActive(@Param("provider") String provider);
}
