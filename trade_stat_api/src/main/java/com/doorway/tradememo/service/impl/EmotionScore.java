package com.doorway.tradememo.service.impl;

import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 情绪评分（复刻 tick-stock-panel 出厂口径，支持用户改权重/区间/档位）。
 *
 * 6 个维度：指数 / 赚钱 / 量能 / 投机 / 抗跌（逆向）/ 主线；维度内子项加权。
 * 指标缺失时该维度取中性 50；维度权重改过之后按权重归一化。
 *
 * 指标单位：涨跌幅类全部传「百分数」（如上涨占比 52.35、平均涨跌 0.12）。
 */
public final class EmotionScore {

    private static final int NEUTRAL = 50;
    private static final String[] LABEL_KEYS = {"strong", "warm", "neutral", "cold"};
    private static final String[] LABEL_NAMES = {"强势", "偏暖", "震荡", "偏冷"};
    private static final String FALLBACK_LABEL = "冰点";

    private static final class Term {
        final String key;
        final String label;
        double weight;
        double low;
        double high;

        Term(String key, String label, double weight, double low, double high) {
            this.key = key;
            this.label = label;
            this.weight = weight;
            this.low = low;
            this.high = high;
        }
    }

    private static final class Dim {
        final String key;
        final String label;
        final boolean invert;
        double weight = 1.0;
        final List<Term> terms = new ArrayList<>();

        Dim(String key, String label, boolean invert) {
            this.key = key;
            this.label = label;
            this.invert = invert;
        }

        Dim add(String k, String label, double w, double low, double high) {
            terms.add(new Term(k, label, w, low, high));
            return this;
        }
    }

    private static final class Config {
        final List<Dim> dims = new ArrayList<>();
        final Map<String, Double> thresholds = new LinkedHashMap<>();

        Config() {
            thresholds.put("strong", 70.0);
            thresholds.put("warm", 55.0);
            thresholds.put("neutral", 45.0);
            thresholds.put("cold", 30.0);
        }
    }

    private static Config defaults() {
        Config c = new Config();
        c.dims.add(new Dim("index", "指数", false).add("avg_index_pct", "指数平均涨跌", 1.0, -2.5, 2.5));
        c.dims.add(new Dim("profit", "赚钱", false)
                .add("up_pct", "上涨占比", 0.45, 20, 80)
                .add("avg_pct", "平均涨跌", 0.25, -2, 2)
                .add("median_pct", "中位涨跌", 0.20, -2, 2)
                .add("strong_diff_pct", "强涨-强跌占比差", 0.10, -8, 8));
        c.dims.add(new Dim("money", "量能", false)
                .add("avg_vol_ratio", "平均量比", 0.70, 0.6, 1.8)
                .add("high_vol_pct", "放量股占比", 0.30, 2, 12));
        c.dims.add(new Dim("speculation", "投机", false)
                .add("limit_up", "涨停家数", 0.25, 5, 90)
                .add("seal_rate", "封板率", 0.35, 30, 85)
                .add("max_boards", "最高连板", 0.25, 1, 8)
                .add("tier2_count", "2板及以上", 0.15, 0, 30));
        c.dims.add(new Dim("resilience", "抗跌", true)
                .add("down_pct", "下跌占比", 0.55, 20, 80)
                .add("strong_down_pct", "强跌占比", 0.45, 1, 12));
        c.dims.add(new Dim("mainline", "主线", false)
                .add("mainline_avg", "主线平均涨跌", 0.65, -0.5, 3)
                .add("mainline_cover_pct", "主线覆盖率", 0.35, 1, 12));
        return c;
    }

    private EmotionScore() {
    }

    /** 出厂口径（前端配置面板回填用） */
    public static Map<String, Object> defaultConfig() {
        return toJson(defaults());
    }

    /** 用户配置逐字段合并到出厂口径 */
    public static Config merge(JSONObject raw) {
        Config c = defaults();
        if (raw == null) {
            return c;
        }
        JSONObject dims = raw.getJSONObject("dimensions");
        if (dims != null) {
            for (Dim d : c.dims) {
                JSONObject ud = dims.getJSONObject(d.key);
                if (ud == null) {
                    continue;
                }
                Double w = finite(ud.get("weight"));
                if (w != null && w >= 0) {
                    d.weight = w;
                }
                JSONArray terms = ud.getJSONArray("terms");
                if (terms == null) {
                    continue;
                }
                Map<String, JSONObject> byKey = new LinkedHashMap<>();
                for (int i = 0; i < terms.size(); i++) {
                    JSONObject t = terms.getJSONObject(i);
                    if (t != null && t.getString("key") != null) {
                        byKey.put(t.getString("key"), t);
                    }
                }
                for (Term t : d.terms) {
                    JSONObject ut = byKey.get(t.key);
                    if (ut == null) {
                        continue;
                    }
                    Double tw = finite(ut.get("weight"));
                    Double low = finite(ut.get("low"));
                    Double high = finite(ut.get("high"));
                    if (tw != null && tw >= 0) {
                        t.weight = tw;
                    }
                    if (low != null) {
                        t.low = low;
                    }
                    if (high != null) {
                        t.high = high;
                    }
                }
            }
        }
        JSONObject th = raw.getJSONObject("thresholds");
        if (th != null) {
            List<Double> vals = new ArrayList<>();
            for (String k : LABEL_KEYS) {
                Double v = finite(th.get(k));
                if (v != null) {
                    c.thresholds.put(k, Math.max(0, Math.min(100, v)));
                }
            }
            for (String k : LABEL_KEYS) {
                vals.add(c.thresholds.get(k));
            }
            vals.sort((a, b) -> Double.compare(b, a));
            for (int i = 0; i < LABEL_KEYS.length; i++) {
                c.thresholds.put(LABEL_KEYS[i], vals.get(i));
            }
        }
        return c;
    }

