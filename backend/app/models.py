"""SQLAlchemy ORM models for the V1.0 Multimodal Swallowing Monitoring Cloud Platform.

V1.0 Architecture Boundary:
- Terminal (2x SEMG + Sound + Vib., USB/SD) -> PC Workstation (All Signal Analysis & Data Gateway)
  -> Cloud Server (Org/Users/Devices/Raw Storage/Pre-computed Results/Index/Download/Audit; ZERO Cloud DSP)
  -> WeChat Mini-Program & Web Admin (Read & Display).
"""

from __future__ import annotations

import json
from datetime import datetime
from typing import Optional

from sqlalchemy import JSON, BigInteger, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint, and_, func, or_
from sqlalchemy.dialects.mysql import LONGTEXT
from sqlalchemy.orm import Mapped, Session, mapped_column
from sqlalchemy.types import TypeDecorator

from .database import Base
from .msfs.catalog import NOMINAL_HZ
from .timeutil import utc_now


class Organization(Base):
    __tablename__ = "organizations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_code: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    org_name: Mapped[str] = mapped_column(String(128))
    org_type: Mapped[str] = mapped_column(String(32), default="research_lab")
    contact_name: Mapped[str] = mapped_column(String(64), default="")
    status: Mapped[str] = mapped_column(String(24), default="active")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    openid: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    username: Mapped[Optional[str]] = mapped_column(String(64), unique=True, nullable=True, index=True)
    password_hash: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    organization_id: Mapped[Optional[int]] = mapped_column(ForeignKey("organizations.id"), nullable=True, index=True)
    role: Mapped[str] = mapped_column(String(24), default="family")
    display_name: Mapped[str] = mapped_column(String(64))
    phone_masked: Mapped[str] = mapped_column(String(32), default="")
    hospital_name: Mapped[str] = mapped_column(String(128), default="")
    mdt_group: Mapped[str] = mapped_column(String(64), default="")
    badge_no: Mapped[str] = mapped_column(String(64), default="")
    badge_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    consent_signed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    privacy_hide_elder_waveform: Mapped[bool] = mapped_column(Boolean, default=True)
    privacy_hospital_desensitize: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class Patient(Base):
    __tablename__ = "patients"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_uuid: Mapped[str] = mapped_column(String(36), unique=True, index=True)
    patient_code: Mapped[str] = mapped_column(String(24), unique=True, index=True)
    organization_id: Mapped[Optional[int]] = mapped_column(ForeignKey("organizations.id"), nullable=True, index=True)
    full_name: Mapped[str] = mapped_column(String(64))
    call_name: Mapped[str] = mapped_column(String(32))
    gender: Mapped[str] = mapped_column(String(8), default="男")
    birth_year: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    birth_year_updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    diagnosis: Mapped[str] = mapped_column(String(128))
    preferred_dialect: Mapped[str] = mapped_column(String(16), default="cantonese")
    hospital_name: Mapped[str] = mapped_column(String(128), default="华南康复随访中心")
    mdt_group: Mapped[str] = mapped_column(String(64), default="李哲康诊疗组")
    current_fois: Mapped[int] = mapped_column(Integer, default=5)
    current_grade: Mapped[str] = mapped_column(String(8), default="II")
    next_followup_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class Device(Base):
    __tablename__ = "devices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_sn: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    organization_id: Mapped[Optional[int]] = mapped_column(ForeignKey("organizations.id"), nullable=True, index=True)
    patient_id: Mapped[Optional[int]] = mapped_column(ForeignKey("patients.id"), nullable=True)
    hospital_name: Mapped[str] = mapped_column(String(128), default="华南康复随访中心")
    connection_mode: Mapped[str] = mapped_column(String(32), default="usb_sd_gateway")
    sensor_channels_label: Mapped[str] = mapped_column(String(128), default="2×SEMG + Sound + Vib.(机械振动)")
    last_workstation_id: Mapped[str] = mapped_column(String(64), default="PC-WS-LAB-01")
    sim_iccid: Mapped[str] = mapped_column(String(32), default="")
    firmware_version: Mapped[str] = mapped_column(String(24), default="v1.0.0-mcu")
    lifecycle_status: Mapped[str] = mapped_column(String(24), default="bound")
    online_status: Mapped[str] = mapped_column(String(24), default="online")
    battery_pct: Mapped[int] = mapped_column(Integer, default=86)
    signal_rssi: Mapped[int] = mapped_column(Integer, default=-72)
    offline_cache_hours: Mapped[float] = mapped_column(Float, default=4.0)
    pending_sync_count: Mapped[int] = mapped_column(Integer, default=0)
    z_ref_kohm: Mapped[float] = mapped_column(Float, default=9.8)
    z_emg1_kohm: Mapped[float] = mapped_column(Float, default=11.2)
    z_emg2_kohm: Mapped[float] = mapped_column(Float, default=12.4)
    z_mic_kohm: Mapped[float] = mapped_column(Float, default=8.5)
    z_pdt_kohm: Mapped[float] = mapped_column(Float, default=10.1)
    pdt_pressure_kpa: Mapped[float] = mapped_column(Float, default=25.0)
    low_battery_silent_family: Mapped[bool] = mapped_column(Boolean, default=True)
    over_pressure_guard_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    last_heartbeat_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class CareBinding(Base):
    __tablename__ = "care_bindings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    device_sn: Mapped[str] = mapped_column(String(32), index=True)
    relation_role: Mapped[str] = mapped_column(String(24))
    relation_label: Mapped[str] = mapped_column(String(32))
    alert_priority: Mapped[int] = mapped_column(Integer, default=1)
    can_view_medical: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class PatientSelfInvite(Base):
    """One-time invite that lets a patient claim their own account."""

    __tablename__ = "patient_self_invites"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    invited_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    code_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    used_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    used_by_user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class SwallowSession(Base):
    __tablename__ = "swallow_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_code: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    idempotency_key: Mapped[Optional[str]] = mapped_column(String(128), unique=True, nullable=True, index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    device_sn: Mapped[str] = mapped_column(String(32))
    meal_slot: Mapped[str] = mapped_column(String(24))
    meal_label: Mapped[str] = mapped_column(String(64))
    source_mode: Mapped[str] = mapped_column(String(24), default="usb_realtime")
    data_origin: Mapped[str] = mapped_column(String(24), default="real_device")
    is_simulated: Mapped[bool] = mapped_column(Boolean, default=False)
    sync_status: Mapped[str] = mapped_column(String(24), default="synced")
    is_offline_capture: Mapped[bool] = mapped_column(Boolean, default=False)
    abnormal_shutdown: Mapped[bool] = mapped_column(Boolean, default=False)
    recompute_version: Mapped[int] = mapped_column(Integer, default=1)
    algorithm_plugin: Mapped[str] = mapped_column(String(64), default="workstation_v1")
    workstation_id: Mapped[str] = mapped_column(String(64), default="PC-WS-LAB-01")
    workstation_algo_version: Mapped[str] = mapped_column(String(64), default="ws_v1.0.0")
    raw_file_url: Mapped[str] = mapped_column(String(255), default="")
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)
    server_received_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)
    duration_min: Mapped[int] = mapped_column(Integer, default=20)
    total_swallows: Mapped[int] = mapped_column(Integer, default=14)
    avg_duration_s: Mapped[float] = mapped_column(Float, default=0.92)
    avg_interval_s: Mapped[float] = mapped_column(Float, default=6.34)
    abnormal_event_count: Mapped[int] = mapped_column(Integer, default=0)
    smooth_rate_pct: Mapped[Optional[float]] = mapped_column(Float)
    swallow_grade: Mapped[Optional[str]] = mapped_column(String(8))
    safety_score: Mapped[Optional[int]] = mapped_column(Integer)
    latency_ms: Mapped[Optional[float]] = mapped_column(Float)
    total_duration_s: Mapped[Optional[float]] = mapped_column(Float)
    pvdf_peak_v: Mapped[Optional[float]] = mapped_column(Float)
    emg1_rms_uv: Mapped[Optional[float]] = mapped_column(Float)
    symmetry_pct: Mapped[Optional[float]] = mapped_column(Float)
    wet_voice_hfr: Mapped[Optional[float]] = mapped_column(Float)
    silent_aspiration_flag: Mapped[bool] = mapped_column(Boolean, default=False)
    iddsi_food_tag: Mapped[Optional[str]] = mapped_column(String(64))
    timeline_events_json: Mapped[str] = mapped_column(Text, default="[]")
    report_summary_json: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)

    def workstation_report(self) -> dict:
        try:
            report = json.loads(self.report_summary_json or "{}")
        except json.JSONDecodeError:
            return {}
        return report if isinstance(report, dict) else {}


