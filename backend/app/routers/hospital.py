"""Hospital MDT Clinician Workbench endpoints (Screens 09 / 10 / 11 / 12 / 29 / 30 / 31 / 32).
CRITICAL CLINICAL COMPLIANCE REDLINES:
- STRICT PII masking on all clinician views (张建国 -> 张*国; ZERO full-name leaks)
- Mandatory non-diagnostic VFSS/FEES disclaimer on assessments & waveform reviews
- RBAC + Clinician Badge Verification guard on every endpoint
- De-identified research export with patient_uuid only (0 PII)
"""

from __future__ import annotations

import csv
import io
import json
import re
from collections import Counter, defaultdict
from datetime import timedelta, timezone
from itertools import chain
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from sqlalchemy import case, func, update
from sqlalchemy.orm import Session, load_only

from ..algorithm_plugin import format_data_watermark
from ..care_messages import exchange_message, recent_window
from ..checkins import FAMILY_FOLLOWUP, blank_checkin, checkin_snapshot, recent_checkins, window_start
from ..clinical_queue import SUSPECTED_CATEGORIES, alert_levels, latest_sessions, suspected_counts
from ..config import (
    HFR_HIGH_RISK_THRESHOLD, HFR_WARN_THRESHOLD,
    IMPEDANCE_DETACH_BLOCK_KOHM, NON_DIAGNOSTIC_DISCLAIMER, PDT_FUSE_LIMIT_KPA,
)
from ..database import get_db
from ..followups import FOLLOWUP_TIMEZONE, followup_plans
from ..models import (
    Alert,
    AuditLog,
    CareMessage,
    CareMessageLink,
    ClinicalScale,
    Device,
    Patient,
    Prescription,
    StreamMarker,
    SwallowSession,
    User,
    WaveformClip,
)
from ..patient_profile import scale_submitter_meta
from ..schemas import (
    MdtTicketQuery,
    NurseTicketReplyRequest,
    PrescriptionIssueRequest,
    SessionFinalSignoffRequest,
    VvstFoisSubmitRequest,
    WaveformReviewRequest,
    WstSubmitRequest,
)
from ..security import (
    accessible_patient_ids,
    get_accessible_patient,
    mask_patient_name,
    mask_surname_badge,
    require_verified_clinician,
)
from ..timeutil import age_from_birth_year, cn_date_key, cn_datetime, utc_iso, utc_now
from ..translation import (
    IDDSI_FOOD_MAP,
    IDDSI_LIQUID_MAP,
    compute_thickener_recipe,
    score_kubota_wst,
    translate_prescription_for_elderly,
)

router = APIRouter(prefix="/api/v1/hospital", tags=["09-12/29-32 医院医治护 MDT 工作台"])

GRADE_PRIORITY = {"IV": 0, "III": 1, "II": 2, "I": 3}


def _require_professional_role(clinician: User) -> None:
    if clinician.role not in {"doctor", "slp"}:
        raise HTTPException(status_code=403, detail="专业精读和改判仅向医生与言语治疗师开放")


RULE_AI_CATEGORIES = {"delay", "wet_voice", "wet_cough", "artifact"}


def _session_pdf_archive(patient: Patient, sess: SwallowSession) -> dict:
    report = sess.workstation_report()
    patient_file_code, session_file_code = (
        re.sub(r"[^A-Za-z0-9-]+", "_", code).strip("_") or "unknown"
        for code in (patient.patient_code, sess.session_code)
    )
    filename = f"SwallowCare_{patient_file_code}_{session_file_code}_v{sess.recompute_version}.pdf"
    archive = report.get("pdf_archive")
    archived = (
        isinstance(archive, dict)
        and archive.get("status") == "archived"
        and archive.get("filename") == filename
    )
    return {
        "filename": filename,
        "status": "archived" if archived else "pending_workstation_pdf",
        "description": "正式 PDF 归档由 V1.0 PC 上位机生成并上传。",
    }


def _load_session_final_report(db: Session, sess: SwallowSession) -> Optional[dict]:
    rows = (
        db.query(AuditLog)
        .filter(
            AuditLog.action == "session_final_signoff",
            AuditLog.resource_type == "swallow_session",
            AuditLog.resource_code == sess.session_code,
        )
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .all()
    )
    for row in rows:
        try:
            detail = json.loads(row.detail_json or "{}")
        except json.JSONDecodeError:
            continue
        if detail.get("recompute_version") == sess.recompute_version:
            return {
                "audit_id": row.id,
                "session_id": sess.id,
                "recompute_version": sess.recompute_version,
                "signed_at": utc_iso(row.created_at),
                "signed_by": detail.get("signed_by") or row.actor_name,
                "signed_by_role": detail.get("signed_by_role") or "",
                "opinion": detail.get("opinion") or "",
                "resolutions": detail.get("resolutions") or [],
                "archive_status": detail.get("archive_status") or "pending_workstation_pdf",
                "filename": detail.get("filename") or "",
            }
    return None


def _impedance(device: Optional[Device]) -> dict:
    return {
        name: getattr(device, f"z_{name}_kohm") if device else None
        for name in ("ref", "emg1", "emg2", "mic", "pdt")
    }


REVIEWED_SUSPECTED = {"confirmed_high_risk", "delay", "wet_voice"}
REVIEWED_NON_SUSPECTED = {"artifact_dismissed", "artifact", "normal"}


def _needs_sync_attention(sess: SwallowSession) -> bool:
    return sess.sync_status != "synced" or sess.is_offline_capture or sess.abnormal_shutdown


def _review_badge(clips: list[WaveformClip]) -> str:
    if not clips:
        return "暂无波形切片"
    if any(clip.review_status == "pending" for clip in clips):
        return "AI 初筛待复核"
    if all(clip.reviewed_by_slp and clip.reviewed_by_doctor for clip in clips):
        return "MDT 已复核双签"
    if any(clip.reviewed_by_slp or clip.reviewed_by_doctor for clip in clips):
        return "单方已复核待双签"
    return "AI 初筛待复核"


def _daily_training(day_sessions: list[SwallowSession], counts: dict[int, int]) -> list[dict]:
    groups = {}
    for sess in day_sessions:
        watermark = format_data_watermark(sess.is_simulated, sess.data_origin)
        is_simulated = sess.is_simulated or sess.data_origin == "simulated"
        group = groups.setdefault((is_simulated, watermark), {
            "session_count": 0, "total_swallows": 0, "suspected_count": 0,
            "is_simulated": is_simulated, "watermark_label": watermark,
            "sync_attention_count": 0, "weighted_smooth": 0.0, "measured_swallows": 0,
        })
        group["session_count"] += 1
        group["total_swallows"] += sess.total_swallows
        group["suspected_count"] += counts[sess.id]
        group["sync_attention_count"] += _needs_sync_attention(sess)
        if sess.smooth_rate_pct is not None:
            group["weighted_smooth"] += sess.smooth_rate_pct * sess.total_swallows
            group["measured_swallows"] += sess.total_swallows
    for group in groups.values():
        smooth = group.pop("weighted_smooth")
        measured_swallows = group.pop("measured_swallows")
        group["smooth_rate_pct"] = round(smooth / measured_swallows, 1) if measured_swallows else None
    return list(groups.values())


