"""Clinical translation engine:
- IDDSI 0-7 -> Elderly plain-language visual instructions (zero English acronyms!) & Family scoop calculator
- SwallowGrade I-IV objective classifier with silent-aspiration conservative veto
- 5-point electrode contact impedance & 65 kPa PDT pain-threshold safety evaluator
- Kubota WST & EAT-10 scoring rules
"""

from __future__ import annotations

from typing import Any, Dict, List, Tuple

from .config import (
    HFR_HIGH_RISK_THRESHOLD,
    HFR_WARN_THRESHOLD,
    IMPEDANCE_DETACH_BLOCK_KOHM,
    IMPEDANCE_DRY_KOHM,
    IMPEDANCE_GOOD_KOHM,
    PDT_COMFORT_MAX_KPA,
    PDT_COMFORT_MIN_KPA,
    PDT_FUSE_LIMIT_KPA,
)

# IDDSI 液体等级通俗转译表（长辈端严禁出现 IDDSI 等英文缩写！）
IDDSI_LIQUID_MAP: Dict[int, Dict[str, Any]] = {
    0: {
        "clinical_code": "IDDSI 0 · 稀薄液体",
        "elder_texture": "普通清温水",
        "elder_headline": "喝水喝汤：可直接小口慢喝温水",
        "scoop_per_200ml": 0.0,
        "elder_scoop_text": "不用加粉，小口慢咽",
        "spoon_behavior": "水滴自由滴落，无需增稠",
        "suitable_foods": ["温开水", "清汤（小口慢饮）", "淡茶"],
        "avoid_foods": ["大口猛灌", "仰头喝水", "过烫滚水"],
    },
    1: {
        "clinical_code": "IDDSI 1 · 极微稠",
        "elder_texture": "清稀米汤状",
        "elder_headline": "喝水喝汤：调成「清稀米汤状」",
        "scoop_per_200ml": 0.25,
        "elder_scoop_text": "四分之一平勺增稠粉",
        "spoon_behavior": "轻挂白瓷勺，缓慢连续滴落",
        "suitable_foods": ["微调清米汤", "稀豆浆", "过滤冬瓜汤"],
        "avoid_foods": ["清稀白开水直接大口喝", "带渣汤水"],
    },
    2: {
        "clinical_code": "IDDSI 2 · 微稠（花蜜状）",
        "elder_texture": "浓米汤状",
        "elder_headline": "喝水喝汤：调成「浓米汤状」",
        "scoop_per_200ml": 0.5,
        "elder_scoop_text": "半平勺增稠粉",
        "spoon_behavior": "顺滑拉丝不断流，轻挂瓷勺表面",
        "suitable_foods": ["浓米汤", "嫩蒸水蛋", "软豆腐脑", "稠番茄蛋汤"],
        "avoid_foods": ["清稀白开水", "稀汤泡饭（水饭分离）", "坚果碎末", "粘牙汤圆"],
    },
    3: {
        "clinical_code": "IDDSI 3 · 中稠（蜂蜜状）",
        "elder_texture": "芝麻糊流质状",
        "elder_headline": "喝水喝汤：调成「芝麻糊流质状」",
        "scoop_per_200ml": 1.0,
        "elder_scoop_text": "一平勺增稠粉",
        "spoon_behavior": "缓缓成片滑落，挂勺较厚不散滴",
        "suitable_foods": ["黑芝麻糊", "浓南瓜羹", "稠酸奶", "山药泥羹"],
        "avoid_foods": ["清稀水与清汤", "汤泡饭", "干硬饼干"],
    },
    4: {
        "clinical_code": "IDDSI 4 · 极稠（布丁状）",
        "elder_texture": "嫩布丁糊状",
        "elder_headline": "喝水喝汤：调成「嫩布丁糊状」用小勺吃",
        "scoop_per_200ml": 1.5,
        "elder_scoop_text": "一勺半增稠粉",
        "spoon_behavior": "稳稳停在勺面成型不滴落，轻晃可滑下",
        "suitable_foods": ["嫩蛋羹", "细腻菜泥糊", "红薯泥", "稠米糊"],
        "avoid_foods": ["所有流动稀液", "带皮带籽水果", "块状硬食"],
    },
}

IDDSI_FOOD_MAP: Dict[int, Dict[str, str]] = {
    3: {"clinical": "IDDSI 3 · 流质", "elder": "细腻米糊羹类"},
    4: {"clinical": "IDDSI 4 · 糊状", "elder": "柔滑泥糊食物"},
    5: {"clinical": "IDDSI 5 · 细碎湿软", "elder": "切碎炖烂、一压即软的饭菜"},
    6: {"clinical": "IDDSI 6 · 软质一口量", "elder": "软嫩小块、容易嚼烂的饭菜"},
    7: {"clinical": "IDDSI 7 · 常规饮食", "elder": "日常软硬适中饭菜（仍需细嚼慢咽）"},
}


