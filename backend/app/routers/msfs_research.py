"""Organization-scoped, explicitly selected MSFS training exports."""

from __future__ import annotations

import hashlib
from tempfile import SpooledTemporaryFile
from typing import Annotated, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import Field
from sqlalchemy import func
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

from ..config import APP_ENV
from ..database import get_db
from ..models import MsfsAnnotationSet, MsfsCapture, Organization, User
from ..msfs.catalog import SPECTRUM
from ..msfs.contract import Manifest, Source
from ..msfs.export import IntegrityFailure, Snapshot, write_export
from ..msfs.labels import Annotations
from ..msfs.values import payload_digest
from ..security import require_roles
from ..timeutil import utc_iso
from .workstation import _write_audit

router = APIRouter(prefix="/api/v1/hospital/research/msfs", tags=["MSFS · 研究训练导出"])
Uid = Annotated[str, Field(pattern=r"^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")]


def _reader(
    user: User = Depends(require_roles("admin", "researcher")), db: Session = Depends(get_db)
) -> User:
    org = db.get(Organization, user.organization_id) if user.organization_id is not None else None
    if org is None or org.status != "active":
        raise HTTPException(403, "an active research organization is required")
    return user


def _scope(db: Session, user: User, source_kind: str):
    q = db.query(MsfsCapture).filter_by(organization_id=user.organization_id, source_kind=source_kind)
    if APP_ENV == "production":
        q = q.filter(MsfsCapture.feature_schema_version != SPECTRUM)
    return q


def _summary(r: MsfsCapture, rev: int) -> dict:
    return {
        "capture_uid": r.capture_uid,
        "subject_id": r.subject_id,
        "record_id": r.record_id,
        "source_kind": r.source_kind,
        "condition": r.manifest["condition"],
        "feature_schema_version": r.feature_schema_version,
        "profile_id": r.manifest["profile_id"],
        "config_id": r.manifest["config_id"],
        "algorithm_version": r.manifest["algorithm_version"],
        "annotation_rev": rev,
        "window_count": r.expected_windows,
        "completed_at": utc_iso(r.completed_at),
    }


