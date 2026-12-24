"""Patient self-service profile updates with an auditable trail."""

from __future__ import annotations

import json

from sqlalchemy.orm import Session

from .models import AuditLog, Device, Patient, User
from .timeutil import age_from_birth_year, utc_iso, utc_now


def current_device(db: Session, patient_id: int) -> Device | None:
    """Use the most recently reported bound device. Do not fall back to a demo serial."""
    return db.query(Device).filter_by(patient_id=patient_id, lifecycle_status="bound").order_by(
        Device.last_heartbeat_at.desc(), Device.id.desc(),
    ).first()


def device_status_label(device: Device | None) -> str:
    if device is None:
        return "暂无已绑定的可用设备"
    return {
        "online": "设备上次记录为在线",
        "offline": "设备上次记录为离线",
        "weak_4g_cache": "设备上次记录为弱网缓存",
    }.get(device.online_status, "设备状态待确认")


def patient_profile_payload(patient: Patient) -> dict:
    return {
        "patient_id": patient.id,
        "birth_year": patient.birth_year,
        "needs_birth_year": patient.birth_year is None,
        "birth_year_updated_at": utc_iso(patient.birth_year_updated_at),
        "age": age_from_birth_year(patient.birth_year),
    }


def scale_submitter_meta(payload_json: str, *, on_behalf: bool = True) -> dict:
    """Read proxy attribution from a clinical-scale payload, tolerating older rows."""
    if not on_behalf:
        return {"relation_label": None, "proxy_role": None}
    try:
        payload = json.loads(payload_json or "{}")
    except json.JSONDecodeError:
        payload = {}
    submitted = payload.get("submitted_by") if isinstance(payload, dict) else None
    submitted = submitted if isinstance(submitted, dict) else {}
    relation_label = submitted.get("relation_label")
    relation_role = submitted.get("relation_role")
    if relation_role not in {"primary_family", "collab_family", "caregiver", "family"}:
        relation_role = "caregiver" if any(
            token in str(relation_label or "") for token in ("护工", "护理员", "照护员")
        ) else "family"
    return {"relation_label": relation_label, "proxy_role": relation_role}


def apply_patient_birth_year(
    db: Session,
    patient: Patient,
    actor: User,
    birth_year: int,
    *,
    source: str,
) -> bool:
    """Persist a patient-owned birth-year change and audit it without storing the value."""
    if patient.birth_year == birth_year:
        return False
    patient.birth_year = birth_year
    patient.birth_year_updated_at = utc_now()
    db.add(
        AuditLog(
            actor_type="user",
            actor_id=str(actor.id),
            actor_name=actor.display_name,
            organization_id=patient.organization_id,
            action="patient_birth_year_update",
            resource_type="patient",
            resource_code=patient.patient_code,
            status="success",
            detail_json=json.dumps({"updated": True, "source": source}, ensure_ascii=False),
        )
    )
    db.commit()
    db.refresh(patient)
    return True
