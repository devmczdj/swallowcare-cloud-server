"""Issue and validate one-time patient self-service invites."""

from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta

from sqlalchemy.orm import Session

from .models import PatientSelfInvite
from .timeutil import utc_now

INVITE_TTL_HOURS = 24


def hash_invite_code(code: str) -> str:
    return hashlib.sha256(code.strip().encode("utf-8")).hexdigest()


def create_patient_self_invite(
    db: Session,
    *,
    patient_id: int,
    invited_by_user_id: int,
) -> tuple[PatientSelfInvite, str]:
    now = utc_now()
    # Invalidate older unused invites so at most one active self-invite exists at a time.
    (
        db.query(PatientSelfInvite)
        .filter(
            PatientSelfInvite.patient_id == patient_id,
            PatientSelfInvite.used_at.is_(None),
            PatientSelfInvite.expires_at > now,
        )
        .update({PatientSelfInvite.expires_at: now}, synchronize_session=False)
    )
    code = secrets.token_urlsafe(24)
    invite = PatientSelfInvite(
        patient_id=patient_id,
        invited_by_user_id=invited_by_user_id,
        code_hash=hash_invite_code(code),
        expires_at=now + timedelta(hours=INVITE_TTL_HOURS),
    )
    db.add(invite)
    db.commit()
    db.refresh(invite)
    return invite, code