def translate_prescription_for_elderly(
    iddsi_liquid_level: int,
    iddsi_food_level: int,
    bolus_limit_ml: int,
    ctar_sets: int,
    ctar_reps: int,
    ctar_hold_sec: int,
) -> Dict[str, Any]:
    """生成病患端 04 / 14 专属适老化转译结果（强制 0 英文医学缩写）。"""
    liq = IDDSI_LIQUID_MAP.get(iddsi_liquid_level, IDDSI_LIQUID_MAP[2])
    food = IDDSI_FOOD_MAP.get(iddsi_food_level, IDDSI_FOOD_MAP[5])
    return {
        "headline": liq["elder_headline"],
        "texture_name": liq["elder_texture"],
        "formula_steps": [
            {"step": 1, "label": "200毫升 温水或热汤"},
            {"step": 2, "label": liq["elder_scoop_text"]},
            {"step": 3, "label": f"搅匀静置2分钟 · 调成{liq['elder_texture']}"},
        ],
        "food_guidance": food["elder"],
        "sip_hint": f"每次用小瓷勺喝一小口（约{bolus_limit_ml}毫升），吞完再喝下一口",
        "suitable_foods": liq["suitable_foods"],
        "avoid_foods": liq["avoid_foods"],
        "eating_habits": [
            "坐正身子，下巴微微往下收着吞",
            "一口咽干净，再吃下一口，不边吃边说话",
            "吃完饭靠坐休息半小时，漱漱口更清爽",
        ],
        "exercise_plan": {
            "title": "餐前收下巴顶软球小练习",
            "cue_text": "下巴轻轻往下收，顶住软球",
            "sets_per_day": ctar_sets,
            "reps_per_set": ctar_reps,
            "hold_sec": ctar_hold_sec,
        },
    }


def compute_thickener_recipe(
    iddsi_liquid_level: int,
    volume_ml: int,
    drink_type: str = "温水",
) -> Dict[str, Any]:
    """家属端 27 屏增稠粉配比动态计算器。"""
    liq = IDDSI_LIQUID_MAP.get(iddsi_liquid_level, IDDSI_LIQUID_MAP[2])
    base_200 = float(liq["scoop_per_200ml"])
    # 牛奶/浓汤自带轻度黏度，系数微调 0.9
    factor = 0.9 if drink_type in {"牛奶", "豆浆", "浓汤"} else 1.0
    scoops = round((volume_ml / 200.0) * base_200 * factor, 2)
    return {
        "iddsi_code": liq["clinical_code"],
        "target_texture": liq["elder_texture"],
        "drink_type": drink_type,
        "volume_ml": volume_ml,
        "recommended_scoops": scoops,
        "scoop_display": f"{scoops:g} 平勺",
        "stir_seconds": 30,
        "rest_minutes": 2,
        "spoon_check_tip": liq["spoon_behavior"],
    }


def evaluate_device_self_check(
    z_ref: float,
    z_emg1: float,
    z_emg2: float,
    z_mic: float,
    z_pdt: float,
    pdt_kpa: float,
    online_status: str = "online",
    pending_sync_count: int = 0,
) -> Dict[str, Any]:
    """02 五点佩戴自检与 180° 前颈静压红线评估（含 ≥50kΩ 脱落阻断 & >65kPa 痛觉熔断）。"""
    raw_points = [
        ("ref", "① 乳突参考电极", z_ref),
        ("emg1", "② 颏下肌群电极", z_emg1),
        ("emg2", "③ 舌骨下肌群电极", z_emg2),
        ("mic", "④ 喉部声学拾音", z_mic),
        ("pdt", "⑤ 前颈甲状软骨柔压", z_pdt),
    ]
    points: List[Dict[str, Any]] = []
    detached_points: List[str] = []
    dry_points: List[str] = []

    for code, label, kohm in raw_points:
        if kohm >= IMPEDANCE_DETACH_BLOCK_KOHM:
            st = "detached"
            detached_points.append(label)
        elif kohm >= IMPEDANCE_DRY_KOHM:
            st = "dry_warning"
            dry_points.append(label)
        elif kohm < IMPEDANCE_GOOD_KOHM:
            st = "good"
        else:
            st = "acceptable"
        points.append({"code": code, "label": label, "impedance_kohm": round(kohm, 1), "status": st})

    # 前颈静压区段判定（10-40舒适、40-65偏紧预警、>65痛觉熔断）
    if pdt_kpa > PDT_FUSE_LIMIT_KPA:
        pressure_zone = "over_pressure_fuse"
        pressure_tip = "前颈压力已超过 65 kPa 痛觉安全上限，系统已自动熔断保护，请立即将后颈软磁吸扣外调一格。"
    elif pdt_kpa > PDT_COMFORT_MAX_KPA:
        pressure_zone = "tight_warning"
        pressure_tip = "前颈贴合略偏紧（40–65 kPa），建议温和外调一格磁吸扣提升舒适度。"
    elif pdt_kpa < PDT_COMFORT_MIN_KPA:
        pressure_zone = "too_loose"
        pressure_tip = "前颈贴合过松（<10 kPa），可能影响甲状软骨位移采集，请轻扣收紧一格。"
    else:
        pressure_zone = "comfort_green"
        pressure_tip = "前颈柔压处于 10–40 kPa 理想舒适区间，贴合安全稳定。"

    passed_count = sum(1 for p in points if p["status"] in {"good", "acceptable"})
    can_start_monitoring = (len(detached_points) == 0) and (pressure_zone != "over_pressure_fuse")

    if not can_start_monitoring:
        if pressure_zone == "over_pressure_fuse":
            overall_status = "OVER_PRESSURE_FUSE"
        else:
            overall_status = "ELECTRODE_DETACHED_BLOCKED"
    elif online_status == "weak_4g_cache":
        overall_status = "WEAK_4G_LOCAL_CACHE"
    elif dry_points or pressure_zone != "comfort_green":
        overall_status = "WARNING_ADJUSTABLE"
    else:
        overall_status = "ALL_CLEAR"

    return {
        "overall_status": overall_status,
        "can_start_monitoring": can_start_monitoring,
        "passed_points": passed_count,
        "total_points": 5,
        "points": points,
        "detached_points": detached_points,
        "dry_points": dry_points,
        "pdt_pressure_kpa": round(pdt_kpa, 1),
        "pdt_comfort_range_kpa": [PDT_COMFORT_MIN_KPA, PDT_COMFORT_MAX_KPA],
        "pdt_fuse_limit_kpa": PDT_FUSE_LIMIT_KPA,
        "pressure_zone": pressure_zone,
        "pressure_tip": pressure_tip,
        "network_mode": "4G Cat.1 蜂窝直连云端（免手机蓝牙配对）",
        "online_status": online_status,
        "pending_sync_count": pending_sync_count,
    }