def _csv_cell(value):
    if isinstance(value, str):
        stripped = value.lstrip()
        leading = value[:len(value) - len(stripped)]
        if stripped.startswith(("=", "+", "-", "@")) or "\t" in leading or "\r" in leading:
            return "'" + value
    return value


def _patient_masked_card(
    p: Patient, device: Optional[Device], latest_sess: Optional[SwallowSession],
    pending_alerts: int, suspected: Optional[int], level: str,
) -> dict:
    age = age_from_birth_year(p.birth_year)
    impedance = _impedance(device)
    max_impedance = max((v for v in impedance.values() if v is not None), default=None)
    return {
        "patient_id": p.id,
        "patient_code": p.patient_code,
        "masked_name": mask_patient_name(p.full_name),
        "surname_badge": mask_surname_badge(p.full_name),
        "gender": p.gender,
        "age": age,
        "diagnosis": p.diagnosis,
        "hospital_name": p.hospital_name,
        "mdt_group": p.mdt_group,
        "current_grade": p.current_grade,
        "current_fois": p.current_fois,
        "device_sn": device.device_sn if device else "",
        "workstation_id": device.last_workstation_id if device else "",
        "device_online": device.online_status if device else "offline",
        "pending_tickets": pending_alerts,
        "latest_session_id": latest_sess.id if latest_sess else None,
        "latest_smooth_pct": latest_sess.smooth_rate_pct if latest_sess else None,
        "latest_sync_status": latest_sess.sync_status if latest_sess else None,
        "latest_abnormal_shutdown": latest_sess.abnormal_shutdown if latest_sess else False,
        "latest_is_simulated": latest_sess.is_simulated if latest_sess else False,
        "latest_data_origin": latest_sess.data_origin if latest_sess else None,
        "latest_watermark_label": (
            format_data_watermark(latest_sess.is_simulated, latest_sess.data_origin) if latest_sess else ""
        ),
        "max_impedance_kohm": max_impedance,
        "electrode_detached": max_impedance is not None and max_impedance >= IMPEDANCE_DETACH_BLOCK_KOHM,
        "device_impedance_detail": impedance,
        "pending_sync_count": device.pending_sync_count if device else 0,
        "latest_is_offline_capture": latest_sess.is_offline_capture if latest_sess else False,
        "latest_total_swallows": latest_sess.total_swallows if latest_sess else None,
        "latest_suspected_count": suspected,
        "alert_level": level,
        "latest_algorithm_plugin": latest_sess.algorithm_plugin if latest_sess else None,
    }


