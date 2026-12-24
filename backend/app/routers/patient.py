"""Patient Elderly Track A endpoints (Screens 03 / 04 / 14 / 05 / 21 / 22 / 23 / 24).
CRITICAL COGNITIVE PROTECTION REDLINE:
- ZERO physiological waveform arrays
- ZERO clinical English acronyms (no sEMG / IDDSI / FOIS / VFSS / kPa)
- ZERO alarming red-alert clinical threat wording or anxiety-inducing raw scores
"""

from __future__ import annotations

import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import update
from sqlalchemy.orm import Session

from ..checkins import (
    EDITABLE, FAMILY_FOLLOWUP, SELF_REPORT_FAMILY_ROLES, checkin_on, checkin_snapshot, family_reporters,
    lock_patient, meal_entries, recent_checkins, save_checkin, window_start,
)
from ..database import get_db
from ..followups import FOLLOWUP_TIMEZONE, followup_for
from ..models import (
    Alert,
    CareBinding,
    CareMessage,
    ClinicalScale,
    MealObservation,
    MealObservationLink,
    Patient,
    Prescription,
    User,
)
from ..schemas import (
    Comfort7PtSubmitRequest,
    DailyCheckinUpdateRequest,
    Eat10SubmitRequest,
    FamilyMealObservationRequest,
    GentleSelfHelpAckRequest,
    MealObservationRequest,
    PatientBirthYearUpdateRequest,
)
from ..patient_profile import apply_patient_birth_year, current_device, device_status_label
from ..security import CLINICIAN_ROLES, can_access_patient, get_accessible_patient, get_current_user
from ..timeutil import age_from_birth_year, cn_date_key, cn_datetime, utc_iso, utc_now, utc_timestamp
from ..translation import score_eat10, translate_prescription_for_elderly

router = APIRouter(prefix="/api/v1/patient", tags=["03/04/14/05/21-24 病患适老关怀大字端 (Track A)"])


def _get_patient_or_404(db: Session, patient_id: int, user: User) -> Patient:
    return get_accessible_patient(db, user, patient_id, "未找到对应长辈档案")


def _has_self_binding(db: Session, user: User, patient_id: int) -> bool:
    return (
        db.query(CareBinding.id)
        .filter(
            CareBinding.user_id == user.id,
            CareBinding.patient_id == patient_id,
            CareBinding.relation_role == "patient",
        )
        .first()
        is not None
    )


def _get_medical_patient_or_404(db: Session, patient_id: int, user: User) -> Patient:
    patient = get_accessible_patient(
        db,
        user,
        patient_id,
        "未找到对应长辈档案",
        require_medical=user.role != "patient",
    )
    if user.role == "patient" and not _has_self_binding(db, user, patient.id):
        raise HTTPException(status_code=403, detail="仅患者本人可查看个人诊疗方案")
    return patient


def _require_self_or_family_reporter(
    db: Session, user: User, patient_id: int,
) -> tuple[bool, str | None, str | None]:
    """Return (on_behalf, relation_label, relation_role) for a patient or a bound family reporter."""
    if user.role == "patient":
        if not _has_self_binding(db, user, patient_id):
            raise HTTPException(status_code=403, detail="该自评仅允许患者本人绑定账号提交")
        return False, None, "patient"
    if user.role == "family":
        binding = (
            db.query(CareBinding)
            .filter(
                CareBinding.user_id == user.id,
                CareBinding.patient_id == patient_id,
                CareBinding.relation_role.in_(SELF_REPORT_FAMILY_ROLES),
            )
            .first()
        )
        if binding is None:
            raise HTTPException(status_code=403, detail="该自评仅允许患者本人或已绑定家属提交")
        return True, binding.relation_label, binding.relation_role
    raise HTTPException(status_code=403, detail="该自评仅允许患者本人或绑定家属提交")


def _submitted_by_payload(
    user: User, on_behalf: bool, relation_label: str | None, relation_role: str | None,
) -> dict:
    return {
        "on_behalf": on_behalf,
        "submitted_by": {
            "user_id": user.id,
            "name": user.display_name,
            "role": user.role,
            "relation_label": relation_label,
            "relation_role": relation_role,
        },
    }


def _require_matching_patient_id(body_patient_id: int, path_patient_id: int) -> None:
    if body_patient_id != path_patient_id:
        raise HTTPException(status_code=422, detail="请求体 patient_id 与路径患者档案不一致")


