"""One Beijing calendar day shared by the patient, family and clinical views."""

from __future__ import annotations

import json
from hashlib import sha256

from sqlalchemy import func, update
from sqlalchemy.orm import Session

from .models import DailyCheckin, Patient
from .timeutil import utc_iso

MEALS = ("breakfast_done", "snack_done", "lunch_done", "dinner_done")
EDITABLE = (*MEALS, "thickened_cups", "sit_upright_30m", "oral_hygiene_done", "ctar_sets_completed")


def _newest():
    return DailyCheckin.updated_at.desc(), DailyCheckin.id.desc()


def lock_patient(db: Session, patient_id: int) -> None:
    # Serialize first writes even before a check-in row exists. SQLite ignores FOR UPDATE.
    if db.get_bind().dialect.name == "sqlite":
        db.execute(update(Patient).where(Patient.id == patient_id).values(id=Patient.id))
    else:
        db.query(Patient.id).filter_by(id=patient_id).with_for_update().one()


def checkin_on(db: Session, patient_id: int, day: str, *, locked: bool = False) -> DailyCheckin:
    query = db.query(DailyCheckin).filter_by(patient_id=patient_id, checkin_date=day).order_by(*_newest())
    # A locking read observes the previous writer under MySQL REPEATABLE READ.
    row = (query.with_for_update() if locked else query).first()
    if row is not None:
        return row
    return blank_checkin(patient_id, day)


def blank_checkin(patient_id: int, day: str) -> DailyCheckin:
    """Return the initial form values without inserting a row."""
    return DailyCheckin(
        patient_id=patient_id, checkin_date=day, breakfast_done=False, lunch_done=False,
        dinner_done=False, snack_done=False, thickened_cups=0, thickened_cups_goal=6,
        sit_upright_30m=False, oral_hygiene_done=False, ctar_sets_completed=0,
    )


def recent_checkins(db: Session, patient_id: int, through: str) -> list[DailyCheckin]:
    """Use the latest state per recorded day without modifying historical duplicates."""
    ranked = db.query(
        DailyCheckin.id,
        func.row_number().over(partition_by=DailyCheckin.checkin_date, order_by=_newest()).label("position"),
    ).filter(DailyCheckin.patient_id == patient_id, DailyCheckin.checkin_date <= through).subquery()
    return (
        db.query(DailyCheckin).join(ranked, ranked.c.id == DailyCheckin.id)
        .filter(ranked.c.position == 1).order_by(DailyCheckin.checkin_date.desc()).limit(14).all()
    )


def checkin_snapshot(row: DailyCheckin) -> dict:
    recorded = row.id is not None
    fields = {key: getattr(row, key) for key in EDITABLE}
    state = {
        "patient_id": row.patient_id, "checkin_date": row.checkin_date, "checkin_timezone": "Asia/Shanghai",
        "has_record": recorded, "updated_at_iso": utc_iso(row.updated_at) if recorded else None,
        "thickened_cups_goal": row.thickened_cups_goal, **fields,
        "all_meals_done": all(fields[key] for key in MEALS),
    }
    # Compare content as well as time. MySQL can store two edits within one second.
    state["revision"] = sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()
    return state


def save_checkin(db: Session, row: DailyCheckin) -> dict:
    db.add(row)
    db.flush()
    db.refresh(row)
    snapshot = checkin_snapshot(row)
    db.commit()
    return snapshot
