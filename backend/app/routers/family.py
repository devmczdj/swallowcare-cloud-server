"""Family Guardian endpoints (Screens 06 / 07 / 08 / 15 / 25 / 26 / 27 / 28)."""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    Alert,
    CareBinding,
    CareMessage,
    ClinicalScale,
    DailyCheckin,
    Device,
    Patient,
    Prescription,
    SwallowSession,
    User,
)
from ..schemas import (
    AlertClaimOrResolveRequest,
    CareCircleMemberRequest,
    FamilyVoicePushRequest,
    NurseMessageRequest,
)
from ..security import get_accessible_patient, get_current_user, require_roles
from ..translation import IDDSI_LIQUID_MAP, compute_thickener_recipe

router = APIRouter(prefix="/api/v1/family", tags=["06-08/15/25-28 照护家人远程看护端"])


def _get_patient_or_404(db: Session, patient_id: int, user: User, *, require_medical: bool = False) -> Patient:
    return get_accessible_patient(db, user, patient_id, "未找到受监护长辈档案", require_medical=require_medical)


@router.get("/{patient_id}/dashboard")
def get_family_dashboard(
    patient_id: int,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """06 远程在线看护首页。"""
    patient = _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    device = db.query(Device).filter(Device.patient_id == patient.id).first()
    sessions = (
        db.query(SwallowSession)
        .filter(SwallowSession.patient_id == patient.id)
        .order_by(SwallowSession.started_at.desc())
        .limit(6)
        .all()
    )
    active_alert = (
        db.query(Alert)
        .filter(Alert.patient_id == patient.id, Alert.status.in_(["PENDING", "CLAIMED"]))
        .order_by(Alert.created_at.desc())
        .first()
    )
    checkin = (
        db.query(DailyCheckin)
        .filter(DailyCheckin.patient_id == patient.id)
        .order_by(DailyCheckin.checkin_date.desc())
        .first()
    )

    smooth_avg = round(sum(s.smooth_rate_pct for s in sessions) / len(sessions), 1) if sessions else 94.0
    total_swallows = sum(s.total_swallows for s in sessions[:4])

    return {
        "patient": {
            "id": patient.id,
            "call_name": patient.call_name,
            "diagnosis": patient.diagnosis,
        },
        "device_status": {
            "device_sn": device.device_sn if device else "",
            "online_status": device.online_status if device else "offline",
            "battery_pct": device.battery_pct if device else 0,
            "pdt_pressure_kpa": device.pdt_pressure_kpa if device else 0.0,
            "network_badge": "4G 实时在线（免蓝牙）" if (device and device.online_status == "online") else "弱网缓存中",
        },
        "kpi": {
            "smooth_rate_pct": smooth_avg,
            "total_swallows_today": total_swallows,
            "thickened_cups_today": f"{checkin.thickened_cups}/{checkin.thickened_cups_goal}" if checkin else "0/6",
            "oral_hygiene_done": checkin.oral_hygiene_done if checkin else False,
        },
        "active_alert": {
            "alert_id": active_alert.id,
            "alert_code": active_alert.alert_code,
            "severity": active_alert.severity,
            "title": active_alert.title_family,
            "status": active_alert.status,
            "claimed_by_name": active_alert.claimed_by_name,
        } if active_alert else None,
        "meal_timeline": [
            {
                "session_id": s.id,
                "meal_slot": s.meal_slot,
                "meal_label": s.meal_label,
                "time_str": s.started_at.strftime("%H:%M"),
                "smooth_rate_pct": s.smooth_rate_pct,
                "has_warning": s.swallow_grade in {"III", "IV"},
            }
            for s in reversed(sessions[:4])
        ],
        "trend_7d": [
            {"day": "D8", "smooth_pct": 76},
            {"day": "D9", "smooth_pct": 81},
            {"day": "D10", "smooth_pct": 84},
            {"day": "D11", "smooth_pct": 87},
            {"day": "D12", "smooth_pct": 89},
            {"day": "D13", "smooth_pct": 91},
            {"day": "今日", "smooth_pct": smooth_avg},
        ],
    }


@router.get("/{patient_id}/sessions/{session_id}")
def get_family_session_detail(
    patient_id: int,
    session_id: int,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """25 单餐吞咽详情与通俗化事件时间轴（严守家属端零复杂示波器网格边界）。"""
    _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    sess = (
        db.query(SwallowSession)
        .filter(SwallowSession.id == session_id, SwallowSession.patient_id == patient_id)
        .first()
    )
    if sess is None:
        raise HTTPException(status_code=404, detail="未找到该餐次记录")
    return {
        "session_id": sess.id,
        "session_code": sess.session_code,
        "meal_label": sess.meal_label,
        "started_at": sess.started_at.strftime("%Y-%m-%d %H:%M"),
        "duration_min": sess.duration_min,
        "total_swallows": sess.total_swallows,
        "smooth_rate_pct": sess.smooth_rate_pct,
        "iddsi_food_tag": sess.iddsi_food_tag,
        "events": json.loads(sess.timeline_events_json or "[]"),
    }


@router.get("/{patient_id}/alerts")
def list_family_alerts(
    patient_id: int,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """07 呛水黄金三步急救 SOP 与多家属防重拨协同回执。"""
    _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    alerts = (
        db.query(Alert)
        .filter(Alert.patient_id == patient_id)
        .order_by(Alert.created_at.desc())
        .limit(10)
        .all()
    )
    return {
        "golden_three_steps": [
            {"step": 1, "title": "立即停水 · 扶正微低头", "desc": "停止进食饮水，协助长辈坐直并下巴微收，严禁仰头"},
            {"step": 2, "title": "深吸气轻咳 · 发“啊”音自查", "desc": "引导轻咳两声清嗓，听发声是否清亮无湿漉漉水泡音"},
            {"step": 3, "title": "汤水补半勺增稠粉 · 休息再饮", "desc": "确认气息平稳后，后续饮水务必调至浓米汤状并改用小勺"},
        ],
        "prohibition_badge": "严禁仰头或用力拍背（防异物深坠气道）",
        "alerts": [
            {
                "alert_id": a.id,
                "alert_code": a.alert_code,
                "alert_type": a.alert_type,
                "severity": a.severity,
                "title": a.title_family,
                "detail_text": a.detail_text,
                "status": a.status,
                "claimed_by_user_id": a.claimed_by_user_id,
                "claimed_by_name": a.claimed_by_name,
                "claimed_at": a.claimed_at.isoformat() if a.claimed_at else None,
                "resolved_at": a.resolved_at.isoformat() if a.resolved_at else None,
                "resolution_note": a.resolution_note,
                "created_at": a.created_at.isoformat(),
            }
            for a in alerts
        ],
    }


@router.post("/alerts/{alert_id}/action")
def family_alert_action(
    alert_id: int,
    body: AlertClaimOrResolveRequest,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """07 分布式协同抢单锁：主照护人认领后锁单防重复惊扰老人；确认安全后回写 25 餐次轴与 32 MDT 工单。"""
    alert = db.query(Alert).filter(Alert.id == alert_id).first()
    if alert is None:
        raise HTTPException(status_code=404, detail="告警不存在")
    _get_patient_or_404(db, alert.patient_id, current_user, require_medical=True)

    now = datetime.utcnow()
    if body.action == "claim":
        if alert.status == "CLAIMED" and alert.claimed_by_user_id != current_user.id:
            return {
                "locked_by_other": True,
                "status": alert.status,
                "claimed_by_name": alert.claimed_by_name,
                "message": f"{alert.claimed_by_name} 已正在联系长辈处理，系统已自动静默锁单，避免多人重复致电惊扰老人。",
            }
        alert.status = "CLAIMED"
        alert.claimed_by_user_id = current_user.id
        alert.claimed_by_name = current_user.display_name
        alert.claimed_at = now
        db.commit()
        return {
            "locked_by_other": False,
            "status": alert.status,
            "claimed_by_name": alert.claimed_by_name,
            "message": "您已认领本次跟进，其余家属端已自动静默锁定。",
        }

    if body.action == "resolve":
        alert.status = "RESOLVED"
        if not alert.claimed_by_user_id:
            alert.claimed_by_user_id = current_user.id
            alert.claimed_by_name = current_user.display_name
            alert.claimed_at = now
        alert.resolved_at = now
        alert.resolution_note = body.resolution_note

        # 同步回写至单餐事件时间轴（25 屏）
        if alert.session_id:
            sess = db.query(SwallowSession).filter(SwallowSession.id == alert.session_id).first()
            if sess:
                events = json.loads(sess.timeline_events_json or "[]")
                events.append({
                    "time": now.strftime("%H:%M"),
                    "type": "care",
                    "title": f"{current_user.display_name} 已确认安全：{body.resolution_note}",
                    "status": "ok",
                })
                sess.timeline_events_json = json.dumps(events, ensure_ascii=False)

        db.commit()
        return {
            "resolved": True,
            "status": alert.status,
            "resolution_note": alert.resolution_note,
            "synced_to_session": alert.session_id is not None,
        }

    raise HTTPException(status_code=400, detail="action 仅支持 claim 或 resolve")


@router.get("/{patient_id}/trends")
def get_family_trends(
    patient_id: int,
    range_days: int = Query(default=14, ge=7, le=30),
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """08 14 日康复轨迹、舒适度均值、EAT-10 同步与随访医嘱笺。"""
    patient = _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    rx = (
        db.query(Prescription)
        .filter(Prescription.patient_id == patient.id, Prescription.is_active == True)  # noqa: E712
        .order_by(Prescription.version_id.desc())
        .first()
    )
    comfort_rows = (
        db.query(ClinicalScale)
        .filter(ClinicalScale.patient_id == patient.id, ClinicalScale.scale_type == "COMFORT_7PT")
        .order_by(ClinicalScale.created_at.desc())
        .limit(14)
        .all()
    )
    eat10_rows = (
        db.query(ClinicalScale)
        .filter(ClinicalScale.patient_id == patient.id, ClinicalScale.scale_type == "EAT_10")
        .order_by(ClinicalScale.created_at.asc())
        .all()
    )
    care_count = (
        db.query(CareBinding)
        .filter(
            CareBinding.patient_id == patient.id,
            CareBinding.relation_role.in_(["primary_family", "collab_family", "caregiver"]),
        )
        .count()
    )

    comfort_avg = round(sum(r.score_value for r in comfort_rows) / len(comfort_rows), 1) if comfort_rows else 6.2
    liq_info = IDDSI_LIQUID_MAP.get(rx.iddsi_liquid_level if rx else 2, IDDSI_LIQUID_MAP[2])

    return {
        "range_days": range_days,
        "trajectory_14d": [
            {"day": "D01", "smooth_pct": 42, "milestone": "出院基线建档"},
            {"day": "D04", "smooth_pct": 58, "milestone": ""},
            {"day": "D07", "smooth_pct": 72, "milestone": "启用 IDDSI 2 + CTAR"},
            {"day": "D10", "smooth_pct": 81, "milestone": ""},
            {"day": "D14", "smooth_pct": 88, "milestone": "当前稳步向好"},
        ],
        "diet_progress": {
            "iddsi_code": liq_info["clinical_code"],
            "texture": liq_info["elder_texture"],
            "bolus_limit_ml": rx.bolus_limit_ml if rx else 5,
            "prescription_version": rx.version_id if rx else 1,
        },
        "comfort_14d_avg": comfort_avg,
        "eat10_history": [
            {"date": r.created_at.strftime("%m-%d"), "score": int(r.score_value), "label": r.grade_label}
            for r in eat10_rows
        ],
        "followup_order": {
            "doctor": rx.signed_by_doctor if rx else "李哲康主任医师",
            "followup_date": rx.followup_date if rx else "2026-11-27 09:00",
            "hospital": patient.hospital_name,
            "note": rx.doctor_note if rx else "",
        },
        "care_circle_count": max(1, care_count),
    }


@router.get("/{patient_id}/voice-and-spoon")
def get_voice_and_spoon(
    patient_id: int,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """15 餐前粤语叮嘱历史（含已收听回执）+ 三态白瓷勺挂勺核验标准 + 护师反馈条。"""
    patient = _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    rx = (
        db.query(Prescription)
        .filter(Prescription.patient_id == patient.id, Prescription.is_active == True)  # noqa: E712
        .order_by(Prescription.version_id.desc())
        .first()
    )
    voices = (
        db.query(CareMessage)
        .filter(CareMessage.patient_id == patient.id, CareMessage.channel == "family_voice")
        .order_by(CareMessage.created_at.desc())
        .limit(10)
        .all()
    )
    latest_nurse = (
        db.query(CareMessage)
        .filter(
            CareMessage.patient_id == patient.id,
            CareMessage.channel == "nurse_chat",
            CareMessage.sender_role == "nurse",
        )
        .order_by(CareMessage.created_at.desc())
        .first()
    )
    liq = IDDSI_LIQUID_MAP.get(rx.iddsi_liquid_level if rx else 2, IDDSI_LIQUID_MAP[2])

    return {
        "preset_phrases": [
            "老豆，汤要加半平勺增稠粉搅匀，小口慢慢饮啊",
            "记得坐直身子，下巴微收再吞，唔使急",
            "吃完饭靠坐半个钟，再漱漱口更舒服",
        ],
        "voice_messages": [
            {
                "id": v.id,
                "sender_name": v.sender_name,
                "content_text": v.content_text,
                "audio_duration_sec": v.audio_duration_sec,
                "created_at": v.created_at.strftime("%H:%M"),
                "played_at": v.played_at.strftime("%H:%M") if v.played_at else None,
                "receipt_label": f"{v.played_at.strftime('%H:%M')} 爸爸已收听" if v.played_at else "已推送至长辈首页，待收听",
            }
            for v in voices
        ],
        "spoon_standard": {
            "target_iddsi": liq["clinical_code"],
            "target_texture": liq["elder_texture"],
            "states": [
                {"state": "too_thin", "label": "过稀（不达标）", "desc": "水滴迅速散落，几乎不挂勺，易呛咳"},
                {"state": "optimal", "label": f"达标 · {liq['elder_texture']}", "desc": liq["spoon_behavior"]},
                {"state": "too_thick", "label": "过稠（偏干）", "desc": "粘勺成团难滑落，吞咽费力易残留"},
            ],
        },
        "nurse_latest_feedback": {
            "sender_name": latest_nurse.sender_name,
            "content_text": latest_nurse.content_text,
            "created_at": latest_nurse.created_at.strftime("%m-%d %H:%M"),
        } if latest_nurse else None,
    }


@router.post("/voice-push")
def push_family_voice(
    body: FamilyVoicePushRequest,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """闭环 2：家属 15 录制粤语/普通话叮嘱，实时推送至长辈端 03 首页。"""
    _get_patient_or_404(db, body.patient_id, current_user)
    msg = CareMessage(
        patient_id=body.patient_id,
        channel="family_voice",
        sender_role="family",
        sender_name=current_user.display_name,
        content_text=body.content_text,
        audio_duration_sec=body.audio_duration_sec,
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return {
        "pushed": True,
        "message_id": msg.id,
        "receipt_label": "已实时推送至长辈首页语音卡，待收听",
    }


@router.get("/{patient_id}/thickener-calculator")
def get_thickener_calculator(
    patient_id: int,
    volume_ml: int = Query(default=200, ge=50, le=500),
    drink_type: str = Query(default="温水"),
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """27 居家安全食谱库与增稠粉配比动态计算器（自动锁定 31 医师最新 IDDSI 处方）。"""
    patient = _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    rx = (
        db.query(Prescription)
        .filter(Prescription.patient_id == patient.id, Prescription.is_active == True)  # noqa: E712
        .order_by(Prescription.version_id.desc())
        .first()
    )
    level = rx.iddsi_liquid_level if rx else 2
    calc = compute_thickener_recipe(level, volume_ml, drink_type)
    liq = IDDSI_LIQUID_MAP.get(level, IDDSI_LIQUID_MAP[2])

    return {
        "locked_prescription_version": rx.version_id if rx else 1,
        "calculator": calc,
        "drink_options": ["温水", "冬瓜汤", "牛奶", "豆浆", "淡茶"],
        "volume_presets_ml": [100, 150, 200, 300],
        "safe_recipes": [
            {"meal": "早餐", "name": "嫩蒸水蛋 + 浓米汤", "texture_tag": liq["elder_texture"], "tip": "蛋液过筛蒸嫩，汤品按配比加粉"},
            {"meal": "午餐", "name": "嫩豆腐脑 + 细碎清蒸鱼肉泥 + 稠冬瓜汤", "texture_tag": liq["elder_texture"], "tip": "鱼刺彻底挑净，不汤泡饭"},
            {"meal": "晚餐", "name": "山药南瓜浓羹 + 软烂青菜泥", "texture_tag": liq["elder_texture"], "tip": "小瓷勺进食，饭后靠坐 30 分钟"},
        ],
        "forbidden_list": liq["avoid_foods"],
    }


@router.get("/{patient_id}/care-circle")
def get_care_circle(
    patient_id: int,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """26 照护协同圈、亲情邀请与告警值班分工。"""
    patient = _get_patient_or_404(db, patient_id, current_user)
    bindings = (
        db.query(CareBinding)
        .filter(
            CareBinding.patient_id == patient.id,
            CareBinding.relation_role.in_(["primary_family", "collab_family", "caregiver"]),
        )
        .order_by(CareBinding.alert_priority.asc())
        .all()
    )
    members = []
    for b in bindings:
        u = db.query(User).filter(User.id == b.user_id).first()
        members.append({
            "binding_id": b.id,
            "name": u.display_name if u else b.relation_label,
            "relation_role": b.relation_role,
            "relation_label": b.relation_label,
            "alert_priority": b.alert_priority,
            "can_view_medical": b.can_view_medical,
        })
    return {
        "patient_call_name": patient.call_name,
        "escalation_policy": "主照护人首响，3 分钟未认领自动升级呼叫协同家属；任一人认领后其余成员自动静默锁单防重复致电。",
        "invite_share_code": f"SC-INV-{patient.patient_code.replace('#', '')}",
        "members": members,
    }


@router.post("/care-circle/invite")
def invite_care_member(
    body: CareCircleMemberRequest,
    current_user: User = Depends(require_roles("family", "admin")),
    db: Session = Depends(get_db),
):
    """26 新增照护协同圈成员（支持主照护 / 协同家属 / 护工权限隔离）。"""
    patient = _get_patient_or_404(db, body.patient_id, current_user)
    device = db.query(Device).filter(Device.patient_id == patient.id).first()
    new_user = User(
        openid=f"wx_invited_{int(datetime.utcnow().timestamp())}_{body.member_name}",
        role="family",
        display_name=body.member_name,
    )
    db.add(new_user)
    db.flush()

    binding = CareBinding(
        user_id=new_user.id,
        patient_id=patient.id,
        device_sn=device.device_sn if device else "NS-0108",
        relation_role=body.relation_role,
        relation_label=body.relation_label,
        alert_priority=body.alert_priority,
        can_view_medical=body.can_view_medical,
    )
    db.add(binding)
    db.commit()
    return {
        "added": True,
        "member": {
            "binding_id": binding.id,
            "name": new_user.display_name,
            "relation_role": binding.relation_role,
            "relation_label": binding.relation_label,
            "alert_priority": binding.alert_priority,
            "can_view_medical": binding.can_view_medical,
        },
    }


@router.get("/{patient_id}/followup-and-chat")
def get_followup_and_chat(
    patient_id: int,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """28 门诊复诊预约摘要单 + 延续护师异步留言板。"""
    patient = _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    rx = (
        db.query(Prescription)
        .filter(Prescription.patient_id == patient.id, Prescription.is_active == True)  # noqa: E712
        .order_by(Prescription.version_id.desc())
        .first()
    )
    latest_eat10 = (
        db.query(ClinicalScale)
        .filter(ClinicalScale.patient_id == patient.id, ClinicalScale.scale_type == "EAT_10")
        .order_by(ClinicalScale.created_at.desc())
        .first()
    )
    latest_comfort = (
        db.query(ClinicalScale)
        .filter(ClinicalScale.patient_id == patient.id, ClinicalScale.scale_type == "COMFORT_7PT")
        .order_by(ClinicalScale.created_at.desc())
        .first()
    )
    alert_cnt = db.query(Alert).filter(Alert.patient_id == patient.id).count()
    msgs = (
        db.query(CareMessage)
        .filter(CareMessage.patient_id == patient.id, CareMessage.channel == "nurse_chat")
        .order_by(CareMessage.created_at.asc())
        .all()
    )

    liq = IDDSI_LIQUID_MAP.get(rx.iddsi_liquid_level if rx else 2, IDDSI_LIQUID_MAP[2])
    return {
        "followup_card": {
            "hospital": patient.hospital_name,
            "department": "吞咽障碍康复随访门诊",
            "doctor": rx.signed_by_doctor if rx else "李哲康主任医师",
            "followup_date": rx.followup_date if rx else "2026-11-27 09:00",
        },
        "portable_summary_14d": {
            "smooth_rate_change": "42% → 88%（稳步提升）",
            "total_alerts": alert_cnt,
            "latest_eat10": latest_eat10.grade_label if latest_eat10 else "待自评",
            "latest_comfort": latest_comfort.grade_label if latest_comfort else "6.2/7.0",
            "active_iddsi": liq["clinical_code"],
        },
        "nurse_messages": [
            {
                "id": m.id,
                "sender_role": m.sender_role,
                "sender_name": m.sender_name,
                "content_text": m.content_text,
                "image_tag": m.image_tag,
                "created_at": m.created_at.strftime("%m-%d %H:%M"),
            }
            for m in msgs
        ],
    }


@router.post("/nurse-message")
def send_nurse_message(
    body: NurseMessageRequest,
    current_user: User = Depends(require_roles("family", "admin")),
    db: Session = Depends(get_db),
):
    """28 -> 32 家属向延续护师异步提问/传挂勺照，自动在医护端 32 生成护师回访工单。"""
    patient = _get_patient_or_404(db, body.patient_id, current_user)
    device = db.query(Device).filter(Device.patient_id == patient.id).first()
    msg = CareMessage(
        patient_id=patient.id,
        channel="nurse_chat",
        sender_role="family",
        sender_name=current_user.display_name,
        content_text=body.content_text,
        image_tag=body.image_tag,
    )
    db.add(msg)

    ticket = Alert(
        alert_code=f"ALT-MSG-{int(datetime.utcnow().timestamp())}-{uuid.uuid4().hex[:4].upper()}",
        patient_id=patient.id,
        device_sn=device.device_sn if device else "NS-0108",
        alert_type="nurse_message",
        severity="info",
        title_family="已向林清婉延续护师发起留言，待回复",
        title_doctor=f"家属留言待回访（{patient.patient_code} · {body.image_tag or '居家照护咨询'}）",
        detail_text=body.content_text,
        status="PENDING",
        workflow_stage="WAIT_NURSE",
    )
    db.add(ticket)
    db.commit()
    return {"sent": True, "message_id": msg.id, "mdt_ticket_code": ticket.alert_code}