@router.get("/triage")
def get_mdt_triage(
    daily_monitoring: bool = Query(default=False),
    risk_filter: Optional[str] = Query(default=None, description="ALL | IV | III | II | I"),
    keyword: Optional[str] = Query(default=None, description="按脱敏编号或病种检索"),
    include_followups: bool = False,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """09 医治护 MDT 随访患者分诊台（红/黄/绿分级排序 + PII 脱敏开启标）。"""
    allowed = accessible_patient_ids(db, clinician, require_medical=True)
    people = db.query(Patient)
    alerts = db.query(Alert).filter(
        Alert.alert_type != FAMILY_FOLLOWUP, Alert.status.in_(["PENDING", "CLAIMED"]),
    )
    online = db.query(Device).filter(Device.online_status == "online")
    if allowed is not None:
        people = people.filter(Patient.id.in_(allowed))
        alerts = alerts.filter(Alert.patient_id.in_(allowed))
        online = online.filter(Device.patient_id.in_(allowed))

    # The KPI scope is the clinician's full caseload, independent of list filters.
    pending = {}
    high_risk_pending = 0
    for patient_id, total, high in alerts.with_entities(
        Alert.patient_id, func.count(Alert.id), func.sum(case((Alert.severity == "high", 1), else_=0)),
    ).group_by(Alert.patient_id):
        pending[patient_id] = total
        high_risk_pending += int(high)
    total_pending = sum(pending.values())
    online_devices = online.count()

    if risk_filter and risk_filter != "ALL":
        people = people.filter(Patient.current_grade == risk_filter)
    patients = people.order_by(Patient.id).all()
    devices = {}
    scoped_devices = db.query(Device).options(load_only(
        Device.patient_id, Device.device_sn, Device.last_workstation_id, Device.online_status,
        Device.pending_sync_count, Device.z_ref_kohm, Device.z_emg1_kohm, Device.z_emg2_kohm,
        Device.z_mic_kohm, Device.z_pdt_kohm,
    )).filter(Device.patient_id.in_([p.id for p in patients]))
    for device in scoped_devices.order_by(Device.id):
        devices.setdefault(device.patient_id, device)
    if keyword:
        kw = keyword.strip().casefold()
        patients = [
            p for p in patients if any(kw in value.casefold() for value in (
                p.patient_code, mask_patient_name(p.full_name), p.diagnosis,
                devices[p.id].device_sn if p.id in devices else "",
            ))
        ]
    patient_ids = [p.id for p in patients]
    plans = followup_plans(db, patients) if include_followups else {}
    latest = latest_sessions(db, patient_ids)
    day_fields = {}
    today = []
    sessions_by_patient = defaultdict(list)
    if daily_monitoring:
        local_now = cn_datetime(utc_now())
        day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
        day_start = day_start.astimezone(timezone.utc).replace(tzinfo=None)
        today = db.query(SwallowSession).options(load_only(
            SwallowSession.patient_id, SwallowSession.is_simulated, SwallowSession.data_origin,
            SwallowSession.total_swallows, SwallowSession.abnormal_event_count, SwallowSession.smooth_rate_pct,
            SwallowSession.sync_status, SwallowSession.is_offline_capture, SwallowSession.abnormal_shutdown,
        )).filter(
            SwallowSession.patient_id.in_(patient_ids),
            SwallowSession.started_at >= day_start,
            SwallowSession.started_at < day_start + timedelta(days=1),
        ).order_by(SwallowSession.id).all()
        for sess in today:
            sessions_by_patient[sess.patient_id].append(sess)
        day_fields = {"monitoring_date": local_now.date().isoformat(), "monitoring_timezone": "Asia/Shanghai"}

    counts = suspected_counts(db, chain(latest.values(), today))
    levels = alert_levels(db, latest.values(), counts)
    cards = []
    for p in patients:
        session = latest.get(p.id)
        card = _patient_masked_card(
            p, devices.get(p.id), session, pending.get(p.id, 0),
            counts[session.id] if session else None, levels[session.id] if session else "normal",
        )
        if include_followups:
            card["followup"] = plans.get(p.id)
        if daily_monitoring:
            card["daily_training"] = _daily_training(sessions_by_patient[p.id], counts)
        cards.append(card)
    cards.sort(key=lambda c: (GRADE_PRIORITY.get(c["current_grade"], 9), -c["pending_tickets"]))

    return {
        "clinician": {
            "display_name": clinician.display_name,
            "role": clinician.role,
            "hospital_name": clinician.hospital_name,
            "mdt_group": clinician.mdt_group,
        },
        "pii_desensitization_enabled": True,
        "kpi": {
            "high_risk_pending": high_risk_pending,
            "online_4g_devices": online_devices,
            "pending_review_total": total_pending,
        },
        "patients": cards,
        **day_fields,
        **({"followup_timezone": FOLLOWUP_TIMEZONE} if include_followups else {}),
    }


@router.get("/patients/{patient_id}/assessment")
def get_patient_assessment(
    patient_id: int,
    session_id: Optional[int] = Query(default=None),
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """10 客观吞咽评估单与处方入口（结论前置 + 四维生物标志物子弹图 + 5s 波形切片数）。"""
    patient = get_accessible_patient(db, clinician, patient_id, "患者档案不存在", require_medical=True)

    sessions = db.query(SwallowSession).filter(SwallowSession.patient_id == patient.id)
    if session_id is not None:
        _require_professional_role(clinician)
        sessions = sessions.filter(SwallowSession.id == session_id)
    sess = sessions.order_by(SwallowSession.started_at.desc(), SwallowSession.id.desc()).first()
    if sess is None:
        raise HTTPException(status_code=404, detail="该患者暂无客观监测记录")

    clips = (
        db.query(WaveformClip)
        .filter(WaveformClip.session_id == sess.id)
        .order_by(WaveformClip.clip_index.asc())
        .all()
    )
    rx = Prescription.active_for_patient(db, patient.id)
    liq = IDDSI_LIQUID_MAP[rx.iddsi_liquid_level] if rx else None

    report = sess.workstation_report()
    device = db.query(Device).filter(Device.device_sn == sess.device_sn, Device.patient_id == patient.id).first()
    max_impedance = max((v for v in _impedance(device).values() if v is not None), default=None)
    quality = report.get("quality_gate")
    missing_marker = (
        report.get("missing_marker") is True
        or isinstance(quality, dict) and quality.get("missing_marker") is True
    )
    if sess.source_mode == "host_stream" and sess.total_swallows:
        marker_count = db.query(StreamMarker).filter(
            StreamMarker.session_id == sess.id, StreamMarker.bolus_type != "rest_baseline"
        ).count()
        missing_marker = missing_marker or marker_count < sess.total_swallows
    pdf_archive = _session_pdf_archive(patient, sess)
    raw_suspected_count = sess.abnormal_event_count or sum(c.ai_category in SUSPECTED_CATEGORIES for c in clips)
    removed = sum(c.ai_category in SUSPECTED_CATEGORIES and c.review_status in REVIEWED_NON_SUSPECTED for c in clips)
    added = sum(c.ai_category not in SUSPECTED_CATEGORIES and c.review_status in REVIEWED_SUSPECTED for c in clips)
    suspected_count = max(0, raw_suspected_count - removed + added)
    valid_count = max(0, sess.total_swallows - suspected_count)

    return {
        "session_id": sess.id,
        "session_code": sess.session_code,
        "patient_code": patient.patient_code,
        "masked_name": mask_patient_name(patient.full_name),
        "diagnosis": patient.diagnosis,
        "swallow_grade": sess.swallow_grade,
        "safety_score": sess.safety_score,
        "silent_aspiration_flag": sess.silent_aspiration_flag,
        "sync_status": sess.sync_status,
        "is_offline_capture": sess.is_offline_capture,
        "abnormal_shutdown": sess.abnormal_shutdown,
        "recompute_version": sess.recompute_version,
        "algorithm_plugin": sess.algorithm_plugin,
        "is_simulated": sess.is_simulated,
        "data_origin": sess.data_origin,
        "watermark_label": format_data_watermark(sess.is_simulated, sess.data_origin),
        "server_received_at": utc_iso(sess.server_received_at),
        "ai_review_badge": _review_badge(clips),
        "conclusion_headline": (
            f"疑似吞咽异常 {suspected_count} 次，建议结合 VFSS/FEES 复核。"
            if suspected_count
            else "当前无疑似事件标记，建议结合 VFSS/FEES 复核。"
        ),
        "biomarkers": [
            {"key": "latency_ms", "label": "咽期启动潜伏期", "value": sess.latency_ms, "unit": "ms", "normal_rule": "<380 ms（暂定参考，待核实）", "abnormal": None if sess.latency_ms is None else sess.latency_ms >= 380.0},
            {"key": "total_duration_s", "label": "吞咽总时程", "value": sess.total_duration_s, "unit": "s", "normal_rule": "<1.90 s（暂定参考，待核实）", "abnormal": None if sess.total_duration_s is None else sess.total_duration_s >= 1.90},
            {"key": "symmetry_pct", "label": "双侧 sEMG 对称度", "value": sess.symmetry_pct, "unit": "%", "normal_rule": ">75%（暂定参考，待核实）", "abnormal": None if sess.symmetry_pct is None else sess.symmetry_pct <= 75.0},
            {
                "key": "wet_voice_hfr",
                "label": "吞咽后声门湿音比",
                "value": sess.wet_voice_hfr,
                "unit": "HFR",
                "normal_rule": f"<{HFR_WARN_THRESHOLD:.2f} （≥{HFR_HIGH_RISK_THRESHOLD:.2f} 项目高危标记，暂定待核实）",
                "abnormal": None if sess.wet_voice_hfr is None else sess.wet_voice_hfr >= HFR_WARN_THRESHOLD,
            },
        ],
        "total_swallows": sess.total_swallows,
        "valid_count": valid_count,
        "raw_suspected_count": raw_suspected_count,
        "suspected_count": suspected_count,
        "smooth_rate_pct": sess.smooth_rate_pct,
        "exploratory_score_meta": {
            "validated": False, "suggested_weights": [40, 25, 20, 15],
            "suggested_cutoffs": [85, 70, 60],
            "description": "探索性评分，未验证。权重及分段为建议值，待临床确认。",
        },
        "pas_digest_reference": "PAS / DIGEST 是 VFSS/FEES 临床量表，不直接等于传感器输出。",
        "quality_gate": {
            "max_impedance_kohm": max_impedance,
            "electrode_detached": max_impedance is not None and max_impedance >= IMPEDANCE_DETACH_BLOCK_KOHM,
            "abnormal_shutdown": sess.abnormal_shutdown,
            "is_offline_capture": sess.is_offline_capture,
            "unsynced": sess.sync_status != "synced",
            "missing_marker": missing_marker,
        },
        "pdf_archive": pdf_archive,
        "final_report": _load_session_final_report(db, sess),
        "waveform_clip_count": len(clips),
        "has_active_prescription": rx is not None,
        "recommended_prescription_preview": {
            "iddsi_liquid": liq["clinical_code"],
            "bolus_limit_ml": rx.bolus_limit_ml,
            "ctar_summary": f"每日 {rx.ctar_sets_per_day} 组 × {rx.ctar_reps_per_set} 次（保持 {rx.ctar_hold_sec}s）",
        } if rx else None,
        "non_diagnostic_disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
    }


@router.get("/sessions/{session_id}/waveforms")
def get_session_waveforms(
    session_id: int,
    professional: bool = Query(default=False),
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """11 浅底四通道 5s 生理示波精读（降采样 50Hz / 250点，直接适配微信 Canvas 2D 高帧率绘制）。"""
    if professional:
        _require_professional_role(clinician)
    sess = db.query(SwallowSession).filter(SwallowSession.id == session_id).first()
    if sess is None:
        raise HTTPException(status_code=404, detail="监测会话不存在")
    patient = get_accessible_patient(db, clinician, sess.patient_id, "监测会话不存在", require_medical=True)
    clips = (
        db.query(WaveformClip)
        .filter(WaveformClip.session_id == sess.id)
        .order_by(WaveformClip.clip_index.asc())
        .all()
    )
    events = sess.workstation_report().get("events", []) if professional else []
    event_metrics = {
        event["event_seq"]: {
            key: event[key]
            for key in ("emd_ms", "wet_voice_hfr", "onset_sec", "pvdf_peak_sec", "wet_voice_sec", "peak_vib_v")
            if type(event.get(key)) in {int, float}
        }
        for event in events
        if isinstance(event, dict) and type(event.get("event_seq")) is int
    } if isinstance(events, list) else {}
    return {
        "session_id": sess.id,
        "session_code": sess.session_code,
        "masked_name": mask_patient_name(patient.full_name) if patient else "***",
        "patient_code": patient.patient_code if patient else "",
        "paper_speed_label": "25mm/s",
        "pdt_limit_kpa": PDT_FUSE_LIMIT_KPA,
        "clock_domain": "stm32_hw_u32_us",
        "sync_status": sess.sync_status,
        "is_offline_capture": sess.is_offline_capture,
        "abnormal_shutdown": sess.abnormal_shutdown,
        "recompute_version": sess.recompute_version,
        "algorithm_plugin": sess.algorithm_plugin,
        "is_simulated": sess.is_simulated,
        "data_origin": sess.data_origin,
        "watermark_label": format_data_watermark(sess.is_simulated, sess.data_origin),
        **({
            "workstation_algo_version": sess.workstation_algo_version,
            "upload_source": sess.source_mode,
        } if professional else {}),
        "channel_specs": [
            {"key": "emg1_uv", "label": "SEMG-1 舌骨上肌群 sEMG", "calibration": "50μV (1kHz int32 ADC)", "color": "#0F766E"},
            {"key": "emg2_uv", "label": "SEMG-2 舌骨下肌群 sEMG", "calibration": "50μV (1kHz int32 ADC)", "color": "#0284C7"},
            {"key": "pressure_kpa", "label": "Vib. 颈部机械振动 / PVDF", "calibration": "20kPa / V (STM32同域)", "color": "#334155"},
            {"key": "audio_db", "label": "Sound 吞咽声学包络", "calibration": "10dB (STM32同域)", "color": "#DC2626"},
        ],
        "clips": [
            {
                "clip_id": c.id,
                "clip_code": c.clip_code,
                "clip_index": c.clip_index,
                "stream_id": c.stream_id,
                "marker_id": c.marker_id,
                "clock_domain": c.clock_domain,
                "hw_ts_start_us": c.hw_ts_start_us,
                "hw_ts_end_us": c.hw_ts_end_us,
                "raw_emg_format": c.raw_emg_format,
                "is_simulated": c.is_simulated,
                "data_origin": c.data_origin,
                "watermark_label": format_data_watermark(c.is_simulated, c.data_origin),
                "plugin_name": c.plugin_name,
                "trigger_time_label": c.trigger_time_label,
                "cursor_sec": c.cursor_sec,
                "window_sec": c.window_sec,
                "sample_rate_hz": c.sample_rate_hz,
                "peak_pressure_kpa": c.peak_pressure_kpa,
                "ai_category": c.ai_category,
                **({"event_metrics": event_metrics.get(c.clip_index, {})} if professional else {}),
                "ai_summary": c.ai_summary,
                "review_status": c.review_status,
                "reviewed_by_slp": c.reviewed_by_slp,
                "reviewed_by_doctor": c.reviewed_by_doctor,
                "channels": {
                    key: values for key, values in json.loads(c.channels_json).items()
                    if key != "_provenance"
                },
            }
            for c in clips
        ],
        "non_diagnostic_disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
    }


@router.post("/waveforms/{clip_id}/review")
def review_waveform_clip(
    clip_id: int,
    body: WaveformReviewRequest,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """11 SLP / 医师双签复核（确认误吸高危 / 剔除说话伪影），联动流转 32 MDT 工单状态机。"""
    if clinician.role not in {"doctor", "slp", "admin"}:
        raise HTTPException(status_code=403, detail="当前角色无权改判波形切片")
    if body.decision is None and body.grade_code is None:
        raise HTTPException(status_code=422, detail="请提供 decision 或 grade_code")
    if body.decision is not None and body.decision not in {"confirmed_high_risk", "artifact_dismissed"}:
        raise HTTPException(status_code=400, detail="decision 仅支持 confirmed_high_risk 或 artifact_dismissed")

    clip_ref = (
        db.query(WaveformClip.id, WaveformClip.session_id)
        .filter(WaveformClip.id == clip_id)
        .first()
    )
    if clip_ref is None:
        raise HTTPException(status_code=404, detail="波形切片不存在")
    session = (
        db.query(SwallowSession)
        .filter(SwallowSession.id == clip_ref.session_id)
        .with_for_update()
        .first()
    )
    if session is None:
        raise HTTPException(status_code=404, detail="监测会话不存在")
    clip = db.query(WaveformClip).filter(WaveformClip.id == clip_id).with_for_update().first()
    if clip is None:
        raise HTTPException(status_code=404, detail="波形切片不存在")
    get_accessible_patient(db, clinician, clip.patient_id, "波形切片不存在", require_medical=True)
    if _load_session_final_report(db, session) is not None:
        raise HTTPException(status_code=409, detail="该版本评估会话已签发定稿，不可再修改切片复核结论")

    onset, offset = body.onset_sec, body.offset_sec
    recomputed_ptt_s = None
    if onset is not None or offset is not None:
        if onset is None or offset is None or not 0 <= onset < offset <= clip.window_sec:
            raise HTTPException(status_code=422, detail="请同时提供 Onset 和 Offset，且 0 ≤ Onset < Offset ≤ 切片时长")
        recomputed_ptt_s = round(offset - onset, 3)
    elif body.recomputed_ptt_s is not None:
        raise HTTPException(status_code=422, detail="校准 PTT 必须同时提供 Onset 和 Offset")

    now = utc_now()
    from_status = clip.review_status
    decision = body.decision
    if decision is None and body.grade_code == "artifact":
        decision = "artifact_dismissed"
    clip.review_status = decision or body.grade_code
    if clinician.role == "slp":
        clip.reviewed_by_slp = clinician.display_name
    elif clinician.role == "doctor":
        clip.reviewed_by_doctor = clinician.display_name
    clip.reviewed_at = now

    # 同步关联的 MDT 工单状态机（32 屏）
    related_alert = db.query(Alert).filter(
        Alert.clip_id == clip.id,
        Alert.status.in_(("PENDING", "CLAIMED")),
        Alert.workflow_stage != "CLOSED",
    ).with_for_update().first()
    updated_ticket_status = None
    if related_alert and decision:
        if decision == "artifact_dismissed":
            related_alert.status = "ARTIFACT_DISMISSED"
            related_alert.workflow_stage = "CLOSED"
            related_alert.resolved_at = now
            related_alert.resolution_note = body.reviewer_note or "经 MDT 示波复核为说话/体动伪影，已关闭误报工单。"
        else:
            related_alert.workflow_stage = "WAIT_DOCTOR" if clinician.role == "slp" else "WAIT_NURSE"
            related_alert.resolution_note = body.reviewer_note or "示波确认高危误吸切片，建议签发或维持增稠随访处方。"
        updated_ticket_status = related_alert.status

    detail = {
        "session_id": clip.session_id, "clip_id": clip.id,
        "from_status": from_status, "to_status": clip.review_status,
        **body.model_dump(exclude={"decision"}),
        "recomputed_ptt_s": recomputed_ptt_s,
    }
    db.add(AuditLog(
        actor_type="user", actor_id=str(clinician.id), actor_name=clinician.display_name,
        organization_id=clinician.organization_id, action="waveform_review",
        resource_type="waveform_clip", resource_code=clip.clip_code,
        detail_json=json.dumps(detail, ensure_ascii=False), created_at=now,
    ))
    db.commit()
    return {
        "clip_id": clip.id,
        "review_status": clip.review_status,
        "reviewed_by": clinician.display_name,
        "updated_ticket_status": updated_ticket_status,
        "next_screen": "31" if decision == "confirmed_high_risk" else "32",
    }


@router.get("/sessions/{session_id}/review-audit")
def get_review_audit(
    session_id: int,
    professional: bool = Query(default=False),
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    if professional:
        _require_professional_role(clinician)
    audit_sess = db.get(SwallowSession, session_id)
    if audit_sess is None:
        raise HTTPException(status_code=404, detail="监测会话不存在")
    get_accessible_patient(db, clinician, audit_sess.patient_id, "监测会话不存在", require_medical=True)
    clip_codes = db.query(WaveformClip.clip_code).filter(WaveformClip.session_id == session_id)
    entries = db.query(AuditLog).filter(
        AuditLog.action == "waveform_review", AuditLog.resource_type == "waveform_clip",
        AuditLog.resource_code.in_(clip_codes.statement),
    ).order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
    return [
        {
            "id": row.id, "reviewer_id": row.actor_id, "reviewer_name": row.actor_name,
            "created_at": utc_iso(row.created_at), "clip_code": row.resource_code,
            **json.loads(row.detail_json),
        }
        for row in entries
    ]


@router.post("/sessions/{session_id}/final")
def submit_session_final_signoff(
    session_id: int,
    body: SessionFinalSignoffRequest,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """11 临床复核定稿签发：校验全部规则建议已处置并写入不可篡改审计账本。"""
    _require_professional_role(clinician)
    sess = db.query(SwallowSession).filter(SwallowSession.id == session_id).with_for_update().first()
    if sess is None:
        raise HTTPException(status_code=404, detail="监测会话不存在")
    patient = get_accessible_patient(db, clinician, sess.patient_id, "监测会话不存在", require_medical=True)

    if _load_session_final_report(db, sess) is not None:
        raise HTTPException(status_code=409, detail="该版本评估会话已签发定稿，不可重复签发")

    clips = (
        db.query(WaveformClip)
        .filter(WaveformClip.session_id == sess.id)
        .order_by(WaveformClip.clip_index.asc())
        .all()
    )
    clip_ids = {c.id for c in clips}
    required_rule_ids = {c.id for c in clips if c.ai_category in RULE_AI_CATEGORIES}

    resolution_map: dict[int, str] = {}
    for item in body.resolutions:
        if item.clip_id not in clip_ids:
            raise HTTPException(status_code=422, detail=f"切片 #{item.clip_id} 不属于当前评估会话")
        if item.clip_id in resolution_map:
            raise HTTPException(status_code=422, detail=f"切片 #{item.clip_id} 存在重复的规则处置项")
        resolution_map[item.clip_id] = item.decision

    if not required_rule_ids.issubset(resolution_map.keys()):
        raise HTTPException(status_code=422, detail="存在未处理的规则建议项，请全部接受或拒绝后再定稿")

    pdf_archive = _session_pdf_archive(patient, sess)
    resolutions_pairs = [[cid, decision] for cid, decision in resolution_map.items()]
    detail = {
        "session_id": sess.id,
        "patient_code": patient.patient_code,
        "recompute_version": sess.recompute_version,
        "signed_by": clinician.display_name,
        "signed_by_role": clinician.role,
        "opinion": body.opinion.strip(),
        "resolutions": resolutions_pairs,
        "archive_status": pdf_archive["status"],
        "filename": pdf_archive["filename"],
    }
    now = utc_now()
    audit_row = AuditLog(
        actor_type="user",
        actor_id=str(clinician.id),
        actor_name=clinician.display_name,
        organization_id=clinician.organization_id,
        action="session_final_signoff",
        resource_type="swallow_session",
        resource_code=sess.session_code,
        status="success",
        detail_json=json.dumps(detail, ensure_ascii=False),
        created_at=now,
    )
    db.add(audit_row)
    db.commit()
    db.refresh(audit_row)

    return {
        "audit_id": audit_row.id,
        "session_id": sess.id,
        "recompute_version": sess.recompute_version,
        "signed_at": utc_iso(audit_row.created_at),
        "signed_by": clinician.display_name,
        "signed_by_role": clinician.role,
        "opinion": detail["opinion"],
        "resolutions": resolutions_pairs,
        "archive_status": detail["archive_status"],
        "filename": detail["filename"],
    }


@router.post("/scales/wst")
def submit_wst_scale(
    body: WstSubmitRequest,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """12 床旁洼田 30mL 饮水试验秒表算级并写入 29 患者全景病历。"""
    patient = get_accessible_patient(db, clinician, body.patient_id, "患者不存在")

    grade, label = score_kubota_wst(body.elapsed_sec, body.swallow_count, body.choking_level)
    scale = ClinicalScale(
        patient_id=patient.id,
        scale_type="WST",
        score_value=float(grade),
        grade_label=label,
        recorded_by_role=clinician.role,
        payload_json=json.dumps(body.model_dump(), ensure_ascii=False),
    )
    db.add(scale)
    db.commit()
    return {
        "saved": True,
        "scale_id": scale.id,
        "wst_grade": grade,
        "grade_label": label,
        "is_abnormal": grade >= 3,
    }


@router.post("/scales/vvst-fois")
def submit_vvst_fois(
    body: VvstFoisSubmitRequest,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """30 V-VST 3x3 容积黏度矩阵与 FOIS 1–7 摄食分级录入，支持一键带入 31 生成处方。"""
    patient = get_accessible_patient(db, clinician, body.patient_id, "患者不存在")

    liq = IDDSI_LIQUID_MAP.get(body.recommended_iddsi_liquid, IDDSI_LIQUID_MAP[2])
    vvst_scale = ClinicalScale(
        patient_id=patient.id,
        scale_type="V_VST",
        score_value=float(body.recommended_iddsi_liquid),
        grade_label=f"安全推荐 {liq['clinical_code']} · 单口 ≤{body.recommended_bolus_ml}mL",
        recorded_by_role=clinician.role,
        payload_json=json.dumps(body.model_dump(), ensure_ascii=False),
    )
    fois_scale = ClinicalScale(
        patient_id=patient.id,
        scale_type="FOIS",
        score_value=float(body.fois_level),
        grade_label=f"FOIS {body.fois_level} 级（{'管饲依赖' if body.fois_level <= 3 else '经口进食'}）",
        recorded_by_role=clinician.role,
        payload_json=json.dumps({"fois_level": body.fois_level}),
    )
    patient.current_fois = body.fois_level
    db.add_all([vvst_scale, fois_scale])
    db.commit()

    return {
        "saved": True,
        "fois_level": body.fois_level,
        "prescription_draft": {
            "patient_id": patient.id,
            "iddsi_liquid_level": body.recommended_iddsi_liquid,
            "bolus_limit_ml": body.recommended_bolus_ml,
            "recommended_label": vvst_scale.grade_label,
        },
        "next_screen_optional": "31",
    }


@router.get("/patients/{patient_id}/profile")
def get_patient_clinical_profile(
    patient_id: int,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """29 患者全景临床档案与五大临床量表纵向轨迹（WST / V-VST / FOIS / EAT-10 / 7点舒适度）。"""
    patient = get_accessible_patient(db, clinician, patient_id, "患者不存在", require_medical=True)

    device = db.query(Device).filter(Device.patient_id == patient.id).first()
    scales = (
        db.query(ClinicalScale)
        .filter(ClinicalScale.patient_id == patient.id)
        .order_by(ClinicalScale.created_at.desc())
        .all()
    )
    prescriptions = (
        db.query(Prescription)
        .filter(Prescription.patient_id == patient.id)
        .order_by(Prescription.version_id.desc(), Prescription.id.desc())
        .all()
    )
    today = cn_date_key(utc_now())
    checkins = recent_checkins(db, patient.id, today)
    current = checkins[0] if checkins and checkins[0].checkin_date == today else blank_checkin(patient.id, today)
    session_rows = (
        db.query(SwallowSession)
        .filter(SwallowSession.patient_id == patient.id)
        .order_by(SwallowSession.started_at.desc(), SwallowSession.id.desc())
        .limit(14)
        .all()
    )

    counts = suspected_counts(db, session_rows)
    scales_grouped = {"WST": [], "V_VST": [], "FOIS": [], "EAT_10": [], "COMFORT_7PT": []}
    for s in scales:
        if s.scale_type in scales_grouped:
            on_behalf = bool(s.on_behalf)
            submitter = scale_submitter_meta(s.payload_json, on_behalf=on_behalf)
            scales_grouped[s.scale_type].append({
                "id": s.id,
                "score": s.score_value,
                "label": s.grade_label,
                "pdt_kpa": s.pdt_kpa_at_record,
                "recorded_by": s.recorded_by_role,
                "recorded_by_user_id": s.recorded_by_user_id,
                "recorded_by_name": s.recorded_by_name,
                "on_behalf": on_behalf,
                "relation_label": submitter["relation_label"],
                "proxy_role": submitter["proxy_role"],
                "date": cn_date_key(s.created_at),
            })

    # The patient's calendar compares recorded days with the current signed target.
    active_rx = Prescription.active_for_patient(db, patient.id)
    target = active_rx.ctar_sets_per_day if active_rx else None
    ctar_adherence_pct = (
        round(sum(c.ctar_sets_completed >= target for c in checkins) * 100 / len(checkins), 1)
        if checkins and target else 0.0
    )

    return {
        "patient": {
            "patient_id": patient.id,
            "patient_code": patient.patient_code,
            "masked_name": mask_patient_name(patient.full_name),
            "gender": patient.gender,
            "age": age_from_birth_year(patient.birth_year),
            "diagnosis": patient.diagnosis,
            "device_sn": device.device_sn if device else "",
            "current_grade": patient.current_grade,
            "current_fois": patient.current_fois,
        },
        "five_scales": scales_grouped,
        "today_checkin": checkin_snapshot(db, current),
        "home_adherence": {
            "checkin_timezone": "Asia/Shanghai", "start_date": window_start(today), "end_date": today,
            "days_tracked": len(checkins),
            "ctar_sets_target": target,
            "target_version": active_rx.version_id if active_rx else None,
            "ctar_adherence_pct": ctar_adherence_pct,
            "oral_hygiene_rate_pct": round((sum(1 for c in checkins if c.oral_hygiene_done) / len(checkins)) * 100, 1) if checkins else 0.0,
        },
        "prescription_history": [
            {
                "version_id": rx.version_id,
                "iddsi_liquid": IDDSI_LIQUID_MAP.get(rx.iddsi_liquid_level, IDDSI_LIQUID_MAP[2])["clinical_code"],
                "iddsi_food": IDDSI_FOOD_MAP.get(rx.iddsi_food_level, IDDSI_FOOD_MAP[5])["clinical"],
                "bolus_limit_ml": rx.bolus_limit_ml,
                "ctar": f"{rx.ctar_sets_per_day}组×{rx.ctar_reps_per_set}次({rx.ctar_hold_sec}s)",
                "signed_by": rx.signed_by_doctor or rx.signed_by_slp,
                "is_active": rx.is_active,
                "created_at": utc_iso(rx.created_at),
            }
            for rx in prescriptions
        ],
        "session_history": [
            {
                "session_id": s.id,
                "session_code": s.session_code,
                "meal_label": s.meal_label,
                "started_at": utc_iso(s.started_at),
                "swallow_grade": s.swallow_grade,
                "safety_score": s.safety_score,
                "smooth_rate_pct": s.smooth_rate_pct,
                "total_swallows": s.total_swallows,
                "suspected_count": counts[s.id],
                "latency_ms": s.latency_ms,
                "wet_voice_hfr": s.wet_voice_hfr,
                "is_simulated": s.is_simulated,
                "data_origin": s.data_origin,
                "watermark_label": format_data_watermark(s.is_simulated, s.data_origin),
            }
            for s in session_rows
        ],
    }


@router.post("/prescriptions")
def issue_prescription(
    body: PrescriptionIssueRequest,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """31 临床 IDDSI 饮食与 CTAR 康复处方签发器（闭环 1：实时同步至长辈 04/14 与家属 08/15/27）。"""
    patient = get_accessible_patient(db, clinician, body.patient_id, "患者不存在")

    db.execute(update(Patient).where(Patient.id == patient.id).values(id=Patient.id))
    existing = (
        db.query(Prescription)
        .filter(Prescription.patient_id == patient.id)
        .order_by(Prescription.version_id.desc())
        .with_for_update()
        .all()
    )
    next_version = (existing[0].version_id + 1) if existing else 1
    for old in existing:
        old.is_active = False

    rx = Prescription(
        patient_id=patient.id,
        version_id=next_version,
        iddsi_liquid_level=body.iddsi_liquid_level,
        iddsi_food_level=body.iddsi_food_level,
        bolus_limit_ml=body.bolus_limit_ml,
        ctar_sets_per_day=body.ctar_sets_per_day,
        ctar_reps_per_set=body.ctar_reps_per_set,
        ctar_hold_sec=body.ctar_hold_sec,
        voice_pack=body.voice_pack,
        followup_date=body.followup_date,
        doctor_note=body.doctor_note,
        signed_by_doctor=clinician.display_name if clinician.role != "slp" else "",
        signed_by_slp=clinician.display_name if clinician.role == "slp" else "",
        is_active=True,
    )
    db.add(rx)
    db.add(
        AuditLog(
            actor_type="user",
            actor_id=str(clinician.id),
            actor_name=clinician.display_name,
            organization_id=clinician.organization_id,
            action="prescription_issue",
            resource_type="prescription",
            resource_code=f"RX-{patient.patient_code}-v{next_version}",
            status="success",
            detail_json=json.dumps(
                {"patient_code": patient.patient_code, "version_id": next_version},
                ensure_ascii=False,
            ),
        )
    )
    db.commit()
    db.refresh(rx)

    elder_preview = translate_prescription_for_elderly(
        rx.iddsi_liquid_level,
        rx.iddsi_food_level,
        rx.bolus_limit_ml,
        rx.ctar_sets_per_day,
        rx.ctar_reps_per_set,
        rx.ctar_hold_sec,
    )
    family_calc_preview = compute_thickener_recipe(rx.iddsi_liquid_level, 200, "温水")

    return {
        "issued": True,
        "prescription_id": rx.id,
        "version_id": rx.version_id,
        "signed_by": rx.signed_by_doctor or rx.signed_by_slp,
        "multi_terminal_preview": {
            "elderly_04_headline": elder_preview["headline"],
            "elderly_04_formula": elder_preview["formula_steps"],
            "family_27_200ml_scoops": family_calc_preview["scoop_display"],
        },
        "synced_screens": ["04", "14", "08", "15", "27", "29"],
    }


@router.get("/mdt-tickets")
def list_mdt_tickets(
    stage: Optional[str] = Query(default=None, description="WAIT_SLP | WAIT_DOCTOR | WAIT_NURSE | CLOSED"),
    include_pagination: bool = False,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """32 MDT 多学科异常工单队列与延续护师回访待办。"""
    return _ticket_window(db, clinician, stage, MdtTicketQuery() if include_pagination else None)


@router.post("/mdt-tickets/query")
def query_mdt_tickets(
    body: MdtTicketQuery,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """只读分页查询。诊区患者编号放入请求体，避免写入 URL。每次翻页重新校验授权。"""
    return _ticket_window(db, clinician, body.stage, body)


def _ticket_window(db: Session, clinician: User, stage: Optional[str], paging: Optional[MdtTicketQuery]):
    q = db.query(Alert).filter(Alert.alert_type != FAMILY_FOLLOWUP)
    allowed = accessible_patient_ids(db, clinician, require_medical=True)
    if allowed is not None:
        q = q.filter(Alert.patient_id.in_(allowed))
    if paging and paging.patient_ids is not None:
        q = q.filter(Alert.patient_id.in_(set(paging.patient_ids)))

    # Keep new inserts from shifting the boundaries of a queue already being read.
    # Updates (including a task being closed) remain live, as do access checks.
    meta = {}
    if paging:
        if paging.snapshot_id is not None:
            q = q.filter(Alert.id <= paging.snapshot_id)
        snapshot = q.with_entities(func.max(Alert.id)).scalar() or 0
        q = q.filter(Alert.id <= snapshot)

    open_alerts = q.filter(
        Alert.workflow_stage != "CLOSED", Alert.status.in_(["PENDING", "CLAIMED"]),
    )
    pending_by_patient = dict(
        open_alerts.with_entities(Alert.patient_id, func.count(Alert.id)).group_by(Alert.patient_id).all()
    )
    pending_total = sum(pending_by_patient.values())
    # Totals cover the entire selected caseload, independently of stage and page.
    open_reviews = open_alerts.filter(Alert.alert_type == "wet_voice_aspiration").with_entities(
        Alert.patient_id, Alert.session_id, Alert.severity,
    ).all()
    if stage:
        # Older family resolutions retained their former WAIT_* stage.
        q = q.filter(case((Alert.status == "RESOLVED", "CLOSED"), else_=Alert.workflow_stage) == stage)
    ordered = q.order_by(Alert.created_at.desc(), Alert.id.desc())
    if paging:
        total = q.count()
        size = paging.page_size
        page = min(paging.page, max(1, (total + size - 1) // size))
        rows = ordered.offset((page - 1) * size).limit(size).all()
        meta = {"page": page, "page_size": size, "matching_total": total, "snapshot_id": snapshot}
    else:
        rows = ordered.limit(30).all()

    patient_ids = {row.patient_id for row in rows}
    patients = {
        p.id: p for p in db.query(Patient.id, Patient.patient_code, Patient.full_name)
        .filter(Patient.id.in_(patient_ids))
    }
    session_ids = {row.session_id for row in chain(rows, open_reviews) if row.session_id}
    sessions = {
        s.id: s for s in db.query(SwallowSession).options(load_only(
            SwallowSession.patient_id, SwallowSession.abnormal_event_count, SwallowSession.wet_voice_hfr,
            SwallowSession.silent_aspiration_flag, SwallowSession.report_summary_json,
            SwallowSession.is_simulated, SwallowSession.data_origin,
        )).filter(
            SwallowSession.id.in_(session_ids),
            SwallowSession.patient_id.in_(patient_ids | {r.patient_id for r in open_reviews}),
        )
    }
    clips = {
        c.id: c for c in db.query(WaveformClip.id, WaveformClip.patient_id,
                                  WaveformClip.is_simulated, WaveformClip.data_origin)
        .filter(WaveformClip.id.in_([a.clip_id for a in rows if a.clip_id]), WaveformClip.patient_id.in_(patient_ids))
    }
    levels = alert_levels(db, sessions.values(), suspected_counts(db, sessions.values()))

    def high_risk(alert) -> bool:
        session = sessions.get(alert.session_id)
        return alert.severity == "high" or bool(
            session and session.patient_id == alert.patient_id and levels[session.id] == "red"
        )

    high_by_patient = Counter(alert.patient_id for alert in open_reviews if high_risk(alert))
    pending_high_risk = sum(high_by_patient.values())
    if paging and paging.patient_ids is None:
        meta["by_patient"] = [
            {"patient_id": pid, "pending_total": count, "pending_high_risk": high_by_patient[pid]}
            for pid, count in sorted(pending_by_patient.items())
        ]
    items = []
    for a in rows:
        p = patients.get(a.patient_id)
        sess = sessions.get(a.session_id)
        clip = clips.get(a.clip_id)
        watermark = next((label for item in (sess, clip) if item and item.patient_id == a.patient_id
                          if (label := format_data_watermark(item.is_simulated, item.data_origin))), "")
        review_alert_level = None
        if a.alert_type == "wet_voice_aspiration":
            review_alert_level = "red" if high_risk(a) else "yellow"
        items.append({
            "alert_id": a.id,
            "watermark_label": watermark,
            "review_alert_level": review_alert_level,
            "alert_code": a.alert_code,
            "patient_id": a.patient_id,
            "patient_code": p.patient_code if p else "",
            "masked_name": mask_patient_name(p.full_name) if p else "***",
            "device_sn": a.device_sn,
            "alert_type": a.alert_type,
            "severity": a.severity,
            "title_doctor": a.title_doctor,
            "detail_text": a.detail_text,
            "status": a.status,
            "workflow_stage": "CLOSED" if a.status == "RESOLVED" else a.workflow_stage,
            "session_id": a.session_id,
            "clip_id": a.clip_id,
            "claimed_by_name": a.claimed_by_name,
            "resolution_note": a.resolution_note,
            "created_at": utc_iso(a.created_at),
        })
    return {
        "total": len(items), "tickets": items, "pending_total": pending_total,
        "pending_high_risk": pending_high_risk, **({"pagination": meta} if paging else {}),
    }


def _accessible_ticket(db: Session, clinician: User, alert_id: int) -> tuple[Alert, Patient]:
    alert = db.get(Alert, alert_id)
    if alert is None or alert.alert_type == FAMILY_FOLLOWUP:
        raise HTTPException(status_code=404, detail="工单不存在")
    patient = get_accessible_patient(db, clinician, alert.patient_id, "工单不存在", require_medical=True)
    return alert, patient


@router.get("/mdt-tickets/{alert_id}/messages")
def get_mdt_messages(
    alert_id: int,
    message_limit: int = Query(default=20, ge=1, le=50),
    before_message_id: Optional[int] = Query(default=None, gt=0),
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """工单内的留言和回复。只提供角色，不回传家属姓名或客户端请求号。"""
    alert, patient = _accessible_ticket(db, clinician, alert_id)
    q = (
        db.query(CareMessage, CareMessageLink.is_reply)
        .options(load_only(CareMessage.content_text, CareMessage.created_at, CareMessage.sender_role))
        .join(CareMessageLink, CareMessageLink.message_id == CareMessage.id)
        .filter(CareMessage.patient_id == patient.id, CareMessage.channel == "nurse_chat",
                CareMessageLink.alert_id == alert.id)
    )
    messages, cursor = recent_window(q, CareMessage, message_limit, before_message_id, row_id=lambda row: row[0].id)
    return {
        "patient_id": patient.id, "alert_id": alert.id, "ticket_status": alert.status,
        "workflow_stage": "CLOSED" if alert.status == "RESOLVED" else alert.workflow_stage,
        "next_before_message_id": cursor,
        "messages": [
            {
                "message_id": message.id, "is_reply": is_reply,
                "sender_role": message.sender_role, "content_text": message.content_text,
                "created_at_iso": utc_iso(message.created_at),
            }
            for message, is_reply in reversed(messages)
        ],
    }


@router.post("/mdt-tickets/{alert_id}/reply")
def reply_mdt_ticket(
    alert_id: int,
    body: NurseTicketReplyRequest,
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """32 -> 28 延续护师/医师回访回复，同步写回家属端 28 留言板并推进工单闭环。"""
    alert, patient = _accessible_ticket(db, clinician, alert_id)
    if body.patient_id is not None and body.patient_id != patient.id:
        raise HTTPException(status_code=422, detail="工单与当前患者不一致")
    return exchange_message(
        db, patient, clinician, body.reply_text, body.client_message_id,
        alert_id=alert.id, close_ticket=body.close_ticket,
    )


@router.get("/research/export")
def export_desensitized_research_data(
    professional: bool = Query(default=False),
    fmt: str = Query(default="json", description="json | csv"),
    exclude_simulated: bool = Query(default=False, description="设为 true 时自动过滤 is_simulated 模拟数据，防污染科研集"),
    clinician: User = Depends(require_verified_clinician),
    db: Session = Depends(get_db),
):
    """32 课题组科研脱敏数据包导出（严格校验 0 明文 PII，含模拟水印/离线同步/异常断电溯源列）。"""
    if professional:
        _require_professional_role(clinician)
    q = db.query(SwallowSession).order_by(SwallowSession.started_at.desc())
    allowed = accessible_patient_ids(db, clinician, require_medical=True)
    if allowed is not None:
        q = q.filter(SwallowSession.patient_id.in_(allowed))
    if exclude_simulated:
        q = q.filter(SwallowSession.is_simulated == False)  # noqa: E712
    sessions = q.all()
    records = []
    for s in sessions:
        p = db.query(Patient).filter(Patient.id == s.patient_id).first()
        latest_comfort = (
            db.query(ClinicalScale)
            .filter(ClinicalScale.patient_id == s.patient_id, ClinicalScale.scale_type == "COMFORT_7PT")
            .order_by(ClinicalScale.created_at.desc())
            .first()
        )
        if professional and exclude_simulated and s.data_origin == "simulated":
            continue
        records.append({
            "patient_uuid": p.patient_uuid if p else "",
            "gender": p.gender if p else "",
            "birth_decade": f"{(p.birth_year // 10) * 10}s" if p and p.birth_year else "",
            "diagnosis": p.diagnosis if p else "",
            "session_code": s.session_code,
            "meal_slot": s.meal_slot,
            "data_origin": s.data_origin,
            "is_simulated": s.is_simulated,
            "watermark_label": format_data_watermark(s.is_simulated, s.data_origin),
            "sync_status": s.sync_status,
            "is_offline_capture": s.is_offline_capture,
            "abnormal_shutdown": s.abnormal_shutdown,
            "recompute_version": s.recompute_version,
            "algorithm_plugin": s.algorithm_plugin,
            "workstation_id": s.workstation_id,
            "workstation_algo_version": s.workstation_algo_version,
            "swallow_event_count": s.total_swallows,
            "avg_duration_s": s.avg_duration_s,
            "avg_interval_s": s.avg_interval_s,
            "swallow_grade": s.swallow_grade,
            "safety_score": s.safety_score,
            "latency_ms": s.latency_ms,
            "total_duration_s": s.total_duration_s,
            "symmetry_pct": s.symmetry_pct,
            "wet_voice_hfr": s.wet_voice_hfr,
            "silent_aspiration_flag": s.silent_aspiration_flag,
            "comfort_7pt_avg": latest_comfort.score_value if latest_comfort else None,
            "pdt_kpa_at_comfort": latest_comfort.pdt_kpa_at_record if latest_comfort else None,
        })

    if professional:
        fields = (
            "patient_uuid", "birth_decade", "swallow_event_count", "avg_duration_s",
            "avg_interval_s", "swallow_grade", "latency_ms", "total_duration_s",
            "symmetry_pct", "wet_voice_hfr", "is_simulated", "watermark_label",
        )
        records = [{field: record[field] for field in fields} for record in records]
        for record in records:
            if record["swallow_grade"] not in GRADE_PRIORITY:
                record["swallow_grade"] = None
    if fmt == "csv":
        buf = io.StringIO()
        fieldnames = list(records[0].keys()) if records else ["patient_uuid"]
        writer = csv.DictWriter(buf, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows({key: _csv_cell(value) for key, value in row.items()} for row in records)
        return PlainTextResponse(content=buf.getvalue(), media_type="text/csv; charset=utf-8")

    return {
        "pii_scrubbed": True,
        "exclude_simulated": exclude_simulated,
        "pii_fields_removed": ["full_name", "phone_masked", "openid", "patient_code"],
        "record_count": len(records),
        "records": records,
    }
