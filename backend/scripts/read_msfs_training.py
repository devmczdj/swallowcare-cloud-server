"""Read labeled L2 rows for one native grid. Only pyarrow and the standard library are needed."""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

import pyarrow.parquet as pq


def examples(path: Path, channel: str, window_kind: str, *, allow_simulated=False):
    """Yield split group, inputs, target and provenance separately. Keep missing values as None."""
    file = pq.ParquetFile(path)
    meta = json.loads(file.schema_arrow.metadata[b"msfs"])
    if meta["level"] != "L2":
        raise ValueError("select a window export")
    group = next(
        (g for g in meta["groups"] if g["channel"] == channel and g["window_kind"] == window_kind), None
    )
    if not group:
        raise ValueError("unknown channel and window combination")
    keys = group["features"]
    columns = [
        "source_kind",
        "is_simulated",
        "subject_id",
        "capture_uid",
        "channel",
        "window_kind",
        "start_ns",
        "end_ns",
        "label",
        "loss_mask",
        "invalid_features",
    ]
    columns.extend("features." + k for k in keys)
    for batch in file.iter_batches(batch_size=256, columns=columns):
        for row in batch.to_pylist():
            if (row["is_simulated"] or row["source_kind"] == "simulated") and not allow_simulated:
                raise ValueError("simulations are disabled by default")
            if (row["channel"], row["window_kind"]) != (channel, window_kind) or row["loss_mask"] != 1:
                continue
            if row["label"] is None:
                raise ValueError("a supervised example requires a label")
            x = {k: row["features"][k] for k in keys}
            provenance = {k: row[k] for k in ("capture_uid", "start_ns", "end_ns", "invalid_features")}
            yield row["subject_id"], x, row["label"], provenance


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--channel", default="EMG1")
    parser.add_argument("--window-kind", default="emg_time")
    parser.add_argument("--allow-simulated", action="store_true")
    args = parser.parse_args()
    counts = Counter()
    subjects = set()
    for subject, features, label, trace in examples(
        args.file, args.channel, args.window_kind, allow_simulated=args.allow_simulated
    ):
        counts[label] += 1
        subjects.add(subject)
    print(json.dumps({"groups": len(subjects), "rows": sum(counts.values()), "labels": counts}, indent=2))