class RecordingStream(Base):
    __tablename__ = "recording_streams"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    stream_code: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    idempotency_key: Mapped[Optional[str]] = mapped_column(String(128), unique=True, nullable=True, index=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("swallow_sessions.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    device_sn: Mapped[str] = mapped_column(String(32), index=True)
    clock_source: Mapped[str] = mapped_column(String(32), default="stm32_hw_u32_us")
    hw_ts_start_raw_u32: Mapped[int] = mapped_column(BigInteger, default=0)
    hw_ts_start_us: Mapped[int] = mapped_column(BigInteger, default=0)
    hw_ts_end_us: Mapped[int] = mapped_column(BigInteger, default=0)
    u32_wrap_count: Mapped[int] = mapped_column(Integer, default=0)
    host_utc_anchor: Mapped[datetime] = mapped_column(DateTime, default=utc_now)
    server_received_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)
    semg_fs_hz: Mapped[int] = mapped_column(Integer, default=NOMINAL_HZ["EMG1"])
    semg_channels: Mapped[int] = mapped_column(Integer, default=2)
    semg_ch1_site: Mapped[str] = mapped_column(String(32), default="suprahyoid")
    semg_ch2_site: Mapped[str] = mapped_column(String(32), default="infrahyoid")
    semg_format: Mapped[str] = mapped_column(String(24), default="int32_adc")
    semg_uv_per_lsb: Mapped[float] = mapped_column(Float, default=0.02235)
    pvdf_fs_hz: Mapped[int] = mapped_column(Integer, default=NOMINAL_HZ["PVDF"])
    audio_fs_hz: Mapped[int] = mapped_column(Integer, default=NOMINAL_HZ["Audio"])
    segmentation_mode: Mapped[str] = mapped_column(String(24), default="host_marker")
    data_origin: Mapped[str] = mapped_column(String(24), default="real_device")
    is_simulated: Mapped[bool] = mapped_column(Boolean, default=False)
    sync_status: Mapped[str] = mapped_column(String(24), default="synced")
    is_offline_capture: Mapped[bool] = mapped_column(Boolean, default=False)
    abnormal_shutdown: Mapped[bool] = mapped_column(Boolean, default=False)
    recompute_version: Mapped[int] = mapped_column(Integer, default=1)
    raw_stream_url: Mapped[str] = mapped_column(String(255), default="")
    status: Mapped[str] = mapped_column(String(24), default="completed")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class WaveformClip(Base):
    __tablename__ = "waveform_clips"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    clip_code: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("swallow_sessions.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    stream_id: Mapped[Optional[int]] = mapped_column(ForeignKey("recording_streams.id"), nullable=True, index=True)
    marker_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, index=True)
    clip_index: Mapped[int] = mapped_column(Integer, default=1)
    trigger_time_label: Mapped[str] = mapped_column(String(32))
    clock_domain: Mapped[str] = mapped_column(String(32), default="stm32_hw_u32_us")
    hw_ts_start_us: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    hw_ts_end_us: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    cursor_sec: Mapped[float] = mapped_column(Float, default=3.30)
    window_sec: Mapped[float] = mapped_column(Float, default=5.0)
    sample_rate_hz: Mapped[int] = mapped_column(Integer, default=50)
    raw_emg_format: Mapped[str] = mapped_column(String(24), default="int32_adc")
    emg_uv_per_lsb: Mapped[float] = mapped_column(Float, default=0.02235)
    is_simulated: Mapped[bool] = mapped_column(Boolean, default=False)
    data_origin: Mapped[str] = mapped_column(String(24), default="real_device")
    plugin_name: Mapped[str] = mapped_column(String(64), default="baseline_rule_v1")
    peak_pressure_kpa: Mapped[Optional[float]] = mapped_column(Float)
    ai_category: Mapped[str] = mapped_column(String(24), default="wet_cough")
    ai_summary: Mapped[str] = mapped_column(Text)
    review_status: Mapped[str] = mapped_column(String(32), default="pending")
    reviewed_by_slp: Mapped[str] = mapped_column(String(64), default="")
    reviewed_by_doctor: Mapped[str] = mapped_column(String(64), default="")
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    channels_json: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class StreamMarker(Base):
    __tablename__ = "stream_markers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    idempotency_key: Mapped[Optional[str]] = mapped_column(String(128), unique=True, nullable=True, index=True)
    stream_id: Mapped[int] = mapped_column(ForeignKey("recording_streams.id"), index=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("swallow_sessions.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    marker_seq: Mapped[int] = mapped_column(Integer, default=1)
    marker_source: Mapped[str] = mapped_column(String(24), default="host_manual_marker")
    raw_hw_ts_u32: Mapped[int] = mapped_column(BigInteger)
    marker_hw_ts_us: Mapped[int] = mapped_column(BigInteger, index=True)
    onset_hw_ts_us: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    rest_return_hw_ts_us: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    bolus_type: Mapped[str] = mapped_column(String(32), default="water_5ml")
    note: Mapped[str] = mapped_column(String(255), default="")
    clip_id: Mapped[Optional[int]] = mapped_column(ForeignKey("waveform_clips.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class Alert(Base):
    __tablename__ = "alerts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    alert_code: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    device_sn: Mapped[str] = mapped_column(String(32))
    session_id: Mapped[Optional[int]] = mapped_column(ForeignKey("swallow_sessions.id"), nullable=True)
    clip_id: Mapped[Optional[int]] = mapped_column(ForeignKey("waveform_clips.id"), nullable=True)
    alert_type: Mapped[str] = mapped_column(String(32))
    severity: Mapped[str] = mapped_column(String(16), default="high")
    title_family: Mapped[str] = mapped_column(String(128))
    title_doctor: Mapped[str] = mapped_column(String(128))
    detail_text: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(32), default="PENDING")
    workflow_stage: Mapped[str] = mapped_column(String(32), default="WAIT_SLP")
    claimed_by_user_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    claimed_by_name: Mapped[str] = mapped_column(String(64), default="")
    claimed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    resolution_note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class Prescription(Base):
    __tablename__ = "prescriptions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    version_id: Mapped[int] = mapped_column(Integer, default=1)
    iddsi_liquid_level: Mapped[int] = mapped_column(Integer, default=2)
    iddsi_food_level: Mapped[int] = mapped_column(Integer, default=5)
    bolus_limit_ml: Mapped[int] = mapped_column(Integer, default=5)
    ctar_sets_per_day: Mapped[int] = mapped_column(Integer, default=3)
    ctar_reps_per_set: Mapped[int] = mapped_column(Integer, default=5)
    ctar_hold_sec: Mapped[int] = mapped_column(Integer, default=5)
    voice_pack: Mapped[str] = mapped_column(String(16), default="cantonese")
    followup_date: Mapped[str] = mapped_column(String(32), default="")
    doctor_note: Mapped[str] = mapped_column(Text, default="")
    signed_by_doctor: Mapped[str] = mapped_column(String(64), default="", server_default="")
    signed_by_slp: Mapped[str] = mapped_column(String(64), default="", server_default="")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)

    @classmethod
    def signed_active_filter(cls):
        """Shared eligibility for the family view, assessment and clinician schedule."""
        return and_(
            cls.is_active.is_(True),
            or_(func.trim(cls.signed_by_doctor) != "", func.trim(cls.signed_by_slp) != ""),
            func.coalesce(cls.doctor_note, "") != "入组初始默认饮食与吞咽跟练方案，待首次门诊/床旁量表复核调整。",
        )

    @classmethod
    def active_for_patient(cls, db: Session, patient_id: int, *, locked: bool = False) -> Optional[Prescription]:
        query = db.query(cls).filter(
            cls.patient_id == patient_id, cls.signed_active_filter(),
        ).order_by(cls.version_id.desc(), cls.id.desc())
        return (query.populate_existing().with_for_update() if locked else query).first()


class ClinicalScale(Base):
    __tablename__ = "clinical_scales"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    scale_type: Mapped[str] = mapped_column(String(24), index=True)
    score_value: Mapped[float] = mapped_column(Float)
    grade_label: Mapped[str] = mapped_column(String(64))
    recorded_by_role: Mapped[str] = mapped_column(String(24))
    recorded_by_user_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    recorded_by_name: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    on_behalf: Mapped[bool] = mapped_column(Boolean, default=False)
    pdt_kpa_at_record: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    payload_json: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class DailyCheckin(Base):
    __tablename__ = "daily_checkins"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    checkin_date: Mapped[str] = mapped_column(String(16), index=True)
    breakfast_done: Mapped[bool] = mapped_column(Boolean, default=False)
    snack_done: Mapped[bool] = mapped_column(Boolean, default=False)
    lunch_done: Mapped[bool] = mapped_column(Boolean, default=False)
    dinner_done: Mapped[bool] = mapped_column(Boolean, default=False)
    thickened_cups: Mapped[int] = mapped_column(Integer, default=0)
    thickened_cups_goal: Mapped[int] = mapped_column(Integer, default=6)
    sit_upright_30m: Mapped[bool] = mapped_column(Boolean, default=False)
    oral_hygiene_done: Mapped[bool] = mapped_column(Boolean, default=False)
    ctar_sets_completed: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class MealObservation(Base):
    """Append-only meal entries. A completion flag alone never supplies an observation."""

    __tablename__ = "meal_observations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    checkin_id: Mapped[int] = mapped_column(ForeignKey("daily_checkins.id"), index=True)
    meal_slot: Mapped[str] = mapped_column(String(16))
    recorded_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    recorded_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)
    withdrawn: Mapped[bool] = mapped_column(Boolean, default=False)
    effort: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    throat_clearing: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    choking: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    family_assisted: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)


class MealObservationLink(Base):
    """Explicit family observations and optional patient-requested family follow-up."""

    __tablename__ = "meal_observation_links"

    entry_id: Mapped[int] = mapped_column(ForeignKey("meal_observations.id"), primary_key=True)
    source: Mapped[str] = mapped_column(String(24))
    alert_id: Mapped[Optional[int]] = mapped_column(ForeignKey("alerts.id"), index=True, nullable=True)


class CareMessage(Base):
    __tablename__ = "care_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    channel: Mapped[str] = mapped_column(String(24), index=True)
    sender_role: Mapped[str] = mapped_column(String(24))
    sender_name: Mapped[str] = mapped_column(String(64))
    content_text: Mapped[str] = mapped_column(Text)
    audio_duration_sec: Mapped[int] = mapped_column(Integer, default=0)
    image_tag: Mapped[str] = mapped_column(String(64), default="")
    media_url: Mapped[str] = mapped_column(String(255), default="")
    played_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class CareMessageLink(Base):
    """Only newly exchanged messages can be attributed to a ticket and an authenticated sender."""

    __tablename__ = "care_message_links"
    __table_args__ = (UniqueConstraint("sender_user_id", "client_message_id", name="uq_sender_message"),)

    message_id: Mapped[int] = mapped_column(ForeignKey("care_messages.id"), primary_key=True)
    alert_id: Mapped[int] = mapped_column(ForeignKey("alerts.id"), index=True)
    sender_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    client_message_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    is_reply: Mapped[bool] = mapped_column(Boolean, default=False)
    close_ticket: Mapped[bool] = mapped_column(Boolean, default=False)


class RawDataFile(Base):
    """V1.0 云端原始数据文件存储与完整性校验主表（由 PC 上位机网关上传，云端不做信号处理）。"""
    __tablename__ = "raw_data_files"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    file_code: Mapped[str] = mapped_column(String(36), unique=True, index=True)
    idempotency_key: Mapped[Optional[str]] = mapped_column(String(128), unique=True, nullable=True, index=True)
    organization_id: Mapped[Optional[int]] = mapped_column(ForeignKey("organizations.id"), nullable=True, index=True)
    session_id: Mapped[Optional[int]] = mapped_column(ForeignKey("swallow_sessions.id"), nullable=True, index=True)
    stream_id: Mapped[Optional[int]] = mapped_column(ForeignKey("recording_streams.id"), nullable=True, index=True)
    patient_id: Mapped[Optional[int]] = mapped_column(ForeignKey("patients.id"), nullable=True, index=True)
    device_sn: Mapped[str] = mapped_column(String(32), index=True)
    workstation_id: Mapped[str] = mapped_column(String(64), default="PC-WS-LAB-01")
    upload_source: Mapped[str] = mapped_column(String(32), default="usb_realtime")
    file_name: Mapped[str] = mapped_column(String(255))
    file_format: Mapped[str] = mapped_column(String(16), default="bin")
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    sha256_checksum: Mapped[str] = mapped_column(String(64), index=True)
    integrity_verified: Mapped[bool] = mapped_column(Boolean, default=True)
    storage_uri: Mapped[str] = mapped_column(String(255))
    channel_schema_json: Mapped[str] = mapped_column(Text, default='["SEMG-1","SEMG-2","Sound","Vib."]')
    sample_rates_json: Mapped[str] = mapped_column(Text, default='{"semg_hz":1000,"sound_hz":16000,"vib_hz":128}')
    hw_ts_start_us: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    hw_ts_end_us: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    is_simulated: Mapped[bool] = mapped_column(Boolean, default=False)
    data_origin: Mapped[str] = mapped_column(String(24), default="real_device")
    sync_status: Mapped[str] = mapped_column(String(24), default="synced")
    abnormal_shutdown: Mapped[bool] = mapped_column(Boolean, default=False)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class AuditLog(Base):
    """V1.0 云端数据服务审计日志（记录上位机上传、校验失败、原始数据下载、组织与设备管理操作）。"""
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    actor_type: Mapped[str] = mapped_column(String(24), index=True)
    actor_id: Mapped[str] = mapped_column(String(64))
    actor_name: Mapped[str] = mapped_column(String(64), default="")
    organization_id: Mapped[Optional[int]] = mapped_column(ForeignKey("organizations.id"), nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(48), index=True)
    resource_type: Mapped[str] = mapped_column(String(32))
    resource_code: Mapped[str] = mapped_column(String(64), default="")
    status: Mapped[str] = mapped_column(String(24), default="success")
    detail_json: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class _ExactJsonText(TypeDecorator):
    """MySQL native JSON may change the last decimal on read, breaking verified numeric replays."""

    impl = LONGTEXT
    cache_ok = True

    def process_bind_param(self, value, dialect):
        return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))

    def process_result_value(self, value, dialect):
        return json.loads(value) if value is not None else None


