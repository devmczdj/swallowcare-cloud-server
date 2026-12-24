"""V1.0 WeChat Mini-Program Read-Only Portal & Cloud Index Routes.

Strictly aligns with the V1.0 4-module Mini-Program spec:
1. 用户入口（登录 / 身份与组织信息）
2. 设备查看（设备列表 / 绑定信息 / 基本状态）
3. 监测记录（按用户 / 设备 / 时间查询任务记录与原始数据关联）
4. 结果展示（只读取和展示 PC 上位机上传的分析指标、事件列表、历史趋势与报告）
"""

from __future__ import annotations

import math
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, load_only

from ..algorithm_plugin import format_data_watermark
from ..config import ARCHITECTURE_VERSION, CLOUD_SIGNAL_ANALYSIS_ENABLED, NON_DIAGNOSTIC_DISCLAIMER
from ..database import get_db
from ..models import Device, Organization, Patient, RawDataFile, SwallowSession, User, WaveformClip
from ..security import (
    CLINICIAN_ROLES,
    RAW_FILE_ROLES,
    accessible_patient_ids,
    get_accessible_patient,
    get_current_user,
    mask_patient_name,
    require_verified_clinician,
    scope_raw_files,
)
from ..timeutil import cn_date_key, cn_label, cn_window_start, utc_iso, utc_now

router = APIRouter(prefix="/api/v1/portal", tags=["V1.0 微信小程序应用端（设备查看 · 监测记录 · 上位机结果与趋势只读展示）"])


def _scope_devices(q, user: User, allowed: Optional[set[int]]):
    if allowed is None:
        return q
    if user.role in CLINICIAN_ROLES and user.badge_verified and user.organization_id is not None:
        return q.filter((Device.patient_id.in_(allowed)) | (Device.organization_id == user.organization_id))
    return q.filter(Device.patient_id.in_(allowed))


def _scope_sessions(q, db: Session, user: User):
    allowed = accessible_patient_ids(db, user, require_medical=True)
    return q if allowed is None else q.filter(SwallowSession.patient_id.in_(allowed))


def _patient_sessions(db: Session, user: User, patient_id: Optional[int]):
    """Only describe the requested scope. Never look up a foreign patient's existence."""
    q = db.query(SwallowSession)
    if patient_id is None:
        return _scope_sessions(q, db, user), {}
    allowed = accessible_patient_ids(db, user, require_medical=True)
    visible = allowed is None or patient_id in allowed
    scope = {"patient_id": patient_id, "can_view_medical": visible}
    return q.filter(SwallowSession.patient_id == patient_id, visible), scope


def _public_workstation_report(report: dict) -> dict:
    texts = ("summary", "summary_text", "conclusion", "non_diagnostic_disclaimer")
    metrics = ("swallow_event_count", "avg_duration_s", "avg_interval_s", "smooth_rate_pct", "max_consecutive_suspected")
    projected = {key: report[key] for key in texts if isinstance(report.get(key), str)}
    for key in metrics:
        value = report.get(key)
        if type(value) is int or (type(value) is float and math.isfinite(value)):
            projected[key] = value
    return projected


def _org_info(org: Optional[Organization]) -> Optional[dict]:
    if org is None:
        return None
    return {"id": org.id, "org_code": org.org_code, "org_name": org.org_name, "org_type": org.org_type}


def _raw_files_by_session(db: Session, user: User, ids: list[int]) -> dict[int, RawDataFile]:
    """Choose one authorized file per session, excluding inconsistent legacy links."""
    if not ids or user.role not in RAW_FILE_ROLES:
        return {}
    first_files = scope_raw_files(db.query(RawDataFile), db, user).join(
        SwallowSession, RawDataFile.session_id == SwallowSession.id,
    ).filter(
        RawDataFile.session_id.in_(ids), RawDataFile.device_sn == SwallowSession.device_sn,
        or_(RawDataFile.patient_id.is_(None), RawDataFile.patient_id == SwallowSession.patient_id),
    ).with_entities(func.min(RawDataFile.id)).group_by(RawDataFile.session_id)
    files = db.query(RawDataFile).options(load_only(
        RawDataFile.session_id, RawDataFile.file_code, RawDataFile.file_name, RawDataFile.file_format,
        RawDataFile.file_size_bytes, RawDataFile.sha256_checksum, RawDataFile.integrity_verified,
    )).filter(RawDataFile.id.in_(first_files))
    return {row.session_id: row for row in files}


