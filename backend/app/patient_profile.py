"""Patient self-service profile updates with an auditable trail."""

from __future__ import annotations

import json

from sqlalchemy.orm import Session

from .models import AuditLog, Patient, User
from .timeutil import age_from_birth_year, utc_iso, utc_now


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
