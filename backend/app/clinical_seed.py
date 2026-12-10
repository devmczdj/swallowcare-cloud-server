"""Realistic multi-institution clinical dataset initializer for SwallowCare V1.0.

Usage (inside backend/):
    .venv/bin/python -m app.clinical_seed          # initialize if DB is empty / lacks realistic seed
    .venv/bin/python -m app.clinical_seed --reset  # drop & recreate tables, then seed realistic dataset
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional

from sqlalchemy import inspect, text
from sqlalchemy.orm import Session

from .config import RAW_STORAGE_DIR
from .database import Base, SessionLocal, engine
from .hw_alignment import DEFAULT_SEMG_UV_PER_LSB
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
    SwallowSession,
    User,
    WaveformClip,
)
from .security import hash_password
from .seed_guard import assert_local_sqlite_seed_allowed
from .simulator import generate_5s_four_channel_clip
from .timeutil import cn_date_key, utc_now


DEFAULT_LOCAL_ADMIN_PASSWORD = "Admin@2026"
DEFAULT_LOCAL_STAFF_PASSWORD = "Swallow@2026"
STAGING_DEMO_ENV_VAR = "ALLOW_CLOUD_DEMO_SEED"
STAGING_DEMO_ENV_VALUE = "YES_STAGING_DEMO"
_WEAK_CLOUD_PASSWORDS = {
    "admin@2026",
    "swallow@2026",
    "changeme",
    "changeme2026!",
    "password",
    "password123",
    "12345678",
    "admin123",
}


def assert_clinical_seed_allowed(*, allow_staging_demo: bool = False) -> None:
    """Clinical sample seeding is limited to local SQLite unless explicitly double-confirmed."""
    if not allow_staging_demo:
        assert_local_sqlite_seed_allowed("临床演示数据")
        return
    if os.getenv(STAGING_DEMO_ENV_VAR, "").strip() != STAGING_DEMO_ENV_VALUE:
        raise RuntimeError(f"云端演示模式必须同时设置 {STAGING_DEMO_ENV_VAR}={STAGING_DEMO_ENV_VALUE}")


def _resolve_seed_passwords(
    *,
    allow_staging_demo: bool,
    admin_password: Optional[str],
    staff_password: Optional[str],
) -> tuple[str, str]:
    if not allow_staging_demo:
        return (admin_password or DEFAULT_LOCAL_ADMIN_PASSWORD, staff_password or DEFAULT_LOCAL_STAFF_PASSWORD)
    for value in (admin_password, staff_password):
        raw = value or ""
        if len(raw) < 8 or raw.strip().lower() in _WEAK_CLOUD_PASSWORDS:
            raise ValueError(
                "云端演示模式必须通过 SEED_ADMIN_PASSWORD 与 SEED_STAFF_PASSWORD "
                "提供至少 8 位的独立强密码，禁止使用本地默认密码"
            )
    return admin_password, staff_password


def _assert_staging_db_empty_readonly(database_engine) -> None:
    """Reject non-empty staging targets before any DDL can mutate a legacy database."""
    with database_engine.connect() as connection:
        inspector = inspect(connection)
        for table in (
            "organizations",
            "users",
            "patients",
            "devices",
            "swallow_sessions",
            "raw_data_files",
            "audit_logs",
        ):
            if inspector.has_table(table) and connection.execute(
                text(f"SELECT 1 FROM {table} LIMIT 1")
            ).first() is not None:
                raise RuntimeError(
                    "云端演示模式仅允许写入全新空库，检测到目标数据库已有数据，已拒绝写入"
                )


def _clean_4ch_channels(
    category: str,
    peak_pressure_kpa: float,
    latency_ms: float,
    wet_hfr: float,
    seed: int,
) -> str:
    payload = generate_5s_four_channel_clip(
        category=category,
        peak_pressure_kpa=peak_pressure_kpa,
        latency_ms=latency_ms,
        wet_hfr=wet_hfr,
        seed=seed,
    )
    return json.dumps(payload)


def _write_raw_csv(
    raw_storage_dir: Path,
    file_code: str,
    device_sn: str,
    hw_start_us: int,
    rows_count: int = 120,
) -> tuple[bytes, str]:
    raw_storage_dir.mkdir(parents=True, exist_ok=True)
    lines = [
        f"# SwallowCare V1.0 Workstation Archive | device_sn={device_sn} | file_code={file_code}",
        "hw_ts_us,semg1_adc_int32,semg2_adc_int32,sound_db,vib_kpa",
    ]
    for i in range(rows_count):
        ts = hw_start_us + i * 1000
        s1 = 1150 + ((i * 37) % 620)
        s2 = 960 + ((i * 29) % 510)
        sound = round(30.5 + ((i * 7) % 35) * 0.6, 1)
        vib = round(23.5 + ((i * 5) % 24) * 0.45, 2)
        lines.append(f"{ts},{s1},{s2},{sound},{vib}")
    content = ("\n".join(lines) + "\n").encode("utf-8")
    target = raw_storage_dir / f"{file_code}.csv"
    target.write_bytes(content)
    return content, hashlib.sha256(content).hexdigest()


def seed_realistic_clinical_data(
    db: Session,
    *,
    raw_storage_dir: Path = RAW_STORAGE_DIR,
    now: Optional[datetime] = None,
    allow_staging_demo: bool = False,
    admin_password: Optional[str] = None,
    staff_password: Optional[str] = None,
) -> bool:
    """Populate realistic 2-institution / 7-account / 8-patient clinical data. Returns True if seeded."""
    assert_clinical_seed_allowed(allow_staging_demo=allow_staging_demo)
    resolved_admin_pw, resolved_staff_pw = _resolve_seed_passwords(
        allow_staging_demo=allow_staging_demo,
        admin_password=admin_password,
        staff_password=staff_password,
    )
    if allow_staging_demo:
        existing_counts = {
            "Organization": db.query(Organization).count(),
            "User": db.query(User).count(),
            "Patient": db.query(Patient).count(),
            "Device": db.query(Device).count(),
            "SwallowSession": db.query(SwallowSession).count(),
            "RawDataFile": db.query(RawDataFile).count(),
            "AuditLog": db.query(AuditLog).count(),
        }
        if any(existing_counts.values()):
            raise RuntimeError(
                "云端演示模式仅允许写入全新空库，检测到目标数据库已有数据，已拒绝写入"
            )
    if db.query(Patient).filter(Patient.patient_code == "#1001").first() is not None:
        return False

    now = now or utc_now()

    # 1. Two clinical / research institutions
    org_rehab = Organization(
        org_code="ORG-SC-REHAB",
        org_name="华南康复随访中心 · 吞咽康复科",
        org_type="rehab_center",
        contact_name="李哲康主任医师",
        status="active",
    )
    org_lab = Organization(
        org_code="ORG-SCUT-LAB",
        org_name="华南理工康复实验室",
        org_type="research_lab",
        contact_name="周明远副主任医师",
        status="active",
    )
    db.add_all([org_rehab, org_lab])
    db.flush()

    # 2. Seven real accounts with scrypt password hashes
    staff_pw = hash_password(resolved_staff_pw)
    admin_pw = hash_password(resolved_admin_pw)

    u_dr_li = User(
        openid="wx_real_dr_li",
        username="dr_li",
        password_hash=staff_pw,
        organization_id=org_rehab.id,
        role="doctor",
        display_name="李哲康主任医师",
        phone_masked="136****0101",
        hospital_name="华南康复随访中心 · 吞咽康复科",
        mdt_group="李哲康诊疗组",
        badge_no="MD-SCUT-0018",
        badge_verified=True,
        consent_signed_at=now - timedelta(days=30),
    )
    u_slp_chen = User(
        openid="wx_real_slp_chen",
        username="slp_chen",
        password_hash=staff_pw,
        organization_id=org_rehab.id,
        role="slp",
        display_name="陈思涵 言语治疗师",
        phone_masked="135****0208",
        hospital_name="华南康复随访中心 · 吞咽康复科",
        mdt_group="李哲康诊疗组",
        badge_no="SLP-SCUT-0109",
        badge_verified=True,
        consent_signed_at=now - timedelta(days=30),
    )
    u_rn_lin = User(
        openid="wx_real_rn_lin",
        username="rn_lin",
        password_hash=staff_pw,
        organization_id=org_rehab.id,
        role="nurse",
        display_name="林清婉 延续护师",
        phone_masked="135****0312",
        hospital_name="华南康复随访中心 · 吞咽康复科",
        mdt_group="李哲康诊疗组",
        badge_no="RN-SCUT-0215",
        badge_verified=True,
        consent_signed_at=now - timedelta(days=30),
    )
    u_dr_zhou = User(
        openid="wx_real_dr_zhou",
        username="dr_zhou",
        password_hash=staff_pw,
        organization_id=org_lab.id,
        role="doctor",
        display_name="周明远副主任医师",
        phone_masked="138****0422",
        hospital_name="华南理工康复实验室",
        mdt_group="华工神经调控课题组",
        badge_no="MD-LAB-0006",
        badge_verified=True,
        consent_signed_at=now - timedelta(days=25),
    )
    u_admin = User(
        openid="wx_real_admin",
        username="admin",
        password_hash=admin_pw,
        organization_id=org_lab.id,
        role="admin",
        display_name="中心信息管理员",
        phone_masked="188****9999",
        hospital_name="华南理工康复实验室",
        mdt_group="平台运维部",
        badge_no="ADM-0001",
        badge_verified=True,
        consent_signed_at=now - timedelta(days=60),
    )
    u_pat_zhang = User(
        openid="wx_real_pat_zhang",
        username="pat_zhang",
        password_hash=staff_pw,
        organization_id=org_rehab.id,
        role="patient",
        display_name="张伯伯",
        phone_masked="138****6608",
        consent_signed_at=now - timedelta(days=14),
    )
    u_fam_zhang = User(
        openid="wx_real_fam_zhang",
        username="fam_zhang",
        password_hash=staff_pw,
        organization_id=org_rehab.id,
        role="family",
        display_name="张晓芸（女儿）",
        phone_masked="139****2026",
        consent_signed_at=now - timedelta(days=14),
    )
    db.add_all([u_dr_li, u_slp_chen, u_rn_lin, u_dr_zhou, u_admin, u_pat_zhang, u_fam_zhang])
    db.flush()

    # 3. Eight realistic patients (6 in Rehab center, 2 in Lab)
    patients_spec = [
        ("1001", "张建国", "张伯伯", "男", 1958, "脑卒中恢复期 D14", "cantonese", org_rehab, "华南康复随访中心 · 吞咽康复科", "李哲康诊疗组", 5, "IV", 3),
        ("1002", "林致远", "林叔叔", "男", None, "鼻咽癌放疗后吞咽障碍", "cantonese", org_rehab, "华南康复随访中心 · 吞咽康复科", "李哲康诊疗组", 5, "III", 5),
        ("1003", "黄秀兰", "黄阿姨", "女", None, "脑干梗死后假性球麻痹", "cantonese", org_rehab, "华南康复随访中心 · 吞咽康复科", "李哲康诊疗组", 4, "IV", 2),
        ("1004", "吴国强", "吴伯伯", "男", None, "帕金森病合并咽期启动缓慢", "mandarin", org_rehab, "华南康复随访中心 · 吞咽康复科", "李哲康诊疗组", 6, "II", 7),
        ("1005", "陈淑芳", "陈阿姨", "女", None, "脑卒中康复巩固期 D45", "mandarin", org_rehab, "华南康复随访中心 · 吞咽康复科", "李哲康诊疗组", 7, "I", 14),
        ("1006", "梁志明", "梁叔叔", "男", None, "食管术后吞咽协调训练", "cantonese", org_rehab, "华南康复随访中心 · 吞咽康复科", "李哲康诊疗组", 6, "II", 10),
        ("2001", "赵建华", "赵先生", "男", None, "吞咽肌电时序观察入组", "mandarin", org_lab, "华南理工康复实验室", "华工神经调控课题组", 6, "II", 9),
        ("2002", "苏婉清", "苏女士", "女", None, "成人吞咽基线对照", "mandarin", org_lab, "华南理工康复实验室", "华工神经调控课题组", 7, "I", 21),
    ]
    patients: dict[str, Patient] = {}
    for code, full, call, gender, byear, diag, dialect, org, hosp, group, fois, grade, followup_days in patients_spec:
        p = Patient(
            patient_uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS, f"swallowcare-clinical-{code}")),
            patient_code=f"#{code}",
            organization_id=org.id,
            full_name=full,
            call_name=call,
            gender=gender,
            birth_year=byear,
            diagnosis=diag,
            preferred_dialect=dialect,
            hospital_name=hosp,
            mdt_group=group,
            current_fois=fois,
            current_grade=grade,
            next_followup_at=now + timedelta(days=followup_days),
        )
        db.add(p)
        patients[code] = p
    db.flush()

    # 4. Nine hardware devices (8 bound + 1 spare registered)
    devices: dict[str, Device] = {}
    device_specs = [
        ("1001", "NS-1001", org_rehab, "online", 86, -71, "PC-WS-REHAB-01", 25.0, (9.6, 11.4, 12.1, 8.2, 10.3), 0, 2),
        ("1002", "NS-1002", org_rehab, "offline", 42, -83, "PC-WS-REHAB-02", 29.0, (13.4, 18.2, 53.6, 11.8, 15.0), 1, 195),
        ("1003", "NS-1003", org_rehab, "online", 79, -74, "PC-WS-REHAB-01", 26.5, (10.2, 14.2, 13.8, 9.4, 11.1), 0, 12),
        ("1004", "NS-1004", org_rehab, "online", 91, -69, "PC-WS-REHAB-02", 24.0, (8.9, 10.7, 11.3, 8.4, 9.8), 0, 18),
        ("1005", "NS-1005", org_rehab, "online", 95, -67, "PC-WS-REHAB-01", 21.5, (8.4, 9.8, 10.2, 7.9, 9.1), 0, 6),
        ("1006", "NS-1006", org_rehab, "online", 88, -72, "PC-WS-REHAB-02", 23.8, (9.1, 11.0, 11.5, 8.6, 10.0), 0, 25),
        ("2001", "NS-2001", org_lab, "online", 84, -70, "PC-WS-LAB-01", 24.4, (9.5, 11.8, 12.4, 8.7, 10.2), 0, 9),
        ("2002", "NS-2002", org_lab, "online", 93, -65, "PC-WS-LAB-01", 22.0, (8.2, 9.6, 9.9, 7.8, 8.8), 0, 4),
    ]
    for code, sn, org, online, batt, rssi, ws_id, pdt, imp, pending, hb_min in device_specs:
        d = Device(
            device_sn=sn,
            organization_id=org.id,
            patient_id=patients[code].id,
            hospital_name=org.org_name,
            connection_mode="usb_sd_gateway",
            sensor_channels_label="2×SEMG + Sound + Vib.(机械振动)",
            last_workstation_id=ws_id,
            lifecycle_status="bound",
            online_status=online,
            battery_pct=batt,
            signal_rssi=rssi,
            pending_sync_count=pending,
            z_ref_kohm=imp[0],
            z_emg1_kohm=imp[1],
            z_emg2_kohm=imp[2],
            z_mic_kohm=imp[3],
            z_pdt_kohm=imp[4],
            pdt_pressure_kpa=pdt,
            last_heartbeat_at=now - timedelta(minutes=hb_min),
        )
        db.add(d)
        devices[code] = d

    d_spare = Device(
        device_sn="NS-2099",
        organization_id=org_lab.id,
        patient_id=None,
        hospital_name=org_lab.org_name,
        connection_mode="usb_sd_gateway",
        sensor_channels_label="2×SEMG + Sound + Vib.(机械振动)",
        last_workstation_id="PC-WS-LAB-01",
        lifecycle_status="registered",
        online_status="offline",
        battery_pct=100,
        signal_rssi=-66,
        pdt_pressure_kpa=22.5,
        last_heartbeat_at=now - timedelta(days=1),
    )
    db.add(d_spare)
    db.flush()

    # 5. Care bindings for patient & family
    db.add_all([
        CareBinding(
            user_id=u_pat_zhang.id,
            patient_id=patients["1001"].id,
            device_sn="NS-1001",
            relation_role="patient",
            relation_label="本人",
            alert_priority=99,
            can_view_medical=False,
        ),
        CareBinding(
            user_id=u_fam_zhang.id,
            patient_id=patients["1001"].id,
            device_sn="NS-1001",
            relation_role="primary_family",
            relation_label="女儿（主照护人）",
            alert_priority=1,
            can_view_medical=True,
        ),
    ])

    # 6. Active Prescriptions (NOTE: #1003 intentionally has NO active prescription to test pending issue flow)
    db.add_all([
        Prescription(
            patient_id=patients["1001"].id,
            version_id=2,
            iddsi_liquid_level=2,
            iddsi_food_level=5,
            bolus_limit_ml=5,
            ctar_sets_per_day=3,
            ctar_reps_per_set=5,
            ctar_hold_sec=5,
            voice_pack="cantonese",
            followup_date=(now + timedelta(days=3)).strftime("%Y-%m-%d 09:00"),
            doctor_note="稀水仍存在疑似渗漏风险，建议所有饮水与汤品维持 IDDSI 2 浓米汤状，单口 ≤5mL，配合餐前 CTAR 训练。",
            signed_by_doctor=u_dr_li.display_name,
            signed_by_slp=u_slp_chen.display_name,
            is_active=True,
        ),
        Prescription(
            patient_id=patients["1002"].id,
            version_id=1,
            iddsi_liquid_level=3,
            iddsi_food_level=4,
            bolus_limit_ml=5,
            ctar_sets_per_day=3,
            ctar_reps_per_set=5,
            ctar_hold_sec=6,
            voice_pack="cantonese",
            followup_date=(now + timedelta(days=5)).strftime("%Y-%m-%d 10:30"),
            doctor_note="放疗后咽期启动偏慢，建议使用 IDDSI 3 中稠流质与软泥餐，并注意颈侧电极佩戴贴合。",
            signed_by_doctor=u_dr_li.display_name,
            signed_by_slp=u_slp_chen.display_name,
            is_active=True,
        ),
        Prescription(
            patient_id=patients["1004"].id,
            version_id=1,
            iddsi_liquid_level=1,
            iddsi_food_level=6,
            bolus_limit_ml=8,
            ctar_sets_per_day=2,
            ctar_reps_per_set=6,
            ctar_hold_sec=4,
            voice_pack="mandarin",
            followup_date=(now + timedelta(days=7)).strftime("%Y-%m-%d 09:30"),
            doctor_note="轻微启动延迟，维持 IDDSI 1 极微稠饮水并减慢进食节奏。",
            signed_by_doctor=u_dr_li.display_name,
            signed_by_slp="",
            is_active=True,
        ),
        Prescription(
            patient_id=patients["1005"].id,
            version_id=1,
            iddsi_liquid_level=0,
            iddsi_food_level=7,
            bolus_limit_ml=12,
            ctar_sets_per_day=2,
            ctar_reps_per_set=5,
            ctar_hold_sec=4,
            voice_pack="mandarin",
            followup_date=(now + timedelta(days=14)).strftime("%Y-%m-%d 14:00"),
            doctor_note="近两周吞咽顺畅率持续提升，常规软食慢咽随访。",
            signed_by_doctor=u_dr_li.display_name,
            signed_by_slp=u_slp_chen.display_name,
            is_active=True,
        ),
        Prescription(
            patient_id=patients["1006"].id,
            version_id=1,
            iddsi_liquid_level=1,
            iddsi_food_level=6,
            bolus_limit_ml=10,
            ctar_sets_per_day=2,
            ctar_reps_per_set=5,
            ctar_hold_sec=5,
            voice_pack="cantonese",
            followup_date=(now + timedelta(days=10)).strftime("%Y-%m-%d 15:00"),
            doctor_note="术后协调训练平稳，维持小口分次吞咽。",
            signed_by_doctor=u_dr_li.display_name,
            signed_by_slp=u_slp_chen.display_name,
            is_active=True,
        ),
        Prescription(
            patient_id=patients["2001"].id,
            version_id=1,
            iddsi_liquid_level=1,
            iddsi_food_level=7,
            bolus_limit_ml=10,
            ctar_sets_per_day=2,
            ctar_reps_per_set=5,
            ctar_hold_sec=4,
            voice_pack="mandarin",
            followup_date=(now + timedelta(days=9)).strftime("%Y-%m-%d 10:00"),
            doctor_note="实验室时序观察方案，按计划完成餐后随访记录。",
            signed_by_doctor=u_dr_zhou.display_name,
            signed_by_slp="",
            is_active=True,
        ),
    ])

    # 7. Swallow Sessions (all explicitly marked as simulated demonstration data)
    def add_session(
        *,
        code: str,
        patient_key: str,
        meal_slot: str,
        meal_label: str,
        started_at: datetime,
        source_mode: str = "usb_realtime",
        sync_status: str = "synced",
        is_offline_capture: bool = False,
        abnormal_shutdown: bool = False,
        ws_id: str = "PC-WS-REHAB-01",
        total_swallows: int = 12,
        avg_duration_s: float = 0.94,
        max_duration_s: float = 1.25,
        avg_interval_s: float = 6.2,
        abnormal_event_count: int = 0,
        smooth_rate_pct: float = 95.0,
        swallow_grade: str = "I",
        safety_score: int = 92,
        latency_ms: float = 340.0,
        total_duration_s: float = 1.48,
        symmetry_pct: float = 84.0,
        wet_voice_hfr: float = 0.16,
        silent_aspiration_flag: bool = False,
        status_label: str = "normal",
        max_consecutive_suspected: int = 0,
        summary_text: str = "",
        events: Optional[list] = None,
        timeline: Optional[list] = None,
        recompute_version: int = 1,
    ) -> SwallowSession:
        report_payload = {
            "status": status_label,
            "max_duration_s": max_duration_s,
            "max_consecutive_suspected": max_consecutive_suspected,
            "summary": summary_text or f"由上位机 {ws_id} 完成信号分析并归档（{meal_label}）。",
            "events": events or [],
        }
        sess = SwallowSession(
            session_code=code,
            idempotency_key=f"{devices[patient_key].device_sn}:{code}:clinical",
            patient_id=patients[patient_key].id,
            device_sn=devices[patient_key].device_sn,
            meal_slot=meal_slot,
            meal_label=meal_label,
            source_mode=source_mode,
            data_origin="simulated",
            is_simulated=True,
            sync_status=sync_status,
            is_offline_capture=is_offline_capture,
            abnormal_shutdown=abnormal_shutdown,
            recompute_version=recompute_version,
            algorithm_plugin="ws_dsp_v1.2.0",
            workstation_id=ws_id,
            workstation_algo_version="ws_dsp_v1.2.0",
            started_at=started_at,
            server_received_at=started_at + timedelta(minutes=2),
            duration_min=18,
            total_swallows=total_swallows,
            avg_duration_s=avg_duration_s,
            avg_interval_s=avg_interval_s,
            abnormal_event_count=abnormal_event_count,
            smooth_rate_pct=smooth_rate_pct,
            swallow_grade=swallow_grade,
            safety_score=safety_score,
            latency_ms=latency_ms,
            total_duration_s=total_duration_s,
            symmetry_pct=symmetry_pct,
            wet_voice_hfr=wet_voice_hfr,
            silent_aspiration_flag=silent_aspiration_flag,
            timeline_events_json=json.dumps(timeline or [], ensure_ascii=False),
            report_summary_json=json.dumps(report_payload, ensure_ascii=False),
        )
        db.add(sess)
        return sess

    # #1001 张建国: 3 historical + today's 3 meals = 6 sessions
    for idx, (d_ago, smooth, score, grade, abn) in enumerate([(6, 86.0, 66, "II", 1), (4, 83.5, 58, "III", 2), (2, 81.0, 52, "III", 2)], 1):
        add_session(
            code=f"SC-1001-H{idx:02d}", patient_key="1001", meal_slot="lunch", meal_label=f"前第 {d_ago} 日午餐随访",
            started_at=now - timedelta(days=d_ago, hours=1), total_swallows=13, avg_duration_s=1.08, max_duration_s=1.82,
            abnormal_event_count=abn, smooth_rate_pct=smooth, swallow_grade=grade, safety_score=score,
            latency_ms=430.0, total_duration_s=1.95, symmetry_pct=71.0, wet_voice_hfr=0.38,
            status_label="attention" if abn >= 2 else "normal", max_consecutive_suspected=abn,
        )
    add_session(
        code="SC-1001-01", patient_key="1001", meal_slot="breakfast", meal_label="早餐 · 浓米汤与鸡蛋羹",
        started_at=now - timedelta(hours=5), total_swallows=15, avg_duration_s=0.95, max_duration_s=1.42,
        abnormal_event_count=0, smooth_rate_pct=93.3, swallow_grade="I", safety_score=89,
        latency_ms=352.0, total_duration_s=1.54, symmetry_pct=81.5, wet_voice_hfr=0.18, status_label="normal",
        timeline=[{"time": "08:12", "type": "meal_start", "title": "早餐开始（浓米汤小口慢咽）", "status": "ok"}],
    )
    add_session(
        code="SC-1001-02", patient_key="1001", meal_slot="snack", meal_label="上午加餐 · 温增稠水",
        started_at=now - timedelta(hours=3), total_swallows=8, avg_duration_s=0.98, max_duration_s=1.46,
        abnormal_event_count=0, smooth_rate_pct=91.0, swallow_grade="I", safety_score=86,
        latency_ms=362.0, total_duration_s=1.58, symmetry_pct=79.8, wet_voice_hfr=0.21, status_label="normal",
        timeline=[{"time": "10:15", "type": "meal_start", "title": "平稳饮用 200mL IDDSI 2 温水", "status": "ok"}],
    )
    s_1001_latest = add_session(
        code="SC-1001-03", patient_key="1001", meal_slot="lunch", meal_label="午餐 · 喝汤与软食",
        started_at=now - timedelta(hours=1, minutes=20), total_swallows=14, avg_duration_s=1.22, max_duration_s=2.94,
        abnormal_event_count=3, smooth_rate_pct=78.6, swallow_grade="IV", safety_score=34,
        latency_ms=590.0, total_duration_s=2.58, symmetry_pct=58.2, wet_voice_hfr=0.74,
        silent_aspiration_flag=True, status_label="attention", max_consecutive_suspected=2,
        summary_text="14 次吞咽中检出连续疑似吞咽延迟与吞咽后高频湿音（HFR 0.74），建议结合 VFSS/FEES 复核。",
        events=[
            {"event_seq": 1, "emd_ms": 590, "wet_voice_hfr": 0.74, "onset_sec": 1.85, "pvdf_peak_sec": 2.44, "wet_voice_sec": 3.30},
            {"event_seq": 2, "emd_ms": 485, "wet_voice_hfr": 0.42, "onset_sec": 1.85, "pvdf_peak_sec": 2.335},
            {"event_seq": 5, "emd_ms": 540, "wet_voice_hfr": 0.71, "onset_sec": 1.85, "pvdf_peak_sec": 2.39, "wet_voice_sec": 3.25},
        ],
        timeline=[
            {"time": "12:08", "type": "voice", "title": "已完成女儿晓芸餐前粤语嘱咐播放", "status": "ok"},
            {"time": "12:14", "type": "alert", "title": "午餐第 1 组湿音风险提醒（建议暂停喂食并复核）", "status": "warn"},
        ],
    )

    # #1002 林致远: SD card offline unsynced + abnormal shutdown + 53.6 kOhm detach
    add_session(
        code="SC-1002-00", patient_key="1002", meal_slot="breakfast", meal_label="昨日晚餐随访",
        started_at=now - timedelta(days=1, hours=2), total_swallows=16, avg_duration_s=1.10, max_duration_s=1.96,
        abnormal_event_count=1, smooth_rate_pct=84.0, swallow_grade="II", safety_score=71,
        latency_ms=410.0, total_duration_s=1.88, symmetry_pct=73.5, wet_voice_hfr=0.31,
        ws_id="PC-WS-REHAB-02", status_label="normal",
    )
    s_1002_latest = add_session(
        code="SC-1002-01", patient_key="1002", meal_slot="lunch", meal_label="午餐 · 南瓜浓羹（SD 卡离线导入）",
        started_at=now - timedelta(hours=2, minutes=10), source_mode="sd_offline_import",
        sync_status="unsynced", is_offline_capture=True, abnormal_shutdown=True, ws_id="PC-WS-REHAB-02",
        total_swallows=18, avg_duration_s=1.18, max_duration_s=2.35, abnormal_event_count=2, smooth_rate_pct=78.0,
        swallow_grade="III", safety_score=58, latency_ms=465.0, total_duration_s=2.12, symmetry_pct=68.0, wet_voice_hfr=0.41,
        status_label="attention", max_consecutive_suspected=1,
        summary_text="SD 卡离线导入会话，存在异常断电及 SEMG-2 电极阻抗 53.6 kΩ 脱落提醒，结果仅供参考。",
        events=[{"event_seq": 1, "emd_ms": 465, "wet_voice_hfr": 0.41, "onset_sec": 1.80, "pvdf_peak_sec": 2.265}],
    )

    # #1003 黄秀兰: declining trend across 4 sessions, latest SLP single-signed & NO active prescription
    for idx, (d_ago, smooth, score, abn) in enumerate([(6, 88.0, 74, 1), (4, 83.0, 62, 1), (2, 78.5, 51, 2)], 1):
        add_session(
            code=f"SC-1003-0{idx}", patient_key="1003", meal_slot="lunch", meal_label=f"随访第 {idx} 次评估",
            started_at=now - timedelta(days=d_ago), total_swallows=12, avg_duration_s=1.14, max_duration_s=2.05,
            abnormal_event_count=abn, smooth_rate_pct=smooth, swallow_grade="III", safety_score=score,
            latency_ms=470.0, total_duration_s=2.10, symmetry_pct=67.5, wet_voice_hfr=0.44,
            status_label="attention", max_consecutive_suspected=abn,
        )
    s_1003_latest = add_session(
        code="SC-1003-04", patient_key="1003", meal_slot="lunch", meal_label="今日午餐 · 糊状软食复评",
        started_at=now - timedelta(hours=1, minutes=45), total_swallows=11, avg_duration_s=1.24, max_duration_s=2.68,
        abnormal_event_count=3, smooth_rate_pct=72.0, swallow_grade="IV", safety_score=39,
        latency_ms=540.0, total_duration_s=2.42, symmetry_pct=61.0, wet_voice_hfr=0.72,
        silent_aspiration_flag=True, status_label="attention", max_consecutive_suspected=2,
        summary_text="近 7 日顺畅率由 88% 降至 72%，SLP 已完成单方切片复核，待医生双签并首次签发 IDDSI 处方。",
        events=[{"event_seq": 1, "emd_ms": 540, "wet_voice_hfr": 0.72, "onset_sec": 1.85, "pvdf_peak_sec": 2.39, "wet_voice_sec": 3.28}],
    )

    # #1004 吴国强: single suspected delay -> yellow alert
    s_1004_latest = add_session(
        code="SC-1004-01", patient_key="1004", meal_slot="lunch", meal_label="午餐 · 软面条",
        started_at=now - timedelta(hours=2, minutes=30), ws_id="PC-WS-REHAB-02",
        total_swallows=13, avg_duration_s=1.02, max_duration_s=1.89, abnormal_event_count=1, smooth_rate_pct=89.5,
        swallow_grade="II", safety_score=76, latency_ms=405.0, total_duration_s=1.84, symmetry_pct=77.4, wet_voice_hfr=0.29,
        status_label="normal", max_consecutive_suspected=1,
        summary_text="检出 1 次轻度咽期启动延迟（405 ms），未连续触发强推送红标，关注黄标随访。",
        events=[{"event_seq": 1, "emd_ms": 405, "wet_voice_hfr": 0.29, "onset_sec": 1.85, "pvdf_peak_sec": 2.255}],
    )

    # #1005 陈淑芳: 6 sessions across 14 days improving 82% -> 97%
    for idx, (d_ago, smooth, score) in enumerate([(13, 82.0, 79), (10, 86.0, 84), (7, 90.0, 88), (4, 93.0, 91), (2, 95.5, 94)], 1):
        add_session(
            code=f"SC-1005-0{idx}", patient_key="1005", meal_slot="lunch", meal_label=f"两周康复趋势第 {idx} 次",
            started_at=now - timedelta(days=d_ago), total_swallows=14, avg_duration_s=0.92, max_duration_s=1.36,
            abnormal_event_count=0, smooth_rate_pct=smooth, swallow_grade="I", safety_score=score,
            latency_ms=336.0, total_duration_s=1.46, symmetry_pct=85.2, wet_voice_hfr=0.15, status_label="normal",
        )
    s_1005_latest = add_session(
        code="SC-1005-06", patient_key="1005", meal_slot="lunch", meal_label="今日午餐 · 常规软食随访",
        started_at=now - timedelta(hours=1), total_swallows=15, avg_duration_s=0.89, max_duration_s=1.32,
        abnormal_event_count=0, smooth_rate_pct=97.0, swallow_grade="I", safety_score=96,
        latency_ms=318.0, total_duration_s=1.38, symmetry_pct=88.4, wet_voice_hfr=0.13, status_label="normal",
        summary_text="两周康复训练顺畅率由 82% 稳定提升至 97%，未见异常事件标记。",
    )

    # #1006 梁志明: dual-signed completed session
    s_1006_latest = add_session(
        code="SC-1006-01", patient_key="1006", meal_slot="lunch", meal_label="午餐 · 吞咽协调训练",
        started_at=now - timedelta(hours=3, minutes=15), ws_id="PC-WS-REHAB-02", recompute_version=2,
        total_swallows=12, avg_duration_s=0.96, max_duration_s=1.89, abnormal_event_count=0, smooth_rate_pct=91.7,
        swallow_grade="II", safety_score=84, latency_ms=368.0, total_duration_s=1.68, symmetry_pct=81.2, wet_voice_hfr=0.22,
        status_label="normal", max_consecutive_suspected=0,
        summary_text="本会话 3 条切片已完成言语治疗师与医师双签复核，已剔除 1 条说话伪影。",
        events=[{"event_seq": 1, "emd_ms": 368, "wet_voice_hfr": 0.22, "onset_sec": 1.85, "pvdf_peak_sec": 2.218}],
    )

    # #2001 & #2002 (Lab org)
    add_session(
        code="SC-2001-01", patient_key="2001", meal_slot="bedside_test", meal_label="基线吞咽 5mL 测试",
        started_at=now - timedelta(days=2), ws_id="PC-WS-LAB-01", total_swallows=10, avg_duration_s=0.99, max_duration_s=1.62,
        abnormal_event_count=0, smooth_rate_pct=90.0, swallow_grade="II", safety_score=85,
        latency_ms=372.0, total_duration_s=1.64, symmetry_pct=79.5, wet_voice_hfr=0.21, status_label="normal",
    )
    s_2001_latest = add_session(
        code="SC-2001-02", patient_key="2001", meal_slot="bedside_test", meal_label="实验组吞咽时序采集",
        started_at=now - timedelta(hours=4), ws_id="PC-WS-LAB-01", total_swallows=12, avg_duration_s=1.01, max_duration_s=1.74,
        abnormal_event_count=1, smooth_rate_pct=88.0, swallow_grade="II", safety_score=82,
        latency_ms=392.0, total_duration_s=1.74, symmetry_pct=78.4, wet_voice_hfr=0.26, status_label="normal",
        max_consecutive_suspected=1,
    )
    add_session(
        code="SC-2002-01", patient_key="2002", meal_slot="bedside_test", meal_label="对照组首次采样",
        started_at=now - timedelta(days=3), ws_id="PC-WS-LAB-01", total_swallows=10, avg_duration_s=0.87, max_duration_s=1.22,
        abnormal_event_count=0, smooth_rate_pct=98.0, swallow_grade="I", safety_score=97,
        latency_ms=305.0, total_duration_s=1.32, symmetry_pct=89.2, wet_voice_hfr=0.11, status_label="normal",
    )
    s_2002_latest = add_session(
        code="SC-2002-02", patient_key="2002", meal_slot="bedside_test", meal_label="对照组复测采样",
        started_at=now - timedelta(hours=2), ws_id="PC-WS-LAB-01", total_swallows=12, avg_duration_s=0.86, max_duration_s=1.20,
        abnormal_event_count=0, smooth_rate_pct=99.0, swallow_grade="I", safety_score=98,
        latency_ms=298.0, total_duration_s=1.30, symmetry_pct=90.5, wet_voice_hfr=0.10, status_label="normal",
    )
    db.flush()

    # 8. Recording Streams & Waveform Clips
    def add_stream_and_clips(sess: SwallowSession, patient_key: str, stream_code: str, clip_defs: list[tuple]) -> list[WaveformClip]:
        stream = RecordingStream(
            stream_code=stream_code,
            idempotency_key=f"{sess.device_sn}:{stream_code}:120000000",
            session_id=sess.id,
            patient_id=patients[patient_key].id,
            device_sn=sess.device_sn,
            hw_ts_start_raw_u32=120_000_000,
            hw_ts_start_us=120_000_000,
            hw_ts_end_us=980_000_000,
            host_utc_anchor=sess.started_at,
            server_received_at=sess.server_received_at,
            semg_uv_per_lsb=DEFAULT_SEMG_UV_PER_LSB,
            data_origin="simulated",
            is_simulated=True,
            sync_status=sess.sync_status,
            is_offline_capture=sess.is_offline_capture,
            abnormal_shutdown=sess.abnormal_shutdown,
            recompute_version=sess.recompute_version,
            status="segmented",
        )
        db.add(stream)
        db.flush()
        created_clips = []
        for idx, (ccode, tlabel, cat, pkpa, emd, hfr, cursor_s, summary, rstatus, by_slp, by_doc, seed_num) in enumerate(clip_defs, 1):
            c = WaveformClip(
                clip_code=ccode,
                session_id=sess.id,
                patient_id=patients[patient_key].id,
                stream_id=stream.id,
                clip_index=idx,
                trigger_time_label=tlabel,
                hw_ts_start_us=200_000_000 + idx * 110_000_000,
                hw_ts_end_us=205_000_000 + idx * 110_000_000,
                cursor_sec=cursor_s,
                window_sec=5.0,
                sample_rate_hz=50,
                emg_uv_per_lsb=DEFAULT_SEMG_UV_PER_LSB,
                is_simulated=True,
                data_origin="simulated",
                plugin_name="ws_dsp_v1.2.0",
                peak_pressure_kpa=pkpa,
                ai_category=cat,
                ai_summary=summary,
                review_status=rstatus,
                reviewed_by_slp=by_slp,
                reviewed_by_doctor=by_doc,
                reviewed_at=(now - timedelta(minutes=30)) if (by_slp or by_doc) else None,
                channels_json=_clean_4ch_channels(cat, pkpa, emd, hfr, seed_num),
            )
            db.add(c)
            created_clips.append(c)
        db.flush()
        return created_clips

    clips_1001 = add_stream_and_clips(s_1001_latest, "1001", "STR-1001-03", [
        ("CLIP-1001-01", "12:14:08", "wet_cough", 39.0, 590.0, 0.74, 3.30, "sEMG 启动至喉上抬延迟 590 ms，吞咽后 t=3.30s 声学包络检出高频湿音（HFR=0.74），规则提示疑似渗漏/误吸风险。", "pending", "", "", 101),
        ("CLIP-1001-02", "12:16:22", "delay", 34.5, 485.0, 0.42, 2.95, "咽期启动延迟 485 ms 伴轻度湿音关注（HFR=0.42），建议对比前后切片确认。", "pending", "", "", 102),
        ("CLIP-1001-03", "12:18:45", "normal", 31.0, 335.0, 0.14, 2.40, "四通道时序协调，咽期启动 335 ms，无明显湿音残留。", "pending", "", "", 103),
        ("CLIP-1001-04", "12:21:10", "artifact", 24.8, 0.0, 0.19, 2.15, "餐间交谈导致 sEMG 波动，前颈 Vib./PVDF 无明显喉上抬峰，规则疑为说话伪影。", "pending", "", "", 104),
        ("CLIP-1001-05", "12:24:30", "wet_cough", 37.8, 540.0, 0.71, 3.25, "再次检出咽期启动延迟（540 ms）及吞咽后湿音（HFR=0.71），建议临床重点复核。", "pending", "", "", 105),
    ])

    clips_1002 = add_stream_and_clips(s_1002_latest, "1002", "STR-1002-01", [
        ("CLIP-1002-01", "11:42:10", "delay", 33.4, 465.0, 0.41, 2.90, "SD 卡离线采集切片：咽期启动延迟 465 ms，伴轻度湿音关注（HFR=0.41）。", "confirmed_high_risk", u_slp_chen.display_name, "", 201),
        ("CLIP-1002-02", "11:45:03", "delay", 32.8, 438.0, 0.36, 2.80, "咽期启动 438 ms，SEMG-2 信号受高阻抗噪声干扰。", "pending", "", "", 202),
        ("CLIP-1002-03", "11:48:19", "normal", 30.2, 342.0, 0.17, 2.35, "喉上抬峰清晰，声学包络平稳。", "pending", "", "", 203),
        ("CLIP-1002-04", "11:51:05", "artifact", 23.6, 0.0, 0.18, 2.10, "高阻抗导联松动引起的基线漂移伪影。", "pending", "", "", 204),
    ])

    clips_1003 = add_stream_and_clips(s_1003_latest, "1003", "STR-1003-04", [
        ("CLIP-1003-01", "12:04:11", "wet_cough", 38.2, 540.0, 0.72, 3.28, "吞咽后 t=3.28s 高频湿音（HFR=0.72），言语治疗师已初筛确认，待医师双签。", "confirmed_high_risk", u_slp_chen.display_name, "", 301),
        ("CLIP-1003-02", "12:07:34", "wet_cough", 36.9, 515.0, 0.68, 3.20, "咽期启动延迟 515 ms 伴湿音（HFR=0.68），言语治疗师已标记。", "confirmed_high_risk", u_slp_chen.display_name, "", 302),
        ("CLIP-1003-03", "12:11:02", "delay", 34.0, 442.0, 0.34, 2.85, "轻度延迟 442 ms，言语治疗师已核对。", "delay", u_slp_chen.display_name, "", 303),
        ("CLIP-1003-04", "12:14:40", "normal", 31.2, 345.0, 0.16, 2.40, "正常协调吞咽。", "normal", u_slp_chen.display_name, "", 304),
    ])

    add_stream_and_clips(s_1004_latest, "1004", "STR-1004-01", [
        ("CLIP-1004-01", "12:08:20", "delay", 33.1, 405.0, 0.29, 2.75, "轻度咽期启动延迟 405 ms，无明显湿音。", "pending", "", "", 401),
        ("CLIP-1004-02", "12:12:05", "normal", 31.5, 340.0, 0.15, 2.38, "咽期协调正常。", "pending", "", "", 402),
        ("CLIP-1004-03", "12:15:30", "normal", 31.8, 332.0, 0.14, 2.32, "咽期协调正常。", "pending", "", "", 403),
    ])

    add_stream_and_clips(s_1005_latest, "1005", "STR-1005-06", [
        ("CLIP-1005-01", "12:10:00", "normal", 32.4, 318.0, 0.13, 2.30, "正常吞咽波群，节律稳定。", "normal", u_slp_chen.display_name, u_dr_li.display_name, 501),
        ("CLIP-1005-02", "12:13:18", "normal", 31.9, 322.0, 0.12, 2.28, "正常吞咽波群。", "normal", u_slp_chen.display_name, u_dr_li.display_name, 502),
        ("CLIP-1005-03", "12:16:45", "normal", 32.1, 315.0, 0.13, 2.25, "正常吞咽波群。", "normal", u_slp_chen.display_name, u_dr_li.display_name, 503),
    ])

    clips_1006 = add_stream_and_clips(s_1006_latest, "1006", "STR-1006-01", [
        ("CLIP-1006-01", "11:50:12", "normal", 32.8, 368.0, 0.22, 2.45, "术后协同吞咽波形清晰，双签复核正常。", "normal", u_slp_chen.display_name, u_dr_li.display_name, 601),
        ("CLIP-1006-02", "11:54:08", "delay", 33.6, 395.0, 0.24, 2.60, "轻度启动延长，手动校准 PTT 1.62 s，双签确认。", "delay", u_slp_chen.display_name, u_dr_li.display_name, 602),
        ("CLIP-1006-03", "11:58:21", "artifact", 24.4, 0.0, 0.18, 2.15, "咳痰清嗓动作伪影，已双签剔除。", "artifact_dismissed", u_slp_chen.display_name, u_dr_li.display_name, 603),
    ])

    add_stream_and_clips(s_2001_latest, "2001", "STR-2001-02", [
        ("CLIP-2001-01", "10:12:30", "delay", 33.0, 392.0, 0.26, 2.70, "实验室观察切片：咽期启动 392 ms。", "pending", "", "", 701),
        ("CLIP-2001-02", "10:16:45", "normal", 31.4, 338.0, 0.15, 2.34, "实验室观察切片：正常吞咽波形。", "pending", "", "", 702),
    ])

    add_stream_and_clips(s_2002_latest, "2002", "STR-2002-02", [
        ("CLIP-2002-01", "10:35:00", "normal", 32.0, 298.0, 0.10, 2.24, "基线对照切片：正常波形。", "normal", "", u_dr_zhou.display_name, 801),
    ])

    # 9. Real RawDataFiles on disk + AuditLogs
    raw_specs = [
        ("RAW-1001-03", s_1001_latest, patients["1001"], org_rehab, "NS-1001_lunch_20261204.csv"),
        ("RAW-1002-01", s_1002_latest, patients["1002"], org_rehab, "NS-1002_sd_offline_20261204.csv"),
        ("RAW-1003-04", s_1003_latest, patients["1003"], org_rehab, "NS-1003_lunch_20261204.csv"),
        ("RAW-1004-01", s_1004_latest, patients["1004"], org_rehab, "NS-1004_lunch_20261204.csv"),
        ("RAW-1005-06", s_1005_latest, patients["1005"], org_rehab, "NS-1005_lunch_20261204.csv"),
        ("RAW-1006-01", s_1006_latest, patients["1006"], org_rehab, "NS-1006_lunch_20261204.csv"),
        ("RAW-2001-02", s_2001_latest, patients["2001"], org_lab, "NS-2001_lab_trial_20261204.csv"),
        ("RAW-2002-02", s_2002_latest, patients["2002"], org_lab, "NS-2002_baseline_20261204.csv"),
    ]
    for fcode, sess, pat, org, fname in raw_specs:
        raw_bytes, sha256 = _write_raw_csv(raw_storage_dir, fcode, sess.device_sn, 120_000_000)
        rf = RawDataFile(
            file_code=fcode,
            idempotency_key=f"{sess.device_sn}:{fcode}",
            organization_id=org.id,
            session_id=sess.id,
            patient_id=pat.id,
            device_sn=sess.device_sn,
            workstation_id=sess.workstation_id,
            upload_source=sess.source_mode,
            file_name=fname,
            file_format="csv",
            file_size_bytes=len(raw_bytes),
            sha256_checksum=sha256,
            integrity_verified=True,
            storage_uri=f"local://raw_files/{fcode}.csv",
            hw_ts_start_us=120_000_000,
            hw_ts_end_us=980_000_000,
            is_simulated=True,
            data_origin="simulated",
            sync_status=sess.sync_status,
            abnormal_shutdown=sess.abnormal_shutdown,
            uploaded_at=sess.server_received_at,
        )
        db.add(rf)
        db.add(AuditLog(
            actor_type="workstation",
            actor_id=sess.workstation_id,
            actor_name=sess.workstation_id,
            organization_id=org.id,
            action="raw_file_upload",
            resource_type="raw_data_file",
            resource_code=fcode,
            status="success",
            detail_json=json.dumps({"sha256": sha256, "bytes": len(raw_bytes)}, ensure_ascii=False),
            created_at=sess.server_received_at - timedelta(seconds=20),
        ))
        db.add(AuditLog(
            actor_type="workstation",
            actor_id=sess.workstation_id,
            actor_name=sess.workstation_id,
            organization_id=org.id,
            action="result_ingest",
            resource_type="swallow_session",
            resource_code=sess.session_code,
            status="success",
            detail_json=json.dumps({"raw_file_code": fcode}, ensure_ascii=False),
            created_at=sess.server_received_at,
        ))

    # Realistic review audit logs on #1006 (so dual-signed session has audit history)
    for clip_obj, from_s, to_s, onset_s, offset_s, note in [
        (clips_1006[0], "pending", "normal", 1.85, 3.45, "术后喉上抬同步，双签确认正常"),
        (clips_1006[1], "pending", "delay", 1.82, 3.44, "手动校准边界，咽期轻度延迟"),
        (clips_1006[2], "pending", "artifact_dismissed", 1.90, 2.75, "确认为清嗓动作伪影，已剔除"),
    ]:
        db.add(AuditLog(
            actor_type="user",
            actor_id=str(u_dr_li.id),
            actor_name=u_dr_li.display_name,
            organization_id=org_rehab.id,
            action="waveform_review",
            resource_type="waveform_clip",
            resource_code=clip_obj.clip_code,
            status="success",
            detail_json=json.dumps({
                "session_id": s_1006_latest.id,
                "clip_id": clip_obj.id,
                "from_status": from_s,
                "to_status": to_s,
                "grade_code": "artifact" if to_s == "artifact_dismissed" else to_s,
                "onset_sec": onset_s,
                "offset_sec": offset_s,
                "recomputed_ptt_s": round(offset_s - onset_s, 3),
                "reviewer_note": note,
            }, ensure_ascii=False),
            created_at=now - timedelta(minutes=30),
        ))

    # 10. Alerts / MDT Tickets across stages (WAIT_SLP, WAIT_NURSE detach, WAIT_DOCTOR, CLOSED)
    db.add_all([
        Alert(
            alert_code="ALT-1001-01",
            patient_id=patients["1001"].id,
            device_sn="NS-1001",
            session_id=s_1001_latest.id,
            clip_id=clips_1001[0].id,
            alert_type="wet_voice_aspiration",
            severity="high",
            title_family="12:14 午餐喝汤检出轻微湿音 · 建议按引导轻咳并观察",
            title_doctor="IV 级连续疑似湿音待复核（#1001 · HFR 0.74）",
            detail_text="12:14 午餐期间检出咽期启动延迟（590 ms）伴吞咽后高频湿音，建议言语治疗师与医师复核 5s 波形切片。",
            status="PENDING",
            workflow_stage="WAIT_SLP",
            created_at=now - timedelta(hours=1, minutes=15),
        ),
        Alert(
            alert_code="ALT-1002-DETACH",
            patient_id=patients["1002"].id,
            device_sn="NS-1002",
            session_id=s_1002_latest.id,
            clip_id=clips_1002[3].id,
            alert_type="electrode_detach",
            severity="high",
            title_family="电极贴合欠佳提醒 · 请检查颈部导联贴片",
            title_doctor="SEMG-2 电极阻抗 53.6 kΩ（≥50 kΩ 脱落随访）",
            detail_text="SD 卡离线会话记录到 SEMG-2 阻抗达 53.6 kΩ，且存在异常断电标记，请延续护师联系患者核对皮肤清洁与佩戴松紧。",
            status="PENDING",
            workflow_stage="WAIT_NURSE",
            created_at=now - timedelta(hours=1, minutes=50),
        ),
        Alert(
            alert_code="ALT-1002-01",
            patient_id=patients["1002"].id,
            device_sn="NS-1002",
            session_id=s_1002_latest.id,
            clip_id=clips_1002[0].id,
            alert_type="wet_voice_aspiration",
            severity="medium",
            title_family="午餐吞咽节奏略慢 · 提醒小口慢咽",
            title_doctor="III 级吞咽延迟待医师复核（#1002 · 465 ms）",
            detail_text="SLP 已完成切片初筛，请医师结合放疗水肿情况复核评估单。",
            status="PENDING",
            workflow_stage="WAIT_DOCTOR",
            created_at=now - timedelta(hours=1, minutes=40),
        ),
        Alert(
            alert_code="ALT-1003-01",
            patient_id=patients["1003"].id,
            device_sn="NS-1003",
            session_id=s_1003_latest.id,
            clip_id=clips_1003[0].id,
            alert_type="wet_voice_aspiration",
            severity="high",
            title_family="午餐糊状食谱出现湿音提示 · 请暂缓喂食并坐直",
            title_doctor="IV 级顺畅率下降待双签与首次处方签发（#1003 · HFR 0.72）",
            detail_text="SLP 陈思涵已完成 4 条切片初筛，当前尚无有效 IDDSI 处方，请医师完成双签并签发首版康复处方。",
            status="PENDING",
            workflow_stage="WAIT_DOCTOR",
            created_at=now - timedelta(hours=1, minutes=10),
        ),
        Alert(
            alert_code="ALT-1005-01",
            patient_id=patients["1005"].id,
            device_sn="NS-1005",
            session_id=s_1005_latest.id,
            alert_type="wet_voice_aspiration",
            severity="low",
            title_family="历史随访提醒已完成",
            title_doctor="历史单次关注记录已随访结单（#1005）",
            detail_text="护师已完成电话随访并确认进食平稳。",
            status="RESOLVED",
            workflow_stage="CLOSED",
            claimed_by_user_id=u_rn_lin.id,
            claimed_by_name=u_rn_lin.display_name,
            resolved_at=now - timedelta(days=3),
            resolution_note="电话回访进食平稳，无呛咳发热，同意结单。",
            created_at=now - timedelta(days=3, hours=2),
        ),
    ])

    # 11. Clinical Scales (WST, V-VST, FOIS, EAT-10, COMFORT_7PT)
    db.add_all([
        ClinicalScale(
            patient_id=patients["1001"].id, scale_type="WST", score_value=4.0,
            grade_label="4 级（异常 · 08.6s 分次咽下伴轻咳）", recorded_by_role="slp",
            payload_json=json.dumps({"elapsed_sec": 8.6, "swallow_count": 2, "choking_level": "mild"}, ensure_ascii=False),
            created_at=now - timedelta(days=7),
        ),
        ClinicalScale(
            patient_id=patients["1001"].id, scale_type="V_VST", score_value=2.0,
            grade_label="推荐 IDDSI 2 微稠 · 单口 ≤5mL", recorded_by_role="slp",
            created_at=now - timedelta(days=7),
        ),
        ClinicalScale(
            patient_id=patients["1001"].id, scale_type="FOIS", score_value=5.0,
            grade_label="FOIS 5 级（多质地经口进食，需特殊制备增稠）", recorded_by_role="doctor",
            created_at=now - timedelta(days=7),
        ),
        ClinicalScale(
            patient_id=patients["1001"].id, scale_type="EAT_10", score_value=14.0,
            grade_label="EAT-10 总分 14/40（出院基线）", recorded_by_role="patient",
            created_at=now - timedelta(days=14),
        ),
        ClinicalScale(
            patient_id=patients["1001"].id, scale_type="EAT_10", score_value=8.0,
            grade_label="EAT-10 总分 8/40（较基线下降 6 分 ↓）", recorded_by_role="patient",
            created_at=now - timedelta(days=2),
        ),
        ClinicalScale(
            patient_id=patients["1001"].id, scale_type="COMFORT_7PT", score_value=6.2,
            grade_label="6.2/7.0 轻柔舒适（关联静压 25.0 kPa）", recorded_by_role="patient", pdt_kpa_at_record=25.0,
            created_at=now - timedelta(days=1),
        ),
        ClinicalScale(
            patient_id=patients["1003"].id, scale_type="WST", score_value=4.0,
            grade_label="4 级（异常 · 09.2s 伴轻度湿音）", recorded_by_role="slp",
            created_at=now - timedelta(days=3),
        ),
        ClinicalScale(
            patient_id=patients["1003"].id, scale_type="FOIS", score_value=4.0,
            grade_label="FOIS 4 级（单一糊状质地经口进食）", recorded_by_role="doctor",
            created_at=now - timedelta(days=3),
        ),
    ])

    # 12. 7-day Daily Checkins for #1001 & #1005 + CareMessages
    for days_ago in range(6, -1, -1):
        d_str = cn_date_key(now - timedelta(days=days_ago))
        db.add(DailyCheckin(
            patient_id=patients["1001"].id, checkin_date=d_str,
            breakfast_done=True, snack_done=True, lunch_done=True, dinner_done=(days_ago > 0),
            thickened_cups=5 if days_ago == 0 else 6, thickened_cups_goal=6,
            sit_upright_30m=True, oral_hygiene_done=True, ctar_sets_completed=3 if days_ago != 2 else 2,
        ))
        db.add(DailyCheckin(
            patient_id=patients["1005"].id, checkin_date=d_str,
            breakfast_done=True, snack_done=True, lunch_done=True, dinner_done=(days_ago > 0),
            thickened_cups=6, thickened_cups_goal=6, sit_upright_30m=True, oral_hygiene_done=True, ctar_sets_completed=3,
        ))

    db.add_all([
        CareMessage(
            patient_id=patients["1001"].id, channel="family_voice", sender_role="family", sender_name="女儿晓芸",
            content_text="爸爸中午喝汤记得先按说明拌匀，一小口慢慢吞咽，不急啊！", audio_duration_sec=8,
            played_at=now - timedelta(hours=1, minutes=30), created_at=now - timedelta(hours=1, minutes=45),
        ),
        CareMessage(
            patient_id=patients["1001"].id, channel="nurse_chat", sender_role="nurse", sender_name=u_rn_lin.display_name,
            content_text="张伯伯家属您好，今日已核对上午配餐稠度达标，餐后注意靠坐 30 分钟与口腔清洁。",
            created_at=now - timedelta(hours=2),
        ),
    ])

    db.commit()
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="Initialize realistic SwallowCare clinical dataset.")
    parser.add_argument("--reset", action="store_true", help="Drop existing tables and re-seed realistic clinical data.")
    parser.add_argument(
        "--allow-staging-demo",
        action="store_true",
        help="Explicitly allow seeding a cloud staging/demo DB when double-confirmed by environment variables.",
    )
    args = parser.parse_args()

    assert_clinical_seed_allowed(allow_staging_demo=args.allow_staging_demo)
    resolved_admin_pw, resolved_staff_pw = _resolve_seed_passwords(
        allow_staging_demo=args.allow_staging_demo,
        admin_password=os.getenv("SEED_ADMIN_PASSWORD"),
        staff_password=os.getenv("SEED_STAFF_PASSWORD"),
    )

    if args.allow_staging_demo:
        _assert_staging_db_empty_readonly(engine)

    if args.reset:
        assert_local_sqlite_seed_allowed("演示库重置")
        if args.allow_staging_demo:
            raise RuntimeError(
                "云端演示模式禁止执行 --reset 清空数据库，仅允许向专用空库写入"
            )
        Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    from .phase2_migration import (
        ensure_clinical_scale_proxy_columns,
        ensure_patient_birth_year_nullable,
        ensure_patient_birth_year_updated_at,
        ensure_user_credential_columns,
    )

    ensure_user_credential_columns(engine)
    ensure_clinical_scale_proxy_columns(engine)
    ensure_patient_birth_year_nullable(engine)
    ensure_patient_birth_year_updated_at(engine)

    with SessionLocal() as db:
        inserted = seed_realistic_clinical_data(
            db,
            allow_staging_demo=args.allow_staging_demo,
            admin_password=resolved_admin_pw,
            staff_password=resolved_staff_pw,
        )
    print("Initialized realistic clinical dataset." if inserted else "Clinical dataset already present; skipped.")


if __name__ == "__main__":
    main()
