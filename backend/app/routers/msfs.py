"""PC-initiated MSFS ingestion. Batches commit atomically and never create a clinical record."""

from __future__ import annotations

import hashlib
import json
from typing import NamedTuple, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Request
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy import func, insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import APP_ENV
from ..database import get_db
from ..models import Device, MsfsAnnotationSet, MsfsCapture, MsfsWindow, Organization
from ..msfs.catalog import (
    BATCH_SIZE,
    COMPACT,
    COMPACT_COLUMNS,
    EVENT_FEATURES,
    FULL,
    LABEL_RULE,
    NOMINAL_HZ,
    SPECTRUM,
    describe_groups,
)
from ..msfs.contract import MAX_BODY, Manifest, WindowBatch
from ..msfs.labels import Annotations
from ..msfs.values import payload_digest
from ..security import require_workstation_key
from ..timeutil import utc_now
from .workstation import _write_audit


def _unique_fields(items):
    result = dict(items)
    if len(result) != len(items):
        raise HTTPException(422, "duplicate JSON keys")
    return result


class _FeatureRequest(Request):
    async def stream(self):
        size = 0
        async for data in super().stream():
            size += len(data)
            if size > MAX_BODY:
                raise HTTPException(413, "MSFS request exceeds the batch size limit")
            yield data

    async def json(self):
        body = await self.body()
        expected = self.headers.get("X-Content-SHA256")
        if expected is not None and hashlib.sha256(body).hexdigest() != expected.lower():
            raise HTTPException(422, "MSFS request checksum mismatch")
        return json.loads(body, object_pairs_hook=_unique_fields)


class _FeatureRoute(APIRoute):
    """Bound incoming JSON before decoding. Never echo rejected data or raw inputs."""

    def get_route_handler(self):
        original = super().get_route_handler()

        async def handle(request: Request):
            if request.method == "GET":
                return await original(request)
            bounded = _FeatureRequest(request.scope, request.receive)
            if request.url.path.endswith("/complete"):
                if (await bounded.body()).strip() not in (b"", b"{}"):
                    raise HTTPException(422, "complete does not accept data")
                return await original(bounded)
            if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
                raise HTTPException(415, "use application/json")
            try:
                return await original(bounded)
            except RequestValidationError as exc:
                issue = exc.errors()[0]
                raise HTTPException(422, f"MSFS: {issue['msg']}") from exc

        return handle


router = APIRouter(
    prefix="/api/v1/workstation/msfs", tags=["MSFS · 窗口与事件特征"], route_class=_FeatureRoute
)


class Station(NamedTuple):
    organization_id: int
    device_id: int
    device_sn: str
    workstation_id: str


def station(
    _key: str = Depends(require_workstation_key),
    device_sn: str = Header(alias="X-Device-SN", min_length=1, max_length=32),
    workstation_id: str = Header(alias="X-Workstation-ID", min_length=1, max_length=64),
    db: Session = Depends(get_db),
) -> Station:
    dev = (
        db.query(Device)
        .join(Organization, Device.organization_id == Organization.id)
        .filter(
            Device.device_sn == device_sn.upper(),
            Device.lifecycle_status.in_(("registered", "bound")),
            Organization.status == "active",
        )
        .first()
    )
    if not dev or dev.last_workstation_id != workstation_id:
        raise HTTPException(403, "device and workstation must be registered to an active organization")
    return Station(dev.organization_id, dev.id, dev.device_sn, workstation_id)


def _audit(db: Session, pc: Station, record: MsfsCapture, action: str, **detail):
    _write_audit(
        db,
        actor_type="workstation",
        actor_id=pc.workstation_id,
        actor_name=pc.workstation_id,
        organization_id=pc.organization_id,
        action=action,
        resource_type="msfs_capture",
        resource_code=record.capture_uid,
        detail={"source_kind": record.source_kind, **detail},
    )


