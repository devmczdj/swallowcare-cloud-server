"""Bounded-memory training exports. Keep labels, provenance and numeric inputs separate."""

from __future__ import annotations

import json
from contextlib import closing
from itertools import islice
from typing import Iterator, NamedTuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import MsfsWindow
from .catalog import (
    BATCH_SIZE,
    COMPACT_COLUMNS,
    EVENT_FEATURES,
    SCHEMAS,
    describe_groups,
)
from .contract import Manifest, project_window
from .labels import Annotations, LabelIndex
from .values import payload_digest


class Snapshot(NamedTuple):
    capture_id: int
    meta: Manifest
    annotations: Annotations
    revision: int


class IntegrityFailure(Exception):
    pass


def _verified_batches(db: Session, snapshot: Snapshot):
    """Read in natural-key order and verify the original normalized batch before export."""
    table = MsfsWindow.__table__
    columns = [c for c in table.c if c.name != "capture_id"]
    for (channel, kind), expected in snapshot.meta.counts().items():
        stmt = (
            select(*columns)
            .where(
                table.c.capture_id == snapshot.capture_id,
                table.c.channel == channel,
                table.c.window_kind == kind,
            )
            .order_by(table.c.win_idx)
            .execution_options(yield_per=BATCH_SIZE)
        )
        count = 0
        with closing(db.execute(stmt)) as result:
            for part in result.mappings().partitions(BATCH_SIZE):
                batch = [dict(item) for item in part]
                digest = batch[0]["batch_sha256"]
                for row in batch:
                    row.pop("batch_sha256")
                if not digest or payload_digest(batch) != digest or batch[0]["win_idx"] != count:
                    raise IntegrityFailure("changed MSFS batch")
                count += len(batch)
                yield from batch
        if count != expected:
            raise IntegrityFailure("incomplete MSFS group")


def _training_rows(db: Session, snapshot: Snapshot, level: str) -> Iterator[dict]:
    m = snapshot.meta
    labels = LabelIndex(snapshot.annotations)
    common = {
        "capture_uid": m.capture_uid,
        "subject_id": m.subject_id,
        "source_kind": m.source_kind,
        "is_simulated": m.source_kind == "simulated",
        "feature_schema_version": m.feature_schema_version,
        "profile_id": m.profile_id,
        "hardware_profile": m.hardware_profile,
        "config_id": m.config_id,
        "preprocess_id": m.preprocess_id,
        "algorithm_version": m.algorithm_version,
        "annotation_rev": snapshot.revision,
        "label_rule_version": m.label_rule_version,
        "record_grade": m.quality.record_grade,
    }
    if level == "L3":
        for event in snapshot.annotations.events:
            target = labels.project(event.start_ns, event.end_ns, invalid=m.quality.record_grade == "I")
            # Never let a rejected event borrow a neighbouring event's label.
            supervised = event.verified and target.event_id == event.event_id
            yield {
                **common,
                "event_id": event.event_id,
                "start_ns": event.start_ns,
                "end_ns": event.end_ns,
                "truncated": event.truncated,
                "review_status": event.review_status,
                "bursts": [b.model_dump() for b in event.bursts],
                "label_state": (
                    "excluded"
                    if target.label_state == "excluded" or event.review_status == "rejected"
                    else "labeled"
                    if supervised
                    else "unlabeled"
                ),
                "label": target.label if supervised else None,
                "loss_mask": int(supervised),
                "features": event.features,
                "invalid_features": [i.model_dump() for i in event.invalid_features],
            }
        return

    channels = m.by_channel
    for row in _verified_batches(db, snapshot):
        channel = channels[row["channel"]]
        target = project_window(labels, m, channel, row)
        yield {
            **common,
            **row,
            **target._asdict(),
            "nominal_hz": channel.nominal_hz,
            "sample_rate_hz": channel.sample_rate_hz,
            "processing_hz": channel.processing_hz,
            "sync_status": channel.sync_status,
            "valid_fraction": row["n_valid"] / row["n_expected"],
        }


def _arrow_schema(pa, version: str, level: str):
    """List lengths are checked at intake. Variable Arrow lists permit missing vectors in shared structs."""
    s = pa.string()
    i64 = pa.int64()
    i32 = pa.int32()
    f64 = pa.float64()
    fields = [
        ("capture_uid", s),
        ("subject_id", s),
        ("source_kind", s),
        ("is_simulated", pa.bool_()),
        ("feature_schema_version", s),
        ("profile_id", s),
        ("hardware_profile", s),
        ("config_id", s),
        ("preprocess_id", s),
        ("algorithm_version", s),
        ("annotation_rev", i32),
        ("label_rule_version", s),
        ("record_grade", s),
        ("start_ns", i64),
        ("end_ns", i64),
        ("event_id", s),
        ("label_state", s),
        ("label", s),
        ("loss_mask", pa.int8()),
    ]
    metadata = {
        "level": level,
        "version": version,
        "interval": "[start_ns,end_ns)",
        "model_input": "features",
    }
    if level == "L2":
        fields.extend(
            [
                ("channel", s),
                ("window_kind", s),
                ("win_idx", i32),
                ("window_id", s),
                ("first_index", i64),
                ("first_sample_ns", i64),
                ("n_expected", i32),
                ("n_valid", i32),
                ("valid_fraction", f64),
                ("quality_flags", pa.list_(s)),
                ("sync_status", s),
                ("nominal_hz", f64),
                ("sample_rate_hz", f64),
                ("processing_hz", f64),
            ]
        )
        specs = {k: v for group in SCHEMAS[version].values() for k, v in group.items()}
        metadata.update(groups=describe_groups(version), compact_columns=COMPACT_COLUMNS)
    else:
        fields.extend(
            [
                ("truncated", pa.bool_()),
                ("review_status", s),
                ("bursts", pa.list_(pa.struct([("channel", s), ("start_ns", i64), ("end_ns", i64)]))),
            ]
        )
        specs = EVENT_FEATURES
        metadata["event_features"] = {k: f.describe() for k, f in specs.items()}
    types = {
        "float32": pa.float32(),
        "float64": f64,
        "int32": i32,
        "float64[]": pa.list_(f64),
        "float32[13]": pa.list_(pa.float32()),
        "float32[64]": pa.list_(pa.float32()),
        "complex64[257]": pa.list_(pa.list_(pa.float32())),
    }
    fields.append(("features", pa.struct([(k, types[v.dtype]) for k, v in specs.items()])))
    fields.append(
        (
            "invalid_features",
            pa.list_(pa.struct([("feature_key", s), ("is_valid", pa.bool_()), ("invalid_reason", s)])),
        )
    )
    return pa.schema(fields, metadata={b"msfs": json.dumps(metadata, ensure_ascii=False).encode()})


def write_export(
    db: Session, snapshots: list[Snapshot], output, level: str, fmt: str, labeled_only: bool
) -> int:
    rows = (
        r
        for snap in snapshots
        for r in _training_rows(db, snap, level)
        if not labeled_only or r["loss_mask"] == 1
    )
    count = 0
    if fmt == "jsonl":
        for row in rows:
            output.write(
                (json.dumps(row, allow_nan=False, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
            )
            count += 1
    else:
        import pyarrow as pa
        import pyarrow.parquet as pq

        schema = _arrow_schema(pa, snapshots[0].meta.feature_schema_version, level)
        with pq.ParquetWriter(output, schema, compression="zstd") as writer:
            while batch := list(islice(rows, 512)):
                writer.write_table(pa.Table.from_pylist(batch, schema=schema))
                count += len(batch)
    return count
