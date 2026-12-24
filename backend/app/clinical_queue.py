"""Batch reads of existing workstation results for authorized clinical queues."""

from __future__ import annotations

from collections.abc import Iterable
from itertools import groupby

from sqlalchemy import func
from sqlalchemy.orm import Session, defer

from .config import CONSECUTIVE_SUSPECT_ALERT_COUNT, HFR_HIGH_RISK_THRESHOLD, HFR_WARN_THRESHOLD
from .models import SwallowSession, WaveformClip

SUSPECTED_CATEGORIES = {"delay", "wet_cough", "wet_voice"}


def latest_sessions(db: Session, patient_ids: list[int]) -> dict[int, SwallowSession]:
    """Match the assessment endpoint's time/id tie-break, without all historical reports."""
    if not patient_ids:
        return {}
    ranked = db.query(
        SwallowSession.id,
        func.row_number().over(
            partition_by=SwallowSession.patient_id,
            order_by=(SwallowSession.started_at.desc(), SwallowSession.id.desc()),
        ).label("position"),
    ).filter(SwallowSession.patient_id.in_(patient_ids)).subquery()
    rows = (
        db.query(SwallowSession)
        .options(defer(SwallowSession.timeline_events_json))
        .join(ranked, ranked.c.id == SwallowSession.id)
        .filter(ranked.c.position == 1)
    )
    return {row.patient_id: row for row in rows}


def suspected_counts(db: Session, sessions: Iterable[SwallowSession]) -> dict[int, int]:
    """Legacy sessions may lack a workstation total. Never load waveform samples."""
    counts = {s.id: s.abnormal_event_count or 0 for s in sessions}
    missing = [key for key, value in counts.items() if not value]
    if missing:
        counts.update(
            db.query(WaveformClip.session_id, func.count(WaveformClip.id))
            .filter(
                WaveformClip.session_id.in_(missing),
                WaveformClip.ai_category.in_(SUSPECTED_CATEGORIES),
            )
            .group_by(WaveformClip.session_id)
            .all()
        )
    return counts


def alert_levels(
    db: Session, sessions: Iterable[SwallowSession], counts: dict[int, int],
) -> dict[int, str]:
    """Preserve existing review rules, including the ordered legacy marker fallback."""
    levels = {}
    missing_streaks = []
    for sess in sessions:
        hfr = sess.wet_voice_hfr
        streak = sess.workstation_report().get("max_consecutive_suspected")
        if (
            sess.silent_aspiration_flag
            or (hfr is not None and hfr >= HFR_HIGH_RISK_THRESHOLD)
            or (isinstance(streak, int) and streak >= CONSECUTIVE_SUSPECT_ALERT_COUNT)
        ):
            levels[sess.id] = "red"
            continue
        suspected = counts[sess.id]
        levels[sess.id] = "yellow" if suspected or (hfr is not None and hfr >= HFR_WARN_THRESHOLD) else "normal"
        if not isinstance(streak, int) and suspected >= CONSECUTIVE_SUSPECT_ALERT_COUNT:
            missing_streaks.append(sess.id)

    if missing_streaks:
        labels = (
            db.query(WaveformClip.session_id, WaveformClip.clip_index, WaveformClip.ai_category)
            .filter(WaveformClip.session_id.in_(missing_streaks), WaveformClip.stream_id.is_not(None))
            .order_by(WaveformClip.session_id, WaveformClip.clip_index, WaveformClip.id)
        )
        for session_id, clips in groupby(labels, key=lambda row: row.session_id):
            previous = None
            current = 0
            for _, index, label in clips:
                current = (current + 1 if previous == index - 1 else 1) if label in SUSPECTED_CATEGORIES else 0
                if current >= CONSECUTIVE_SUSPECT_ALERT_COUNT:
                    levels[session_id] = "red"
                    break
                previous = index
    return levels
