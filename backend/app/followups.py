"""Read-only follow-up plans. This is not a booking or attendance record."""

from __future__ import annotations

import re
from datetime import date, datetime
from typing import Optional

from sqlalchemy.orm import Session

from .models import Patient, Prescription
from .timeutil import cn_datetime

FOLLOWUP_TIMEZONE = "Asia/Shanghai"


def _local_plan(value: str) -> tuple[Optional[str], Optional[str]]:
    # Prescription strings are Beijing wall time. Never disclose unparsed legacy free text.
    value = (value or "").strip()
    try:
        if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            return date.fromisoformat(value).isoformat(), None
        if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}(:[0-9]{2})?", value):
            local = datetime.fromisoformat(value)
            return local.date().isoformat(), local.strftime("%H:%M")
    except ValueError:
        pass
    return None, None


def _signed_plan(value: str, version: int) -> dict:
    day, time = _local_plan(value)
    return {"date": day, "time": time, "source": "prescription", "version": version}


def followup_for(patient: Patient, prescription: Optional[Prescription]) -> Optional[dict]:
    """Use the already selected active, signed prescription, even when it has no date."""
    if prescription is not None:
        return _signed_plan(prescription.followup_date, prescription.version_id)
    if patient.next_followup_at is None:
        return None
    # Profile DateTime columns use naive UTC, unlike prescription text.
    local = cn_datetime(patient.next_followup_at)
    return {
        "date": local.date().isoformat(), "time": local.strftime("%H:%M"),
        "source": "profile", "version": None,
    }


def followup_label(plan: Optional[dict]) -> Optional[str]:
    """Calendar value for existing clients. Never return unparsed free text."""
    if not plan or not plan["date"]:
        return None
    return f'{plan["date"]} {plan["time"]}' if plan["time"] else plan["date"]


def followup_plans(db: Session, patients: list[Patient]) -> dict[int, dict]:
    """Prefer the latest eligible signed plan. Do not revive a superseded date."""
    if not patients:
        return {}
    rows = (
        db.query(Prescription.patient_id, Prescription.version_id, Prescription.followup_date)
        .filter(Prescription.patient_id.in_([p.id for p in patients]), Prescription.signed_active_filter())
        .order_by(Prescription.patient_id, Prescription.version_id.desc(), Prescription.id.desc())
    )
    plans = {}
    for row in rows:
        if row.patient_id in plans:
            continue
        plans[row.patient_id] = _signed_plan(row.followup_date, row.version_id)
    for patient in patients:
        if patient.id not in plans and (plan := followup_for(patient, None)) is not None:
            plans[patient.id] = plan
    return plans
