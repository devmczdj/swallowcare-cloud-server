"""Family Guardian endpoints (Screens 06 / 07 / 08 / 15 / 25 / 26 / 27 / 28)."""

from __future__ import annotations

import json
import uuid
from collections import defaultdict
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, update
from sqlalchemy.orm import Session

from ..care_messages import exchange_message, recent_window
from ..checkins import FAMILY_FOLLOWUP, checkin_on, checkin_snapshot, family_reporters
from ..config import APP_ENV
from ..database import get_db
from ..followups import FOLLOWUP_TIMEZONE, followup_for, followup_label
from ..models import (
    Alert,
    CareBinding,
    CareMessage,
    CareMessageLink,
    ClinicalScale,
    DailyCheckin,
    MealObservation,
    MealObservationLink,
    Patient,
    Prescription,
    SwallowSession,
    User,
)
from ..patient_invite import create_patient_self_invite
from ..patient_profile import current_device, device_status_label, scale_submitter_meta
from ..schemas import (
    AlertClaimOrResolveRequest,
    CareCircleMemberRequest,
    FamilyVoicePushRequest,
    NurseMessageRequest,
)
from ..security import CLINICIAN_ROLES, get_accessible_patient, require_roles, require_verified_clinician
from ..timeutil import cn_date_key, cn_window_start, cn_label, utc_iso, utc_now
from ..translation import IDDSI_LIQUID_MAP, compute_thickener_recipe

router = APIRouter(prefix="/api/v1/family", tags=["06-08/15/25-28 照护家人远程看护端"])


def _clinical_sessions(db: Session, patient_id: int, days: int, now: datetime) -> list[SwallowSession]:
    return db.query(SwallowSession).filter(
        SwallowSession.patient_id == patient_id,
        SwallowSession.started_at >= cn_window_start(now, days),
        SwallowSession.started_at <= now,
    ).order_by(SwallowSession.started_at.asc(), SwallowSession.id.asc()).all()


def _scales_in_window(db: Session, patient_id: int, start: datetime, now: datetime):
    return db.query(ClinicalScale).filter(
        ClinicalScale.patient_id == patient_id, ClinicalScale.created_at.between(start, now),
    )


def _smooth_trajectory(sessions: list[SwallowSession]) -> list[dict]:
    groups = defaultdict(list)
    for session in sessions:
        if session.smooth_rate_pct is not None:
            date = cn_date_key(session.started_at)
            groups[date].append(session.smooth_rate_pct)
    return [{"day": date, "smooth_pct": round(sum(values) / len(values), 1)} for date, values in groups.items()]


def _get_patient_or_404(db: Session, patient_id: int, user: User, *, require_medical: bool = False) -> Patient:
    if require_medical and user.role in CLINICIAN_ROLES:
        require_verified_clinician(user)
    return get_accessible_patient(db, user, patient_id, "未找到受监护长辈档案", require_medical=require_medical)


def _family_alerts(db: Session, patient_id: int):
    # Questions sent to the care team belong in the chat, never in the family's call queue.
    return db.query(Alert).filter(Alert.patient_id == patient_id, Alert.alert_type != "nurse_message")


def _open_family_alerts(query):
    return query.filter(Alert.workflow_stage != "CLOSED", Alert.status.in_(["PENDING", "CLAIMED"]))


