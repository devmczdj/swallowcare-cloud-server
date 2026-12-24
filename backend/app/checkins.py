"""One Beijing calendar day shared by the patient, family and clinical views."""

from __future__ import annotations

import json
from datetime import date, timedelta
from hashlib import sha256
from typing import Optional

from sqlalchemy import func, update
from sqlalchemy.orm import Session

from .models import Alert, CareBinding, DailyCheckin, MealObservation, MealObservationLink, Patient, User
from .timeutil import utc_iso

MEALS = ("breakfast_done", "snack_done", "lunch_done", "dinner_done")
EDITABLE = (*MEALS, "thickened_cups", "sit_upright_30m", "oral_hygiene_done", "ctar_sets_completed")
FAMILY_FOLLOWUP = "meal_followup"
SELF_REPORT_FAMILY_ROLES = ("primary_family", "collab_family", "caregiver", "family")


def family_reporters(db: Session, patient_id: int):
    """The same authorized family members can submit observations and act on requests."""
    return db.query(User.id).join(CareBinding, CareBinding.user_id == User.id).filter(
        CareBinding.patient_id == patient_id, User.role == "family", CareBinding.can_view_medical.is_(True),
        CareBinding.relation_role.in_(SELF_REPORT_FAMILY_ROLES),
    )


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


def window_start(through: str, days: int = 14) -> str:
    return (date.fromisoformat(through) - timedelta(days=days - 1)).isoformat()


def recent_checkins(db: Session, patient_id: int, through: str, days: int = 14) -> list[DailyCheckin]:
    """One row per recorded day in the requested calendar window. Never fill gaps with older days."""
    ranked = db.query(
        DailyCheckin.id,
        func.row_number().over(partition_by=DailyCheckin.checkin_date, order_by=_newest()).label("position"),
    ).filter(
        DailyCheckin.patient_id == patient_id,
        DailyCheckin.checkin_date.between(window_start(through, days), through),
    ).subquery()
    return (
        db.query(DailyCheckin).join(ranked, ranked.c.id == DailyCheckin.id)
        .filter(ranked.c.position == 1).order_by(DailyCheckin.checkin_date.desc()).limit(days).all()
    )


def meal_entries(db: Session, checkins: list[DailyCheckin], *, locked: bool = False) -> dict[int, dict]:
    """Read all current meal entries for a bounded set of authorized check-ins."""
    ids = [row.id for row in checkins if row.id is not None]
    if not ids:
        return {}
    rows = db.query(
        MealObservation, MealObservationLink.source, Alert.id, Alert.status, Alert.claimed_at, Alert.resolved_at,
    ).join(
        DailyCheckin, DailyCheckin.id == MealObservation.checkin_id,
    ).outerjoin(
        MealObservationLink, MealObservationLink.entry_id == MealObservation.id,
    ).outerjoin(
        Alert, (Alert.id == MealObservationLink.alert_id) & (Alert.patient_id == DailyCheckin.patient_id)
        & (Alert.alert_type == FAMILY_FOLLOWUP) & (MealObservationLink.source == "patient"),
    )
    if locked:
        # Current reads are needed here as well as on the parent under MySQL REPEATABLE READ.
        # Reload persisted dates before deriving revisions, even for a just-flushed entry.
        # MySQL DATETIME can round an in-memory subsecond timestamp up by one second.
        entries = rows.populate_existing().filter(
            MealObservation.checkin_id.in_(ids),
        ).order_by(MealObservation.id.desc()).with_for_update(of=MealObservation)
    else:
        latest = db.query(func.max(MealObservation.id)).filter(
            MealObservation.checkin_id.in_(ids),
        ).group_by(MealObservation.checkin_id, MealObservation.meal_slot)
        entries = rows.filter(MealObservation.id.in_(latest))
    seen = set()
    result = {}
    for entry, source, alert_id, status, claimed_at, resolved_at in entries:
        key = (entry.checkin_id, entry.meal_slot)
        if key in seen:
            continue
        seen.add(key)
        if entry.withdrawn or None in (entry.throat_clearing, entry.choking):
            continue
        if source == "family" and entry.effort is None and entry.family_assisted is None:
            helper = 2
        elif source in (None, "patient") and entry.effort is not None and entry.family_assisted is not None:
            helper = int(entry.family_assisted)
        else:
            continue
        signs = [i for i, present in enumerate((entry.throat_clearing, entry.choking)) if present]
        result.setdefault(entry.checkin_id, {})[entry.meal_slot] = {
            "entry_id": entry.id, "effort": entry.effort, "signs": signs or [2],
            "helper": helper, "recorded_at_iso": utc_iso(entry.recorded_at),
            **({"family_followup": {
                "alert_id": alert_id, "status": status,
                "claimed_at_iso": utc_iso(claimed_at), "resolved_at_iso": utc_iso(resolved_at),
            }} if alert_id is not None else {}),
        }
    return result


def checkin_snapshot(
    db: Session, row: DailyCheckin, *, include_meals: bool = True,
    entries: Optional[dict[int, dict]] = None, locked: bool = False,
) -> dict:
    recorded = row.id is not None
    fields = {key: getattr(row, key) for key in EDITABLE}
    state = {
        "patient_id": row.patient_id, "checkin_date": row.checkin_date, "checkin_timezone": "Asia/Shanghai",
        "has_record": recorded, "updated_at_iso": utc_iso(row.updated_at) if recorded else None,
        "thickened_cups_goal": row.thickened_cups_goal, **fields,
        "all_meals_done": all(fields[key] for key in MEALS),
    }
    if include_meals:
        if entries is None:
            entries = meal_entries(db, [row], locked=locked)
        state["meal_entries"] = {
            slot: details for slot, details in entries.get(row.id, {}).items() if fields.get(slot + "_done")
        }
    # Compare content as well as time. MySQL can store two edits within one second.
    state["revision"] = sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()
    return state


def save_checkin(db: Session, row: DailyCheckin, *, include_meals: bool = True) -> dict:
    db.add(row)
    db.flush()
    db.refresh(row)
    snapshot = checkin_snapshot(db, row, include_meals=include_meals, locked=True)
    db.commit()
    return snapshot