_MSFS_NUMERIC_JSON = JSON().with_variant(_ExactJsonText(), "mysql", "mariadb")


class MsfsCapture(Base):
    """One research task. A registered device grants no implicit link to its clinical patient."""
    __tablename__ = "msfs_captures"
    __table_args__ = (UniqueConstraint("organization_id", "capture_uid", name="uq_msfs_org_capture"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    organization_id: Mapped[int] = mapped_column(ForeignKey("organizations.id"))
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id"))
    workstation_id: Mapped[str] = mapped_column(String(64))
    capture_uid: Mapped[str] = mapped_column(String(36))
    subject_id: Mapped[str] = mapped_column(String(9), index=True)
    record_id: Mapped[str] = mapped_column(String(128), index=True)
    source_kind: Mapped[str] = mapped_column(String(16), index=True)
    feature_schema_version: Mapped[str] = mapped_column(String(48))
    manifest: Mapped[dict] = mapped_column(_MSFS_NUMERIC_JSON)
    manifest_sha256: Mapped[str] = mapped_column(String(64))
    expected_windows: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True, index=True)


class MsfsAnnotationSet(Base):
    """Append-only review snapshots. A label correction never mutates stored features."""
    __tablename__ = "msfs_annotation_sets"

    capture_id: Mapped[int] = mapped_column(ForeignKey("msfs_captures.id"), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, primary_key=True)
    annotations: Mapped[dict] = mapped_column(_MSFS_NUMERIC_JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class MsfsWindow(Base):
    """Natural key supports time-ordered streaming. One transactional batch starts with its digest."""
    __tablename__ = "msfs_windows"

    capture_id: Mapped[int] = mapped_column(ForeignKey("msfs_captures.id"), primary_key=True)
    channel: Mapped[str] = mapped_column(String(8), primary_key=True)
    window_kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    win_idx: Mapped[int] = mapped_column(Integer, primary_key=True)
    window_id: Mapped[Optional[str]] = mapped_column(String(64))
    start_ns: Mapped[int] = mapped_column(BigInteger)
    end_ns: Mapped[int] = mapped_column(BigInteger)
    first_index: Mapped[int] = mapped_column(BigInteger)
    first_sample_ns: Mapped[Optional[int]] = mapped_column(BigInteger)
    n_expected: Mapped[int] = mapped_column(Integer)
    n_valid: Mapped[int] = mapped_column(Integer)
    quality_flags: Mapped[list] = mapped_column(JSON)
    features: Mapped[dict] = mapped_column(_MSFS_NUMERIC_JSON)
    invalid_features: Mapped[list] = mapped_column(JSON)
    batch_sha256: Mapped[Optional[str]] = mapped_column(String(64))