@router.get("/{patient_id}/home")
def get_patient_home(
    patient_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """03 今日四餐进度与家属叮嘱。"""
    patient = _get_patient_or_404(db, patient_id, current_user)
    device = current_device(db, patient.id)
    now = utc_now()
    checkin = checkin_on(db, patient.id, cn_date_key(now))
    latest_voice = (
        db.query(CareMessage)
        .filter(CareMessage.patient_id == patient.id, CareMessage.channel == "family_voice")
        .order_by(CareMessage.created_at.desc(), CareMessage.id.desc())
        .first()
    )
    pending_gentle = (
        db.query(Alert)
        .filter(
            Alert.patient_id == patient.id,
            Alert.alert_type == "wet_voice_aspiration",
            Alert.status.in_(["PENDING", "CLAIMED"]),
            Alert.workflow_stage != "CLOSED",
        )
        .order_by(Alert.created_at.desc())
        .first()
    ) if _can_view_medical_details(db, current_user, patient) else None

    hour = cn_datetime(now).hour
    greet_period = "早上好" if hour < 11 else ("中午好" if hour < 14 else ("下午好" if hour < 18 else "晚上好"))
    dialect_label = "粤语语音播报" if patient.preferred_dialect == "cantonese" else "普通话语音播报"
    is_self = current_user.role == "patient" and _has_self_binding(db, current_user, patient.id)

    return {
        "patient_id": patient.id,
        "birth_year": patient.birth_year if is_self else None,
        "needs_birth_year": patient.birth_year is None,
        "greeting": f"{patient.call_name}，{greet_period}",
        "calm_status_headline": "在这里记录今天的吃喝" if pending_gentle is None else "有一条提醒待确认",
        "show_gentle_banner": pending_gentle is not None,
        "collar_guard_text": device_status_label(device),
        "last_heartbeat_at": utc_iso(device.last_heartbeat_at) if device else None,
        "voice_broadcast_label": dialect_label,
        "checkin_date": checkin.checkin_date,
        "has_checkin": checkin.id is not None,
        "meals_today": [
            {"slot": "breakfast", "label": "早餐", "done": checkin.breakfast_done},
            {"slot": "snack", "label": "加餐", "done": checkin.snack_done},
            {"slot": "lunch", "label": "午餐", "done": checkin.lunch_done},
            {"slot": "dinner", "label": "晚餐", "done": checkin.dinner_done},
        ],
        "family_voice_card": {
            "message_id": latest_voice.id,
            "sender_name": latest_voice.sender_name,
            "content_text": latest_voice.content_text,
            "audio_duration_sec": latest_voice.audio_duration_sec,
            "is_played": latest_voice.played_at is not None,
        } if latest_voice else None,
        "quick_tiles": [
            {"key": "diet", "title": "这顿怎么吃", "subtitle": "看浓汤配比图解", "target_screen": "04"},
            {"key": "comfort", "title": "戴着舒服吗", "subtitle": "点一点告诉我们松紧", "target_screen": "05"},
        ],
        "weekly_self_check_prompt": {
            "title": "这周吃喝顺不顺？",
            "subtitle": "大字语音听着选，1 分钟就好",
            "target_screen": "24",
        },
    }


@router.put("/{patient_id}/birth-year")
def update_patient_birth_year(
    patient_id: int,
    body: PatientBirthYearUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """患者本人在自己的账号中补录或更正出生年份。"""
    patient = _get_patient_or_404(db, patient_id, current_user)
    if current_user.role != "patient" or not _has_self_binding(db, current_user, patient.id):
        raise HTTPException(status_code=403, detail="出生年份仅允许患者本人设置")
    apply_patient_birth_year(db, patient, current_user, body.birth_year, source="patient.birth-year")
    return {
        "updated": True,
        "patient_id": patient.id,
        "birth_year": patient.birth_year,
        "age": age_from_birth_year(patient.birth_year),
        "needs_birth_year": False,
    }


@router.get("/{patient_id}/diet-guide")
def get_patient_diet_guide(
    patient_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """04 这顿怎么吃配餐图解（闭环 1：实时承接 31 医师处方并彻底去英文转译）。"""
    patient = _get_medical_patient_or_404(db, patient_id, current_user)
    rx = Prescription.active_for_patient(db, patient.id)
    visit = {"followup_timezone": FOLLOWUP_TIMEZONE, "followup": followup_for(patient, rx)}
    if rx is None:
        return {
            **visit,
            "patient_id": patient.id, "call_name": patient.call_name,
            "has_active_prescription": False, "prescription_version": None, "version_id": None,
            "updated_by": None, "diet_guide": None, "message": "请等待医护签发饮食方案。",
        }

    return {
        **visit,
        "patient_id": patient.id,
        "call_name": patient.call_name,
        "has_active_prescription": True,
        "prescription_version": rx.version_id,
        "version_id": rx.version_id,
        "updated_by": rx.signed_by_doctor or rx.signed_by_slp,
        "diet_guide": translate_prescription_for_elderly(
            rx.iddsi_liquid_level, rx.iddsi_food_level, rx.bolus_limit_ml,
            rx.ctar_sets_per_day, rx.ctar_reps_per_set, rx.ctar_hold_sec,
        ),
    }


@router.get("/{patient_id}/ctar-plan")
def get_patient_ctar_plan(
    patient_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """14 餐前吞咽操语音跟练 & 22 14 天坚持星星日历。"""
    patient = _get_medical_patient_or_404(db, patient_id, current_user)
    rx = Prescription.active_for_patient(db, patient.id)
    if rx is None:
        return {
            "patient_id": patient.id, "has_active_prescription": False,
            "version_id": None, "sets_target": None, "reps_per_set": None, "hold_sec": None,
            "calendar_14d": [], "message": "请等待医护签发跟练方案。",
        }
    today = cn_date_key(utc_now())
    recent_days = recent_checkins(db, patient.id, today)
    current = recent_days[0] if recent_days and recent_days[0].checkin_date == today else None
    sets_target = rx.ctar_sets_per_day

    calendar_14d = [
        {
            "date": d.checkin_date,
            "completed": d.ctar_sets_completed >= sets_target,
            "sets_done": d.ctar_sets_completed,
        }
        for d in reversed(recent_days)
    ]
    completed_days = sum(1 for item in calendar_14d if item["completed"])
    streak_days = 0
    for item in reversed(calendar_14d):
        if not item["completed"] or item["date"] != window_start(today, streak_days + 1):
            break
        streak_days += 1

    return {
        "patient_id": patient.id,
        "has_active_prescription": True,
        "version_id": rx.version_id,
        "title": "餐前吞咽热身小练习",
        "cue_headline": "下巴轻轻往下收，顶住软球",
        "voice_mode": "粤语慢速节拍" if patient.preferred_dialect == "cantonese" else "普通话慢速节拍",
        "sets_target": sets_target,
        "checkin_date": today,
        "sets_completed_today": current.ctar_sets_completed if current else 0,
        "checkin_timezone": "Asia/Shanghai", "start_date": window_start(today), "end_date": today,
        "completed_days": completed_days,
        "reps_per_set": rx.ctar_reps_per_set,
        "hold_sec": rx.ctar_hold_sec,
        "streak_days": streak_days,
        "calendar_14d": calendar_14d,
    }


@router.post("/{patient_id}/ctar-complete")
def complete_ctar_set(
    patient_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """14 -> 22 完成一组餐前跟练，达标后返回温暖赞许语与星星日历。"""
    patient = _get_medical_patient_or_404(db, patient_id, current_user)
    _require_self_or_family_reporter(db, current_user, patient_id)
    lock_patient(db, patient.id)
    rx = Prescription.active_for_patient(db, patient.id, locked=True)
    if rx is None:
        raise HTTPException(status_code=409, detail="请等待医护签发跟练方案。")
    target = rx.ctar_sets_per_day
    now = utc_now()
    checkin = checkin_on(db, patient.id, cn_date_key(now), locked=True)
    checkin.ctar_sets_completed = min(10, checkin.ctar_sets_completed + 1)
    checkin.updated_at = now
    saved = save_checkin(db, checkin)
    all_done = saved["ctar_sets_completed"] >= target
    return {
        "patient_id": patient_id, "checkin_date": saved["checkin_date"], "revision": saved["revision"],
        "sets_completed_today": saved["ctar_sets_completed"],
        "sets_target": target,
        "all_sets_completed": all_done,
        "next_screen": "22" if all_done else "14",
        "praise_message": f"{patient.call_name}真棒！今天 {target} 组吞咽操全部完成了！" if all_done else f"太好了，已经完成第 {saved['ctar_sets_completed']} 组！",
    }


@router.post("/{patient_id}/comfort-7pt")
def submit_comfort_7pt(
    patient_id: int,
    body: Comfort7PtSubmitRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """05 佩戴松紧 7 区域反馈（闭环 4：同步 08/29；若任一部位 <=2 分勒紧，联动推送家属 18 调松指引）。"""
    patient = _get_patient_or_404(db, patient_id, current_user)
    _require_matching_patient_id(body.patient_id, patient_id)
    on_behalf, relation_label, relation_role = _require_self_or_family_reporter(db, current_user, patient.id)
    device = current_device(db, patient.id)
    scores = [max(1, min(7, int(v))) for v in body.region_scores.values()]
    if not scores:
        raise HTTPException(status_code=400, detail="请至少填写一项舒适度评分")

    avg_score = round(sum(scores) / len(scores), 1)
    min_score = min(scores)
    pdt_kpa = device.pdt_pressure_kpa if device else None

    scale = ClinicalScale(
        patient_id=patient.id,
        scale_type="COMFORT_7PT",
        score_value=avg_score,
        grade_label=f"{avg_score}/7.0（{body.overall_feeling}）",
        recorded_by_role="family" if on_behalf else "patient",
        recorded_by_user_id=current_user.id,
        recorded_by_name=current_user.display_name,
        on_behalf=on_behalf,
        pdt_kpa_at_record=pdt_kpa,
        payload_json=json.dumps(
            {
                "overall_feeling": body.overall_feeling,
                "region_scores": body.region_scores,
                **_submitted_by_payload(current_user, on_behalf, relation_label, relation_role),
            },
            ensure_ascii=False,
        ),
    )
    db.add(scale)

    tight_alert_code = None
    if min_score <= 2 or body.overall_feeling == "有点勒紧":
        proxy_label = "护工" if relation_role == "caregiver" else "家属"
        reporter_label = f"{proxy_label}代填" if on_behalf else "患者端"
        alt = Alert(
            alert_code=f"ALT-TIGHT-{utc_timestamp()}-{uuid.uuid4().hex[:4].upper()}",
            patient_id=patient.id,
            device_sn=device.device_sn if device else "",
            alert_type="over_pressure_65kpa",
            severity="medium",
            title_family=(
                f"{patient.call_name}反馈颈环有点勒紧（最低 {min_score}/7 分）· 请协助将后颈磁吸扣外调一格"
                if not on_behalf else
                f"{patient.call_name}的{proxy_label}代填反馈：颈环有点勒紧（最低 {min_score}/7 分）· 请协助将后颈磁吸扣外调一格"
            ),
            title_doctor=(
                f"佩戴过紧人因反馈（{patient.patient_code} · 最低 {min_score}/7 分"
                f"{f' · {proxy_label}代填' if on_behalf else ''}）"
            ),
            detail_text=f"{reporter_label}反馈部分区域偏紧，已生成站内提醒。",
            status="PENDING",
            workflow_stage="WAIT_NURSE",
        )
        db.add(alt)
        tight_alert_code = alt.alert_code

    db.commit()
    if on_behalf:
        calm_receipt = (
            "已记录本次佩戴舒适度反馈，已生成站内提醒。"
            if tight_alert_code else
            "已记录本次佩戴舒适度反馈，感谢您的协助。"
        )
    else:
        calm_receipt = (
            "您的反馈已保存，家人可以在提醒列表中查看。"
            if tight_alert_code else
            "太好了，戴着舒服最重要，祝您今天胃口好！"
        )
    return {
        "submitted": True,
        "next_screen": "03",
        "on_behalf": on_behalf,
        "filled_by": current_user.display_name if on_behalf else None,
        "filled_by_relation": relation_label if on_behalf else None,
        "calm_receipt": calm_receipt,
        "family_adjust_notified": tight_alert_code is not None,
        "external_notification_sent": False,
    }


@router.get("/{patient_id}/gentle-self-help")
def get_gentle_self_help(
    patient_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """21 保留旧页面入口，当前服务未接入电话或自动通知。"""
    patient = _get_patient_or_404(db, patient_id, current_user)
    return {
        "patient_id": patient.id,
        "headline": "联系家人",
        "subtitle": "此页面无法拨打电话或发送通知，需要联系家人时请自行拨号。",
        "steps": [],
        "can_call_family": False,
        "primary_call_label": "未开通呼叫",
        "safe_ack_label": "返回首页",
    }


@router.post("/{patient_id}/gentle-self-help/ack")
def ack_gentle_self_help(
    patient_id: int,
    body: GentleSelfHelpAckRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """21 兼容旧版点击回执，不能将未执行的操作标记为成功。"""
    _require_matching_patient_id(body.patient_id, patient_id)
    _get_patient_or_404(db, patient_id, current_user)
    if current_user.role != "patient" or not _has_self_binding(db, current_user, patient_id):
        raise HTTPException(status_code=403, detail="仅本人可以确认")
    return {
        "patient_id": patient_id, "action": body.action,
        "recorded": False, "delivered": False, "can_call_family": False,
        "next_screen": "03",
        "calm_receipt": (
            "未拨出电话，也未发送通知。请自行拨号联系家人。"
            if body.action == "call_family" else "本次选择未保存，未向家人发送通知。"
        ),
    }


def _can_view_medical_details(db: Session, user: User, patient: Patient) -> bool:
    if user.role == "patient":
        return _has_self_binding(db, user, patient.id)
    if user.role in CLINICIAN_ROLES and not user.badge_verified:
        return False
    return user.role in (CLINICIAN_ROLES | {"family", "admin"}) and can_access_patient(
        db, user, patient, require_medical=True,
    )


@router.get("/{patient_id}/checkin")
def get_daily_checkin(
    patient_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """23 今日吃喝与餐后口腔清洁打卡本。"""
    patient = _get_patient_or_404(db, patient_id, current_user)
    row = checkin_on(db, patient.id, cn_date_key(utc_now()))
    return checkin_snapshot(db, row, include_meals=_can_view_medical_details(db, current_user, patient))


@router.get("/{patient_id}/checkin/history")
def get_checkin_history(
    patient_id: int,
    days: int = Query(default=7, ge=1, le=30),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """最近 1–30 个北京时间日历日。只返回有打卡记录的日期。"""
    patient = _get_patient_or_404(db, patient_id, current_user)
    if not _can_view_medical_details(db, current_user, patient):
        raise HTTPException(status_code=403, detail="无权查阅逐餐记录")
    today = cn_date_key(utc_now())
    rows = recent_checkins(db, patient_id, today, days)
    entries = meal_entries(db, rows)
    return {
        "patient_id": patient_id, "checkin_timezone": "Asia/Shanghai",
        "start_date": window_start(today, days), "end_date": today,
        "records": [checkin_snapshot(db, row, entries=entries) for row in rows],
    }


@router.put("/{patient_id}/checkin/meals/{slot}")
def record_meal(
    patient_id: int,
    slot: Literal["breakfast", "lunch", "dinner", "snack"],
    body: MealObservationRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """本人逐餐自述。餐次标记与明细同时保存，协助填写不会改变登录身份。"""
    _require_matching_patient_id(body.patient_id, patient_id)
    patient = _get_patient_or_404(db, patient_id, current_user)
    if current_user.role != "patient" or not _has_self_binding(db, current_user, patient.id):
        raise HTTPException(status_code=403, detail="逐餐自述仅由本人账号提交")
    return _write_meal(db, patient, current_user, slot, body)


@router.put("/{patient_id}/checkin/family-observations/{slot}")
def observe_meal(
    patient_id: int,
    slot: Literal["breakfast", "lunch", "dinner"],
    body: FamilyMealObservationRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """已获医疗授权的家属可补记空白餐次的观察，不能填主观感受或覆盖已有记录。"""
    _require_matching_patient_id(body.patient_id, patient_id)
    patient = _get_medical_patient_or_404(db, patient_id, current_user)
    if current_user.role != "family" or not family_reporters(db, patient_id).filter(User.id == current_user.id).first():
        raise HTTPException(status_code=403, detail="仅有医疗查看权限的绑定家属可以提交观察")
    return _write_meal(db, patient, current_user, slot, body)


def _write_meal(
    db: Session, patient: Patient, current_user: User, slot: str,
    body: MealObservationRequest | FamilyMealObservationRequest,
):
    lock_patient(db, patient.id)
    # Use the same whole second for the Beijing date and MySQL DATETIME at midnight.
    now = utc_now().replace(microsecond=0)
    today = cn_date_key(now)
    if body.checkin_date != today:
        raise HTTPException(status_code=409, detail="打卡日期已变化，请刷新后再确认")
    row = checkin_on(db, patient.id, today, locked=True)
    snapshot = checkin_snapshot(db, row, locked=True)
    if body.expected_revision != snapshot["revision"]:
        raise HTTPException(status_code=409, detail="打卡记录已更新，请刷新后再确认")
    observed = isinstance(body, FamilyMealObservationRequest)
    if observed and snapshot[slot + "_done"]:
        raise HTTPException(status_code=409, detail="本餐已有记录，家属不能覆盖，请刷新查看")
    previous = snapshot["meal_entries"].get(slot)
    followup = previous.get("family_followup") if previous else None
    alert_id = followup["alert_id"] if followup else None
    requested = isinstance(body, MealObservationRequest) and body.request_family_followup and not followup
    if not requested and previous and all(previous[key] == getattr(body, key) for key in ("effort", "signs", "helper")):
        return {"updated": True, **snapshot}
    if requested:
        if not family_reporters(db, patient.id).first():
            raise HTTPException(status_code=409, detail="暂无可接收提醒的授权家属，本次未保存，可取消跟进请求后重试")
        meal = {"breakfast": "早餐", "lunch": "午餐", "dinner": "晚餐", "snack": "加餐"}[slot]
        alert = Alert(
            alert_code=f"ALT-HOME-{uuid.uuid4().hex[:22].upper()}", patient_id=patient.id, device_sn="",
            alert_type=FAMILY_FOLLOWUP, severity="info", status="PENDING", workflow_stage="WAIT_FAMILY",
            title_family=f"{meal} · 本人希望家人跟进", title_doctor="家属跟进请求",
            detail_text=f"{today} {meal}，本人主动请求家人跟进。", created_at=now,
        )
        db.add(alert)
        db.flush()
        alert_id = alert.id
    setattr(row, slot + "_done", True)
    row.updated_at = now
    db.add(row)
    db.flush()
    entry = MealObservation(
        checkin_id=row.id, meal_slot=slot, recorded_by_user_id=current_user.id, recorded_at=now,
        effort=body.effort, throat_clearing=0 in body.signs, choking=1 in body.signs,
        family_assisted=None if observed else body.helper == 1,
    )
    db.add(entry)
    if observed or alert_id is not None:
        db.flush()
        db.add(MealObservationLink(entry_id=entry.id, source=current_user.role, alert_id=alert_id))
    return {"updated": True, **save_checkin(db, row)}


@router.put("/{patient_id}/checkin")
def update_daily_checkin(
    patient_id: int,
    body: DailyCheckinUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """23 更新今日吃喝、增稠饮水杯数与防吸入性肺炎口腔清洁打卡。"""
    _require_matching_patient_id(body.patient_id, patient_id)
    patient = _get_patient_or_404(db, patient_id, current_user)
    _require_self_or_family_reporter(db, current_user, patient_id)
    include_meals = _can_view_medical_details(db, current_user, patient)
    changes = body.model_dump(include=set(EDITABLE), exclude_none=True)
    if not changes:
        raise HTTPException(status_code=422, detail="请至少选择一项打卡内容")
    if body.expected_prescription_version is not None and "ctar_sets_completed" not in changes:
        raise HTTPException(status_code=422, detail="提交训练组数时才能核对方案版本")
    lock_patient(db, patient_id)
    if "ctar_sets_completed" in changes:
        if not include_meals:
            raise HTTPException(status_code=403, detail="当前账号无权更新跟练方案进度")
        rx = Prescription.active_for_patient(db, patient_id, locked=True)
        if rx is None or body.expected_prescription_version not in (None, rx.version_id):
            raise HTTPException(status_code=409, detail="请刷新并核对当前已签发的跟练方案")
    now = utc_now()
    today = cn_date_key(now)
    if body.checkin_date is not None and body.checkin_date != today:
        raise HTTPException(status_code=409, detail="打卡日期已变化，请刷新后再确认")
    row = checkin_on(db, patient_id, today, locked=True)
    entries = meal_entries(db, [row], locked=True)
    snapshot = checkin_snapshot(db, row, include_meals=include_meals, entries=entries)
    if body.expected_revision is not None and body.expected_revision != snapshot["revision"]:
        raise HTTPException(status_code=409, detail="打卡记录已更新，请刷新后再确认")
    if row.id is not None and all(getattr(row, name) == value for name, value in changes.items()):
        return {"updated": True, **snapshot}
    for slot, entry in entries.get(row.id, {}).items():
        if changes.get(slot + "_done") is not False:
            continue
        if not (current_user.role == "patient" and include_meals):
            raise HTTPException(status_code=403, detail="只有本人账号可以撤回逐餐记录")
        if not body.checkin_date or not body.expected_revision:
            raise HTTPException(status_code=409, detail="已有逐餐记录，请刷新并核对后再撤回")
        if followup := entry.get("family_followup"):
            db.execute(update(Alert).where(
                Alert.id == followup["alert_id"], Alert.patient_id == patient_id,
                Alert.alert_type == FAMILY_FOLLOWUP, Alert.status.in_(["PENDING", "CLAIMED"]),
            ).values(status="CLOSED", workflow_stage="CLOSED", resolution_note="本人已撤回本餐记录"))
        db.add(MealObservation(
            checkin_id=row.id, meal_slot=slot, recorded_by_user_id=current_user.id,
            recorded_at=now, withdrawn=True,
        ))
    for name, value in changes.items():
        setattr(row, name, value)
    row.updated_at = now
    return {"updated": True, **save_checkin(db, row, include_meals=include_meals)}


@router.post("/{patient_id}/eat10")
def submit_patient_eat10(
    patient_id: int,
    body: Eat10SubmitRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """24 大字语音进食自评提交（闭环 4：对长辈隐藏临床焦虑总分，后台自动写入 08 与 29）。"""
    patient = _get_patient_or_404(db, patient_id, current_user)
    _require_matching_patient_id(body.patient_id, patient_id)
    on_behalf, relation_label, relation_role = _require_self_or_family_reporter(db, current_user, patient.id)
    total, clinical_flag, label = score_eat10(body.item_scores)

    scale = ClinicalScale(
        patient_id=patient.id,
        scale_type="EAT_10",
        score_value=float(total),
        grade_label=label,
        recorded_by_role="family" if on_behalf else "patient",
        recorded_by_user_id=current_user.id,
        recorded_by_name=current_user.display_name,
        on_behalf=on_behalf,
        payload_json=json.dumps({
            "item_scores": body.item_scores,
            "clinical_flag": clinical_flag,
            **_submitted_by_payload(current_user, on_behalf, relation_label, relation_role),
        }, ensure_ascii=False),
    )
    db.add(scale)
    db.commit()

    # 严格遵守认知保护铁律：不向长辈返回可能诱发焦虑的原始高危分值
    return {
        "submitted": True,
        "next_screen": "03",
        "on_behalf": on_behalf,
        "filled_by": current_user.display_name if on_behalf else None,
        "filled_by_relation": relation_label if on_behalf else None,
        "calm_receipt": (
            f"已完成本次进食自评（{'护工' if relation_role == 'caregiver' else '家属'}代填），获授权的家人和医护团队可查看。"
            if on_behalf else
            "本次自评已保存，获授权的家人和医护团队可查看。"
        ),
    }


@router.post("/{patient_id}/voice/{message_id}/played")
def mark_family_voice_played(
    patient_id: int,
    message_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """只接受本人端的播放完成回执。重试保留首次确认时间。"""
    _get_patient_or_404(db, patient_id, current_user)
    if current_user.role != "patient" or not _has_self_binding(db, current_user, patient_id):
        raise HTTPException(status_code=403, detail="播放回执仅接受本人账号提交")
    scope = (
        CareMessage.id == message_id, CareMessage.patient_id == patient_id, CareMessage.channel == "family_voice",
    )
    db.execute(update(CareMessage).where(*scope, CareMessage.played_at.is_(None)).values(played_at=utc_now()))
    msg = db.query(CareMessage).filter(*scope).with_for_update().first()
    if msg is None:
        raise HTTPException(status_code=404, detail="未找到该条亲情语音")
    db.commit()
    return {
        "played": True,
        "message_id": msg.id,
        "played_at": utc_iso(msg.played_at),
    }
