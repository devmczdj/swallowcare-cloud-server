"""JWT issuance, RBAC role guards, and clinical PII desensitization."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Iterable, Optional

import jwt
from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import JWT_ALGORITHM, JWT_EXPIRE_HOURS, JWT_SECRET_KEY, WORKSTATION_API_KEY
from .database import get_db
from .models import User

bearer_scheme = HTTPBearer(auto_error=False)


def require_workstation_key(
    x_workstation_key: Optional[str] = Header(default=None, alias="X-Workstation-Key"),
) -> str:
    """校验 PC 上位机数据网关身份凭证（区分于小程序用户 wx.login）。"""
    if not x_workstation_key or x_workstation_key != WORKSTATION_API_KEY:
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