def _find(db: Session, pc: Station, uid: str, *, required=True) -> Optional[MsfsCapture]:
    record = (
        db.query(MsfsCapture)
        .filter_by(
            organization_id=pc.organization_id,
            capture_uid=uid,
            device_id=pc.device_id,
            workstation_id=pc.workstation_id,
        )
        .with_for_update()
        .first()
    )
    if required and record is None:
        raise HTTPException(404, "unknown research capture")
    return record


def _receipt(record: MsfsCapture, duplicate: bool) -> dict:
    return {
        "capture_uid": record.capture_uid,
        "deduplicated": duplicate,
        "state": "complete" if record.completed_at is not None else "receiving",
        "expected_windows": record.expected_windows,
        "manifest_sha256": record.manifest_sha256,
    }


@router.get("/contract")
def contract():
    """Read-only data dictionary. Markers are never model inputs."""
    return {
        "nominal_hz": NOMINAL_HZ,
        "raw_upload": False,
        "cloud_signal_analysis_deployed": False,
        "max_request_bytes": MAX_BODY,
        "batch_size": BATCH_SIZE,
        "default_schema": FULL,
        "schemas": {v: describe_groups(v) for v in (FULL, COMPACT, SPECTRUM)},
        "spectrum_policy": "simulated_only_nonproduction",
        "compact_columns": COMPACT_COLUMNS,
        "label_rule_version": LABEL_RULE,
        "event_features": {key: field.describe() for key, field in EVENT_FEATURES.items()},
        "time_base": "relative_ns",
        "interval": "[start_ns, end_ns)",
        "tail": "complete_windows_only",
        "upload_headers": ["X-Workstation-Key", "X-Device-SN", "X-Workstation-ID"],
        "export": "/api/v1/hospital/research/msfs/export",
    }


@router.post("/records")
def register(body: Manifest, pc: Station = Depends(station), db: Session = Depends(get_db)):
    if body.feature_schema_version == SPECTRUM and (
        body.source_kind != "simulated" or APP_ENV == "production"
    ):
        raise HTTPException(403, "phase-bearing spectra are restricted to local simulations")
    if body.device_id is not None and body.device_id != pc.device_sn:
        raise HTTPException(422, "device_id differs from the registered terminal")
    payload = body.model_dump(exclude={"groups"})
    digest = payload_digest(payload)
    annotations = payload.pop("annotations")
    existing = _find(db, pc, body.capture_uid, required=False)
    if existing is None:
        record = MsfsCapture(
            organization_id=pc.organization_id,
            device_id=pc.device_id,
            workstation_id=pc.workstation_id,
            capture_uid=body.capture_uid,
            subject_id=body.subject_id,
            record_id=body.record_id,
            source_kind=body.source_kind,
            feature_schema_version=body.feature_schema_version,
            manifest=payload,
            manifest_sha256=digest,
            expected_windows=sum(body.counts().values()),
        )
        try:
            db.add(record)
            db.flush()
            db.add(MsfsAnnotationSet(capture_id=record.id, revision=1, annotations=annotations))
            _audit(db, pc, record, "msfs_register", expected_windows=record.expected_windows)
            receipt = _receipt(record, False)
            db.commit()
            return receipt
        except IntegrityError:
            db.rollback()
            existing = _find(db, pc, body.capture_uid, required=False)
    if existing is None or existing.manifest_sha256 != digest:
        raise HTTPException(409, "capture_uid already belongs to a different task or manifest")
    # Only the original authenticated station receives a bounded retry checkpoint.
    # Omitted hashes fall back to safe, idempotent resubmission.
    batches = (
        db.query(MsfsWindow.channel, MsfsWindow.window_kind, MsfsWindow.win_idx, MsfsWindow.batch_sha256)
        .filter(MsfsWindow.capture_id == existing.id, MsfsWindow.batch_sha256.is_not(None))
        .order_by(MsfsWindow.channel, MsfsWindow.window_kind, MsfsWindow.win_idx)
        .limit(4096)
    )
    return {**_receipt(existing, True), "received_batches": [dict(b._mapping) for b in batches]}


