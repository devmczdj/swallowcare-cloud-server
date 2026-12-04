"""JWT issuance, RBAC role guards, and clinical PII desensitization."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import false, or_
from sqlalchemy.orm import Session

from .config import JWT_ALGORITHM, JWT_EXPIRE_HOURS, JWT_SECRET_KEY, WORKSTATION_API_KEY
from .database import get_db
from .models import CareBinding, Device, Patient, RawDataFile, User

bearer_scheme = HTTPBearer(auto_error=False)


def valid_workstation_key(key: Optional[str]) -> bool:
    return bool(key and WORKSTATION_API_KEY and hmac.compare_digest(
        key.encode("utf-8"), WORKSTATION_API_KEY.encode("utf-8")
    ))


def hash_password(password: str) -> str:
    """Hash a password with stdlib scrypt and a 16-byte random salt."""
    salt_hex = secrets.token_hex(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=bytes.fromhex(salt_hex), n=16384, r=8, p=1, dklen=32)
    return f"scrypt${salt_hex}${dk.hex()}"


def verify_password(password: str, stored_hash: Optional[str]) -> bool:
    """Verify a password against a stored scrypt hash in constant time."""
    if not password or not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3:
        return False
    _, salt_hex, dk_hex = parts
    try:
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(dk_hex)
    except ValueError:
        return False
    actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return hmac.compare_digest(actual, expected)


def require_workstation_key(
    x_workstation_key: Optional[str] = Header(default=None, alias="X-Workstation-Key"),
) -> str:
    """校验 PC 上位机数据网关身份凭证（区分于小程序用户 wx.login）。"""
    if not x_workstation_key or not valid_workstation_key(x_workstation_key):
        raise HTTPException(status_code=401, detail="无效或缺失 PC 上位机网关凭证（X-Workstation-Key）")
    return x_workstation_key


def mask_patient_name(full_name: str) -> str:
    """医护端 PII 姓名脱敏：张建国 -> 张*国；李明 -> 李*；严禁明文全名泄露。"""
    name = (full_name or "").strip()
    if len(name) <= 1:
        return "*"
    if len(name) == 2:
        return f"{name[0]}*"
    return f"{name[0]}{'*' * (len(name) - 2)}{name[-1]}"


def mask_surname_badge(full_name: str) -> str:
    name = (full_name or "").strip()
    return name[0] if name else "患"


def mask_phone(value: Optional[str]) -> str:
    """Mask 11-digit mainland mobile numbers while preserving non-phone context."""
    raw = (value or "").strip()
    if not raw:
        return "—"
    return re.sub(r"(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)", r"\1****\2", raw)


def create_access_token(user_id: int, role: str, openid: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "role": role,
        "openid": openid,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=JWT_EXPIRE_HOURS)).timestamp()),
    }
    return jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict:
    try:
        return jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="登录凭证已过期，请重新登录",
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="无效的访问令牌",
        ) from exc


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="缺少认证令牌（小程序需先调用登录接口获取 JWT）",
        )
    payload = decode_access_token(credentials.credentials)
    user_id = int(payload["sub"])
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="用户不存在或已注销",
        )
    return user


def require_roles(*allowed_roles: str):
    """RBAC 角色守卫：按终端角色严格隔离患者、家属、医护与后台管理接口。"""
    allowed_set = set(allowed_roles)

    def _guard(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in allowed_set:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"权限不足：当前身份 ({current_user.role}) 无权访问此接口",
            )
        return current_user

    return _guard


def require_verified_clinician(current_user: User = Depends(get_current_user)) -> User:
    """医护 MDT 工作台双保险：需同时具备医护角色与执业工牌核验状态。"""
    if current_user.role not in {"doctor", "slp", "nurse", "admin"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="仅限已认证的康复医师、言语治疗师（SLP）或延续护师访问",
        )
    if current_user.role != "admin" and not current_user.badge_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="请先在「19 医护执业工牌核验」完成认证后再访问患者临床数据",
        )
    return current_user


CLINICIAN_ROLES = {"doctor", "slp", "nurse"}
RAW_FILE_ROLES = {"admin", "researcher"} | CLINICIAN_ROLES


def _patient_bindings(db: Session, user: User, require_medical: bool):
    bindings = db.query(CareBinding.patient_id).filter(CareBinding.user_id == user.id)
    if require_medical:
        bindings = bindings.filter(CareBinding.can_view_medical.is_(True))
    return bindings


def can_access_patient(db: Session, user: User, patient: Patient, require_medical: bool = False) -> bool:
    """对象级授权：管理员全量；医护限本机构或有照护绑定；患者/家属仅限已绑定的长辈。"""
    if user.role == "admin":
        return True
    if (
        user.role in CLINICIAN_ROLES
        and user.badge_verified
        and user.organization_id is not None
        and patient.organization_id == user.organization_id
    ):
        return True
    return _patient_bindings(db, user, require_medical).filter(CareBinding.patient_id == patient.id).first() is not None


def accessible_patient_ids(db: Session, user: User, require_medical: bool = False) -> Optional[set[int]]:
    """返回当前用户可访问的患者 ID 集合；None 表示不限（管理员）。"""
    if user.role == "admin":
        return None
    ids = {row[0] for row in _patient_bindings(db, user, require_medical).all()}
    if user.role in CLINICIAN_ROLES and user.badge_verified and user.organization_id is not None:
        ids.update(
            row[0]
            for row in db.query(Patient.id).filter(Patient.organization_id == user.organization_id).all()
        )
    return ids


def get_accessible_patient(
    db: Session, user: User, patient_id: Optional[int], not_found: str = "患者档案不存在",
    *, require_medical: bool = False,
) -> Patient:
    patient = db.query(Patient).filter(Patient.id == patient_id).first() if patient_id else None
    if patient is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=not_found)
    if not can_access_patient(db, user, patient, require_medical=require_medical):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权访问该患者的数据（无照护绑定或不属于本机构）")
    return patient


def scope_raw_files(query, db: Session, user: User):
    if user.role == "admin":
        return query
    if user.role not in RAW_FILE_ROLES or (user.role in CLINICIAN_ROLES and not user.badge_verified):
        return query.filter(false())
    patient_ids = accessible_patient_ids(db, user, require_medical=True)
    unassigned_org = RawDataFile.organization_id.is_(None) & RawDataFile.patient_id.in_(patient_ids)
    if user.organization_id is None:
        return query.filter(unassigned_org)
    return query.filter(or_(RawDataFile.organization_id == user.organization_id, unassigned_org))


def can_access_device(db: Session, user: User, device: Device) -> bool:
    if user.role == "admin":
        return True
    if device.lifecycle_status == "retired":
        return False
    if device.patient_id:
        patient = db.query(Patient).filter(Patient.id == device.patient_id).first()
        if patient is not None and can_access_patient(db, user, patient):
            return True
    return (
        user.role in CLINICIAN_ROLES
        and user.badge_verified
        and user.organization_id is not None
        and device.organization_id == user.organization_id
    )


def get_accessible_device(db: Session, user: User, device_sn: str) -> Device:
    device = db.query(Device).filter(Device.device_sn == device_sn.strip().upper()).first()
    if device is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="设备不存在")
    if not can_access_device(db, user, device):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权操作该设备（无绑定关系或不属于本机构）")
    return device