@router.get("/{patient_id}/dashboard")
def get_family_dashboard(
    patient_id: int,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """06 家属看护首页，展示已同步的记录。"""
    patient = _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    device = current_device(db, patient.id)
    now = utc_now()
    today = cn_date_key(now)
    week = _clinical_sessions(db, patient.id, 7, now)
    sessions = [s for s in week if cn_date_key(s.started_at) == today]
    trajectory = _smooth_trajectory(week)
    active_alert = (
        _open_family_alerts(_family_alerts(db, patient.id))
        .order_by(Alert.alert_type == FAMILY_FOLLOWUP, Alert.created_at.desc(), Alert.id.desc())
        .first()
    )
    checkin = checkin_on(db, patient.id, today)

    smooth_avg = trajectory[-1]["smooth_pct"] if trajectory and trajectory[-1]["day"] == today else None
    total_swallows = sum(s.total_swallows for s in sessions)

    return {
        "patient": {
            "id": patient.id,
            "call_name": patient.call_name,
            "diagnosis": patient.diagnosis,
        },
        "today_checkin": checkin_snapshot(db, checkin),
        "device_status": {
            "has_device": device is not None,
            "connection_mode": device.connection_mode if device else None,
            "last_heartbeat_at": utc_iso(device.last_heartbeat_at) if device else None,
            "device_sn": device.device_sn if device else "",
            "online_status": device.online_status if device else "offline",
            "battery_pct": device.battery_pct if device else 0,
            "pdt_pressure_kpa": device.pdt_pressure_kpa if device else 0.0,
            "network_badge": device_status_label(device),
        },
        "kpi": {
            "smooth_rate_pct": smooth_avg,
            "total_swallows_today": total_swallows,
            "thickened_cups_today": f"{checkin.thickened_cups}/{checkin.thickened_cups_goal}",
            "oral_hygiene_done": checkin.oral_hygiene_done,
        },
        "active_alert": {
            "alert_id": active_alert.id,
            "alert_type": active_alert.alert_type,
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
                "time_str": cn_label(s.started_at, "%H:%M"),
                "smooth_rate_pct": s.smooth_rate_pct,
                "has_warning": s.swallow_grade in {"III", "IV"},
            }
            for s in sessions[-4:]
        ],
        "trend_7d": trajectory,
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
        "started_at": cn_label(sess.started_at, "%Y-%m-%d %H:%M"),
        "started_at_iso": utc_iso(sess.started_at),
        "duration_min": sess.duration_min,
        "total_swallows": sess.total_swallows,
        "smooth_rate_pct": sess.smooth_rate_pct,
        "iddsi_food_tag": sess.iddsi_food_tag,
        "events": json.loads(sess.timeline_events_json or "[]"),
    }