def classify_swallow_grade(
    latency_ms: float,
    total_duration_s: float,
    symmetry_pct: float,
    wet_voice_hfr: float,
    cough_detected: bool,
) -> Tuple[str, int, bool, str]:
    """SwallowGrade I-IV 四级客观分级算法（含隐性误吸保守一票否决规则）。"""
    # 隐性误吸一票否决：高湿音(>=0.60)且无保护性咳嗽 或 极高湿音(>=0.70 统一红标阈值)
    silent_aspiration = (wet_voice_hfr >= 0.60 and not cough_detected) or (wet_voice_hfr >= HFR_HIGH_RISK_THRESHOLD)
    if silent_aspiration:
        return (
            "IV",
            31,
            True,
            "检出吞咽后高频湿音且缺乏保护性咳嗽，触发疑似隐性误吸高危一票否决（非临床诊断），建议立即复核 5s 波形并维持 IDDSI 2 以上增稠饮食。",
        )

    abnormal_dims = 0
    if latency_ms >= 380.0:
        abnormal_dims += 1
    if total_duration_s >= 1.90:
        abnormal_dims += 1
    if symmetry_pct <= 75.0:
        abnormal_dims += 1
    if wet_voice_hfr >= HFR_WARN_THRESHOLD:
        abnormal_dims += 1

    if abnormal_dims >= 3 or wet_voice_hfr >= 0.45:
        return ("III", 58, False, "存在明显咽期启动延迟与中度湿音风险，建议调整一口量并复测 V-VST。")
    if abnormal_dims >= 1:
        return ("II", 78, False, "吞咽节律轻度波动，整体安全可控，建议坚持餐前 CTAR 跟练与小口慢咽。")
    return ("I", 94, False, "四维吞咽生物标志物均处于正常区间，吞咽协同平稳。")


def score_kubota_wst(elapsed_sec: float, swallow_count: int, choking_level: str) -> Tuple[int, str]:
    """12 屏床旁洼田 30mL 饮水试验自动算级（1-5 级）。"""
    if choking_level == "frequent_incomplete":
        return 5, "5 级（重度异常 · 频繁呛咳不能全咽）"
    if choking_level == "mild":
        if swallow_count == 1:
            return 3, "3 级（轻中度异常 · 一次咽下伴呛咳）"
        return 4, "4 级（异常 · 分次咽下伴呛咳）"
    # 无呛咳
    if swallow_count == 1 and elapsed_sec <= 5.0:
        return 1, "1 级（正常 · ≤5s 一次平稳咽下无呛咳）"
    return 2, "2 级（可疑 · >5s 或分次咽下无呛咳）"


def score_eat10(item_scores: List[int]) -> Tuple[int, bool, str]:
    """24 屏 EAT-10 问卷算分（总分 >=3 提示存在临床吞咽障碍风险）。"""
    total = sum(max(0, min(4, s)) for s in item_scores)
    clinical_flag = total >= 3
    if total >= 15:
        label = f"EAT-10 总分 {total}/40（显著吞咽困扰，需重点干预）"
    elif clinical_flag:
        label = f"EAT-10 总分 {total}/40（≥3 分临床关注阈值）"
    else:
        label = f"EAT-10 总分 {total}/40（主观感受平稳）"
    return total, clinical_flag, label