@router.put("/records/{capture_uid}/windows")
def store_windows(
    capture_uid: str, body: WindowBatch, pc: Station = Depends(station), db: Session = Depends(get_db)
):
    record = _find(db, pc, capture_uid)
    # Replays always validate against the originally submitted targets, even after a correction.
    initial = db.get(MsfsAnnotationSet, (record.id, 1))
    meta = Manifest(**record.manifest, annotations=initial.annotations)
    try:
        rows = body.checked_rows(meta)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    digest = payload_digest(rows)
    first = body.rows[0]
    key = (record.id, first.channel, first.window_kind, first.win_idx)
    existing = db.get(MsfsWindow, key)
    result = {"capture_uid": capture_uid, "batch_sha256": digest, "windows": len(rows)}
    if existing is None and record.completed_at is None:
        for i, row in enumerate(rows):
            row.update(capture_id=record.id, batch_sha256=digest if not i else None)
        try:
            db.execute(insert(MsfsWindow.__table__), rows)
            db.commit()
            return {**result, "deduplicated": False}
        except IntegrityError:
            db.rollback()
            existing = db.get(MsfsWindow, key)
    if existing is None or existing.batch_sha256 != digest:
        raise HTTPException(409, "batch differs from stored features or capture already closed")
    return {**result, "deduplicated": True}


@router.post("/records/{capture_uid}/complete")
def complete(capture_uid: str, pc: Station = Depends(station), db: Session = Depends(get_db)):
    record = _find(db, pc, capture_uid)
    if record.completed_at:
        return _receipt(record, True)
    expected = Manifest(**record.manifest).counts()
    received = {
        (ch, kind): n
        for ch, kind, n in db.query(MsfsWindow.channel, MsfsWindow.window_kind, func.count())
        .filter_by(capture_id=record.id)
        .group_by(MsfsWindow.channel, MsfsWindow.window_kind)
    }
    missing = [
        {"channel": ch, "window_kind": kind, "expected": n, "received": received.get((ch, kind), 0)}
        for (ch, kind), n in expected.items()
        if received.get((ch, kind), 0) != n
    ]
    if missing:
        raise HTTPException(409, {"message": "incomplete capture", "groups": missing})
    # SQLite ignores FOR UPDATE. A conditional write also serializes simultaneous completions there.
    changed = (
        db.query(MsfsCapture)
        .filter(MsfsCapture.id == record.id, MsfsCapture.completed_at.is_(None))
        .update({MsfsCapture.completed_at: utc_now()}, synchronize_session=False)
    )
    if not changed:
        db.rollback()
        return _receipt(_find(db, pc, capture_uid), True)
    db.refresh(record)
    _audit(db, pc, record, "msfs_complete", windows=record.expected_windows)
    receipt = _receipt(record, False)
    db.commit()
    return receipt


@router.put("/records/{capture_uid}/annotations/{revision}")
def revise_annotations(
    capture_uid: str,
    body: Annotations,
    revision: int = Path(ge=2, le=2**31 - 1),
    pc: Station = Depends(station),
    db: Session = Depends(get_db),
):
    """Submit a full reviewed replacement. No overwrite and no implicit carry-forward."""
    record = _find(db, pc, capture_uid)
    if record.completed_at is None:
        raise HTTPException(409, "finish uploading the capture before revising it")
    meta = Manifest(**record.manifest)
    try:
        meta.check_annotations(body, revision)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    payload = body.model_dump()
    latest = db.query(func.max(MsfsAnnotationSet.revision)).filter_by(capture_id=record.id).scalar()
    key = (record.id, revision)
    if revision == latest + 1:
        db.add(MsfsAnnotationSet(capture_id=record.id, revision=revision, annotations=payload))
        _audit(db, pc, record, "msfs_annotations", revision=revision, events=len(body.events))
        try:
            db.commit()
            return {"revision": revision, "deduplicated": False}
        except IntegrityError:
            db.rollback()
    old = db.get(MsfsAnnotationSet, key)
    if old is None or old.annotations != payload:
        raise HTTPException(409, "revision must be consecutive and immutable")
    return {"revision": revision, "deduplicated": True}
