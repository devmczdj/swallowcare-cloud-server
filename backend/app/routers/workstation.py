"""V1.0 PC Workstation Data Gateway routes (Official V1.0 Architecture).

STRICT V1.0 ARCHITECTURAL BOUNDARY:
- Terminal (2x SEMG + Sound + Vib., USB / SD card) -> PC Workstation (ALL formal DSP, swallow event recognition,
  feature extraction & report generation) -> Cloud Server (Auth, Integrity Verification, Storage, Index, Download & Audit).
- ZERO formal signal processing or swallowing recognition algorithms run on the cloud server.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import Response
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..algorithm_plugin import format_data_watermark
from ..config import (
    ARCHITECTURE_VERSION,
    CLOUD_SIGNAL_ANALYSIS_ENABLED,
    CONSECUTIVE_SUSPECT_ALERT_COUNT,
    HFR_HIGH_RISK_THRESHOLD,
    HFR_WARN_THRESHOLD,
    MAX_RAW_UPLOAD_BYTES,
    NON_DIAGNOSTIC_DISCLAIMER,
    RAW_STORAGE_DIR,
)
from ..database import get_db
from ..models import (
    Alert,
    AuditLog,
    Device,
    Patient,
    RawDataFile,
    RecordingStream,
    SwallowSession,
    User,
    WaveformClip,
)
from ..msfs.catalog import NOMINAL_HZ
from ..schemas import WorkstationRawFileUploadRequest, WorkstationResultIngestRequest
from ..security import RAW_FILE_ROLES, decode_access_token, require_workstation_key, scope_raw_files, valid_workstation_key
from ..timeutil import cn_label, utc_now

router = APIRouter(prefix="/api/v1/workstation", tags=["V1.0 PC上位机核心数据网关（原始数据校验入库 · 上位机结果存储 · 零云端算法）"])

VALID_UPLOAD_SOURCES = {"usb_realtime", "sd_offline_import"}
VALID_SYNC_STATUSES = {"unsynced", "syncing", "synced"}
VALID_DATA_ORIGINS = {"real_device", "simulated", "open_dataset", "sd_offline_import"}


def raw_archive_path(raw_file: RawDataFile) -> Path:
    return RAW_STORAGE_DIR / f"{raw_file.file_code}.{raw_file.file_format}"


def _deduplicated_upload(db: Session, existing: RawDataFile, body: WorkstationRawFileUploadRequest) -> dict:
    if (
        existing.device_sn != body.device_sn.strip().upper()
        or existing.sha256_checksum.lower() != body.expected_sha256.strip().lower()
    ):
        raise HTTPException(status_code=409, detail="幂等键已用于其他设备或摘要不同的文件")
    _write_audit(
        db, actor_type="workstation", actor_id=body.workstation_id, actor_name=body.workstation_id,
        organization_id=existing.organization_id, action="raw_file_upload", resource_type="raw_data_file",
        resource_code=existing.file_code, status="deduplicated", detail={"idempotency_key": existing.idempotency_key},
    )
    db.commit()
    return {
        "uploaded": True, "deduplicated": True,
        "file_code": existing.file_code, "file_id": existing.id,
        "sha256_checksum": existing.sha256_checksum, "integrity_verified": existing.integrity_verified,
        "file_size_bytes": existing.file_size_bytes, "storage_uri": existing.storage_uri,
        "download_url": f"/api/v1/workstation/raw-files/{existing.file_code}/download",
    }


def _write_audit(
    db: Session,
    *,
    actor_type: str,
    actor_id: str,
    actor_name: str,
    organization_id: Optional[int],
    action: str,
    resource_type: str,
    resource_code: str,
    status: str = "success",
    detail: Optional[dict] = None,
) -> None:
    db.add(
        AuditLog(
            actor_type=actor_type,
            actor_id=actor_id,
            actor_name=actor_name,
            organization_id=organization_id,
            action=action,
            resource_type=resource_type,
            resource_code=resource_code,
            status=status,
            detail_json=json.dumps(detail or {}, ensure_ascii=False),
        )
    )


@router.get("/contract")
def get_v1_workstation_gateway_contract():
    """导出 V1.0 PC 上位机 -> 云端服务器单向数据上传契约（云端不部署分析算法，云端/小程序不与上位机通讯）。"""
    return {
        "architecture_version": ARCHITECTURE_VERSION,
        "overall_principle": "终端负责采集(USB/SD)，PC上位机负责全部正式信号分析并单向主动上传至云端，云端负责存储/校验/索引/权限/审计，云端Web与微信小程序仅读取云端数据库、不与上位机通讯。",
        "communication_direction": "PC_WORKSTATION_ONE_WAY_PUSH_TO_CLOUD_ONLY",
        "cloud_to_workstation_comms": False,
        "cloud_and_miniprogram_read_only_from_cloud_db": True,
        "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
        "auth_header": "X-Workstation-Key",
        "msfs": {
            "contract": "GET /api/v1/workstation/msfs/contract",
            "register": "POST /api/v1/workstation/msfs/records",
            "nominal_hz": NOMINAL_HZ,
            "raw_upload": False,
            "patient_required": False,
        },
        "channel_schema": ["SEMG-1", "SEMG-2", "Sound", "Vib."],
        "v1_core_metrics": ["swallow_event_count", "avg_duration_s", "avg_interval_s"],
        "unified_thresholds": {
            "hfr_warn": HFR_WARN_THRESHOLD,
            "hfr_high_risk": HFR_HIGH_RISK_THRESHOLD,
            "consecutive_suspect_alert_count": CONSECUTIVE_SUSPECT_ALERT_COUNT,
        },
        "endpoints": {
            "raw_file_upload": "POST /api/v1/workstation/raw-files/upload",
            "analysis_result_ingest": "POST /api/v1/workstation/results/ingest",
            "raw_file_download": "GET /api/v1/workstation/raw-files/{file_code}/download",
        },
        "raw_file_upload_schema": WorkstationRawFileUploadRequest.model_json_schema(),
        "result_ingest_schema": WorkstationResultIngestRequest.model_json_schema(),
        "non_diagnostic_disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
    }


@router.post("/raw-files/upload")
def upload_raw_data_file(
    body: WorkstationRawFileUploadRequest,
    _ws_key: str = Depends(require_workstation_key),
    db: Session = Depends(get_db),
):
    """V1.0 原始数据上传：上位机网关认证 + SHA-256 完整性校验 + 幂等去重 + 落盘冷存储 + 审计留痕。"""
    if body.upload_source not in VALID_UPLOAD_SOURCES:
        raise HTTPException(status_code=400, detail=f"无效 upload_source: {body.upload_source}")
    if body.data_origin not in VALID_DATA_ORIGINS:
        raise HTTPException(status_code=400, detail=f"无效 data_origin: {body.data_origin}")

    sn = body.device_sn.strip().upper()
    device = db.query(Device).filter(Device.device_sn == sn).first()
    if device is None:
        raise HTTPException(status_code=404, detail=f"未注册的监测终端 SN: {sn}")

    idem_key = body.idempotency_key.strip()
    expected_sha256 = body.expected_sha256.strip().lower()
    existing = db.query(RawDataFile).filter(RawDataFile.idempotency_key == idem_key).first()
    if existing is not None and (
        existing.device_sn != sn or existing.sha256_checksum.lower() != expected_sha256
    ):
        raise HTTPException(status_code=409, detail="幂等键已用于其他设备或摘要不同的文件")

    if len(body.content_base64) > 4 * ((MAX_RAW_UPLOAD_BYTES + 2) // 3):
        raise HTTPException(status_code=413, detail="原始文件超过允许的上传大小")
    try:
        raw_bytes = base64.b64decode(body.content_base64, validate=True)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"content_base64 解码失败: {exc}") from exc
    if len(raw_bytes) > MAX_RAW_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="原始文件超过允许的上传大小")

    computed_sha256 = hashlib.sha256(raw_bytes).hexdigest().lower()
    if computed_sha256 != expected_sha256:
        _write_audit(
            db,
            actor_type="workstation",
            actor_id=body.workstation_id,
            actor_name=body.workstation_id,
            organization_id=device.organization_id,
            action="raw_file_upload",
            resource_type="raw_data_file",
            resource_code=body.file_name,
            status="rejected",
            detail={"reason": "sha256_mismatch", "expected": expected_sha256, "computed": computed_sha256},
        )
        db.commit()
        raise HTTPException(
            status_code=422,
            detail=f"SHA-256 完整性校验失败（期望 {expected_sha256[:12]}...，实算 {computed_sha256[:12]}...），已拒收并记入审计日志",
        )
    if existing is not None:
        return _deduplicated_upload(db, existing, body)

    now = utc_now()
    safe_ext = re.sub(r"[^a-z0-9]", "", body.file_format.lower())[:8] or "bin"
    file_code = f"RAW-{now.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:12].upper()}"

    RAW_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    disk_path = RAW_STORAGE_DIR / f"{file_code}.{safe_ext}"
    storage_uri = f"local://storage/raw_files/{file_code}.{safe_ext}"

    stream_id = None
    if body.stream_code:
        st = db.query(RecordingStream).filter(RecordingStream.stream_code == body.stream_code).first()
        if st:
            stream_id = st.id

    patient_id = body.patient_id or device.patient_id
    is_sim = body.is_simulated or (body.data_origin == "simulated")

    rf = RawDataFile(
        file_code=file_code,
        idempotency_key=idem_key,
        organization_id=device.organization_id,
        stream_id=stream_id,
        patient_id=patient_id,
        device_sn=device.device_sn,
        workstation_id=body.workstation_id,
        upload_source=body.upload_source,
        file_name=body.file_name,
        file_format=safe_ext,
        file_size_bytes=len(raw_bytes),
        sha256_checksum=computed_sha256,
        integrity_verified=True,
        storage_uri=storage_uri,
        channel_schema_json=json.dumps(body.channel_schema, ensure_ascii=False),
        sample_rates_json=json.dumps(body.sample_rates, ensure_ascii=False),
        hw_ts_start_us=body.hw_ts_start_us,
        hw_ts_end_us=body.hw_ts_end_us,
        is_simulated=is_sim,
        data_origin=body.data_origin,
        sync_status="synced",
        abnormal_shutdown=body.abnormal_shutdown,
        uploaded_at=now,
    )
    device.last_workstation_id = body.workstation_id
    device.last_heartbeat_at = now
    db.add(rf)

    _write_audit(
        db,
        actor_type="workstation",
        actor_id=body.workstation_id,
        actor_name=body.workstation_id,
        organization_id=device.organization_id,
        action="raw_file_upload",
        resource_type="raw_data_file",
        resource_code=rf.file_code,
        status="success",
        detail={
            "device_sn": device.device_sn,
            "upload_source": body.upload_source,
            "file_size_bytes": len(raw_bytes),
            "sha256": computed_sha256,
        },
    )
    temp_path = None
    moved = False
    try:
        db.flush()
        with NamedTemporaryFile(dir=RAW_STORAGE_DIR, prefix=".upload-", delete=False) as output:
            temp_path = Path(output.name)
            output.write(raw_bytes)
        temp_path.replace(disk_path)
        moved = True
        db.commit()
    except Exception as error:
        db.rollback()
        if moved:
            disk_path.unlink(missing_ok=True)
        if isinstance(error, IntegrityError):
            existing = db.query(RawDataFile).filter_by(idempotency_key=idem_key).first()
            if existing is not None:
                return _deduplicated_upload(db, existing, body)
        raise
    finally:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)

    return {
        "uploaded": True,
        "deduplicated": False,
        "file_id": rf.id,
        "file_code": rf.file_code,
        "device_sn": rf.device_sn,
        "workstation_id": rf.workstation_id,
        "upload_source": rf.upload_source,
        "file_size_bytes": rf.file_size_bytes,
        "sha256_checksum": rf.sha256_checksum,
        "integrity_verified": True,
        "storage_uri": rf.storage_uri,
        "watermark_label": format_data_watermark(rf.is_simulated, rf.data_origin),
        "download_url": f"/api/v1/workstation/raw-files/{rf.file_code}/download",
        "cloud_signal_analysis_performed": False,
    }


@router.post("/results/ingest")
def ingest_workstation_analysis_result(
    body: WorkstationResultIngestRequest,
    _ws_key: str = Depends(require_workstation_key),
    db: Session = Depends(get_db),
):
    """V1.0 上位机分析结果与报告上传接口：云端不执行任何算法计算，仅校验、幂等去重、关联原始文件并持久化存储。"""
    if body.upload_source not in VALID_UPLOAD_SOURCES:
        raise HTTPException(status_code=400, detail=f"无效 upload_source: {body.upload_source}")
    if body.sync_status not in VALID_SYNC_STATUSES:
        raise HTTPException(status_code=400, detail=f"无效 sync_status: {body.sync_status}")
    if body.data_origin not in VALID_DATA_ORIGINS:
        raise HTTPException(status_code=400, detail=f"无效 data_origin: {body.data_origin}")

    sn = body.device_sn.strip().upper()
    device = db.query(Device).filter(Device.device_sn == sn).first()
    if device is None:
        raise HTTPException(status_code=404, detail=f"未注册的监测终端 SN: {sn}")

    idem_key = body.idempotency_key.strip()
    existing_sess = db.query(SwallowSession).filter(SwallowSession.idempotency_key == idem_key).first()
    patient_id = body.patient_id or device.patient_id
    if not patient_id:
        raise HTTPException(status_code=400, detail="终端未绑定受试者档案，请显式传入 patient_id")
    patient = db.query(Patient).filter(Patient.id == patient_id).first()
    if patient is None:
        raise HTTPException(status_code=404, detail=f"受试者档案 ID={patient_id} 不存在")
    if existing_sess and (existing_sess.device_sn != device.device_sn or existing_sess.patient_id != patient.id):
        raise HTTPException(status_code=409, detail="幂等键已用于其他终端或受试者的监测会话")

    raw_file: Optional[RawDataFile] = None
    retry_session_id = existing_sess.id if existing_sess else None
    if body.raw_file_code:
        raw_file = db.query(RawDataFile).filter(RawDataFile.file_code == body.raw_file_code).first()
        if raw_file is None:
            raise HTTPException(status_code=404, detail=f"关联的原始数据文件 {body.raw_file_code} 不存在，请先上传原始数据")
        if (
            raw_file.device_sn != device.device_sn
            or raw_file.patient_id not in (None, patient.id)
            or raw_file.session_id not in (None, retry_session_id)
        ):
            raise HTTPException(status_code=409, detail="原始数据文件已归属其他终端、受试者或监测会话")

    if existing_sess is not None:
        _write_audit(
            db,
            actor_type="workstation",
            actor_id=body.workstation_id,
            actor_name=body.workstation_id,
            organization_id=device.organization_id,
            action="result_ingest",
            resource_type="swallow_session",
            resource_code=existing_sess.session_code,
            status="deduplicated",
            detail={"idempotency_key": idem_key},
        )
        db.commit()
        return {
            "ingested": True,
            "deduplicated": True,
            "session_id": existing_sess.id,
            "session_code": existing_sess.session_code,
            "workstation_id": existing_sess.workstation_id,
            "workstation_algo_version": existing_sess.workstation_algo_version,
            "swallow_event_count": existing_sess.total_swallows,
            "avg_duration_s": existing_sess.avg_duration_s,
            "avg_interval_s": existing_sess.avg_interval_s,
            "cloud_signal_analysis_performed": False,
        }

    now = utc_now()
    started_at = now
    if body.started_at_iso:
        try:
            started_at = datetime.fromisoformat(body.started_at_iso.replace("Z", "+00:00"))
            if started_at.tzinfo is not None:
                started_at = started_at.astimezone(timezone.utc).replace(tzinfo=None)
        except ValueError:
            started_at = now

    is_sim = body.is_simulated or (body.data_origin == "simulated")
    watermark = format_data_watermark(is_sim, body.data_origin)
    session_code = f"WS-{now.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"

    # Build stored report JSON verbatim from PC Workstation output (ZERO cloud recomputation!)
    report_payload = dict(body.report_summary)
    report_payload.setdefault("workstation_id", body.workstation_id)
    report_payload.setdefault("workstation_algo_version", body.workstation_algo_version)
    report_payload.setdefault("upload_source", body.upload_source)
    report_payload.setdefault("swallow_event_count", body.swallow_event_count)
    report_payload.setdefault("avg_duration_s", body.avg_duration_s)
    report_payload.setdefault("avg_interval_s", body.avg_interval_s)
    if body.max_duration_s is not None:
        report_payload["max_duration_s"] = body.max_duration_s
    if body.status is not None:
        report_payload["status"] = body.status
    report_payload.setdefault("raw_file_code", raw_file.file_code if raw_file else None)
    report_payload["max_consecutive_suspected"] = body.max_consecutive_suspected
    report_payload.setdefault("events", [ev.model_dump(exclude={"preview_channels"}) for ev in body.events])
    report_payload.setdefault("non_diagnostic_disclaimer", NON_DIAGNOSTIC_DISCLAIMER)

    timeline_events = [
        {
            "time": cn_label(started_at, "%H:%M"),
            "type": "meal_start",
            "title": f"PC上位机({body.workstation_id})完成分析：识别 {body.swallow_event_count} 次吞咽，平均时长 {body.avg_duration_s:.2f}s，事件间隔 {body.avg_interval_s:.2f}s",
            "status": "warn" if body.suspected_count > 0 else "ok",
        }
    ]

    sess = SwallowSession(
        session_code=session_code,
        idempotency_key=idem_key,
        patient_id=patient.id,
        device_sn=device.device_sn,
        meal_slot=body.meal_slot,
        meal_label=body.task_title,
        source_mode=body.upload_source,
        data_origin=body.data_origin,
        is_simulated=is_sim,
        sync_status=body.sync_status,
        is_offline_capture=body.is_offline_capture or (body.upload_source == "sd_offline_import"),
        abnormal_shutdown=body.abnormal_shutdown,
        recompute_version=1,
        algorithm_plugin=body.workstation_algo_version,
        workstation_id=body.workstation_id,
        workstation_algo_version=body.workstation_algo_version,
        raw_file_url=raw_file.storage_uri if raw_file else "",
        started_at=started_at,
        server_received_at=now,
        duration_min=body.duration_min,
        total_swallows=body.swallow_event_count,
        avg_duration_s=body.avg_duration_s,
        avg_interval_s=body.avg_interval_s,
        abnormal_event_count=body.suspected_count,
        smooth_rate_pct=body.smooth_rate_pct,
        swallow_grade=body.swallow_grade,
        safety_score=body.exploratory_score_0_100,
        latency_ms=body.avg_emd_ms,
        total_duration_s=body.avg_ptt_s,
        symmetry_pct=body.avg_symmetry_pct,
        wet_voice_hfr=body.max_wet_voice_hfr,
        silent_aspiration_flag=body.silent_aspiration_flag,
        timeline_events_json=json.dumps(timeline_events, ensure_ascii=False),
        report_summary_json=json.dumps(report_payload, ensure_ascii=False),
    )
    db.add(sess)
    db.flush()

    if raw_file is not None:
        claimed = (
            db.query(RawDataFile)
            .filter(
                RawDataFile.id == raw_file.id,
                RawDataFile.session_id.is_(None),
                RawDataFile.device_sn == device.device_sn,
                or_(
                    RawDataFile.patient_id.is_(None),
                    RawDataFile.patient_id == patient.id,
                ),
            )
            .update(
                {
                    RawDataFile.session_id: sess.id,
                    RawDataFile.patient_id: patient.id,
                },
                synchronize_session=False,
            )
        )
        if claimed != 1:
            db.rollback()
            raise HTTPException(status_code=409, detail="原始数据文件已被其他监测会话占用")

    # Store workstation pre-sliced event clips verbatim (ZERO cloud signal processing!)
    stored_clips = 0
    first_suspected_clip_id: Optional[int] = None
    for ev in body.events:
        if ev.preview_channels is not None or ev.label in {"delay", "wet_cough"}:
            clip_code = f"CLIP-WS{ev.event_seq:02d}-{uuid.uuid4().hex[:4].upper()}"
            channels_obj = ev.preview_channels if ev.preview_channels is not None else {
                "times": [],
                "emg1_uv": [],
                "emg2_uv": [],
                "vib_v": [],
                "audio_db": [],
            }
            clip = WaveformClip(
                clip_code=clip_code,
                session_id=sess.id,
                patient_id=patient.id,
                clip_index=ev.event_seq,
                trigger_time_label=f"EVT#{ev.event_seq} (PC上位机)",
                clock_domain="stm32_hw_u32_us",
                hw_ts_start_us=ev.start_hw_ts_us,
                hw_ts_end_us=ev.end_hw_ts_us,
                cursor_sec=round(ev.duration_s / 2.0, 2),
                window_sec=round(max(ev.duration_s, (ev.end_hw_ts_us - ev.start_hw_ts_us) / 1_000_000.0), 3),
                sample_rate_hz=50,
                raw_emg_format="int32_adc",
                is_simulated=is_sim,
                data_origin=body.data_origin,
                plugin_name=body.workstation_algo_version,
                peak_pressure_kpa=None,
                ai_category=ev.label,
                ai_summary=ev.summary or f"PC上位机({body.workstation_id})识别事件 #{ev.event_seq}，时长 {ev.duration_s:.2f}s。",
                review_status="pending",
                channels_json=json.dumps(channels_obj, ensure_ascii=False),
            )
            db.add(clip)
            db.flush()
            stored_clips += 1
            if ev.label in {"delay", "wet_cough"} and first_suspected_clip_id is None:
                first_suspected_clip_id = clip.id

    alert_code = None
    if body.create_alerts and (
        body.silent_aspiration_flag or body.max_consecutive_suspected >= CONSECUTIVE_SUSPECT_ALERT_COUNT
    ):
        prefix = f"{watermark} " if watermark else ""
        alt = Alert(
            alert_code=f"ALT-WS-{int(now.timestamp())}-{uuid.uuid4().hex[:4].upper()}",
            patient_id=patient.id,
            device_sn=device.device_sn,
            session_id=sess.id,
            clip_id=first_suspected_clip_id,
            alert_type="wet_voice_aspiration",
            severity="high" if body.silent_aspiration_flag else "medium",
            title_family=f"{prefix}上位机分析提示连续疑似吞咽波动（{body.suspected_count}次）· 建议复核",
            title_doctor=f"{prefix}上位机报告待复核（{patient.patient_code} · {body.workstation_algo_version}）",
            detail_text=f"来源于 PC 上位机 {body.workstation_id} 分析报告（共 {body.swallow_event_count} 次吞咽，平均时长 {body.avg_duration_s:.2f}s）。{NON_DIAGNOSTIC_DISCLAIMER}",
            status="PENDING",
            workflow_stage="WAIT_SLP",
        )
        db.add(alt)
        alert_code = alt.alert_code

    device.last_workstation_id = body.workstation_id
    device.last_heartbeat_at = now
    _write_audit(
        db,
        actor_type="workstation",
        actor_id=body.workstation_id,
        actor_name=body.workstation_id,
        organization_id=device.organization_id,
        action="result_ingest",
        resource_type="swallow_session",
        resource_code=sess.session_code,
        status="success",
        detail={
            "device_sn": device.device_sn,
            "raw_file_code": raw_file.file_code if raw_file else None,
            "swallow_event_count": body.swallow_event_count,
            "avg_duration_s": body.avg_duration_s,
            "avg_interval_s": body.avg_interval_s,
            "algo_version": body.workstation_algo_version,
        },
    )
    db.commit()

    return {
        "ingested": True,
        "deduplicated": False,
        "session_id": sess.id,
        "session_code": sess.session_code,
        "raw_file_code": raw_file.file_code if raw_file else None,
        "workstation_id": sess.workstation_id,
        "workstation_algo_version": sess.workstation_algo_version,
        "swallow_event_count": sess.total_swallows,
        "avg_duration_s": sess.avg_duration_s,
        "avg_interval_s": sess.avg_interval_s,
        "stored_event_clips": stored_clips,
        "watermark_label": watermark,
        "alert_code": alert_code,
        "cloud_signal_analysis_performed": False,
    }


@router.get("/raw-files/{file_code}/download")
def download_raw_data_file(
    file_code: str,
    x_workstation_key: Optional[str] = Header(default=None, alias="X-Workstation-Key"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
):
    """V1.0 原始数据受控下载（校验上位机网关凭证或已认证医护/管理员 JWT，并强制记入审计日志）。"""
    user = None
    if valid_workstation_key(x_workstation_key):
        actor_type, actor_id, actor_name = "workstation", "PC-Workstation", "PC上位机网关"
    elif authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        payload = decode_access_token(token)
        user = db.query(User).filter(User.id == int(payload["sub"])).first()
        if user is None or user.role not in RAW_FILE_ROLES:
            raise HTTPException(status_code=403, detail="当前角色无权下载原始生理数据文件")
        actor_type, actor_id, actor_name = "user", str(user.id), user.display_name
    else:
        raise HTTPException(status_code=401, detail="下载原始数据需提供有效鉴权凭证（Bearer JWT 或 X-Workstation-Key）")

    files = db.query(RawDataFile).filter(RawDataFile.file_code == file_code)
    rf = files.first()
    if rf is None:
        raise HTTPException(status_code=404, detail=f"原始数据文件 {file_code} 不存在")
    if user is not None and scope_raw_files(files, db, user).first() is None:
        raise HTTPException(status_code=403, detail="当前账号无权下载该原始数据文件")

    failure = None
    try:
        content = raw_archive_path(rf).read_bytes()
    except (FileNotFoundError, IsADirectoryError):
        content = b""
        failure = ("missing_file", 404, "归档原件不存在")
    if failure is None and not hmac.compare_digest(
        hashlib.sha256(content).hexdigest().encode("ascii"), rf.sha256_checksum.lower().encode("utf-8")
    ):
        failure = ("integrity_mismatch", 409, "归档原件的校验摘要不一致")

    _write_audit(
        db,
        actor_type=actor_type,
        actor_id=actor_id,
        actor_name=actor_name,
        organization_id=rf.organization_id,
        action="raw_file_download",
        resource_type="raw_data_file",
        resource_code=rf.file_code,
        status=failure[0] if failure else "success",
        detail={"file_name": rf.file_name, "bytes": len(content)},
    )
    db.commit()
    if failure:
        raise HTTPException(status_code=failure[1], detail=failure[2])

    filename = re.sub(r"[\x00-\x1f\x7f]", "_", rf.file_name.replace("\\", "/").rsplit("/", 1)[-1]).strip()
    ascii_name = re.sub(r"[^A-Za-z0-9._ -]", "_", filename)
    if not ascii_name.strip("._ -"):
        ascii_name = f"{rf.file_code}.{rf.file_format}"
    encoded_name = quote(filename or ascii_name, safe="")
    return Response(
        content=content,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded_name}",
            "X-File-Code": rf.file_code,
            "X-Content-SHA256": rf.sha256_checksum,
        },
    )
