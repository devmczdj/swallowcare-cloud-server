"""Auth, role switching, clinician badge verification, and compliance endpoints (Screens 01 / 13 / 19 / 20)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import and_, update
from sqlalchemy.orm import Session

from ..config import APP_ENV, NON_DIAGNOSTIC_DISCLAIMER, WECHAT_APP_SECRET
from ..database import get_db
from ..models import CareBinding, Device, Patient, PatientSelfInvite, User
from ..patient_invite import hash_invite_code
from ..patient_profile import apply_patient_birth_year, patient_profile_payload
from ..schemas import (
    AcceptSelfInviteRequest,
    ClinicianVerifyRequest,
    PasswordLoginRequest,
    PatientProfileUpdateRequest,
    PrivacySettingsRequest,
    SwitchModeRequest,
    WechatLoginRequest,
)
from ..security import accessible_patient_ids, create_access_token, get_current_user, verify_password
from ..timeutil import utc_iso, utc_now

router = APIRouter(prefix="/api/v1/auth", tags=["01/13/19/20 认证、模式切换与合规"])

DEMO_OPENID_MAP = {
    "patient": "wx_demo_patient_zhang",
    "family": "wx_demo_family_xiaoyun",
    "collab_family": "wx_demo_family_xiaomin",
    "doctor": "wx_demo_doctor_li",
    "slp": "wx_demo_slp_chen",
    "nurse": "wx_demo_nurse_lin",
    "admin": "wx_demo_admin_ops",
}


def _issue_session_payload(user: User, db: Session) -> dict:
    """Build standard JWT login response shared by password and WeChat logins."""
    if user.consent_signed_at is None:
        user.consent_signed_at = utc_now()
        db.commit()

    bindings = db.query(CareBinding).filter(CareBinding.user_id == user.id).order_by(CareBinding.id).all()
    default_patient_id = bindings[0].patient_id if bindings else None
    default_device = db.query(Device).join(CareBinding, CareBinding.device_sn == Device.device_sn).filter(
        CareBinding.user_id == user.id, CareBinding.patient_id == Device.patient_id,
        Device.patient_id == default_patient_id, Device.lifecycle_status != "retired",
    ).first() if default_patient_id else None
    default_device_sn = default_device.device_sn if default_device else None
    token = create_access_token(user_id=user.id, role=user.role, openid=user.openid)

    if user.role in {"doctor", "slp", "nurse"}:
        next_screen = "09" if user.badge_verified else "19"
    elif user.role == "admin":
        next_screen = "ADMIN"
    elif not default_device_sn:
        next_screen = "17"
    elif user.role == "patient":
        next_screen = "03"
    else:
        next_screen = "06"

    return {
        "access_token": token,
        "token_type": "bearer",
        "next_screen": next_screen,
        "network_declaration": "小程序从云端读取已同步的数据。设备状态以最近一次上报为准。",
        "user": {
            "id": user.id,
            "username": user.username,
            "role": user.role,
            "display_name": user.display_name,
            "phone_masked": user.phone_masked,
            "hospital_name": user.hospital_name,
            "mdt_group": user.mdt_group,
            "badge_no": user.badge_no,
            "badge_verified": user.badge_verified,
            "default_patient_id": default_patient_id,
            "default_device_sn": default_device_sn,
        },
    }


@router.post("/login")
def password_login(body: PasswordLoginRequest, db: Session = Depends(get_db)):
    """标准账号密码登录接口（开发与生产环境均可用）。"""
    if not body.accept_consent:
        raise HTTPException(status_code=400, detail="请先阅读并同意《临床数据访问与隐私保护规范》")

    uname = body.username.strip().lower()
    user = db.query(User).filter(User.username == uname).first()
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="账号或密码错误")

    return _issue_session_payload(user, db)


@router.post("/wx-login")
def wx_login(body: WechatLoginRequest, db: Session = Depends(get_db)):
    """01 微信快捷登录与身份分流。待正式企业主体 AppID 就绪后可通过 wx_code 对接微信 jscode2session。"""
    if not body.accept_consent:
        raise HTTPException(status_code=400, detail="请先阅读并勾选《院外随访知情同意书与隐私保护指引》")

    user = None
    if body.demo_role:
        if APP_ENV == "production":
            raise HTTPException(status_code=403, detail="生产环境不提供演示登录")
        openid = DEMO_OPENID_MAP.get(body.demo_role)
        if not openid:
            raise HTTPException(status_code=400, detail=f"不支持的演示角色: {body.demo_role}")
        user = db.query(User).filter(User.openid == openid).first()
    elif body.wx_code:
        if APP_ENV == "production":
            # 真实 jscode2session 尚未接入：生产环境不得把任意 wx_code 当作已认证身份
            if not WECHAT_APP_SECRET:
                raise HTTPException(status_code=503, detail="微信登录尚未配置（缺少 WECHAT_APP_SECRET），暂不可用")
            raise HTTPException(status_code=501, detail="微信 jscode2session 校验尚未接入，生产环境暂不开放微信登录")
        # 开发环境：未接入 jscode2session 时按 wx_code 映射开发测试账号
        # shortcut: 开发环境直接截取 wx_code 作为 openid；接入真实 jscode2session 后改为单次 code 换取持久 OpenID。
        openid = f"wx_dev_{body.wx_code[:24]}"
        user = db.query(User).filter(User.openid == openid).first()
        if user is None:
            user = User(
                openid=openid,
                role="family",
                display_name="微信新用户",
                consent_signed_at=utc_now(),
            )
            db.add(user)
            db.commit()
            db.refresh(user)
    else:
        raise HTTPException(status_code=400, detail="请提供 wx_code 或 demo_role")

    if user is None:
        raise HTTPException(status_code=404, detail="未找到对应演示账号")

    return _issue_session_payload(user, db)


@router.post("/accept-self-invite")
def accept_self_invite(body: AcceptSelfInviteRequest, db: Session = Depends(get_db)):
    """患者接受主照护人生成的一次性邀请，开通本人账号。"""
    if not body.accept_consent:
        raise HTTPException(status_code=400, detail="请先阅读并同意《临床数据访问与隐私保护规范》")
    if APP_ENV == "production":
        raise HTTPException(status_code=501, detail="生产环境需接入微信 jscode2session 后才能接受本人邀请")
    wx_code = body.wx_code.strip()
    if not wx_code:
        raise HTTPException(status_code=400, detail="请提供有效的微信登录凭证 (wx_code)")

    invite_ref = (
        db.query(PatientSelfInvite.id, PatientSelfInvite.patient_id)
        .filter(PatientSelfInvite.code_hash == hash_invite_code(body.invite_code))
        .first()
    )
    if invite_ref is None:
        raise HTTPException(status_code=404, detail="邀请码无效")

    # Serialize concurrent self-invite claims per patient across SQLite and PostgreSQL/MySQL.
    db.execute(update(Patient).where(Patient.id == invite_ref.patient_id).values(id=Patient.id))
    invite = (
        db.query(PatientSelfInvite)
        .filter(PatientSelfInvite.id == invite_ref.id)
        .with_for_update()
        .first()
    )
    if invite is None:
        raise HTTPException(status_code=404, detail="邀请码无效")
    if invite.used_at is not None:
        raise HTTPException(status_code=409, detail="邀请码已使用")
    now = utc_now()
    if invite.expires_at <= now:
        raise HTTPException(status_code=410, detail="邀请码已过期")
    patient = db.query(Patient).filter(Patient.id == invite.patient_id).first()
    if patient is None:
        raise HTTPException(status_code=404, detail="邀请对应的患者档案不存在")
    existing_self = (
        db.query(CareBinding.id)
        .filter(CareBinding.patient_id == patient.id, CareBinding.relation_role == "patient")
        .first()
    )
    if existing_self is not None:
        raise HTTPException(status_code=409, detail="该患者已开通本人账号")

    # shortcut: 开发环境直接截取 wx_code 作为 openid；接入真实 jscode2session 后改为单次 code 换取持久 OpenID。
    openid = f"wx_dev_{wx_code[:24]}"
    if db.query(User.id).filter(User.openid == openid).first() is not None:
        raise HTTPException(status_code=409, detail="该微信账号已绑定其他身份")

    display_name = (body.display_name or "").strip() or patient.call_name
    user = User(
        openid=openid,
        role="patient",
        organization_id=patient.organization_id,
        display_name=display_name,
        consent_signed_at=now,
    )
    db.add(user)
    db.flush()
    device = db.query(Device).filter(Device.patient_id == patient.id).first()
    db.add(
        CareBinding(
            user_id=user.id,
            patient_id=patient.id,
            device_sn=device.device_sn if device else "",
            relation_role="patient",
            relation_label="本人",
            alert_priority=99,
            can_view_medical=False,
        )
    )
    claimed = (
        db.query(PatientSelfInvite)
        .filter(
            PatientSelfInvite.id == invite.id,
            PatientSelfInvite.used_at.is_(None),
            PatientSelfInvite.expires_at > now,
        )
        .update(
            {
                PatientSelfInvite.used_at: now,
                PatientSelfInvite.used_by_user_id: user.id,
            },
            synchronize_session=False,
        )
    )
    if claimed != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="邀请码已使用或已过期")
    db.commit()
    db.refresh(user)

    payload = _issue_session_payload(user, db)
    payload["patient_id"] = patient.id
    payload["profile"] = patient_profile_payload(patient)
    payload["self_invite_accepted"] = True
    return payload


@router.get("/me")
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """13 我的与关怀模式切换：返回当前用户档案、关联设备与隐私保护开关。"""
    bindings = (
        db.query(CareBinding, Patient, Device)
        .join(Patient, Patient.id == CareBinding.patient_id)
        .outerjoin(Device, and_(
            Device.device_sn == CareBinding.device_sn, Device.patient_id == CareBinding.patient_id,
            Device.lifecycle_status != "retired",
        ))
        .filter(CareBinding.user_id == current_user.id)
        .order_by(CareBinding.id)
        .all()
    )
    medical = accessible_patient_ids(db, current_user, require_medical=True) if bindings else set()
    linked_items = []
    profile_patient = None
    for b, p, d in bindings:
        if current_user.role == "patient" and b.relation_role == "patient" and profile_patient is None:
            profile_patient = p
        linked_items.append({
            "patient_id": b.patient_id,
            "patient_code": p.patient_code,
            "call_name": p.call_name,
            "can_view_medical": medical is None or b.patient_id in medical,
            "device_sn": d.device_sn if d else None,
            "device_online": d.online_status if d else "offline",
            "relation_role": b.relation_role,
            "relation_label": b.relation_label,
        })

    return {
        "user": {
            "id": current_user.id,
            "username": current_user.username,
            "role": current_user.role,
            "display_name": current_user.display_name,
            "phone_masked": current_user.phone_masked,
            "hospital_name": current_user.hospital_name,
            "mdt_group": current_user.mdt_group,
            "badge_no": current_user.badge_no,
            "badge_verified": current_user.badge_verified,
            "consent_signed_at": utc_iso(current_user.consent_signed_at),
        },
        "privacy": {
            "privacy_hide_elder_waveform": current_user.privacy_hide_elder_waveform,
            "privacy_hospital_desensitize": current_user.privacy_hospital_desensitize,
        },
        "linked_patients": linked_items,
        # Protocol features only. Clients must still check consent, their release settings and patient access.
        "interaction_capabilities": {
            "checkin_revision": True, "meal_observations": True, "training_version": True,
            "message_replay": True, "ticket_messages": True,
            "claim_before_resolve": True, "record_cursor": True,
            "family_meal_observation": True, "meal_followup": True, "meal_history_30d": True,
        },
        "available_modes": [
            {"mode": "patient", "title": "长辈关怀大字版", "desc": "暖米白大字语音 · 零波形零焦虑"},
            {"mode": "family", "title": "家属远程看护版", "desc": "居家记录 · 提醒跟进 · 复诊留言"},
            {
                "mode": "doctor",
                "title": "医护执业工作台",
                "desc": "MDT 分诊 · 5s 示波精读 · 需工牌核验",
                "requires_badge": not current_user.badge_verified,
            },
        ],
        "profile": patient_profile_payload(profile_patient) if profile_patient else None,
    }


@router.patch("/me/profile")
def update_my_profile(
    body: PatientProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """患者本人在个人资料中补录或更正出生年份。"""
    if current_user.role != "patient":
        raise HTTPException(status_code=403, detail="仅患者本人可修改个人资料中的出生年份")
    binding = (
        db.query(CareBinding)
        .filter(CareBinding.user_id == current_user.id, CareBinding.relation_role == "patient")
        .first()
    )
    if binding is None:
        raise HTTPException(status_code=403, detail="当前账号未绑定患者本人档案")
    patient = db.query(Patient).filter(Patient.id == binding.patient_id).first()
    if patient is None:
        raise HTTPException(status_code=404, detail="未找到对应的患者档案")
    apply_patient_birth_year(db, patient, current_user, body.birth_year, source="auth.me.profile")
    return {"updated": True, "profile": patient_profile_payload(patient)}


@router.post("/switch-mode")
def switch_mode(
    body: SwitchModeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """13 端内模式切换（仅开发环境的演示账号可用；切入医护端须经 19 工牌鉴权）。"""
    if APP_ENV == "production":
        raise HTTPException(status_code=403, detail="生产环境不提供演示身份切换")
    if current_user.openid not in DEMO_OPENID_MAP.values():
        raise HTTPException(status_code=403, detail="仅演示账号可切换演示身份")
    if body.target_role not in {"patient", "family", "doctor"}:
        raise HTTPException(status_code=400, detail="目标模式仅支持 patient / family / doctor")

    if body.target_role == "doctor" and not current_user.badge_verified and current_user.role != "admin":
        return {
            "switched": False,
            "requires_badge_verification": True,
            "next_screen": "19",
            "message": "进入医护执业工作台前，请先完成执业工牌核验与 MDT 诊疗组绑定",
        }

    # 演示场景下切换对应角色令牌，确保 RBAC 边界真实受控
    mapped_openid = DEMO_OPENID_MAP.get(body.target_role)
    target_user = db.query(User).filter(User.openid == mapped_openid).first() if mapped_openid else current_user
    if target_user is None:
        target_user = current_user
    token = create_access_token(target_user.id, target_user.role, target_user.openid)
    next_map = {"patient": "03", "family": "06", "doctor": "09"}
    return {
        "switched": True,
        "requires_badge_verification": False,
        "next_screen": next_map[body.target_role],
        "access_token": token,
        "role": target_user.role,
        "display_name": target_user.display_name,
    }


@router.post("/clinician-verify")
def clinician_verify(
    body: ClinicianVerifyRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """19 医护执业工牌核验与 MDT 诊疗组绑定。"""
    if body.mdt_role not in {"doctor", "slp", "nurse"}:
        raise HTTPException(status_code=400, detail="MDT 角色仅支持 doctor / slp / nurse")

    if current_user.role != body.mdt_role:
        raise HTTPException(status_code=403, detail="工牌仅能核验已分配的医护角色")
    if APP_ENV == "production":
        raise HTTPException(status_code=403, detail="生产环境执业资质须由机构核验")

    current_user.hospital_name = body.hospital_name
    current_user.role = body.mdt_role
    current_user.badge_no = body.badge_no
    current_user.mdt_group = body.mdt_group
    current_user.badge_verified = True
    db.commit()
    db.refresh(current_user)

    token = create_access_token(current_user.id, current_user.role, current_user.openid)
    return {
        "verified": True,
        "next_screen": "09",
        "access_token": token,
        "clinician": {
            "display_name": current_user.display_name,
            "role": current_user.role,
            "hospital_name": current_user.hospital_name,
            "mdt_group": current_user.mdt_group,
            "badge_no": current_user.badge_no,
        },
        "message": "执业工牌核验通过，已绑定至 MDT 诊疗组",
    }


@router.get("/compliance")
def get_compliance(current_user: User = Depends(get_current_user)):
    """20 知情同意、非医疗器械替代声明与数据共享授权信息。"""
    return {
        "consent_signed": current_user.consent_signed_at is not None,
        "consent_signed_at": utc_iso(current_user.consent_signed_at),
        "non_diagnostic_disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
        "encryption_standard": "全链路 HTTPS/TLS 1.3 + JWT RBAC 角色隔离 + 院内 PII 姓名脱敏",
        "medical_group_authorization": {
            "authorized_group": "华南康复随访中心 · 李哲康诊疗组",
            "valid_until": "2027-06-30",
            "can_revoke_anytime": True,
        },
    }


@router.patch("/privacy")
def update_privacy(
    body: PrivacySettingsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """13 / 16 隐私与设备保护开关持久化。"""
    if body.privacy_hide_elder_waveform is not None:
        current_user.privacy_hide_elder_waveform = body.privacy_hide_elder_waveform
    if body.privacy_hospital_desensitize is not None:
        current_user.privacy_hospital_desensitize = body.privacy_hospital_desensitize
    db.commit()

    if body.low_battery_silent_family is not None or body.over_pressure_guard_enabled is not None:
        bindings = db.query(CareBinding).filter(CareBinding.user_id == current_user.id).all()
        for b in bindings:
            d = db.query(Device).filter(Device.device_sn == b.device_sn).first()
            if d:
                if body.low_battery_silent_family is not None:
                    d.low_battery_silent_family = body.low_battery_silent_family
                if body.over_pressure_guard_enabled is not None:
                    d.over_pressure_guard_enabled = body.over_pressure_guard_enabled
        db.commit()

    return {"updated": True}
