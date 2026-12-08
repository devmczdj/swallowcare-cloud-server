"""Idempotent CLI to initialize schema and bootstrap the first admin on production databases."""

from __future__ import annotations

import json
import os
import sys

from .database import Base, SessionLocal, engine
from .models import AuditLog, Organization, User
from .phase2_migration import (
    ensure_clinical_scale_proxy_columns,
    ensure_patient_birth_year_nullable,
    ensure_patient_birth_year_updated_at,
    ensure_user_credential_columns,
)
from .security import hash_password
from .timeutil import utc_now

_PLACEHOLDER_PASSWORDS = {
    "changeme",
    "changeme2026!",
    "password",
    "password123",
    "12345678",
    "123456789",
    "admin123",
    "admin1234",
    "qwerty123",
}


def _validate_inputs(
    username: str,
    password: str,
    display_name: str,
    org_code: str,
    org_name: str,
) -> tuple[str, str, str, str, str]:
    normalized_username = (username or "").strip().lower()
    if not normalized_username or len(normalized_username) > 64:
        raise ValueError("BOOTSTRAP_ADMIN_USERNAME 不能为空且长度不得超过 64")

    raw_password = password or ""
    if len(raw_password) < 8:
        raise ValueError("BOOTSTRAP_ADMIN_PASSWORD 至少需要 8 位字符")
    if raw_password.strip().lower() in _PLACEHOLDER_PASSWORDS:
        raise ValueError("BOOTSTRAP_ADMIN_PASSWORD 不能使用常见弱密码或占位密码")

    clean_display_name = (display_name or "").strip() or "平台系统管理员"
    if len(clean_display_name) > 64:
        raise ValueError("BOOTSTRAP_ADMIN_DISPLAY_NAME 长度不得超过 64")

    clean_org_code = (org_code or "").strip()
    if not clean_org_code or len(clean_org_code) > 32:
        raise ValueError("BOOTSTRAP_ORG_CODE 不能为空且长度不得超过 32")

    clean_org_name = (org_name or "").strip()
    if not clean_org_name or len(clean_org_name) > 128:
        raise ValueError("BOOTSTRAP_ORG_NAME 不能为空且长度不得超过 128")

    return normalized_username, raw_password, clean_display_name, clean_org_code, clean_org_name


def bootstrap_admin(
    *,
    database_engine=engine,
    session_factory=SessionLocal,
    username: str = "admin",
    password: str = "",
    display_name: str = "平台系统管理员",
    org_code: str = "ORG-SC-REHAB",
    org_name: str = "华南康复随访中心 · 吞咽康复科",
    reset_password: bool = False,
) -> dict[str, str]:
    """Create schema, default organization, and initial admin user idempotently."""
    clean_username, clean_password, clean_display_name, clean_org_code, clean_org_name = _validate_inputs(
        username, password, display_name, org_code, org_name
    )

    Base.metadata.create_all(bind=database_engine)
    ensure_user_credential_columns(database_engine)
    ensure_clinical_scale_proxy_columns(database_engine)
    ensure_patient_birth_year_nullable(database_engine)
    ensure_patient_birth_year_updated_at(database_engine)

    with session_factory() as db:
        org = db.query(Organization).filter(Organization.org_code == clean_org_code).first()
        if org is None:
            org = Organization(
                org_code=clean_org_code,
                org_name=clean_org_name,
                org_type="hospital",
                contact_name=clean_display_name,
                status="active",
            )
            db.add(org)
            db.flush()

        user = db.query(User).filter(User.username == clean_username).first()
        if user is None:
            user = User(
                openid=f"admin_bootstrap_{clean_username}"[:64],
                username=clean_username,
                password_hash=hash_password(clean_password),
                organization_id=org.id,
                role="admin",
                display_name=clean_display_name,
                hospital_name=org.org_name,
                badge_no="ADMIN-001",
                badge_verified=True,
                consent_signed_at=utc_now(),
            )
            db.add(user)
            db.flush()
            db.add(
                AuditLog(
                    actor_type="system",
                    actor_id="bootstrap_admin",
                    actor_name="系统初始化",
                    organization_id=org.id,
                    action="member_create",
                    resource_type="user",
                    resource_code=clean_username,
                    status="success",
                    detail_json=json.dumps(
                        {
                            "role": "admin",
                            "display_name": clean_display_name,
                            "bootstrap": True,
                        },
                        ensure_ascii=False,
                    ),
                )
            )
            result_status = "created"
        else:
            if user.role != "admin":
                raise RuntimeError(f"账号 {clean_username} 已存在且非管理员角色 ({user.role})，拒绝覆盖")
            if user.organization_id is None:
                user.organization_id = org.id
            if reset_password:
                user.password_hash = hash_password(clean_password)
                result_status = "password_reset"
            else:
                result_status = "existing"

        db.commit()
        return {
            "status": result_status,
            "username": user.username or clean_username,
            "role": user.role,
            "org_code": org.org_code,
            "org_name": org.org_name,
        }


def main() -> int:
    username = os.getenv("BOOTSTRAP_ADMIN_USERNAME", "admin")
    password = os.getenv("BOOTSTRAP_ADMIN_PASSWORD", "")
    display_name = os.getenv("BOOTSTRAP_ADMIN_DISPLAY_NAME", "平台系统管理员")
    org_code = os.getenv("BOOTSTRAP_ORG_CODE", "ORG-SC-REHAB")
    org_name = os.getenv("BOOTSTRAP_ORG_NAME", "华南康复随访中心 · 吞咽康复科")
    reset_password = os.getenv("BOOTSTRAP_RESET_PASSWORD", "").strip().lower() in {"1", "true", "yes"}

    try:
        result = bootstrap_admin(
            username=username,
            password=password,
            display_name=display_name,
            org_code=org_code,
            org_name=org_name,
            reset_password=reset_password,
        )
    except Exception as exc:
        print(f"初始化管理员失败: {exc}", file=sys.stderr)
        return 1

    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
