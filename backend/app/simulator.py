"""4G Cat.1 multimodal swallowing signal simulator & deterministic v13.0 seed loader.
Physics aligned with `workstation_app/core/simulator.py` (sEMG Ch1/Ch2 + PDT pressure + acoustic wet-voice),
downsampled to 50Hz (250 points per 5.0s clip) for ultra-smooth WeChat Mini-Program Canvas 2D rendering.
"""

from __future__ import annotations

import hashlib
import json
import math
import random
import uuid
from datetime import datetime, timedelta
from typing import List

from sqlalchemy.orm import Session

from .algorithm_plugin import format_data_watermark
from .config import SEED_DEMO_DATA
from .hw_alignment import DEFAULT_SEMG_UV_PER_LSB
from .security import hash_password
from .seed_guard import assert_local_sqlite_seed_allowed
from .timeutil import utc_now
from .models import (
    Alert,
    AuditLog,
    CareBinding,
    CareMessage,
    ClinicalScale,
    DailyCheckin,
    Device,
    Organization,
    Patient,
    Prescription,
    RawDataFile,
    RecordingStream,
    StreamMarker,
    SwallowSession,
    User,
    WaveformClip,
)


def _gauss(x: float, mu: float, sigma: float) -> float:
    z = (x - mu) / max(1e-6, sigma)
    if abs(z) > 5.0:
        return 0.0
    return math.exp(-(z * z))


def generate_5s_four_channel_clip(
    category: str = "wet_cough",
    peak_pressure_kpa: float = 39.0,
    latency_ms: float = 590.0,
    wet_hfr: float = 0.74,
    sample_rate_hz: int = 50,
    seed: int = 20261120,
) -> dict[str, list[float] | list[int] | dict[str, bool | str]]:
    """Generate a simulated 5.0s four-channel clip with embedded provenance."""
    rng = random.Random(seed)
    n = int(5.0 * sample_rate_hz)  # 250 pts @ 50Hz -> silky smooth in WeChat Canvas 2D
    times = [round(i / sample_rate_hz, 3) for i in range(n)]
    emg1_uv: List[float] = []
    emg2_uv: List[float] = []
    pressure_kpa: List[float] = []
    audio_db: List[float] = []

    emg_center = 1.85
    pdt_center = emg_center + (latency_ms / 1000.0) if category != "artifact" else 2.2
    wet_center = 3.30

    for t in times:
        noise1 = rng.uniform(-4.5, 4.5)
        noise2 = rng.uniform(-4.0, 4.0)
        if category == "artifact":
            # 说话伪影：sEMG 有波动，但前颈压力几乎无喉上抬峰
            e1 = 58.0 * _gauss(t, 2.1, 0.35) + 42.0 * _gauss(t, 2.8, 0.25) + noise1
            e2 = 34.0 * _gauss(t, 2.2, 0.35) + noise2
            p = 22.0 + 3.2 * _gauss(t, 2.2, 0.4) + rng.uniform(-0.4, 0.4)
            a = 38.0 + 26.0 * _gauss(t, 2.15, 0.3) + rng.uniform(-1.5, 1.5)
        else:
            e1 = 148.0 * _gauss(t, emg_center, 0.28) + noise1
            sym_ratio = 0.58 if category == "wet_cough" else (0.72 if category == "delay" else 0.85)
            e2 = (148.0 * sym_ratio) * _gauss(t, emg_center + 0.14, 0.30) + noise2
            baseline_p = 24.5
            p_amp = max(6.0, peak_pressure_kpa - baseline_p)
            p = baseline_p + p_amp * _gauss(t, pdt_center, 0.24) + rng.uniform(-0.5, 0.5)
            a = 32.0 + 28.0 * _gauss(t, pdt_center + 0.05, 0.14)
            if category == "wet_cough":
                # 吞咽后 3.30s 处高频湿音爆破峰
                a += (40.0 * wet_hfr) * _gauss(t, wet_center, 0.12)
            a += rng.uniform(-1.2, 1.2)

        emg1_uv.append(round(max(0.0, e1), 1))
        emg2_uv.append(round(max(0.0, e2), 1))
        pressure_kpa.append(round(max(5.0, p), 1))
        audio_db.append(round(max(20.0, a), 1))

    return {
        "_provenance": {
            "is_simulated": True,
            "data_origin": "simulated",
            "watermark_label": format_data_watermark(True, "simulated"),
        },
        "times": times,
        "hw_ts_offset_ms": [round(t * 1000.0, 2) for t in times],
        "emg1_uv": emg1_uv,
        "emg2_uv": emg2_uv,
        "emg1_adc_int32": [int(round(v / DEFAULT_SEMG_UV_PER_LSB)) for v in emg1_uv],
        "emg2_adc_int32": [int(round(v / DEFAULT_SEMG_UV_PER_LSB)) for v in emg2_uv],
        "pressure_kpa": pressure_kpa,
        "audio_db": audio_db,
    }


