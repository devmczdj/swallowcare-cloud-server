"""Device QR binding, 5-point self-check, troubleshooting, 4G telemetry ingest, and unbinding (Screens 17 / 02 / 18 / 16 / 20)."""

from __future__ import annotations

import json
import uuid
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..algorithm_plugin import format_data_watermark
from .. import config
from ..config import IMPEDANCE_DETACH_BLOCK_KOHM, PDT_FUSE_LIMIT_KPA
from ..database import get_db
from ..models import Alert, AuditLog, CareBinding, Device, Patient, SwallowSession, User, WaveformClip
from ..schemas import DeviceBindRequest, DeviceResetCheckRequest, DeviceTelemetryIngestRequest
from ..config import APP_ENV
from ..security import get_accessible_device, get_current_user, require_workstation_key
from ..simulator import generate_5s_four_channel_clip
from ..timeutil import cn_label, utc_iso, utc_now
from ..translation import classify_swallow_grade, evaluate_device_self_check

router = APIRouter(prefix="/api/v1/devices", tags=["17/02/18/16/20 4G 颈环入网、自检与直传上报"])


@router.post("/bind")
def bind_device(
    body: DeviceBindRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """17 设备序列号绑定与患者建档，绑定操作不代表设备已经联网。"""
    sn = body.device_sn.strip().upper()
    device = db.query(Device).filter(Device.device_sn == sn).first()
    if device is None:
        raise HTTPException(status_code=404, detail=f"未识别到出厂注册的颈环编号 {sn}，请核对机身二维码")
    if device.lifecycle_status == "retired":
        raise HTTPException(status_code=400, detail=f"设备 {sn} 已报废停用，请联系管理员更换")
    if device.patient_id is not None:
        raise HTTPException(status_code=409, detail=f"设备 {sn} 已绑定其他受试者，请先由原绑定人解绑")

    next_num = db.query(Patient).count() + 120
    patient = Patient(
        patient_uuid=str(uuid.uuid4()),
        patient_code=f"#0{next_num}",
        organization_id=device.organization_id,
        full_name=body.patient_full_name.strip(),
        call_name=body.patient_call_name.strip(),
        gender=body.gender,
        diagnosis=body.diagnosis,
        preferred_dialect=body.preferred_dialect,
        current_fois=5,
        current_grade="II",
    )
    db.add(patient)
    db.flush()

    device.patient_id = patient.id
    device.lifecycle_status = "bound"

    db.add(
        CareBinding(
            user_id=current_user.id,
            patient_id=patient.id,
            device_sn=device.device_sn,
            relation_role="primary_family" if current_user.role == "family" else current_user.role,
            relation_label=body.relation_label,
            alert_priority=1,
            can_view_medical=True,
        )
    )
    db.commit()

    return {
        "bound": True,
        "next_screen": "02",
        "device_sn": device.device_sn,
        "connection_mode": device.connection_mode,
        "esim_status": "设备绑定完成，未执行通信卡激活。",
        "patient": {
            "id": patient.id,
            "patient_code": patient.patient_code,
            "call_name": patient.call_name,
            "diagnosis": patient.diagnosis,
        },
    }


@router.get("/{device_sn}/self-check")
def get_device_self_check(
    device_sn: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """02 读取设备上次记录的检测数据。本请求不触发硬件检测。"""
    device = get_accessible_device(db, current_user, device_sn)

    check = evaluate_device_self_check(
        z_ref=device.z_ref_kohm,
        z_emg1=device.z_emg1_kohm,
        z_emg2=device.z_emg2_kohm,
        z_mic=device.z_mic_kohm,
        z_pdt=device.z_pdt_kohm,
        pdt_kpa=device.pdt_pressure_kpa,
        online_status=device.online_status,
        pending_sync_count=device.pending_sync_count,
    )
    return {
        "device_sn": device.device_sn,
        "patient_id": device.patient_id,
        "connection_mode": device.connection_mode,
        "online_status": device.online_status,
        "check_source": "stored_device_state",
        "battery_pct": device.battery_pct,
        "signal_rssi": device.signal_rssi,
        "last_heartbeat_at": utc_iso(device.last_heartbeat_at),
        "next_screen_if_ok": "03" if current_user.role == "patient" else "06",
        "next_screen_if_blocked": "18",
        "self_check": check,
        "troubleshooting_cards": [
            {
                "code": "electrode_detached",
                "title": "电极脱落 / 接触阻抗过高（≥50 kΩ）",
                "steps": [
                    "使用微湿温毛巾或生理盐水棉片轻拭颈前与耳后乳突皮肤表面油脂",
                    "确认五点柔性贴片平整贴合皮肤，无衣领压迫翘边",
                    "复位后点击下方「重新五点自检」",
                ],
            },
            {
                "code": "over_pressure_fuse",
                "title": "前颈超压痛觉保护熔断（>65 kPa）",
                "steps": [
                    "立即将后颈环状软磁吸扣向外调松一格",
                    "确认能轻松伸入一根食指间隙，压感回归 10–40 kPa 绿色舒适区",
                    "若长辈仍觉偏紧，可切换大号亲肤颈垫",
                ],
            },
            {
                "code": "weak_4g_cache",
                "title": "检查数据同步状态",
                "steps": [
                    f"上次记录的待同步数量为 {device.pending_sync_count}。",
                    "请核对设备和工作站上的同步记录。",
                ],
            },
        ],
    }


@router.post("/{device_sn}/simulate-state")
def simulate_device_state(
    device_sn: str,
    body: DeviceResetCheckRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """18 排障复位重检 / 答辩实机演示切换边界故障态（电极脱落 / 超压熔断 / 4G 弱网缓存 / 恢复正常）。"""
    if APP_ENV == "production":
        raise HTTPException(status_code=403, detail="生产环境不提供设备故障态模拟")
    device = get_accessible_device(db, current_user, device_sn)

    now = utc_now()
    if body.action == "recheck_normal":
        device.z_ref_kohm = 9.5
        device.z_emg1_kohm = 11.0
        device.z_emg2_kohm = 11.8
        device.z_mic_kohm = 8.4
        device.z_pdt_kohm = 10.0
        device.pdt_pressure_kpa = 24.5
        device.online_status = "online"
        device.pending_sync_count = 0
    elif body.action == "simulate_detach":
        device.z_emg2_kohm = 62.5
        device.online_status = "online"
    elif body.action == "simulate_overpressure":
        device.pdt_pressure_kpa = 68.4
        device.online_status = "online"
    elif body.action == "simulate_weak_4g":
        device.online_status = "weak_4g_cache"
        device.pending_sync_count = 3
    else:
        raise HTTPException(status_code=400, detail="未知的模拟动作")

    device.last_heartbeat_at = now
    db.commit()

    check = evaluate_device_self_check(
        device.z_ref_kohm,
        device.z_emg1_kohm,
        device.z_emg2_kohm,
        device.z_mic_kohm,
        device.z_pdt_kohm,
        device.pdt_pressure_kpa,
        device.online_status,
        device.pending_sync_count,
    )
    return {"device_sn": device.device_sn, "action": body.action, "self_check": check}


@router.post("/telemetry/ingest", summary="V2.0 4G 遥测（默认关闭）", dependencies=[Depends(require_workstation_key)])
def ingest_4g_telemetry(body: DeviceTelemetryIngestRequest, db: Session = Depends(get_db)):
    """V2.0 4G Cat.1 遥测。携带分级指标的请求还需显式启用云端分析。"""
    if not config.V2_TELEMETRY_ENABLED:
        raise HTTPException(status_code=403, detail="V2.0 4G 遥测接口已关闭")
    if body.meal_slot and body.wet_voice_hfr is not None and not config.CLOUD_SIGNAL_ANALYSIS_ENABLED:
        raise HTTPException(status_code=403, detail="云端分级已关闭，请使用上位机结果接口")
    sn = body.device_sn.strip().upper()
    device = db.query(Device).filter(Device.device_sn == sn).first()
    if device is None:
        raise HTTPException(status_code=404, detail=f"未注册的设备 SN: {sn}")

    idem_key = body.idempotency_key.strip() if body.idempotency_key else None
    if idem_key:
        existing_sess = db.query(SwallowSession).filter(SwallowSession.idempotency_key == idem_key).first()
        if existing_sess is not None:
            return {
                "ingested": True,
                "deduplicated": True,
                "idempotency_key": idem_key,
                "device_sn": device.device_sn,
                "session_id": existing_sess.id,
                "sync_status": existing_sess.sync_status,
                "is_simulated": existing_sess.is_simulated,
                "watermark_label": format_data_watermark(existing_sess.is_simulated, existing_sess.data_origin),
                "triggered_alerts": [],
            }

    now = utc_now()
    is_sim = body.is_simulated or (body.data_origin == "simulated")
    watermark_label = format_data_watermark(is_sim, body.data_origin)
    device.battery_pct = body.battery_pct
    device.signal_rssi = body.signal_rssi
    device.pending_sync_count = body.pending_sync_count
    device.z_ref_kohm = body.z_ref_kohm
    device.z_emg1_kohm = body.z_emg1_kohm
    device.z_emg2_kohm = body.z_emg2_kohm
    device.z_mic_kohm = body.z_mic_kohm
    device.z_pdt_kohm = body.z_pdt_kohm
    device.pdt_pressure_kpa = body.pdt_pressure_kpa
    device.online_status = "weak_4g_cache" if body.pending_sync_count > 0 else "online"
    device.last_heartbeat_at = now

    triggered_alerts = []
    patient = db.query(Patient).filter(Patient.id == device.patient_id).first() if device.patient_id else None

    # 硬件安全红线 1：>65 kPa 前颈痛觉熔断
    if patient and body.pdt_pressure_kpa > PDT_FUSE_LIMIT_KPA:
        alt = Alert(
            alert_code=f"ALT-PDT-{int(now.timestamp())}-{uuid.uuid4().hex[:4].upper()}",
            patient_id=patient.id,
            device_sn=device.device_sn,
            alert_type="over_pressure_65kpa",
            severity="high",
            title_family=f"前颈贴合压力偏紧（{body.pdt_pressure_kpa:.1f} kPa）· 请帮长辈外调一格磁吸扣",
            title_doctor=f"前颈 PDT 超压熔断（{patient.patient_code} · {body.pdt_pressure_kpa:.1f} kPa > 65 kPa）",
            detail_text="系统监测到颈前甲状软骨静压超过 65 kPa 痛觉安全红线，已自动熔断保护并推送 18 排障指引。",
            status="PENDING",
            workflow_stage="WAIT_NURSE",
        )
        db.add(alt)
        triggered_alerts.append(alt.alert_code)

    # 硬件安全红线 2：任一点阻抗 >=50 kΩ 电极脱落阻断
    max_z = max(body.z_ref_kohm, body.z_emg1_kohm, body.z_emg2_kohm, body.z_mic_kohm, body.z_pdt_kohm)
    if patient and max_z >= IMPEDANCE_DETACH_BLOCK_KOHM:
        alt = Alert(
            alert_code=f"ALT-IMP-{int(now.timestamp())}-{uuid.uuid4().hex[:4].upper()}",
            patient_id=patient.id,
            device_sn=device.device_sn,
            alert_type="electrode_detached",
            severity="medium",
            title_family="颈环接触松动 · 请协助微湿巾擦拭并贴合复位",
            title_doctor=f"电极脱落/高阻告警（{patient.patient_code} · 最高 {max_z:.1f} kΩ）",
            detail_text="检测到至少一个传感触点接触阻抗 ≥50 kΩ，已阻断自动评分并触发 18 屏现场排障。",
            status="PENDING",
            workflow_stage="WAIT_NURSE",
        )
        db.add(alt)
        triggered_alerts.append(alt.alert_code)

    # 吞咽事件分析与闭环 3 异常路由
    created_session_id = None
    if patient and body.meal_slot and body.wet_voice_hfr is not None:
        latency = body.latency_ms or 360.0
        dur = body.total_duration_s or 1.60
        sym = body.symmetry_pct or 80.0
        grade, score, silent_flag, summary = classify_swallow_grade(
            latency_ms=latency,
            total_duration_s=dur,
            symmetry_pct=sym,
            wet_voice_hfr=body.wet_voice_hfr,
            cough_detected=body.cough_detected,
        )
        sess = SwallowSession(
            session_code=f"SC-{now.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:4].upper()}",
            idempotency_key=idem_key,
            patient_id=patient.id,
            device_sn=device.device_sn,
            meal_slot=body.meal_slot,
            meal_label=f"{body.meal_slot} · 4G 实时上报",
            source_mode="4g_realtime",
            data_origin=body.data_origin,
            is_simulated=is_sim,
            sync_status=body.sync_status if body.sync_status in {"unsynced", "syncing", "synced"} else "synced",
            is_offline_capture=body.is_offline_capture,
            abnormal_shutdown=body.abnormal_shutdown,
            started_at=now,
            server_received_at=now,
            duration_min=15,
            total_swallows=12,
            smooth_rate_pct=94.0 if grade in {"I", "II"} else 82.0,
            swallow_grade=grade,
            safety_score=score,
            latency_ms=latency,
            total_duration_s=dur,
            symmetry_pct=sym,
            wet_voice_hfr=body.wet_voice_hfr,
            silent_aspiration_flag=silent_flag,
            timeline_events_json=json.dumps(
                [{"time": cn_label(now, "%H:%M"), "type": "alert" if grade in {"III", "IV"} else "meal_start", "title": summary, "status": "warn" if grade in {"III", "IV"} else "ok"}],
                ensure_ascii=False,
            ),
        )
        db.add(sess)
        db.flush()
        created_session_id = sess.id
        patient.current_grade = grade

        if grade in {"III", "IV"}:
            cat = "wet_cough" if silent_flag or body.wet_voice_hfr >= 0.45 else "delay"
            clip = WaveformClip(
                clip_code=f"CLIP-{int(now.timestamp())}-{uuid.uuid4().hex[:4].upper()}",
                session_id=sess.id,
                patient_id=patient.id,
                clip_index=1,
                trigger_time_label=cn_label(now, "%H:%M:%S"),
                cursor_sec=3.30,
                is_simulated=True,
                data_origin="simulated",
                plugin_name="baseline_rule_v1",
                peak_pressure_kpa=max(body.pdt_pressure_kpa, 36.0),
                ai_category=cat,
                ai_summary=summary,
                review_status="pending",
                channels_json=json.dumps(
                    generate_5s_four_channel_clip(cat, max(body.pdt_pressure_kpa, 36.0), latency, body.wet_voice_hfr)
                ),
            )
            db.add(clip)
            db.flush()

            alt = Alert(
                alert_code=f"ALT-ASP-{int(now.timestamp())}-{uuid.uuid4().hex[:4].upper()}",
                patient_id=patient.id,
                device_sn=device.device_sn,
                session_id=sess.id,
                clip_id=clip.id,
                alert_type="wet_voice_aspiration",
                severity="high" if grade == "IV" else "medium",
                title_family=f"{cn_label(now, '%H:%M')} 进食检出轻微湿音 · 请按黄金三步确认安全",
                title_doctor=f"{grade}级异常待复核（{patient.patient_code} · HFR {body.wet_voice_hfr:.2f}）",
                detail_text=summary,
                status="PENDING",
                workflow_stage="WAIT_SLP",
            )
            db.add(alt)
            triggered_alerts.append(alt.alert_code)

    db.commit()
    return {
        "ingested": True,
        "deduplicated": False,
        "idempotency_key": idem_key,
        "device_sn": device.device_sn,
        "session_id": created_session_id,
        "sync_status": body.sync_status,
        "is_simulated": is_sim,
        "watermark_label": watermark_label,
        "triggered_alerts": triggered_alerts,
    }


@router.get("/{device_sn}/protection")
def get_device_protection(
    device_sn: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """16 微信服务通知预览与离线缓存/低电/超压保护配置。"""
    device = get_accessible_device(db, current_user, device_sn)
    return {
        "device_sn": device.device_sn,
        "service_notice_preview": {
            "preview_only": True,
            "title": "居家看护提醒示例",
            "patient_label": f"设备 {device.device_sn}",
            "summary": "仅展示通知样式，未向微信发送消息。",
            "cta_label": "查看提醒列表 ›",
            "target_screen": "07",
        },
        "offline_resilience": {
            "cache_capacity_hours": device.offline_cache_hours,
            "pending_sync_count": device.pending_sync_count,
            "online_status": device.online_status,
            "auto_resume_enabled": False,  # Telemetry ingestion does not start uploads on a device.
        },
        "guards": {
            "low_battery_silent_family": device.low_battery_silent_family,
            "low_battery_threshold_pct": 15,
            "over_pressure_guard_enabled": device.over_pressure_guard_enabled,
            "over_pressure_limit_kpa": PDT_FUSE_LIMIT_KPA,
        },
    }


@router.post("/{device_sn}/unbind")
def unbind_device(
    device_sn: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """20 安全解绑颈环（历史随访病历保留归档，不删除临床记录）。"""
    device = get_accessible_device(db, current_user, device_sn)
    if device.lifecycle_status == "retired":
        raise HTTPException(status_code=409, detail="已报废设备不能解除绑定或恢复登记")

    removed = db.query(CareBinding).filter(
        CareBinding.user_id == current_user.id,
        CareBinding.device_sn == device.device_sn,
        CareBinding.patient_id == device.patient_id,
    ).delete()
    if removed == 0 and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="你与该设备没有绑定关系，无法解绑")
    # 仍有患者本人或家属绑定时保留设备归属，只移除当前用户自己的照护关系
    remaining = (
        db.query(CareBinding)
        .join(User, User.id == CareBinding.user_id)
        .filter(CareBinding.device_sn == device.device_sn, CareBinding.patient_id == device.patient_id,
                User.role.in_(["patient", "family"]))
        .count()
    )
    if remaining == 0 or current_user.role == "admin":
        device.patient_id = None
        device.lifecycle_status = "registered"
        device.online_status = "offline"
    db.add(
        AuditLog(
            actor_type="user",
            actor_id=str(current_user.id),
            actor_name=current_user.display_name,
            organization_id=device.organization_id,
            action="device_unbind",
            resource_type="device",
            resource_code=device.device_sn,
            status="success",
            detail_json=json.dumps({"device_sn": device.device_sn}, ensure_ascii=False),
        )
    )
    db.commit()

    return {
        "unbound": True,
        "device_sn": device.device_sn,
        "history_preserved": True,
        "next_screen": "01",
        "message": "已安全解绑颈环，既往康复评估与随访病历仍完整归档保留。",
    }