@router.get("/records")
def list_records(
    source_kind: Source = "device",
    subject_id: Optional[str] = Query(None, pattern=r"^S[0-9]{2,8}$"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    user: User = Depends(_reader),
    db: Session = Depends(get_db),
):
    """Incomplete tasks never appear in research results. Simulations require explicit selection."""
    q = _scope(db, user, source_kind).filter(MsfsCapture.completed_at.is_not(None))
    if subject_id is not None:
        q = q.filter_by(subject_id=subject_id)
    revision = (
        db.query(func.max(MsfsAnnotationSet.revision))
        .filter(MsfsAnnotationSet.capture_id == MsfsCapture.id)
        .correlate(MsfsCapture)
        .scalar_subquery()
    )
    items = q.add_columns(revision).order_by(MsfsCapture.id.desc()).offset(offset).limit(limit).all()
    return {"source_kind": source_kind, "records": [_summary(r, rev) for r, rev in items]}


@router.get("/records/{capture_uid}")
def provenance(
    capture_uid: Uid,
    source_kind: Source = "device",
    user: User = Depends(_reader),
    db: Session = Depends(get_db),
):
    """Review processing and calibration provenance separately from training inputs."""
    record = (
        _scope(db, user, source_kind)
        .filter_by(capture_uid=capture_uid)
        .filter(MsfsCapture.completed_at.is_not(None))
        .first()
    )
    if record is None:
        raise HTTPException(404, "completed task not found")
    revision = db.query(func.max(MsfsAnnotationSet.revision)).filter_by(capture_id=record.id).scalar()
    keys = (
        "hardware_profile",
        "hardware_rev",
        "record_length_ns",
        "channels",
        "quality",
        "label_rule_version",
        "preprocess_id",
        "trials",
    )
    return {**_summary(record, revision), **{key: record.manifest[key] for key in keys}}


def _snapshots(
    db: Session, user: User, uids: list[str], source: str, revision: Optional[int]
) -> list[Snapshot]:
    if len(set(uids)) != len(uids):
        raise HTTPException(422, "select each capture once")
    by_uid = {r.capture_uid: r for r in _scope(db, user, source).filter(MsfsCapture.capture_uid.in_(uids))}
    if len(by_uid) != len(uids):
        raise HTTPException(404, "capture not found in selected source and organization")
    if sum(r.expected_windows for r in by_uid.values()) > 2_000_000:
        raise HTTPException(413, "export at most two million windows per request")
    snapshots = []
    for uid in uids:
        record = by_uid[uid]
        if not record.completed_at:
            raise HTTPException(409, "incomplete capture")
        reviews = db.query(MsfsAnnotationSet).filter_by(capture_id=record.id)
        if revision is not None:
            reviews = reviews.filter_by(revision=revision)
        review = reviews.order_by(MsfsAnnotationSet.revision.desc()).first()
        if review is None:
            raise HTTPException(404, "annotation revision not found")
        original = db.get(MsfsAnnotationSet, (record.id, 1))
        if (
            original is None
            or payload_digest({**record.manifest, "annotations": original.annotations})
            != record.manifest_sha256
        ):
            raise IntegrityFailure("changed manifest")
        meta = Manifest(**record.manifest)
        annotations = Annotations(**review.annotations)
        meta.check_annotations(annotations, review.revision)
        snapshots.append(Snapshot(record.id, meta, annotations, review.revision))
    versions = {
        (
            s.meta.feature_schema_version,
            s.meta.profile_id,
            s.meta.hardware_profile,
            s.meta.hardware_rev,
            s.meta.config_id,
            s.meta.preprocess_id,
            s.meta.algorithm_version,
            s.meta.label_rule_version,
            tuple(sorted((c.channel, c.nominal_hz, c.processing_hz) for c in s.meta.channels)),
        )
        for s in snapshots
    }
    if len(versions) != 1:
        raise HTTPException(
            409, "export different schemas, profiles, processing rates or versions separately"
        )
    return snapshots


def _chunks(file):
    try:
        while chunk := file.read(128 * 1024):
            yield chunk
    finally:
        file.close()


@router.get("/export", response_class=StreamingResponse)
def export_features(
    capture_uid: list[Uid] = Query(min_length=1, max_length=32),
    source_kind: Source = "device",
    level: Literal["L2", "L3"] = "L2",
    fmt: Literal["parquet", "jsonl"] = "parquet",
    labeled_only: bool = False,
    revision: Optional[int] = Query(None, ge=1),
    user: User = Depends(_reader),
    db: Session = Depends(get_db),
):
    """Repeat capture_uid to export a compatible set. loss_mask=0 never means a negative sample."""
    # Finish integrity checks and audit before sending any bytes. Large outputs spill to an
    # anonymous temporary file instead of retaining all rows or an open DB cursor during download.
    output = SpooledTemporaryFile(max_size=4 * 1024 * 1024, mode="w+b")
    try:
        snapshots = _snapshots(db, user, capture_uid, source_kind, revision)
        count = write_export(db, snapshots, output, level, fmt, labeled_only)
        size = output.tell()
        output.seek(0)
        digest = hashlib.sha256()
        while chunk := output.read(128 * 1024):
            digest.update(chunk)
        output.seek(0)
        _write_audit(
            db,
            actor_type="user",
            actor_id=str(user.id),
            actor_name=user.display_name,
            organization_id=user.organization_id,
            action="msfs_export",
            resource_type="msfs_capture",
            resource_code=capture_uid[0],
            detail={
                "captures": {s.meta.capture_uid: s.revision for s in snapshots},
                "level": level,
                "rows": count,
                "format": fmt,
                "source_kind": source_kind,
                "labeled_only": labeled_only,
                "sha256": digest.hexdigest(),
            },
        )
        db.commit()
        mime = "application/vnd.apache.parquet" if fmt == "parquet" else "application/x-ndjson"
        return StreamingResponse(
            _chunks(output),
            media_type=mime,
            background=BackgroundTask(output.close),
            headers={
                "Content-Disposition": f'attachment; filename="msfs-{source_kind}-{level}.{fmt}"',
                "Content-Length": str(size),
                "X-Content-SHA256": digest.hexdigest(),
                "X-MSFS-Rows": str(count),
                "X-MSFS-Source": source_kind,
            },
        )
    except IntegrityFailure as exc:
        output.close()
        raise HTTPException(409, "stored features failed integrity verification") from exc
    except ImportError as exc:
        output.close()
        raise HTTPException(503, "install backend/requirements.txt for Parquet or request fmt=jsonl") from exc
    except Exception:
        output.close()
        raise