def assert_demo_seed_allowed() -> None:
    assert_local_sqlite_seed_allowed("启动期演示数据")


def seed_demo_data_if_empty(db: Session) -> None:
    """Populate rich, clinically authentic v13.0 demo data aligned with Figma screens 01–32."""
    if not SEED_DEMO_DATA:
        return
    assert_demo_seed_allowed()
    if db.query(User).count() > 0:
        return

    now = utc_now()

    # 0. Organizations (V1.0 云端用户与组织管理)
    org_lab = Organization(
        org_code="ORG-SCUT-LAB",
        org_name="华南理工生物医学工程吞咽课题组",
        org_type="research_lab",
        contact_name="课题组负责人",
        status="active",
    )
    org_rehab = Organization(
        org_code="ORG-SC-REHAB",
        org_name="华南康复随访中心 · 吞咽康复科",
        org_type="rehab_center",
        contact_name="李哲康主任医师",
        status="active",
    )
    db.add_all([org_lab, org_rehab])
    db.flush()

    # 1. Users across all roles (supports both password login & legacy test role lookup)
    default_staff_pw = hash_password("Swallow@2026")
    default_admin_pw = hash_password("Admin@2026")
    u_patient = User(
        openid="wx_demo_patient_zhang",
        username="pat_zhang",
        password_hash=default_staff_pw,
        organization_id=org_rehab.id,
        role="patient",
        display_name="张伯伯",
        phone_masked="138****6608",
        consent_signed_at=now - timedelta(days=14),
    )
    u_family_main = User(
        openid="wx_demo_family_xiaoyun",
        username="fam_zhang",
        password_hash=default_staff_pw,
        organization_id=org_rehab.id,
        role="family",
        display_name="张晓芸（女儿）",
        phone_masked="139****2026",
        consent_signed_at=now - timedelta(days=14),
    )
    u_family_collab = User(
        openid="wx_demo_family_xiaomin",
        username="fam_xiaomin",
        password_hash=default_staff_pw,
        organization_id=org_rehab.id,
        role="family",
        display_name="张晓敏（次女）",
        phone_masked="137****8812",
        consent_signed_at=now - timedelta(days=12),
    )
    u_doctor = User(
        openid="wx_demo_doctor_li",
        username="dr_li",
        password_hash=default_staff_pw,
        organization_id=org_rehab.id,
        role="doctor",
        display_name="李哲康主任医师",
        phone_masked="136****0101",
        hospital_name="华南康复随访中心",
        mdt_group="李哲康诊疗组",
        badge_no="MD-SCUT-0018",
        badge_verified=True,
        consent_signed_at=now - timedelta(days=30),
    )
    u_slp = User(
        openid="wx_demo_slp_chen",
        username="slp_chen",
        password_hash=default_staff_pw,
        organization_id=org_rehab.id,
        role="slp",
        display_name="陈思涵 SLP",
        phone_masked="135****0208",
        hospital_name="华南康复随访中心",
        mdt_group="李哲康诊疗组",
        badge_no="SLP-SCUT-0109",
        badge_verified=True,
        consent_signed_at=now - timedelta(days=30),
    )
    u_nurse = User(
        openid="wx_demo_nurse_lin",
        username="rn_lin",
        password_hash=default_staff_pw,
        organization_id=org_rehab.id,
        role="nurse",
        display_name="林清婉 延续护师",
        phone_masked="135****0312",
        hospital_name="华南康复随访中心",
        mdt_group="李哲康诊疗组",
        badge_no="RN-SCUT-0215",
        badge_verified=True,
        consent_signed_at=now - timedelta(days=30),
    )
    u_admin = User(
        openid="wx_demo_admin_ops",
        username="admin",
        password_hash=default_admin_pw,
        organization_id=org_lab.id,
        role="admin",
        display_name="中心信息管理员",
        phone_masked="188****9999",
        hospital_name="华南康复随访中心",
        mdt_group="系统运维部",
        badge_no="ADM-0001",
        badge_verified=True,
        consent_signed_at=now - timedelta(days=60),
    )
    db.add_all([u_patient, u_family_main, u_family_collab, u_doctor, u_slp, u_nurse, u_admin])
    db.flush()

    # 2. Three representative patients matching Figma 09 MDT triage board (张*国 IV高危, 林*远 III中危, 陈*芳 I平稳)
    p_zhang = Patient(
        patient_uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS, "swallowcare-patient-0108")),
        patient_code="#0108",
        organization_id=org_rehab.id,
        full_name="张建国",
        call_name="张伯伯",
        gender="男",
        birth_year=1958,
        diagnosis="脑卒中恢复期 D14",
        preferred_dialect="cantonese",
        hospital_name="华南康复随访中心",
        mdt_group="李哲康诊疗组",
        current_fois=5,
        current_grade="IV",
        next_followup_at=datetime(2026, 11, 27, 9, 0),
    )
    p_lin = Patient(
        patient_uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS, "swallowcare-patient-0112")),
        patient_code="#0112",
        organization_id=org_rehab.id,
        full_name="林致远",
        call_name="林叔叔",
        gender="男",
        birth_year=1962,
        diagnosis="鼻咽癌放疗后吞咽障碍",
        preferred_dialect="cantonese",
        hospital_name="华南康复随访中心",
        mdt_group="李哲康诊疗组",
        current_fois=5,
        current_grade="III",
        next_followup_at=datetime(2026, 11, 29, 10, 30),
    )
    p_chen = Patient(
        patient_uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS, "swallowcare-patient-0119")),
        patient_code="#0119",
        organization_id=org_lab.id,
        full_name="陈淑芳",
        call_name="陈阿姨",
        gender="女",
        birth_year=1955,
        diagnosis="帕金森期吞咽居家随访",
        preferred_dialect="mandarin",
        hospital_name="华南康复随访中心",
        mdt_group="李哲康诊疗组",
        current_fois=6,
        current_grade="I",
        next_followup_at=datetime(2026, 12, 5, 14, 0),
    )
    db.add_all([p_zhang, p_lin, p_chen])
    db.flush()

    # 3. Four multimodal swallowing terminals (V1.0 default: USB/SD via PC Workstation gateway; 4G Cat.1 V2.0 reserved)
    d_zhang = Device(
        device_sn="NS-0108",
        organization_id=org_rehab.id,
        patient_id=p_zhang.id,
        connection_mode="usb_sd_gateway",
        sensor_channels_label="2×SEMG + Sound + Vib.(机械振动)",
        last_workstation_id="PC-WS-LAB-01",
        sim_iccid="898604A1192600000108",
        lifecycle_status="bound",
        online_status="online",
        battery_pct=86,
        signal_rssi=-71,
        z_ref_kohm=9.6,
        z_emg1_kohm=11.4,
        z_emg2_kohm=12.1,
        z_mic_kohm=8.2,
        z_pdt_kohm=10.3,
        pdt_pressure_kpa=25.0,
        last_heartbeat_at=now - timedelta(minutes=2),
    )
    d_lin = Device(
        device_sn="NS-0112",
        organization_id=org_rehab.id,
        patient_id=p_lin.id,
        connection_mode="usb_sd_gateway",
        sensor_channels_label="2×SEMG + Sound + Vib.(机械振动)",
        last_workstation_id="PC-WS-LAB-01",
        sim_iccid="898604A1192600000112",
        lifecycle_status="bound",
        online_status="online",
        battery_pct=74,
        signal_rssi=-78,
        pdt_pressure_kpa=29.0,
        last_heartbeat_at=now - timedelta(minutes=6),
    )
    d_chen = Device(
        device_sn="NS-0119",
        organization_id=org_lab.id,
        patient_id=p_chen.id,
        connection_mode="usb_sd_gateway",
        sensor_channels_label="2×SEMG + Sound + Vib.(机械振动)",
        last_workstation_id="PC-WS-LAB-02",
        sim_iccid="898604A1192600000119",
        lifecycle_status="bound",
        online_status="online",
        battery_pct=92,
        signal_rssi=-68,
        pdt_pressure_kpa=21.5,
        last_heartbeat_at=now - timedelta(minutes=1),
    )
    d_stock = Device(
        device_sn="NS-0125",
        organization_id=org_lab.id,
        patient_id=None,
        connection_mode="usb_sd_gateway",
        sensor_channels_label="2×SEMG + Sound + Vib.(机械振动)",
        last_workstation_id="PC-WS-LAB-01",
        sim_iccid="898604A1192600000125",
        lifecycle_status="registered",
        online_status="online",
        battery_pct=100,
        signal_rssi=-65,
        pdt_pressure_kpa=23.0,
        last_heartbeat_at=now,
    )
    db.add_all([d_zhang, d_lin, d_chen, d_stock])
    db.flush()

    # 4. Care bindings (drives RBAC + 26 care circle + alert relay priority)
    db.add_all([
        CareBinding(user_id=u_patient.id, patient_id=p_zhang.id, device_sn="NS-0108", relation_role="patient", relation_label="本人", alert_priority=99, can_view_medical=False),
        CareBinding(user_id=u_family_main.id, patient_id=p_zhang.id, device_sn="NS-0108", relation_role="primary_family", relation_label="女儿（主照护人）", alert_priority=1, can_view_medical=True),
        CareBinding(user_id=u_family_collab.id, patient_id=p_zhang.id, device_sn="NS-0108", relation_role="collab_family", relation_label="次女（协同防重拨）", alert_priority=2, can_view_medical=True),
        CareBinding(user_id=u_doctor.id, patient_id=p_zhang.id, device_sn="NS-0108", relation_role="doctor", relation_label="主治医师", alert_priority=1, can_view_medical=True),
        CareBinding(user_id=u_slp.id, patient_id=p_zhang.id, device_sn="NS-0108", relation_role="slp", relation_label="言语吞咽治疗师", alert_priority=1, can_view_medical=True),
        CareBinding(user_id=u_nurse.id, patient_id=p_zhang.id, device_sn="NS-0108", relation_role="nurse", relation_label="延续护理护师", alert_priority=1, can_view_medical=True),
    ])

    # 5. Active Prescriptions (drives 04/14/08/15/27/31 real-time translation)
    db.add_all([
        Prescription(
            patient_id=p_zhang.id,
            version_id=2,
            iddsi_liquid_level=2,
            iddsi_food_level=5,
            bolus_limit_ml=5,
            ctar_sets_per_day=3,
            ctar_reps_per_set=5,
            ctar_hold_sec=5,
            voice_pack="cantonese",
            followup_date="2026-11-27 09:00",
            doctor_note="目前稀水仍有轻微隐性误吸风险，请继续严格将所有饮水与汤品调至 IDDSI 2 浓米汤状，单口 ≤5mL，坚持餐前 CTAR 软球跟练。",
            signed_by_doctor="李哲康主任医师",
            signed_by_slp="陈思涵 SLP",
            is_active=True,
        ),
        Prescription(
            patient_id=p_lin.id,
            version_id=1,
            iddsi_liquid_level=3,
            iddsi_food_level=4,
            bolus_limit_ml=5,
            ctar_sets_per_day=3,
            ctar_reps_per_set=5,
            ctar_hold_sec=6,
            voice_pack="cantonese",
            followup_date="2026-11-29 10:30",
            doctor_note="放疗后咽壁水肿，建议采用 IDDSI 3 中稠流质与软泥食谱。",
            signed_by_doctor="李哲康主任医师",
            signed_by_slp="陈思涵 SLP",
            is_active=True,
        ),
        Prescription(
            patient_id=p_chen.id,
            version_id=1,
            iddsi_liquid_level=1,
            iddsi_food_level=6,
            bolus_limit_ml=10,
            ctar_sets_per_day=2,
            ctar_reps_per_set=5,
            ctar_hold_sec=4,
            voice_pack="mandarin",
            followup_date="2026-12-05 14:00",
            doctor_note="整体吞咽顺畅平稳，维持规律用药与慢咽习惯。",
            signed_by_doctor="李哲康主任医师",
            signed_by_slp="陈思涵 SLP",
            is_active=True,
        ),
    ])

    # 6. Swallow Sessions for Zhang (today's 3 meals + 14-day recovery history)
    lunch_timeline = [
        {"time": "12:08", "type": "voice", "title": "爸爸已收听女儿晓芸的粤语叮嘱", "status": "ok"},
        {"time": "12:10", "type": "meal_start", "title": "开始午餐（浓米汤 + 嫩蒸水蛋）", "status": "ok"},
        {"time": "12:14", "type": "alert", "title": "喝汤偏急，检出 1 次轻微湿音", "status": "warn"},
        {"time": "12:16", "type": "care", "title": "已推送温和停顿引导并通知照护家属", "status": "info"},
        {"time": "12:32", "type": "oral", "title": "午餐结束 · 准备饭后靠坐 30 分钟与口腔清洁", "status": "ok"},
    ]
    s_breakfast = SwallowSession(
        session_code="SC-20261120-01",
        idempotency_key="NS-0108:SC-20261120-01:seed",
        patient_id=p_zhang.id,
        device_sn="NS-0108",
        meal_slot="breakfast",
        meal_label="早餐 · 浓米汤与鸡蛋羹",
        data_origin="simulated",
        is_simulated=True,
        sync_status="synced",
        started_at=now - timedelta(hours=5),
        server_received_at=now - timedelta(hours=5),
        duration_min=18,
        total_swallows=16,
        smooth_rate_pct=96.0,
        swallow_grade="I",
        safety_score=94,
        latency_ms=342.0,
        total_duration_s=1.48,
        symmetry_pct=82.5,
        wet_voice_hfr=0.16,
        silent_aspiration_flag=False,
        iddsi_food_tag="IDDSI 2 微稠 · 浓米汤状",
        timeline_events_json=json.dumps(
            [
                {"time": "08:05", "type": "meal_start", "title": "开始早餐（小口慢咽）", "status": "ok"},
                {"time": "08:23", "type": "oral", "title": "全程平稳无呛咳，已完成漱口", "status": "ok"},
            ],
            ensure_ascii=False,
        ),
    )
    s_snack = SwallowSession(
        session_code="SC-20261120-02",
        idempotency_key="NS-0108:SC-20261120-02:seed",
        patient_id=p_zhang.id,
        device_sn="NS-0108",
        meal_slot="snack",
        meal_label="上午加餐 · 温增稠水",
        data_origin="simulated",
        is_simulated=True,
        sync_status="synced",
        started_at=now - timedelta(hours=3),
        server_received_at=now - timedelta(hours=3),
        duration_min=10,
        total_swallows=8,
        smooth_rate_pct=95.0,
        swallow_grade="I",
        safety_score=92,
        latency_ms=356.0,
        total_duration_s=1.52,
        symmetry_pct=80.1,
        wet_voice_hfr=0.19,
        silent_aspiration_flag=False,
        iddsi_food_tag="IDDSI 2 微稠 · 浓米汤状",
        timeline_events_json=json.dumps(
            [{"time": "10:15", "type": "meal_start", "title": "平稳饮用 200mL 浓米汤状温水", "status": "ok"}],
            ensure_ascii=False,
        ),
    )
    s_lunch = SwallowSession(
        session_code="SC-20261120-03",
        idempotency_key="NS-0108:STR-20261120-01:120000000",
        patient_id=p_zhang.id,
        device_sn="NS-0108",
        meal_slot="lunch",
        meal_label="午餐 · 喝汤与软食",
        data_origin="simulated",
        is_simulated=True,
        sync_status="synced",
        started_at=now - timedelta(hours=1, minutes=30),
        server_received_at=now - timedelta(hours=1, minutes=30),
        duration_min=22,
        total_swallows=14,
        smooth_rate_pct=92.0,
        swallow_grade="IV",
        safety_score=31,
        latency_ms=590.0,
        total_duration_s=2.58,
        symmetry_pct=58.2,
        wet_voice_hfr=0.74,
        silent_aspiration_flag=True,
        iddsi_food_tag="IDDSI 2 微稠 · 浓米汤状",
        report_summary_json=json.dumps({"events": [
            {"event_seq": 1, "emd_ms": 590, "wet_voice_hfr": 0.74,
             "onset_sec": 1.85, "pvdf_peak_sec": 2.44, "wet_voice_sec": 3.30},
            {"event_seq": 2, "emd_ms": 445, "wet_voice_hfr": 0.28,
             "onset_sec": 1.85, "pvdf_peak_sec": 2.295},
        ]}),
        timeline_events_json=json.dumps(lunch_timeline, ensure_ascii=False),
    )
    s_lin = SwallowSession(
        session_code="SC-20261120-04",
        idempotency_key="NS-0112:SC-20261120-04:seed",
        patient_id=p_lin.id,
        device_sn="NS-0112",
        meal_slot="lunch",
        meal_label="午餐 · 南瓜浓羹",
        data_origin="simulated",
        is_simulated=True,
        sync_status="synced",
        started_at=now - timedelta(hours=2),
        server_received_at=now - timedelta(hours=2),
        duration_min=25,
        total_swallows=18,
        smooth_rate_pct=78.0,
        swallow_grade="III",
        safety_score=58,
        latency_ms=465.0,
        total_duration_s=2.12,
        symmetry_pct=68.0,
        wet_voice_hfr=0.41,
        silent_aspiration_flag=False,
        iddsi_food_tag="IDDSI 3 中稠 · 芝麻糊状",
    )
    s_chen = SwallowSession(
        session_code="SC-20261120-05",
        idempotency_key="NS-0119:SC-20261120-05:seed",
        patient_id=p_chen.id,
        device_sn="NS-0119",
        meal_slot="lunch",
        meal_label="午餐 · 软面条与清汤",
        data_origin="simulated",
        is_simulated=True,
        sync_status="synced",
        started_at=now - timedelta(hours=1),
        server_received_at=now - timedelta(hours=1),
        duration_min=19,
        total_swallows=15,
        smooth_rate_pct=96.5,
        swallow_grade="I",
        safety_score=95,
        latency_ms=330.0,
        total_duration_s=1.41,
        symmetry_pct=86.4,
        wet_voice_hfr=0.14,
        silent_aspiration_flag=False,
        iddsi_food_tag="IDDSI 1 极微稠",
    )
    db.add_all([s_breakfast, s_snack, s_lunch, s_lin, s_chen])
    db.flush()

    # 6.5 Continuous Recording Stream (STM32 32-bit us hardware clock + 1kHz 2ch int32 ADC) & Host Markers
    stream_lunch = RecordingStream(
        stream_code="STR-20261120-01",
        idempotency_key="NS-0108:STR-20261120-01:120000000",
        session_id=s_lunch.id,
        patient_id=p_zhang.id,
        device_sn="NS-0108",
        clock_source="stm32_hw_u32_us",
        hw_ts_start_raw_u32=120_000_000,
        hw_ts_start_us=120_000_000,
        hw_ts_end_us=980_000_000,
        u32_wrap_count=0,
        host_utc_anchor=s_lunch.started_at,
        server_received_at=s_lunch.started_at,
        semg_fs_hz=1000,
        semg_channels=2,
        semg_ch1_site="suprahyoid",
        semg_ch2_site="infrahyoid",
        semg_format="int32_adc",
        semg_uv_per_lsb=DEFAULT_SEMG_UV_PER_LSB,
        pvdf_fs_hz=200,
        audio_fs_hz=8000,
        segmentation_mode="host_marker",
        data_origin="simulated",
        is_simulated=True,
        sync_status="synced",
        is_offline_capture=False,
        abnormal_shutdown=False,
        recompute_version=1,
        raw_stream_url="cos://swallowcare-raw/20261120/STR-20261120-01.bin",
        status="segmented",
    )
    db.add(stream_lunch)
    db.flush()

    # 7. Three 5-second 4-channel Waveform Clips for screen 11 (1/3 high-risk silent aspiration, 2/3 delay, 3/3 speech artifact)
    c1 = WaveformClip(
        clip_code="CLIP-E11",
        session_id=s_lunch.id,
        patient_id=p_zhang.id,
        stream_id=stream_lunch.id,
        clip_index=1,
        trigger_time_label="12:14:08",
        clock_domain="stm32_hw_u32_us",
        hw_ts_start_us=368_000_000,
        hw_ts_end_us=373_000_000,
        cursor_sec=3.30,
        window_sec=5.0,
        sample_rate_hz=50,
        raw_emg_format="int32_adc",
        emg_uv_per_lsb=DEFAULT_SEMG_UV_PER_LSB,
        is_simulated=True,
        data_origin="simulated",
        plugin_name="baseline_rule_v1",
        peak_pressure_kpa=39.0,
        ai_category="wet_cough",
        ai_summary="CH1 舌骨上肌群 sEMG 启动至喉上抬延迟达 590ms，吞咽后 t=3.30s 声学包络检出明显高频湿音（HFR=0.74）且无保护性咳嗽，高度提示疑似隐性误吸风险。",
        review_status="pending",
        channels_json=json.dumps(generate_5s_four_channel_clip("wet_cough", 39.0, 590.0, 0.74, seed=11)),
    )
    c2 = WaveformClip(
        clip_code="CLIP-E12",
        session_id=s_lunch.id,
        patient_id=p_zhang.id,
        stream_id=stream_lunch.id,
        clip_index=2,
        trigger_time_label="12:19:42",
        clock_domain="stm32_hw_u32_us",
        hw_ts_start_us=702_000_000,
        hw_ts_end_us=707_000_000,
        cursor_sec=2.95,
        window_sec=5.0,
        sample_rate_hz=50,
        raw_emg_format="int32_adc",
        emg_uv_per_lsb=DEFAULT_SEMG_UV_PER_LSB,
        is_simulated=True,
        data_origin="simulated",
        plugin_name="baseline_rule_v1",
        peak_pressure_kpa=34.5,
        ai_category="delay",
        ai_summary="咽期启动轻度延迟 445ms，喉部位移峰值平稳，无明显湿音残留。",
        review_status="pending",
        channels_json=json.dumps(generate_5s_four_channel_clip("delay", 34.5, 445.0, 0.28, seed=12)),
    )
    c3 = WaveformClip(
        clip_code="CLIP-E13",
        session_id=s_lunch.id,
        patient_id=p_zhang.id,
        stream_id=stream_lunch.id,
        clip_index=3,
        trigger_time_label="12:24:15",
        clock_domain="stm32_hw_u32_us",
        hw_ts_start_us=975_000_000,
        hw_ts_end_us=980_000_000,
        cursor_sec=2.15,
        window_sec=5.0,
        sample_rate_hz=50,
        raw_emg_format="int32_adc",
        emg_uv_per_lsb=DEFAULT_SEMG_UV_PER_LSB,
        is_simulated=True,
        data_origin="simulated",
        plugin_name="baseline_rule_v1",
        peak_pressure_kpa=25.2,
        ai_category="artifact",
        ai_summary="受试者餐中短暂交谈引起 CH1/CH2 肌电波动，前颈甲状软骨 PVDF 无喉上抬峰，AI 疑为说话伪影待复核剔除。",
        review_status="pending",
        channels_json=json.dumps(generate_5s_four_channel_clip("artifact", 25.2, 0.0, 0.19, seed=13)),
    )
    db.add_all([c1, c2, c3])
    db.flush()

    m1 = StreamMarker(idempotency_key="NS-0108:STR-20261120-01:369000000", stream_id=stream_lunch.id, session_id=s_lunch.id, patient_id=p_zhang.id, marker_seq=1, marker_source="host_manual_marker", raw_hw_ts_u32=369_000_000, marker_hw_ts_us=369_000_000, onset_hw_ts_us=369_000_000, rest_return_hw_ts_us=373_000_000, bolus_type="iddsi2_5ml", note="上位机 Marker #1 · 5mL 浓米汤", clip_id=c1.id)
    m2 = StreamMarker(idempotency_key="NS-0108:STR-20261120-01:703000000", stream_id=stream_lunch.id, session_id=s_lunch.id, patient_id=p_zhang.id, marker_seq=2, marker_source="host_manual_marker", raw_hw_ts_u32=703_000_000, marker_hw_ts_us=703_000_000, onset_hw_ts_us=703_000_000, rest_return_hw_ts_us=707_000_000, bolus_type="iddsi2_5ml", note="上位机 Marker #2 · 恢复静息后第二次吞咽", clip_id=c2.id)
    m3 = StreamMarker(idempotency_key="NS-0108:STR-20261120-01:976000000", stream_id=stream_lunch.id, session_id=s_lunch.id, patient_id=p_zhang.id, marker_seq=3, marker_source="host_manual_marker", raw_hw_ts_u32=976_000_000, marker_hw_ts_us=976_000_000, onset_hw_ts_us=976_000_000, rest_return_hw_ts_us=980_000_000, bolus_type="dry_swallow", note="上位机 Marker #3 · 空咽动作（伴说话伪影）", clip_id=c3.id)
    db.add_all([m1, m2, m3])
    db.flush()
    c1.marker_id, c2.marker_id, c3.marker_id = m1.id, m2.id, m3.id

    # 7.5 Seeded V1.0 Raw Data File & Audit Log (demonstrating PC Workstation -> Cloud Storage & Integrity Verification)
    seed_raw_bytes = b"hw_ts_us,semg1_int32,semg2_int32,sound_db,vib_v\n120000000,1200,980,31.2,0.22\n"
    raw_seed = RawDataFile(
        file_code="RAW-20261120-SEED01",
        idempotency_key="NS-0108:RAW-20261120-SEED01",
        organization_id=org_rehab.id,
        session_id=s_lunch.id,
        stream_id=stream_lunch.id,
        patient_id=p_zhang.id,
        device_sn="NS-0108",
        workstation_id="PC-WS-LAB-01",
        upload_source="usb_realtime",
        file_name="NS-0108_20261120_lunch_demo.csv",
        file_format="csv",
        file_size_bytes=len(seed_raw_bytes),
        sha256_checksum=hashlib.sha256(seed_raw_bytes).hexdigest(),
        integrity_verified=True,
        storage_uri="cos://swallowcare-raw/20261120/RAW-20261120-SEED01.csv",
        hw_ts_start_us=120_000_000,
        hw_ts_end_us=980_000_000,
        is_simulated=True,
        data_origin="simulated",
        sync_status="synced",
        abnormal_shutdown=False,
        uploaded_at=s_lunch.started_at,
    )
    db.add(raw_seed)
    db.add(
        AuditLog(
            actor_type="workstation",
            actor_id="PC-WS-LAB-01",
            actor_name="PC-WS-LAB-01",
            organization_id=org_rehab.id,
            action="result_ingest",
            resource_type="swallow_session",
            resource_code=s_lunch.session_code,
            status="success",
            detail_json=json.dumps({"seed": True, "raw_file_code": "RAW-20261120-SEED01"}, ensure_ascii=False),
            created_at=s_lunch.started_at,
        )
    )

    # 8. Active Alerts & MDT Tickets (drives 06/07/16/09/32)
    a1 = Alert(
        alert_code="ALT-20261120-01",
        patient_id=p_zhang.id,
        device_sn="NS-0108",
        session_id=s_lunch.id,
        clip_id=c1.id,
        alert_type="wet_voice_aspiration",
        severity="high",
        title_family="12:14 午餐喝汤检出轻微湿音 · 建议按黄金三步确认",
        title_doctor="IV级隐性误吸高危待复核（#0108 · HFR 0.74）",
        detail_text="12:14 午餐饮汤时 4G 颈环检出咽期启动延迟（590ms）伴吞咽后高频湿音且无明显咳嗽，请主照护人按居家黄金三步确认安全，并由 MDT 复核 5s 示波切片。",
        status="PENDING",
        workflow_stage="WAIT_SLP",
        created_at=now - timedelta(hours=1, minutes=20),
    )
    a2 = Alert(
        alert_code="ALT-20261120-02",
        patient_id=p_lin.id,
        device_sn="NS-0112",
        session_id=s_lin.id,
        alert_type="wet_voice_aspiration",
        severity="medium",
        title_family="11:48 午餐吞咽节奏略偏慢 · 提醒小口慢咽",
        title_doctor="III级中度延迟待随访复核（#0112 · 465ms）",
        detail_text="鼻咽癌放疗后患者连续进食后段咽期启动略延长，建议护师随访确认食谱稠度执行情况。",
        status="PENDING",
        workflow_stage="WAIT_DOCTOR",
        created_at=now - timedelta(hours=2),
    )
    db.add_all([a1, a2])

    # 9. Longitudinal Clinical Scales for Zhang (WST, V-VST, FOIS, EAT-10, 7-Point Comfort)
    db.add_all([
        ClinicalScale(
            patient_id=p_zhang.id,
            scale_type="WST",
            score_value=4.0,
            grade_label="4 级（异常 · 08.6s 分次咽下伴轻咳）",
            recorded_by_role="slp",
            payload_json=json.dumps({"elapsed_sec": 8.6, "swallow_count": 2, "choking_level": "mild"}, ensure_ascii=False),
            created_at=now - timedelta(days=7),
        ),
        ClinicalScale(
            patient_id=p_zhang.id,
            scale_type="V_VST",
            score_value=2.0,
            grade_label="推荐 IDDSI 2 微稠 · 单口 ≤5mL",
            recorded_by_role="slp",
            payload_json=json.dumps({"recommended_iddsi_liquid": 2, "recommended_bolus_ml": 5}, ensure_ascii=False),
            created_at=now - timedelta(days=7),
        ),
        ClinicalScale(
            patient_id=p_zhang.id,
            scale_type="FOIS",
            score_value=5.0,
            grade_label="FOIS 5 级（多质地经口进食，需特殊制备增稠）",
            recorded_by_role="doctor",
            created_at=now - timedelta(days=7),
        ),
        ClinicalScale(
            patient_id=p_zhang.id,
            scale_type="EAT_10",
            score_value=14.0,
            grade_label="EAT-10 总分 14/40（出院基线）",
            recorded_by_role="patient",
            created_at=now - timedelta(days=14),
        ),
        ClinicalScale(
            patient_id=p_zhang.id,
            scale_type="EAT_10",
            score_value=8.0,
            grade_label="EAT-10 总分 8/40（较出院下降 6 分 ↓）",
            recorded_by_role="patient",
            created_at=now - timedelta(days=2),
        ),
        ClinicalScale(
            patient_id=p_zhang.id,
            scale_type="COMFORT_7PT",
            score_value=6.2,
            grade_label="6.2/7.0 轻柔舒适（关联静压 25.0 kPa）",
            recorded_by_role="patient",
            pdt_kpa_at_record=25.0,
            payload_json=json.dumps(
                {"前颈正中": 6, "耳后参考": 7, "下颌左": 6, "下颌右": 6, "颈侧左": 6, "颈侧右": 6, "后颈磁吸": 6},
                ensure_ascii=False,
            ),
            created_at=now - timedelta(days=1),
        ),
    ])

    # 10. 14-day Daily Check-in Streak for Zhang (drives 22 star calendar & 23 oral hygiene/meal log)
    today_str = now.strftime("%Y-%m-%d")
    for days_ago in range(13, 0, -1):
        d_str = (now - timedelta(days=days_ago)).strftime("%Y-%m-%d")
        db.add(
            DailyCheckin(
                patient_id=p_zhang.id,
                checkin_date=d_str,
                breakfast_done=True,
                snack_done=True,
                lunch_done=True,
                dinner_done=True,
                thickened_cups=6,
                thickened_cups_goal=6,
                sit_upright_30m=True,
                oral_hygiene_done=True,
                ctar_sets_completed=3 if days_ago != 5 else 2,
            )
        )
    db.add(
        DailyCheckin(
            patient_id=p_zhang.id,
            checkin_date=today_str,
            breakfast_done=True,
            snack_done=True,
            lunch_done=True,
            dinner_done=False,
            thickened_cups=4,
            thickened_cups_goal=6,
            sit_upright_30m=True,
            oral_hygiene_done=True,
            ctar_sets_completed=2,
        )
    )

    # 11. Family Cantonese Voice Push (15 -> 03) & Nurse Async Chat (28 <-> 32)
    db.add_all([
        CareMessage(
            patient_id=p_zhang.id,
            channel="family_voice",
            sender_role="family",
            sender_name="女儿晓芸",
            content_text="老豆，中午饮冬瓜汤记得加半平勺增稠粉搅匀，慢慢一啖一啖饮啊，唔使急！",
            audio_duration_sec=8,
            played_at=now - timedelta(hours=1, minutes=30),
            created_at=now - timedelta(hours=1, minutes=45),
        ),
        CareMessage(
            patient_id=p_zhang.id,
            channel="nurse_chat",
            sender_role="family",
            sender_name="张晓芸（女儿）",
            content_text="林护师您好，这是今天中午 200mL 冬瓜汤加半勺粉后白瓷勺挂勺的照片，麻烦帮看看稠度达标吗？",
            image_tag="白瓷勺挂勺核验照 · 微稠丝带",
            created_at=now - timedelta(hours=3),
        ),
        CareMessage(
            patient_id=p_zhang.id,
            channel="nurse_chat",
            sender_role="nurse",
            sender_name="林清婉 延续护师",
            content_text="核验达标！液面呈连续丝带状且轻挂瓷勺，正是标准 IDDSI 2 浓米汤状态。下午可继续保持，餐后记得提醒张伯伯漱口清洁口腔。",
            created_at=now - timedelta(hours=2, minutes=40),
        ),
    ])

    db.commit()