    /** metrics → {score, label, radar, dimensions} */
    public static Map<String, Object> compute(Map<String, Double> metrics, JSONObject rawConfig) {
        Config cfg = merge(rawConfig);
        List<Map<String, Object>> radar = new ArrayList<>();
        List<Map<String, Object>> dimsOut = new ArrayList<>();
        double weightedSum = 0;
        double weightSum = 0;
        for (Dim d : cfg.dims) {
            double acc = 0;
            double tw = 0;
            List<Map<String, Object>> termsOut = new ArrayList<>();
            for (Term t : d.terms) {
                Map<String, Object> tm = new LinkedHashMap<>();
                tm.put("key", t.key);
                tm.put("label", t.label);
                tm.put("weight", t.weight);
                tm.put("low", t.low);
                tm.put("high", t.high);
                Double v = metrics.get(t.key);
                tm.put("raw", v);
                if (v == null || !Double.isFinite(v) || t.weight <= 0) {
                    tm.put("score", null);
                    termsOut.add(tm);
                    continue;
                }
                int s = scoreOf(v, t.low, t.high);
                tm.put("score", s);
                termsOut.add(tm);
                acc += s * t.weight;
                tw += t.weight;
            }
            int value = tw <= 0 ? NEUTRAL : (int) Math.round(acc / tw);
            if (d.invert) {
                value = 100 - value;
            }
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("key", d.key);
            r.put("label", d.label);
            r.put("value", value);
            radar.add(r);

            Map<String, Object> dm = new LinkedHashMap<>();
            dm.put("key", d.key);
            dm.put("label", d.label);
            dm.put("value", value);
            dm.put("weight", d.weight);
            dm.put("terms", termsOut);
            dimsOut.add(dm);

            weightedSum += value * d.weight;
            weightSum += d.weight;
        }
        int score = weightSum <= 0 ? NEUTRAL : (int) Math.round(weightedSum / weightSum);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("score", score);
        out.put("label", labelOf(score, cfg.thresholds));
        out.put("radar", radar);
        out.put("dimensions", dimsOut);
        return out;
    }

    public static Map<String, Object> toJson(Config c) {
        Map<String, Object> out = new LinkedHashMap<>();
        Map<String, Object> dims = new LinkedHashMap<>();
        for (Dim d : c.dims) {
            Map<String, Object> dm = new LinkedHashMap<>();
            dm.put("label", d.label);
            dm.put("weight", d.weight);
            List<Map<String, Object>> terms = new ArrayList<>();
            for (Term t : d.terms) {
                Map<String, Object> tm = new LinkedHashMap<>();
                tm.put("key", t.key);
                tm.put("label", t.label);
                tm.put("weight", t.weight);
                tm.put("low", t.low);
                tm.put("high", t.high);
                terms.add(tm);
            }
            dm.put("terms", terms);
            dims.put(d.key, dm);
        }
        out.put("dimensions", dims);
        out.put("thresholds", c.thresholds);
        return out;
    }

    private static int scoreOf(double v, double low, double high) {
        if (high <= low) {
            return NEUTRAL;
        }
        double x = (v - low) / (high - low) * 100;
        return (int) Math.max(0, Math.min(100, Math.round(x)));
    }

    private static String labelOf(int score, Map<String, Double> th) {
        for (int i = 0; i < LABEL_KEYS.length; i++) {
            if (score >= th.getOrDefault(LABEL_KEYS[i], 0.0)) {
                return LABEL_NAMES[i];
            }
        }
        return FALLBACK_LABEL;
    }

    private static Double finite(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return Double.isFinite(d) ? d : null;
        }
        try {
            double d = Double.parseDouble(String.valueOf(v).trim());
            return Double.isFinite(d) ? d : null;
        } catch (Exception e) {
            return null;
        }
    }
}