def _bound_counts(query, model, serials: list[str]) -> dict[tuple[str, int], int]:
    # A transferred device must not count another patient's records in this binding.
    counts = (
        query.join(Device, (Device.device_sn == model.device_sn) & (Device.patient_id == model.patient_id))
        .filter(model.device_sn.in_(serials))
        .with_entities(model.device_sn, model.patient_id, func.count(model.id))
        .group_by(model.device_sn, model.patient_id)
    )
    return {(serial, pid): count for serial, pid, count in counts}


TREND_COLUMNS = (
    SwallowSession.patient_id, SwallowSession.session_code, SwallowSession.started_at,
    SwallowSession.total_swallows, SwallowSession.avg_duration_s, SwallowSession.avg_interval_s,
    SwallowSession.smooth_rate_pct, SwallowSession.is_simulated, SwallowSession.data_origin,
)
RECORD_COLUMNS = (
    *TREND_COLUMNS, SwallowSession.device_sn, SwallowSession.source_mode, SwallowSession.meal_label,
    SwallowSession.workstation_id, SwallowSession.workstation_algo_version, SwallowSession.sync_status,
    SwallowSession.abnormal_shutdown, SwallowSession.server_received_at,
)


@router.get("/overview")
def get_v1_portal_overview(
    device_sn: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """V1.0 小程序首页汇总（对标：设备状态 + 监测记录数 + 最新上位机分析结果 + 趋势曲线）。"""
    q_dev = _scope_devices(db.query(Device).order_by(Device.device_sn.asc()), current_user,
                           accessible_patient_ids(db, current_user))
    if device_sn:
        q_dev = q_dev.filter(Device.device_sn == device_sn.strip().upper())
    primary_device = q_dev.first()

    sessions = []
    record_count = 0
    if primary_device and primary_device.patient_id:
        q_sess = _scope_sessions(db.query(SwallowSession), db, current_user).filter(
            SwallowSession.device_sn == primary_device.device_sn,
            SwallowSession.patient_id == primary_device.patient_id,
        )
        record_count = q_sess.with_entities(func.count(SwallowSession.id)).scalar()
        sessions = q_sess.options(load_only(*RECORD_COLUMNS)).order_by(
            SwallowSession.started_at.desc(), SwallowSession.id.desc(),
        ).limit(14).all()
    latest = sessions[0] if sessions else None

    trend_points = [
        {
            "session_id": s.id,
            "session_code": s.session_code,
            "date_label": cn_label(s.started_at, "%m-%d %H:%M"),
            "swallow_event_count": s.total_swallows,
            "avg_duration_s": s.avg_duration_s,
            "avg_interval_s": s.avg_interval_s,
            "smooth_rate_pct": s.smooth_rate_pct,
        }
        for s in reversed(sessions)
    ]

    return {
        "architecture_version": ARCHITECTURE_VERSION,
        "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
        "boundary_statement": "小程序仅读取和展示云端存储的 PC 上位机分析结果，不在云端或手机端执行信号分析。",
        "user": {
            "id": current_user.id,
            "display_name": current_user.display_name,
            "role": current_user.role,
            "organization": _org_info(db.get(Organization, current_user.organization_id)) if current_user.organization_id else None,
        },
        "device_summary": (
            {
                "device_sn": primary_device.device_sn,
                "online_status": primary_device.online_status,
                "battery_pct": primary_device.battery_pct,
                "connection_mode": primary_device.connection_mode,
                "sensor_channels": primary_device.sensor_channels_label,
                "last_workstation_id": primary_device.last_workstation_id,
                "last_heartbeat_at": utc_iso(primary_device.last_heartbeat_at),
            }
            if primary_device
            else None
        ),
        "record_count": record_count,
        "latest_analysis": (
            {
                "session_id": latest.id,
                "session_code": latest.session_code,
                "task_title": latest.meal_label,
                "workstation_id": latest.workstation_id,
                "workstation_algo_version": latest.workstation_algo_version,
                "swallow_event_count": latest.total_swallows,
                "avg_duration_s": latest.avg_duration_s,
                "avg_interval_s": latest.avg_interval_s,
                "sync_status": latest.sync_status,
                "abnormal_shutdown": latest.abnormal_shutdown,
                "watermark_label": format_data_watermark(latest.is_simulated, latest.data_origin),
                "started_at": utc_iso(latest.started_at),
            }
            if latest
            else None
        ),
        "trend_preview": trend_points,
    }


@router.get("/devices")
def list_v1_portal_devices(
    patient_id: Optional[int] = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """V1.0 小程序「设备查看」模块：终端档案列表、绑定关系、连接方式（USB/SD卡经PC上位机）与基本状态。"""
    allowed = accessible_patient_ids(db, current_user)
    visible = _scope_devices(db.query(Device), current_user, allowed)
    if patient_id is not None:
        visible = visible.filter(Device.patient_id == patient_id, allowed is None or patient_id in allowed)
    devices = visible.order_by(Device.device_sn.asc()).all()
    if not devices:
        return {"total": 0, "devices": []}
    serials = [d.device_sn for d in devices]
    patient_ids = {d.patient_id for d in devices if d.patient_id and (allowed is None or d.patient_id in allowed)}
    patients = {
        p.id: p for p in db.query(Patient.id, Patient.patient_code, Patient.call_name, Patient.full_name)
        .filter(Patient.id.in_(patient_ids))
    }
    org_ids = {d.organization_id for d in devices if d.organization_id}
    orgs = {org.id: _org_info(org) for org in db.query(Organization).filter(Organization.id.in_(org_ids))}
    raw_counts = _bound_counts(
        scope_raw_files(db.query(RawDataFile), db, current_user), RawDataFile, serials,
    ) if current_user.role in RAW_FILE_ROLES else {}
    record_counts = _bound_counts(
        _scope_sessions(db.query(SwallowSession), db, current_user), SwallowSession, serials,
    )
    items = []
    for d in devices:
        p = patients.get(d.patient_id)
        items.append({
            "device_sn": d.device_sn,
            "organization": orgs.get(d.organization_id),
            "lifecycle_status": d.lifecycle_status,
            "online_status": d.online_status,
            "battery_pct": d.battery_pct,
            "firmware_version": d.firmware_version,
            "connection_mode": d.connection_mode,
            "sensor_channels": d.sensor_channels_label,
            "last_workstation_id": d.last_workstation_id,
            "bound_subject": (
                {
                    "patient_id": p.id,
                    "patient_code": p.patient_code,
                    "display_label": p.call_name if current_user.role in {"patient", "family"} else mask_patient_name(p.full_name),
                }
                if p
                else None
            ),
            "raw_file_count": raw_counts.get((d.device_sn, p.id), 0) if p else 0,
            "record_count": record_counts.get((d.device_sn, p.id), 0) if p else 0,
            "last_heartbeat_at": utc_iso(d.last_heartbeat_at),
        })
    return {"total": len(items), "devices": items}


@router.get("/records")
def list_v1_monitoring_records(
    device_sn: Optional[str] = Query(default=None),
    patient_id: Optional[int] = Query(default=None, gt=0),
    exclude_simulated: bool = Query(default=False),
    limit: int = Query(default=30, ge=1, le=200),
    before_session_id: Optional[int] = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """V1.0 小程序「监测记录」查询：按设备/受试者/模拟过滤检索上位机上传任务，并关联原始数据文件索引。"""
    q, scope = _patient_sessions(db, current_user, patient_id)
    if device_sn:
        q = q.filter(SwallowSession.device_sn == device_sn.strip().upper())
    if exclude_simulated:
        q = q.filter(SwallowSession.is_simulated == False)  # noqa: E712

    if before_session_id is not None:
        anchor = q.with_entities(SwallowSession.id, SwallowSession.started_at).filter(
            SwallowSession.id == before_session_id,
        ).first()
        if anchor is None:
            raise HTTPException(status_code=404, detail="记录位置已失效，请刷新列表")
        q = q.filter(or_(
            SwallowSession.started_at < anchor.started_at,
            (SwallowSession.started_at == anchor.started_at) & (SwallowSession.id < anchor.id),
        ))
    window = q.options(load_only(*RECORD_COLUMNS)).order_by(
        SwallowSession.started_at.desc(), SwallowSession.id.desc(),
    ).limit(limit + 1).all()
    sessions = window[:limit]
    raw_files = _raw_files_by_session(db, current_user, [s.id for s in sessions])
    records = []
    for s in sessions:
        rf = raw_files.get(s.id)
        records.append({
            "session_id": s.id,
            "session_code": s.session_code,
            "device_sn": s.device_sn,
            "patient_id": s.patient_id,
            "task_title": s.meal_label,
            "upload_source": s.source_mode,
            "workstation_id": s.workstation_id,
            "workstation_algo_version": s.workstation_algo_version,
            "swallow_event_count": s.total_swallows,
            "avg_duration_s": s.avg_duration_s,
            "avg_interval_s": s.avg_interval_s,
            "smooth_rate_pct": s.smooth_rate_pct,
            "sync_status": s.sync_status,
            "abnormal_shutdown": s.abnormal_shutdown,
            "is_simulated": s.is_simulated,
            "data_origin": s.data_origin,
            "watermark_label": format_data_watermark(s.is_simulated, s.data_origin),
            "started_at": utc_iso(s.started_at),
            "server_received_at": utc_iso(s.server_received_at),
            "raw_file": (
                {
                    "file_code": rf.file_code,
                    "file_name": rf.file_name,
                    "file_size_bytes": rf.file_size_bytes,
                    "sha256_checksum": rf.sha256_checksum,
                    "integrity_verified": rf.integrity_verified,
                    "download_url": f"/api/v1/workstation/raw-files/{rf.file_code}/download",
                }
                if rf
                else None
            ),
        })
    return {
        **scope, "total": len(records), "records": records,
        "has_more": len(window) > limit,
        "next_before_session_id": sessions[-1].id if len(window) > limit else None,
    }


@router.get("/records/{session_id}/report")
def get_v1_record_report(
    session_id: int,
    clinical_console: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """V1.0 小程序「结果展示 / 报告详情」：读取云端存储的 PC 上位机分析报告、基础指标、事件列表与关联原始数据。"""
    if clinical_console:
        require_verified_clinician(current_user)
    sess = db.query(SwallowSession).filter(SwallowSession.id == session_id).first()
    if sess is None:
        raise HTTPException(status_code=404, detail="监测记录不存在")
    patient = get_accessible_patient(db, current_user, sess.patient_id, "监测记录不存在", require_medical=True)
    rf = _raw_files_by_session(db, current_user, [sess.id]).get(sess.id)
    event_clip_count = db.query(func.count(WaveformClip.id)).filter(
        WaveformClip.session_id == sess.id, WaveformClip.patient_id == sess.patient_id,
    ).scalar()

    report_obj = sess.workstation_report()
    if not (current_user.role == "admin" or (current_user.role in {"doctor", "slp"} and current_user.badge_verified)):
        report_obj = _public_workstation_report(report_obj)

    return {
        "patient_id": sess.patient_id,
        "session_id": sess.id,
        "session_code": sess.session_code,
        "task_title": sess.meal_label,
        "device_sn": sess.device_sn,
        "subject_code": patient.patient_code if patient else "",
        "subject_label": (
            patient.call_name
            if (patient and current_user.role in {"patient", "family"})
            else (mask_patient_name(patient.full_name) if patient else "***")
        ),
        "analysis_source": {
            "executed_on": "PC_WORKSTATION",
            "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
            "workstation_id": sess.workstation_id,
            "workstation_algo_version": sess.workstation_algo_version,
            "upload_source": sess.source_mode,
        },
        "v1_core_metrics": {
            "swallow_event_count": sess.total_swallows,
            "avg_duration_s": sess.avg_duration_s,
            "avg_interval_s": sess.avg_interval_s,
            "smooth_rate_pct": sess.smooth_rate_pct,
        },
        "extended_metrics": {
            "swallow_grade": sess.swallow_grade,
            "exploratory_score_0_100": sess.safety_score,
            "avg_emd_ms": sess.latency_ms,
            "avg_ptt_s": sess.total_duration_s,
            "avg_symmetry_pct": sess.symmetry_pct,
            "max_wet_voice_hfr": sess.wet_voice_hfr,
        },
        "channel_specs": [
            {"key": "emg1_uv", "label": "SEMG-1 舌骨上肌群"},
            {"key": "emg2_uv", "label": "SEMG-2 舌骨下肌群"},
            {"key": "audio_db", "label": "Sound 吞咽声"},
            {"key": "vib_v", "label": "Vib. 颈部机械振动"},
        ],
        "sync_and_provenance": {
            "sync_status": sess.sync_status,
            "abnormal_shutdown": sess.abnormal_shutdown,
            "is_simulated": sess.is_simulated,
            "data_origin": sess.data_origin,
            "watermark_label": format_data_watermark(sess.is_simulated, sess.data_origin),
            "started_at": utc_iso(sess.started_at),
            "server_received_at": utc_iso(sess.server_received_at),
        },
        "raw_file": (
            {
                "file_code": rf.file_code,
                "file_name": rf.file_name,
                "file_format": rf.file_format,
                "file_size_bytes": rf.file_size_bytes,
                "sha256_checksum": rf.sha256_checksum,
                "integrity_verified": rf.integrity_verified,
                "download_url": f"/api/v1/workstation/raw-files/{rf.file_code}/download",
            }
            if rf
            else None
        ),
        "workstation_report": report_obj,
        "event_clip_count": event_clip_count,
        "non_diagnostic_disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
    }


@router.get("/trends")
def get_v1_historical_trends(
    clinical_console: bool = Query(default=False),
    device_sn: Optional[str] = Query(default=None),
    patient_id: Optional[int] = Query(default=None, gt=0),
    days: int = Query(default=14, ge=1, le=90),
    exclude_simulated: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """V1.0 小程序「历史趋势与报告」：直接聚合展示 PC 上位机上传的历史指标曲线。"""
    if clinical_console:
        require_verified_clinician(current_user)
    q, scope = _patient_sessions(db, current_user, patient_id)
    if device_sn:
        q = q.filter(SwallowSession.device_sn == device_sn.strip().upper())
    if exclude_simulated:
        q = q.filter(SwallowSession.is_simulated == False)  # noqa: E712

    now = utc_now()
    start = cn_window_start(now, days)
    window = q.options(load_only(*TREND_COLUMNS)).filter(
        SwallowSession.started_at >= start,
        SwallowSession.started_at <= now,
    ).order_by(SwallowSession.started_at.desc(), SwallowSession.id.desc()).limit(days * 4 + 1).all()
    rows = list(reversed(window[:days * 4]))
    return {
        **scope,
        "days": days,
        "window_timezone": "Asia/Shanghai", "start_date": cn_date_key(start), "end_date": cn_date_key(now),
        "point_count": len(rows),
        "has_more": len(window) > days * 4,
        "series": [
            {
                "session_id": s.id,
                "patient_id": s.patient_id,
                "session_code": s.session_code,
                "timestamp": utc_iso(s.started_at),
                "date_label": cn_label(s.started_at, "%m-%d"),
                "swallow_event_count": s.total_swallows,
                "avg_duration_s": s.avg_duration_s,
                "avg_interval_s": s.avg_interval_s,
                "smooth_rate_pct": s.smooth_rate_pct,
                "is_simulated": s.is_simulated,
                "data_origin": s.data_origin,
                "watermark_label": format_data_watermark(s.is_simulated, s.data_origin),
            }
            for s in rows
        ],
    }
