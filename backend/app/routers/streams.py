"""Continuous multimodal stream registration, host-Marker slicing, offline sync state,
idempotent deduplication, simulated-data watermarking, and pluggable algorithm routes.

Directly aligns with:
1) Hardware acquisition spec:
   - sEMG: 1000 Hz, 2 channels (CH1 suprahyoid 舌骨上肌群 / CH2 infrahyoid 舌骨下肌群), int32 raw ADC counts.
   - Unified Clock Domain: STM32 hardware 32-bit microsecond counter shared across PVDF / sEMG / Audio
     (NEVER host wall-clock time for waveform alignment!).
   - Phase-1 Host Marker Workflow: continuous stream recording + Marker before each swallow + rest baseline return.
2) Shared two-person backend engineering guarantees:
   - Idempotent deduplication key (`idempotency_key`) across stream registration & Marker ingestion.
   - Offline-first sync state (`unsynced | syncing | synced`), `is_offline_capture`, `abnormal_shutdown`,
     `recompute_version`, and three-timestamp persistence (hardware clock + host anchor + server receive time).
   - Data provenance & simulated watermark (`is_simulated` + `data_origin`) so demo/open datasets never mix with clinical runs.
   - Pluggable algorithm contract (`AlgorithmInputPayload` -> `AlgorithmOutputPayload`) + anti-alarm-fatigue rule.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..algorithm_plugin import (
    ALGORITHM_REGISTRY,
    AlgorithmInputPayload,
    AlgorithmMarkerInput,
    AlgorithmOutputPayload,
    format_data_watermark,
    run_algorithm_plugin,
)
from .. import config
from ..config import (
    CONSECUTIVE_SUSPECT_ALERT_COUNT,
    HFR_HIGH_RISK_THRESHOLD,
    HFR_WARN_THRESHOLD,
    NON_DIAGNOSTIC_DISCLAIMER,
)
from ..database import get_db
from ..hw_alignment import STM32_U32_MOD, align_and_slice_marker_episode, unwrap_stm32_u32_us
from ..models import Alert, Device, Patient, RecordingStream, StreamMarker, SwallowSession, WaveformClip
from ..schemas import (
    StreamAnalyzeRequest,
    StreamMarkersBatchRequest,
    StreamRegisterRequest,
    StreamSyncStatusUpdateRequest,
)
from ..security import require_workstation_key
from ..simulator import generate_5s_four_channel_clip

router = APIRouter(prefix="/api/v1/streams", tags=["硬件连续数据流 · STM32微秒时钟对齐、离线幂等与可插拔算法"])

VALID_SYNC_STATUSES = {"unsynced", "syncing", "synced"}
VALID_DATA_ORIGINS = {"real_device", "simulated", "open_dataset", "sd_offline_import"}


@router.get("/algorithm/contract")
def get_algorithm_plugin_contract():
    """导出 V1.0 算法输出与上位机结果上传标准 JSON 契约（云端不部署正式分析算法，算法仅在 PC 上位机本地运行）。"""
    return {
        "contract_version": "1.0.0",
        "architecture_boundary": (
            "V1.0 边界约束：全部正式信号预处理、吞咽事件识别与特征计算仅在 PC 上位机本地执行；"
            "云端不部署正式分析算法，请由 PC 上位机通过 POST /api/v1/workstation/raw-files/upload 与 "
            "POST /api/v1/workstation/results/ingest 上传原始文件与分析结果。"
        ),
        "cloud_signal_analysis_deployed": False,
        "official_workstation_endpoints": {
            "contract": "GET /api/v1/workstation/contract",
            "raw_file_upload": "POST /api/v1/workstation/raw-files/upload",
            "result_ingest": "POST /api/v1/workstation/results/ingest",
        },
        "clock_domain": "stm32_hw_u32_us",
        "channel_schema": ["SEMG-1", "SEMG-2", "Sound", "Vib."],
        "unified_thresholds": {
            "hfr_warn": HFR_WARN_THRESHOLD,
            "hfr_high_risk": HFR_HIGH_RISK_THRESHOLD,
            "consecutive_suspect_alert_count": CONSECUTIVE_SUSPECT_ALERT_COUNT,
        },
        "anti_alarm_fatigue_rule": (
            f"单次非高危疑似事件仅记录黄标/待复核切片，不推强打扰通知；"
            f"连续 >= {CONSECUTIVE_SUSPECT_ALERT_COUNT} 次疑似事件或检出高度疑似隐性误吸（HFR >= {HFR_HIGH_RISK_THRESHOLD:.2f}）时自动创建告警工单。"
        ),
        "non_diagnostic_disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
        "registered_plugins": [
            {"name": p.name, "version": p.version, "description": p.description, "scope": "workstation_local_or_dev_mock_only"}
            for p in ALGORITHM_REGISTRY.values()
        ],
        "input_schema": AlgorithmInputPayload.model_json_schema(),
        "output_schema": AlgorithmOutputPayload.model_json_schema(),
    }


@router.post("/register", dependencies=[Depends(require_workstation_key)])
def register_recording_stream(body: StreamRegisterRequest, db: Session = Depends(get_db)):
    """注册一条新的连续采集数据流（支持 idempotency_key 幂等去重、离线状态与模拟数据水印）。"""
    if body.sync_status not in VALID_SYNC_STATUSES:
        raise HTTPException(status_code=400, detail=f"无效 sync_status: {body.sync_status}，仅支持 {sorted(VALID_SYNC_STATUSES)}")
    if body.data_origin not in VALID_DATA_ORIGINS:
        raise HTTPException(status_code=400, detail=f"无效 data_origin: {body.data_origin}，仅支持 {sorted(VALID_DATA_ORIGINS)}")

    sn = body.device_sn.strip().upper()
    device = db.query(Device).filter(Device.device_sn == sn).first()
    if device is None:
        raise HTTPException(status_code=404, detail=f"未注册的设备 SN: {sn}")

    idem_key = body.idempotency_key.strip() if body.idempotency_key else None
    if idem_key:
        existing_stream = db.query(RecordingStream).filter(RecordingStream.idempotency_key == idem_key).first()
        if existing_stream is not None:
            existing_sess = db.query(SwallowSession).filter(SwallowSession.id == existing_stream.session_id).first()
            return {
                "registered": True,
                "deduplicated": True,
                "idempotency_key": existing_stream.idempotency_key,
                "stream_id": existing_stream.id,
                "stream_code": existing_stream.stream_code,
                "session_id": existing_stream.session_id,
                "session_code": existing_sess.session_code if existing_sess else "",
                "clock_source": existing_stream.clock_source,
                "alignment_rule": "PVDF/sEMG/Audio strictly aligned on STM32 32-bit hardware microsecond counter (no host clock)",
                "semg_spec": {
                    "sample_rate_hz": existing_stream.semg_fs_hz,
                    "channels": existing_stream.semg_channels,
                    "ch1_site": existing_stream.semg_ch1_site,
                    "ch2_site": existing_stream.semg_ch2_site,
                    "format": existing_stream.semg_format,
                    "uv_per_lsb": existing_stream.semg_uv_per_lsb,
                },
                "segmentation_mode": existing_stream.segmentation_mode,
                "sync_status": existing_stream.sync_status,
                "is_offline_capture": existing_stream.is_offline_capture,
                "abnormal_shutdown": existing_stream.abnormal_shutdown,
                "is_simulated": existing_stream.is_simulated,
                "data_origin": existing_stream.data_origin,
                "watermark_label": format_data_watermark(existing_stream.is_simulated, existing_stream.data_origin),
                "recompute_version": existing_stream.recompute_version,
                "server_received_at": existing_stream.server_received_at.isoformat(),
            }

    patient_id = body.patient_id or device.patient_id
    if not patient_id:
        raise HTTPException(status_code=400, detail="设备尚未绑定受试者，请显式传入 patient_id")
    patient = db.query(Patient).filter(Patient.id == patient_id).first()
    if patient is None:
        raise HTTPException(status_code=404, detail=f"受试者 ID={patient_id} 不存在")

    now = datetime.utcnow()
    is_sim = body.is_simulated or (body.data_origin == "simulated")
    watermark_label = format_data_watermark(is_sim, body.data_origin)

    session_code = f"SC-{now.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"
    sess = SwallowSession(
        session_code=session_code,
        idempotency_key=idem_key,
        patient_id=patient.id,
        device_sn=device.device_sn,
        meal_slot=body.meal_slot,
        meal_label=body.meal_label,
        source_mode=body.source_mode,
        data_origin=body.data_origin,
        is_simulated=is_sim,
        sync_status=body.sync_status,
        is_offline_capture=body.is_offline_capture,
        abnormal_shutdown=body.abnormal_shutdown,
        recompute_version=1,
        algorithm_plugin="host_marker",
        raw_file_url=body.raw_stream_url,
        started_at=now,
        server_received_at=now,
        duration_min=0,
        total_swallows=0,
    )
    db.add(sess)
    db.flush()

    stream_code = f"STR-{now.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"
    stream = RecordingStream(
        stream_code=stream_code,
        idempotency_key=idem_key,
        session_id=sess.id,
        patient_id=patient.id,
        device_sn=device.device_sn,
        clock_source="stm32_hw_u32_us",
        hw_ts_start_raw_u32=body.hw_ts_start_raw_u32,
        hw_ts_start_us=body.hw_ts_start_raw_u32,
        hw_ts_end_us=body.hw_ts_start_raw_u32,
        u32_wrap_count=0,
        host_utc_anchor=now,
        server_received_at=now,
        semg_fs_hz=body.semg_fs_hz,
        semg_channels=body.semg_channels,
        semg_ch1_site=body.semg_ch1_site,
        semg_ch2_site=body.semg_ch2_site,
        semg_format=body.semg_format,
        semg_uv_per_lsb=body.semg_uv_per_lsb,
        pvdf_fs_hz=body.pvdf_fs_hz,
        audio_fs_hz=body.audio_fs_hz,
        segmentation_mode=body.segmentation_mode,
        data_origin=body.data_origin,
        is_simulated=is_sim,
        sync_status=body.sync_status,
        is_offline_capture=body.is_offline_capture,
        abnormal_shutdown=body.abnormal_shutdown,
        recompute_version=1,
        raw_stream_url=body.raw_stream_url,
        status="recording",
    )
    db.add(stream)
    db.commit()
    db.refresh(stream)

    return {
        "registered": True,
        "deduplicated": False,
        "idempotency_key": stream.idempotency_key,
        "stream_id": stream.id,
        "stream_code": stream.stream_code,
        "session_id": sess.id,
        "session_code": sess.session_code,
        "clock_source": stream.clock_source,
        "alignment_rule": "PVDF/sEMG/Audio strictly aligned on STM32 32-bit hardware microsecond counter (no host clock)",
        "semg_spec": {
            "sample_rate_hz": stream.semg_fs_hz,
            "channels": stream.semg_channels,
            "ch1_site": stream.semg_ch1_site,
            "ch2_site": stream.semg_ch2_site,
            "format": stream.semg_format,
            "uv_per_lsb": stream.semg_uv_per_lsb,
        },
        "segmentation_mode": stream.segmentation_mode,
        "sync_status": stream.sync_status,
        "is_offline_capture": stream.is_offline_capture,
        "abnormal_shutdown": stream.abnormal_shutdown,
        "is_simulated": stream.is_simulated,
        "data_origin": stream.data_origin,
        "watermark_label": watermark_label,
        "recompute_version": stream.recompute_version,
        "server_received_at": stream.server_received_at.isoformat(),
    }


@router.post("/{stream_code}/markers", dependencies=[Depends(require_workstation_key)])
def ingest_stream_markers(
    stream_code: str,
    body: StreamMarkersBatchRequest,
    db: Session = Depends(get_db),
):
    """批量写入上位机 Marker 标记：自动处理 STM32 32-bit 微秒计数器回绕、按幂等键去重并自动切片。"""
    stream = db.query(RecordingStream).filter(RecordingStream.stream_code == stream_code).first()
    if stream is None:
        raise HTTPException(status_code=404, detail=f"连续采集流 {stream_code} 不存在")
    sess = db.query(SwallowSession).filter(SwallowSession.id == stream.session_id).first()

    existing_count = db.query(StreamMarker).filter(StreamMarker.stream_id == stream.id).count()
    prev_raw_u32 = int(stream.hw_ts_end_us % STM32_U32_MOD)
    wraps = stream.u32_wrap_count

    marker_results: List[dict] = []
    created_clip_ids: List[int] = []
    ingested_new_count = 0
    deduplicated_count = 0
    seq = existing_count

    for item in body.markers:
        idem_key = (
            item.idempotency_key.strip()
            if (item.idempotency_key and item.idempotency_key.strip())
            else f"{stream.device_sn}:{stream.stream_code}:{item.raw_hw_ts_u32}"
        )
        existing_mk = db.query(StreamMarker).filter(StreamMarker.idempotency_key == idem_key).first()
        if existing_mk is not None:
            deduplicated_count += 1
            existing_clip = (
                db.query(WaveformClip).filter(WaveformClip.id == existing_mk.clip_id).first()
                if existing_mk.clip_id
                else None
            )
            marker_results.append({
                "marker_id": existing_mk.id,
                "idempotency_key": existing_mk.idempotency_key,
                "deduplicated": True,
                "marker_seq": existing_mk.marker_seq,
                "bolus_type": existing_mk.bolus_type,
                "raw_hw_ts_u32": existing_mk.raw_hw_ts_u32,
                "marker_hw_ts_us": existing_mk.marker_hw_ts_us,
                "rest_return_hw_ts_us": existing_mk.rest_return_hw_ts_us,
                "clip_id": existing_mk.clip_id,
                "clip_code": existing_clip.clip_code if existing_clip else None,
            })
            continue

        seq += 1
        ingested_new_count += 1
        unwrapped_list, wraps = unwrap_stm32_u32_us([item.raw_hw_ts_u32], initial_wraps=wraps, prev_raw_u32=prev_raw_u32)
        marker_hw_us = unwrapped_list[0]
        prev_raw_u32 = int(item.raw_hw_ts_u32) & 0xFFFFFFFF

        rest_hw_us = None
        if item.rest_return_raw_u32 is not None:
            rest_list, wraps = unwrap_stm32_u32_us([item.rest_return_raw_u32], initial_wraps=wraps, prev_raw_u32=prev_raw_u32)
            rest_hw_us = rest_list[0]
            prev_raw_u32 = int(item.rest_return_raw_u32) & 0xFFFFFFFF

        end_candidate = rest_hw_us if rest_hw_us is not None else marker_hw_us
        if end_candidate > stream.hw_ts_end_us:
            stream.hw_ts_end_us = end_candidate

        clip_id = None
        clip_code = None
        has_source_frames = bool(item.emg_frames or item.pvdf_points or item.audio_points)
        if body.auto_slice_clips and item.bolus_type != "rest_baseline" and (
            stream.is_simulated or (config.CLOUD_SIGNAL_ANALYSIS_ENABLED and has_source_frames)
        ):
            if has_source_frames:
                sliced = align_and_slice_marker_episode(
                    marker_hw_ts_us=marker_hw_us,
                    rest_return_hw_ts_us=rest_hw_us,
                    emg_frames=[f.model_dump() for f in item.emg_frames] if item.emg_frames else None,
                    pvdf_points=[p.model_dump() for p in item.pvdf_points] if item.pvdf_points else None,
                    audio_points=[a.model_dump() for a in item.audio_points] if item.audio_points else None,
                    uv_per_lsb=stream.semg_uv_per_lsb,
                    base_wraps=max(0, (marker_hw_us // STM32_U32_MOD)),
                )
                hw_start = sliced["hw_ts_start_us"]
                hw_end = sliced["hw_ts_end_us"]
                win_sec = sliced["window_sec"]
                peak_kpa = sliced["metrics"]["peak_pressure_kpa"]
                channels_payload = sliced["channels"]
            else:
                hw_start = max(0, marker_hw_us - 1_000_000)
                hw_end = rest_hw_us if (rest_hw_us and rest_hw_us > marker_hw_us) else (marker_hw_us + 4_000_000)
                win_sec = round((hw_end - hw_start) / 1_000_000.0, 3)
                peak_kpa = 31.5
                channels_payload = generate_5s_four_channel_clip(
                    category=item.ai_category, peak_pressure_kpa=peak_kpa, latency_ms=350.0, wet_hfr=0.20, seed=seq + 100
                )

            rel_sec = round((marker_hw_us - stream.hw_ts_start_us) / 1_000_000.0, 2)
            clip_code = f"CLIP-M{seq:02d}-{uuid.uuid4().hex[:4].upper()}"
            clip = WaveformClip(
                clip_code=clip_code,
                session_id=stream.session_id,
                patient_id=stream.patient_id,
                stream_id=stream.id,
                clip_index=seq,
                trigger_time_label=f"T+{rel_sec:.2f}s (HW)",
                clock_domain="stm32_hw_u32_us",
                hw_ts_start_us=hw_start,
                hw_ts_end_us=hw_end,
                cursor_sec=1.00,
                window_sec=win_sec,
                sample_rate_hz=50,
                raw_emg_format=stream.semg_format,
                emg_uv_per_lsb=stream.semg_uv_per_lsb,
                is_simulated=stream.is_simulated or not has_source_frames,
                data_origin=stream.data_origin if has_source_frames else "simulated",
                plugin_name="host_marker",
                peak_pressure_kpa=peak_kpa,
                ai_category=item.ai_category,
                ai_summary=f"上位机 Marker #{seq}（{item.bolus_type}）按 STM32 硬件微秒域自动切片（{hw_start}–{hw_end} μs）。",
                review_status="pending",
                channels_json=json.dumps(channels_payload),
            )
            db.add(clip)
            db.flush()
            clip_id = clip.id
            created_clip_ids.append(clip.id)

        mk = StreamMarker(
            idempotency_key=idem_key,
            stream_id=stream.id,
            session_id=stream.session_id,
            patient_id=stream.patient_id,
            marker_seq=seq,
            marker_source=item.marker_source,
            raw_hw_ts_u32=item.raw_hw_ts_u32,
            marker_hw_ts_us=marker_hw_us,
            onset_hw_ts_us=marker_hw_us,
            rest_return_hw_ts_us=rest_hw_us,
            bolus_type=item.bolus_type,
            note=item.note,
            clip_id=clip_id,
        )
        db.add(mk)
        db.flush()

        if clip_id is not None:
            clip_obj = db.query(WaveformClip).filter(WaveformClip.id == clip_id).first()
            if clip_obj:
                clip_obj.marker_id = mk.id

        marker_results.append({
            "marker_id": mk.id,
            "idempotency_key": mk.idempotency_key,
            "deduplicated": False,
            "marker_seq": mk.marker_seq,
            "bolus_type": mk.bolus_type,
            "raw_hw_ts_u32": mk.raw_hw_ts_u32,
            "marker_hw_ts_us": mk.marker_hw_ts_us,
            "rest_return_hw_ts_us": mk.rest_return_hw_ts_us,
            "clip_id": clip_id,
            "clip_code": clip_code,
        })

    stream.u32_wrap_count = wraps
    stream.server_received_at = datetime.utcnow()
    if created_clip_ids:
        stream.status = "segmented"
    if sess is not None:
        non_rest_total = (
            db.query(StreamMarker)
            .filter(StreamMarker.stream_id == stream.id, StreamMarker.bolus_type != "rest_baseline")
            .count()
        )
        sess.total_swallows = non_rest_total
        elapsed_min = max(1, int(round((stream.hw_ts_end_us - stream.hw_ts_start_us) / 60_000_000.0)))
        sess.duration_min = elapsed_min
        sess.server_received_at = stream.server_received_at

    db.commit()
    return {
        "stream_code": stream.stream_code,
        "u32_wrap_count": stream.u32_wrap_count,
        "hw_ts_start_us": stream.hw_ts_start_us,
        "hw_ts_end_us": stream.hw_ts_end_us,
        "ingested_markers": ingested_new_count,
        "deduplicated_markers": deduplicated_count,
        "generated_clips": len(created_clip_ids),
        "markers": marker_results,
    }


@router.post("/{stream_code}/sync-status", dependencies=[Depends(require_workstation_key)])
def update_stream_sync_status(
    stream_code: str,
    body: StreamSyncStatusUpdateRequest,
    db: Session = Depends(get_db),
):
    """离线优先会话状态机流转（unsynced -> syncing -> synced）、异常断电标注与版本号递增。"""
    if body.sync_status not in VALID_SYNC_STATUSES:
        raise HTTPException(status_code=400, detail=f"无效 sync_status: {body.sync_status}，仅支持 {sorted(VALID_SYNC_STATUSES)}")

    stream = db.query(RecordingStream).filter(RecordingStream.stream_code == stream_code).first()
    if stream is None:
        raise HTTPException(status_code=404, detail=f"连续采集流 {stream_code} 不存在")
    sess = db.query(SwallowSession).filter(SwallowSession.id == stream.session_id).first()

    now = datetime.utcnow()
    prev_status = stream.sync_status
    stream.sync_status = body.sync_status
    stream.server_received_at = now
    if body.abnormal_shutdown is not None:
        stream.abnormal_shutdown = body.abnormal_shutdown

    should_bump = body.bump_recompute_version and (
        (body.sync_status == "synced" and prev_status != "synced")
        or (body.abnormal_shutdown is not None)
    )
    if should_bump:
        stream.recompute_version += 1

    if sess is not None:
        sess.sync_status = body.sync_status
        sess.server_received_at = now
        if body.abnormal_shutdown is not None:
            sess.abnormal_shutdown = body.abnormal_shutdown
        if should_bump:
            sess.recompute_version = stream.recompute_version

    db.commit()
    return {
        "updated": True,
        "stream_code": stream.stream_code,
        "session_id": stream.session_id,
        "previous_sync_status": prev_status,
        "sync_status": stream.sync_status,
        "is_offline_capture": stream.is_offline_capture,
        "abnormal_shutdown": stream.abnormal_shutdown,
        "recompute_version": stream.recompute_version,
        "is_simulated": stream.is_simulated,
        "data_origin": stream.data_origin,
        "watermark_label": format_data_watermark(stream.is_simulated, stream.data_origin),
        "server_received_at": stream.server_received_at.isoformat(),
        "note": body.note,
    }


@router.post("/{stream_code}/analyze", dependencies=[Depends(require_workstation_key)])
def analyze_recording_stream(
    stream_code: str,
    body: StreamAnalyzeRequest,
    db: Session = Depends(get_db),
):
    """接收外部算法结果；内置插件仅供显式启用后的联调。"""
    if body.external_result is None and not config.CLOUD_SIGNAL_ANALYSIS_ENABLED:
        raise HTTPException(status_code=403, detail="云端分析已关闭，请提交上位机计算的 external_result")
    stream = db.query(RecordingStream).filter(RecordingStream.stream_code == stream_code).first()
    if stream is None:
        raise HTTPException(status_code=404, detail=f"连续采集流 {stream_code} 不存在")
    sess = db.query(SwallowSession).filter(SwallowSession.id == stream.session_id).first()
    if sess is None:
        raise HTTPException(status_code=404, detail="关联监测会话不存在")
    patient = db.query(Patient).filter(Patient.id == stream.patient_id).first()

    markers = (
        db.query(StreamMarker)
        .filter(StreamMarker.stream_id == stream.id)
        .order_by(StreamMarker.marker_seq.asc())
        .all()
    )
    input_payload = AlgorithmInputPayload(
        stream_code=stream.stream_code,
        session_code=sess.session_code,
        device_sn=stream.device_sn,
        clock_domain=stream.clock_source,
        semg_fs_hz=stream.semg_fs_hz,
        semg_channels=stream.semg_channels,
        semg_ch1_site=stream.semg_ch1_site,
        semg_ch2_site=stream.semg_ch2_site,
        semg_format=stream.semg_format,
        semg_uv_per_lsb=stream.semg_uv_per_lsb,
        pvdf_fs_hz=stream.pvdf_fs_hz,
        audio_fs_hz=stream.audio_fs_hz,
        raw_stream_url=stream.raw_stream_url,
        segmentation_mode=stream.segmentation_mode,
        is_simulated=stream.is_simulated,
        data_origin=stream.data_origin,
        markers=[
            AlgorithmMarkerInput(
                marker_seq=m.marker_seq,
                marker_hw_ts_us=m.marker_hw_ts_us,
                rest_return_hw_ts_us=m.rest_return_hw_ts_us,
                bolus_type=m.bolus_type,
                note=m.note,
            )
            for m in markers
        ],
    )

    if body.external_result is not None:
        result = body.external_result
    else:
        try:
            result = run_algorithm_plugin(body.plugin_name, input_payload)
        except KeyError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    summary = result.session_summary
    now = datetime.utcnow()
    watermark = format_data_watermark(stream.is_simulated, stream.data_origin)

    # Update session & stream metrics and bump recompute_version
    stream.recompute_version += 1
    stream.status = "analyzed"
    stream.server_received_at = now

    sess.total_swallows = summary.total_swallows
    sess.abnormal_event_count = summary.suspected_count
    sess.smooth_rate_pct = summary.smooth_rate_pct
    sess.swallow_grade = summary.swallow_grade
    sess.safety_score = summary.exploratory_score_0_100
    sess.latency_ms = summary.avg_emd_ms
    sess.total_duration_s = summary.avg_ptt_s
    sess.symmetry_pct = summary.avg_symmetry_pct
    sess.wet_voice_hfr = summary.max_wet_voice_hfr
    sess.silent_aspiration_flag = summary.silent_aspiration_flag
    sess.algorithm_plugin = result.plugin_name
    try:
        report = json.loads(sess.report_summary_json or "{}")
    except json.JSONDecodeError:
        report = {}
    if not isinstance(report, dict):
        report = {}
    report.update(
        max_consecutive_suspected=summary.max_consecutive_suspected,
        valid_count=summary.valid_count,
    )
    sess.report_summary_json = json.dumps(report, ensure_ascii=False)
    sess.recompute_version = stream.recompute_version
    sess.server_received_at = now

    # Sync per-event predictions back onto linked WaveformClips
    marker_by_seq = {m.marker_seq: m for m in markers}
    first_suspected_clip_id: Optional[int] = None
    updated_clips = 0
    for ev in result.events:
        mk = marker_by_seq.get(ev.marker_seq) if ev.marker_seq is not None else None
        clip = (
            db.query(WaveformClip).filter(WaveformClip.id == mk.clip_id).first()
            if (mk and mk.clip_id)
            else None
        )
        if clip is not None:
            clip.plugin_name = result.plugin_name
            clip.ai_category = ev.label
            clip.ai_summary = ev.summary or clip.ai_summary
            clip.peak_pressure_kpa = ev.peak_pressure_kpa
            updated_clips += 1
            if ev.label in {"delay", "wet_cough"} and first_suspected_clip_id is None:
                first_suspected_clip_id = clip.id
        elif ev.label != "artifact" and (stream.is_simulated or body.external_result is None):
            clip_code = f"CLIP-A{ev.event_seq:02d}-{uuid.uuid4().hex[:4].upper()}"
            clip = WaveformClip(
                clip_code=clip_code,
                session_id=sess.id,
                patient_id=stream.patient_id,
                stream_id=stream.id,
                marker_id=mk.id if mk else None,
                clip_index=ev.event_seq,
                trigger_time_label=f"EVT#{ev.event_seq} (HW)",
                clock_domain=stream.clock_source,
                hw_ts_start_us=ev.start_hw_ts_us,
                hw_ts_end_us=ev.end_hw_ts_us,
                cursor_sec=1.00,
                window_sec=round(max(1.0, (ev.end_hw_ts_us - ev.start_hw_ts_us) / 1_000_000.0), 3),
                sample_rate_hz=50,
                raw_emg_format=stream.semg_format,
                emg_uv_per_lsb=stream.semg_uv_per_lsb,
                is_simulated=True,
                data_origin="simulated",
                plugin_name=result.plugin_name,
                peak_pressure_kpa=ev.peak_pressure_kpa,
                ai_category=ev.label,
                ai_summary=ev.summary or f"插件 {result.plugin_name} 输出事件 #{ev.event_seq}",
                review_status="pending",
                channels_json=json.dumps(
                    generate_5s_four_channel_clip(
                        category=ev.label,
                        peak_pressure_kpa=ev.peak_pressure_kpa,
                        latency_ms=ev.emd_ms or 360.0,
                        wet_hfr=ev.wet_voice_hfr,
                        seed=ev.event_seq + 300,
                    )
                ),
            )
            db.add(clip)
            db.flush()
            updated_clips += 1
            if mk:
                mk.clip_id = clip.id
            if ev.label in {"delay", "wet_cough"} and first_suspected_clip_id is None:
                first_suspected_clip_id = clip.id

    # Anti-alarm-fatigue rule: only push Alert if consecutive suspected >= 2 or silent aspiration flag
    should_alert = summary.silent_aspiration_flag or (
        summary.max_consecutive_suspected >= CONSECUTIVE_SUSPECT_ALERT_COUNT
    )
    alert_code: Optional[str] = None
    alert_suppressed = False
    if body.create_alerts and patient is not None:
        if should_alert:
            prefix = f"{watermark} " if watermark else ""
            alt = Alert(
                alert_code=f"ALT-ALG-{int(now.timestamp())}-{uuid.uuid4().hex[:4].upper()}",
                patient_id=patient.id,
                device_sn=stream.device_sn,
                session_id=sess.id,
                clip_id=first_suspected_clip_id,
                alert_type="wet_voice_aspiration",
                severity="high" if summary.silent_aspiration_flag else "medium",
                title_family=f"{prefix}进食连续检出疑似吞咽波动（{summary.suspected_count}次）· 建议按黄金三步确认安全",
                title_doctor=(
                    f"{prefix}{summary.swallow_grade}级疑似待复核（{patient.patient_code} · "
                    f"插件 {result.plugin_name} · HFR {summary.max_wet_voice_hfr:.2f}）"
                ),
                detail_text=(
                    f"由算法插件 {result.plugin_name} v{result.plugin_version} 触发（连续疑似 {summary.max_consecutive_suspected} 次，"
                    f"最大湿音比 {summary.max_wet_voice_hfr:.2f}）。{NON_DIAGNOSTIC_DISCLAIMER}"
                ),
                status="PENDING",
                workflow_stage="WAIT_SLP",
            )
            db.add(alt)
            alert_code = alt.alert_code
        elif summary.suspected_count > 0:
            alert_suppressed = True

    db.commit()
    return {
        "analyzed": True,
        "stream_code": stream.stream_code,
        "session_id": sess.id,
        "plugin_name": result.plugin_name,
        "plugin_version": result.plugin_version,
        "recompute_version": stream.recompute_version,
        "updated_clips": updated_clips,
        "is_simulated": stream.is_simulated,
        "data_origin": stream.data_origin,
        "watermark_label": watermark,
        "alert_created": alert_code is not None,
        "alert_code": alert_code,
        "alert_suppressed_anti_fatigue": alert_suppressed,
        "output": result.model_dump(),
    }


@router.get("/{stream_code}", dependencies=[Depends(require_workstation_key)])
def get_recording_stream_detail(stream_code: str, db: Session = Depends(get_db)):
    """查询连续数据流硬件时钟域、32-bit 回绕次数、离线同步/异常断电状态、模拟水印及关联 Marker 切片。"""
    stream = db.query(RecordingStream).filter(RecordingStream.stream_code == stream_code).first()
    if stream is None:
        raise HTTPException(status_code=404, detail=f"连续采集流 {stream_code} 不存在")
    sess = db.query(SwallowSession).filter(SwallowSession.id == stream.session_id).first()

    markers = (
        db.query(StreamMarker)
        .filter(StreamMarker.stream_id == stream.id)
        .order_by(StreamMarker.marker_seq.asc())
        .all()
    )
    return {
        "stream_code": stream.stream_code,
        "idempotency_key": stream.idempotency_key,
        "session_id": stream.session_id,
        "device_sn": stream.device_sn,
        "clock_source": stream.clock_source,
        "hw_ts_start_raw_u32": stream.hw_ts_start_raw_u32,
        "hw_ts_start_us": stream.hw_ts_start_us,
        "hw_ts_end_us": stream.hw_ts_end_us,
        "duration_hw_sec": round((stream.hw_ts_end_us - stream.hw_ts_start_us) / 1_000_000.0, 3),
        "u32_wrap_count": stream.u32_wrap_count,
        "host_utc_anchor": stream.host_utc_anchor.isoformat(),
        "server_received_at": stream.server_received_at.isoformat(),
        "semg_spec": {
            "sample_rate_hz": stream.semg_fs_hz,
            "channels": stream.semg_channels,
            "ch1_site": stream.semg_ch1_site,
            "ch2_site": stream.semg_ch2_site,
            "format": stream.semg_format,
            "uv_per_lsb": stream.semg_uv_per_lsb,
        },
        "pvdf_fs_hz": stream.pvdf_fs_hz,
        "audio_fs_hz": stream.audio_fs_hz,
        "segmentation_mode": stream.segmentation_mode,
        "sync_status": stream.sync_status,
        "is_offline_capture": stream.is_offline_capture,
        "abnormal_shutdown": stream.abnormal_shutdown,
        "recompute_version": stream.recompute_version,
        "algorithm_plugin": sess.algorithm_plugin if sess else "host_marker",
        "is_simulated": stream.is_simulated,
        "data_origin": stream.data_origin,
        "watermark_label": format_data_watermark(stream.is_simulated, stream.data_origin),
        "status": stream.status,
        "markers": [
            {
                "marker_id": m.id,
                "idempotency_key": m.idempotency_key,
                "marker_seq": m.marker_seq,
                "marker_source": m.marker_source,
                "bolus_type": m.bolus_type,
                "raw_hw_ts_u32": m.raw_hw_ts_u32,
                "marker_hw_ts_us": m.marker_hw_ts_us,
                "rest_return_hw_ts_us": m.rest_return_hw_ts_us,
                "clip_id": m.clip_id,
                "note": m.note,
            }
            for m in markers
        ],
    }