@router.get("/{patient_id}/alerts")
def list_family_alerts(
    patient_id: int,
    page_size: int = Query(default=10, ge=1, le=50),
    before_alert_id: int | None = Query(default=None, gt=0),
    open_only: bool = False,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """07 家属提醒与跟进。患者主动请求和设备告警按类型区分。"""
    _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    query = _family_alerts(db, patient_id)
    pending = _open_family_alerts(query)
    alerts, cursor = recent_window(pending if open_only else query, Alert, page_size, before_alert_id, anchors=query)
    family_ids = [a.id for a in alerts if a.alert_type == FAMILY_FOLLOWUP]
    meals = {}
    if family_ids:
        linked = db.query(MealObservationLink.alert_id, DailyCheckin.checkin_date, MealObservation.meal_slot).join(
            MealObservation, MealObservation.id == MealObservationLink.entry_id,
        ).join(DailyCheckin, DailyCheckin.id == MealObservation.checkin_id).filter(
            MealObservationLink.alert_id.in_(family_ids), MealObservationLink.source == "patient",
            DailyCheckin.patient_id == patient_id,
        ).distinct()
        meals = {key: {"checkin_date": date, "meal_slot": slot} for key, date, slot in linked}
    # Legacy page-level copy must never be presented as instructions for an ordinary family request.
    clinical_only = bool(alerts) and all(a.alert_type == "wet_voice_aspiration" for a in alerts)
    return {
        "patient_id": patient_id,
        "pending_total": pending.count(),
        "next_before_alert_id": cursor,
        "golden_three_steps": [
            {"step": 1, "title": "立即停水 · 扶正微低头", "desc": "停止进食饮水，协助长辈坐直并下巴微收，严禁仰头"},
            {"step": 2, "title": "深吸气轻咳 · 发“啊”音自查", "desc": "引导轻咳两声清嗓，听发声是否清亮无湿漉漉水泡音"},
            {"step": 3, "title": "汤水补半勺增稠粉 · 休息再饮", "desc": "确认气息平稳后，后续饮水务必调至浓米汤状并改用小勺"},
        ] if clinical_only else [],
        "prohibition_badge": "严禁仰头或用力拍背（防异物深坠气道）" if clinical_only else "",
        "alerts": [
            {
                "alert_id": a.id,
                "patient_id": a.patient_id,
                "alert_code": a.alert_code,
                "alert_type": a.alert_type,
                **meals.get(a.id, {}),
                "severity": a.severity,
                "title": a.title_family,
                "detail_text": a.detail_text,
                "status": a.status,
                "claimed_by_user_id": a.claimed_by_user_id,
                "claimed_by_name": a.claimed_by_name,
                "claimed_at": utc_iso(a.claimed_at),
                "resolved_at": utc_iso(a.resolved_at),
                "resolution_note": a.resolution_note,
                "created_at": utc_iso(a.created_at),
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
    """07 先认领再跟进。仅认领人可以记录处理结果。"""
    alert = db.query(Alert).filter(Alert.id == alert_id).first()
    if alert is None:
        raise HTTPException(status_code=404, detail="告警不存在")
    _get_patient_or_404(db, alert.patient_id, current_user, require_medical=True)
    if body.patient_id is not None and body.patient_id != alert.patient_id:
        raise HTTPException(status_code=422, detail="提醒与当前患者不一致")
    if alert.alert_type == "nurse_message":
        raise HTTPException(status_code=409, detail="家属留言由医护在回访工单中回复")
    if alert.alert_type == FAMILY_FOLLOWUP:
        if not family_reporters(db, alert.patient_id).filter(User.id == current_user.id).first():
            raise HTTPException(status_code=403, detail="本人请求的餐次跟进仅由授权家属处理")

    now = utc_now()
    identity = {"patient_id": alert.patient_id, "alert_id": alert.id}
    open_alert = (
        update(Alert)
        .where(Alert.id == alert_id, Alert.patient_id == alert.patient_id, Alert.alert_type != "nurse_message",
               Alert.status.in_(["PENDING", "CLAIMED"]), Alert.workflow_stage != "CLOSED")
        .execution_options(synchronize_session=False)
    )
    if body.action == "claim":
        changed = db.execute(open_alert.where(Alert.status == "PENDING").values(
            status="CLAIMED", claimed_by_user_id=current_user.id,
            claimed_by_name=current_user.display_name, claimed_at=now,
        )).rowcount
        if changed:
            db.commit()
        else:
            db.rollback()
        db.refresh(alert)
        if alert.workflow_stage == "CLOSED" or alert.status not in {"PENDING", "CLAIMED"}:
            raise HTTPException(status_code=409, detail="告警已结单，不能重新认领")
        if alert.status == "CLAIMED" and alert.claimed_by_user_id != current_user.id:
            return {
                **identity,
                "locked_by_other": True,
                "status": alert.status,
                "claimed_by_name": alert.claimed_by_name,
                "message": f"{alert.claimed_by_name} 已认领本次跟进。",
            }
        return {
            **identity,
            "locked_by_other": False,
            "status": alert.status,
            "claimed_by_name": alert.claimed_by_name,
            "message": "您已认领本次跟进。",
        }

    if body.action == "resolve":
        note = body.resolution_note.strip()
        changed = db.execute(open_alert.where(
            Alert.status == "CLAIMED", Alert.claimed_by_user_id == current_user.id,
        ).values(
            status="RESOLVED", workflow_stage="CLOSED", resolved_at=now, resolution_note=note,
        )).rowcount
        if not changed:
            db.rollback()
            raise HTTPException(status_code=409, detail="请刷新提醒，仅当前认领人可提交未完成的跟进")

        # 同步回写至单餐事件时间轴（25 屏）
        synced = False
        if alert.session_id:
            sess = db.query(SwallowSession).filter(
                SwallowSession.id == alert.session_id, SwallowSession.patient_id == alert.patient_id,
            ).with_for_update().first()
            if sess:
                events = json.loads(sess.timeline_events_json or "[]")
                events.append({
                    "time": cn_label(now, "%H:%M"),
                    "type": "care",
                    "title": f"{current_user.display_name} 已记录跟进结果" + (f" · {note}" if note else ""),
                    "status": "ok",
                })
                sess.timeline_events_json = json.dumps(events, ensure_ascii=False)
                synced = True

        db.commit()
        return {
            **identity,
            "resolved": True,
            "status": "RESOLVED",
            "resolution_note": note,
            "synced_to_session": synced,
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
    rx = Prescription.active_for_patient(db, patient.id)
    plan = followup_for(patient, rx)
    now = utc_now()
    trajectory = _smooth_trajectory(_clinical_sessions(db, patient.id, range_days, now))
    start = cn_window_start(now, range_days)
    scales = _scales_in_window(db, patient.id, start, now)
    comfort_avg = scales.filter_by(scale_type="COMFORT_7PT").with_entities(func.avg(ClinicalScale.score_value)).scalar()
    eat10_rows = (
        scales.filter_by(scale_type="EAT_10")
        .order_by(ClinicalScale.created_at.asc(), ClinicalScale.id.asc())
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

    liq_info = IDDSI_LIQUID_MAP[rx.iddsi_liquid_level] if rx else None

    return {
        "range_days": range_days,
        "window_timezone": "Asia/Shanghai", "start_date": cn_date_key(start), "end_date": cn_date_key(now),
        "trajectory_14d": trajectory,
        "has_active_prescription": rx is not None,
        "diet_progress": {
            "iddsi_code": liq_info["clinical_code"],
            "texture": liq_info["elder_texture"],
            "bolus_limit_ml": rx.bolus_limit_ml,
            "prescription_version": rx.version_id,
        } if rx else None,
        "comfort_14d_avg": round(comfort_avg, 1) if comfort_avg is not None else None,
        "eat10_history": [
            {
                "date": cn_label(r.created_at, "%m-%d"),
                "date_iso": utc_iso(r.created_at),
                "score": int(r.score_value),
                "label": r.grade_label,
                "recorded_by_name": r.recorded_by_name,
                "on_behalf": bool(r.on_behalf),
                **scale_submitter_meta(r.payload_json, on_behalf=bool(r.on_behalf)),
            }
            for r in eat10_rows
        ],
        "patient_id": patient.id,
        "followup_timezone": FOLLOWUP_TIMEZONE,
        "followup": plan,
        "followup_order": {
            "doctor": rx.signed_by_doctor or rx.signed_by_slp,
            "followup_date": followup_label(plan),
            "hospital": patient.hospital_name,
            "note": rx.doctor_note,
        } if rx else None,
        "care_circle_count": care_count,
    }


@router.get("/{patient_id}/voice-and-spoon")
def get_voice_and_spoon(
    patient_id: int,
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """15 餐前粤语叮嘱历史（含已收听回执）+ 三态白瓷勺挂勺核验标准 + 护师反馈条。"""
    patient = _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    rx = Prescription.active_for_patient(db, patient.id)
    voices = (
        db.query(CareMessage)
        .filter(CareMessage.patient_id == patient.id, CareMessage.channel == "family_voice")
        .order_by(CareMessage.created_at.desc(), CareMessage.id.desc())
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
        .order_by(CareMessage.created_at.desc(), CareMessage.id.desc())
        .first()
    )
    liq = IDDSI_LIQUID_MAP[rx.iddsi_liquid_level] if rx else None

    return {
        "has_active_prescription": rx is not None,
        "preset_phrases": [
            "老豆，汤要按医护签发的方案配好，小口慢慢饮啊",
            "记得坐直身子，下巴微收再吞，唔使急",
            "吃完饭靠坐半个钟，再漱漱口更舒服",
        ],
        "voice_messages": [
            {
                "id": v.id,
                "sender_name": v.sender_name,
                "content_text": v.content_text,
                "audio_duration_sec": v.audio_duration_sec,
                "created_at": cn_label(v.created_at, "%H:%M"),
                "created_at_iso": utc_iso(v.created_at),
                "played_at": cn_label(v.played_at, "%H:%M"),
                "played_at_iso": utc_iso(v.played_at),
                "receipt_label": f"{cn_label(v.played_at, '%H:%M')} 本人端已播放" if v.played_at else "暂无播放回执",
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
        } if rx else None,
        "nurse_latest_feedback": {
            "sender_name": latest_nurse.sender_name,
            "content_text": latest_nurse.content_text,
            "created_at": cn_label(latest_nurse.created_at, "%m-%d %H:%M"),
            "created_at_iso": utc_iso(latest_nurse.created_at),
        } if latest_nurse else None,
    }


@router.post("/voice-push")
def push_family_voice(
    body: FamilyVoicePushRequest,
    current_user: User = Depends(require_roles("family")),
    db: Session = Depends(get_db),
):
    """保存家属叮嘱的文字和时长，患者端刷新首页后可读取。"""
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
        "pushed": True,  # Legacy flag for publishing to the in-app home card.
        "external_notification_sent": False,
        "message_id": msg.id,
        "receipt_label": "已保存，患者端刷新首页后可查看。",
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
    rx = Prescription.active_for_patient(db, patient.id)
    if rx is None:
        return {
            "has_active_prescription": False, "locked_prescription_version": None, "calculator": None,
            "safe_recipes": [], "forbidden_list": [], "message": "请等待医护签发饮食方案。",
        }
    level = rx.iddsi_liquid_level
    calc = compute_thickener_recipe(level, volume_ml, drink_type)
    liq = IDDSI_LIQUID_MAP.get(level, IDDSI_LIQUID_MAP[2])

    return {
        "has_active_prescription": True,
        "locked_prescription_version": rx.version_id,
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
        db.query(CareBinding, User.display_name)
        .outerjoin(User, User.id == CareBinding.user_id)
        .filter(
            CareBinding.patient_id == patient.id,
            CareBinding.relation_role.in_(["primary_family", "collab_family", "caregiver"]),
        )
        .order_by(CareBinding.alert_priority.asc(), CareBinding.id.asc())
        .all()
    )
    members = []
    for b, display_name in bindings:
        members.append({
            "binding_id": b.id,
            "name": display_name or b.relation_label,
            "relation_role": b.relation_role,
            "relation_label": b.relation_label,
            "alert_priority": b.alert_priority,
            "can_view_medical": b.can_view_medical,
        })
    return {
        "patient_id": patient.id,
        "patient_call_name": patient.call_name,
        "escalation_policy": "家属可在提醒列表中认领。已认领的提醒由认领人处理，不会自动拨打电话。",
        "automatic_call_enabled": False,
        "invite_share_code": "",
        "members": members,
    }


@router.post("/{patient_id}/self-invite")
def create_self_invite(
    patient_id: int,
    current_user: User = Depends(require_roles("family")),
    db: Session = Depends(get_db),
):
    """主照护人生成 24 小时一次性邀请码，供患者开通本人账号。"""
    if APP_ENV == "production":
        raise HTTPException(status_code=501, detail="生产环境需接入微信 jscode2session 后才能生成本人账号邀请")
    patient = _get_patient_or_404(db, patient_id, current_user)
    db.execute(update(Patient).where(Patient.id == patient.id).values(id=Patient.id))
    inviter = (
        db.query(CareBinding)
        .filter(CareBinding.user_id == current_user.id, CareBinding.patient_id == patient.id)
        .first()
    )
    if inviter is None or inviter.relation_role != "primary_family":
        raise HTTPException(status_code=403, detail="仅主照护人可生成患者本人账号邀请")
    existing_self = (
        db.query(CareBinding.id)
        .filter(CareBinding.patient_id == patient.id, CareBinding.relation_role == "patient")
        .first()
    )
    if existing_self is not None:
        raise HTTPException(status_code=409, detail="该患者已开通本人账号")
    invite, code = create_patient_self_invite(
        db, patient_id=patient.id, invited_by_user_id=current_user.id,
    )
    return {
        "created": True,
        "patient_id": patient.id,
        "invite_code": code,
        "expires_at": utc_iso(invite.expires_at),
        "expires_in_hours": 24,
    }


@router.post("/care-circle/invite")
def invite_care_member(
    body: CareCircleMemberRequest,
    current_user: User = Depends(require_roles("family", "admin")),
    db: Session = Depends(get_db),
):
    """26 新增照护协同圈成员（支持主照护 / 协同家属 / 护工权限隔离）。"""
    patient = _get_patient_or_404(db, body.patient_id, current_user)
    if body.relation_role == "primary_family" and current_user.role == "family":
        raise HTTPException(status_code=403, detail="主照护人转让需由平台管理员处理，家属邀请不能直接设置主照护人")
    if body.relation_role == "primary_family":
        existing_primary = (
            db.query(CareBinding)
            .filter(
                CareBinding.patient_id == patient.id,
                CareBinding.relation_role == "primary_family",
            )
            .first()
        )
        if existing_primary is not None:
            raise HTTPException(status_code=409, detail="该患者已有主照护人，请先通过管理员完成转让")
    if current_user.role == "family":
        inviter = (
            db.query(CareBinding)
            .filter(
                CareBinding.user_id == current_user.id,
                CareBinding.patient_id == patient.id,
            )
            .first()
        )
        if inviter is None or inviter.relation_role != "primary_family":
            raise HTTPException(status_code=403, detail="仅主照护人可邀请新的照护成员")
        if body.can_view_medical and not inviter.can_view_medical:
            raise HTTPException(status_code=403, detail="邀请人不能授予高于自身的医疗查看权限")
        if body.alert_priority < inviter.alert_priority:
            raise HTTPException(status_code=403, detail="邀请人不能授予高于自身的告警优先级别")
    device = current_device(db, patient.id)
    new_user = User(
        openid=f"wx_invited_{uuid.uuid4().hex}",
        role="family",
        display_name=body.member_name,
    )
    db.add(new_user)
    db.flush()

    binding = CareBinding(
        user_id=new_user.id,
        patient_id=patient.id,
        device_sn=device.device_sn if device else "",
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
    message_limit: int | None = Query(default=None, ge=1, le=100),
    before_message_id: int | None = Query(default=None, gt=0),
    alert_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(require_roles("family", "doctor", "slp", "nurse", "admin")),
    db: Session = Depends(get_db),
):
    """28 门诊复诊预约摘要单 + 延续护师异步留言板。"""
    patient = _get_patient_or_404(db, patient_id, current_user, require_medical=True)
    rx = Prescription.active_for_patient(db, patient.id)
    plan = followup_for(patient, rx)
    now = utc_now()
    trajectory = _smooth_trajectory(_clinical_sessions(db, patient.id, 14, now))
    start = cn_window_start(now, 14)
    scales = _scales_in_window(db, patient.id, start, now).order_by(ClinicalScale.created_at.desc(), ClinicalScale.id.desc())
    latest_eat10 = scales.filter_by(scale_type="EAT_10").first()
    latest_comfort = scales.filter_by(scale_type="COMFORT_7PT").first()
    alert_cnt = _family_alerts(db, patient.id).filter(
        Alert.alert_type != FAMILY_FOLLOWUP, Alert.created_at.between(start, now),
    ).count()
    messages = (
        db.query(CareMessage, Alert.id, Alert.status, Alert.workflow_stage)
        .outerjoin(CareMessageLink, CareMessageLink.message_id == CareMessage.id)
        .outerjoin(Alert, (Alert.id == CareMessageLink.alert_id) & (Alert.patient_id == CareMessage.patient_id))
        .filter(CareMessage.patient_id == patient.id, CareMessage.channel == "nurse_chat")
    )
    if alert_id is not None:
        messages = messages.filter(Alert.id == alert_id)
    cursor = None
    if message_limit is None and before_message_id is None:
        msgs = messages.order_by(CareMessage.created_at.asc(), CareMessage.id.asc()).all()
    else:
        window, cursor = recent_window(
            messages, CareMessage, message_limit or 50, before_message_id, row_id=lambda row: row[0].id,
        )
        msgs = list(reversed(window))

    liq = IDDSI_LIQUID_MAP[rx.iddsi_liquid_level] if rx else None
    return {
        "patient_id": patient.id,
        "followup_timezone": FOLLOWUP_TIMEZONE,
        "followup": plan,
        "followup_card": {
            "hospital": patient.hospital_name,
            "department": "吞咽障碍康复随访门诊",
            "doctor": (rx.signed_by_doctor or rx.signed_by_slp) if rx else None,
            "followup_date": followup_label(plan),
        },
        "portable_summary_14d": {
            "window_timezone": "Asia/Shanghai", "start_date": cn_date_key(start), "end_date": cn_date_key(now),
            "smooth_rate_change": (
                f"{trajectory[0]['smooth_pct']}% → {trajectory[-1]['smooth_pct']}%" if len(trajectory) >= 2 else None
            ),
            "total_alerts": alert_cnt,
            "latest_eat10": latest_eat10.grade_label if latest_eat10 else "待自评",
            "latest_comfort": latest_comfort.grade_label if latest_comfort else None,
            "active_iddsi": liq["clinical_code"] if liq else None,
        },
        "next_before_message_id": cursor,
        "nurse_messages": [
            {
                "id": m.id,
                "patient_id": patient.id,
                "alert_id": ticket_id,
                "ticket_status": ticket_status,
                "workflow_stage": stage,
                "sender_role": m.sender_role,
                "sender_name": m.sender_name,
                "content_text": m.content_text,
                "image_tag": m.image_tag,
                "created_at": cn_label(m.created_at, "%m-%d %H:%M"),
                "created_at_iso": utc_iso(m.created_at),
            }
            for m, ticket_id, ticket_status, stage in msgs
        ],
    }


@router.post("/nurse-message")
def send_nurse_message(
    body: NurseMessageRequest,
    current_user: User = Depends(require_roles("family", "admin")),
    db: Session = Depends(get_db),
):
    """28 -> 32 家属向延续护师异步提问/传挂勺照，自动在医护端 32 生成护师回访工单。"""
    patient = _get_patient_or_404(db, body.patient_id, current_user, require_medical=True)
    return exchange_message(
        db, patient, current_user, body.content_text, body.client_message_id, image_tag=body.image_tag,
    )
