"""Validate and push a single feature-only JSON task. No raw archive, preview, or legacy queue."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from collections import defaultdict
from pathlib import Path
from typing import Optional

import httpx
from pydantic import ValidationError

from app.msfs.catalog import BATCH_SIZE, COMPACT, SPECTRUM
from app.msfs.contract import MAX_BODY, Manifest, WindowBatch
from app.msfs.values import payload_digest

ROOT = "/api/v1/workstation/msfs/records"


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate JSON keys in task")
    return result


def _encode(payload) -> bytes:
    data = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    if len(data) > MAX_BODY:
        raise ValueError("MSFS request exceeds the configured limit")
    return data


def _prepare(task: dict):
    if not isinstance(task, dict) or not isinstance(task.get("windows"), list):
        raise ValueError("expected one JSON task with a windows array")
    header = {k: v for k, v in task.items() if k != "windows"}
    # The first, explicitly simulated handoff fixture predates nested annotation revisions.
    if (
        header.get("feature_schema_version") == "msfs-v1.0-compact-example"
        and header.get("source_kind") == "simulated"
        and "annotations" not in header
    ):
        header["feature_schema_version"] = COMPACT
        header["annotations"] = {
            k: header.pop(k) for k in ("events", "reviewed_backgrounds", "exclusions") if k in header
        }
    meta = Manifest.model_validate(header)
    groups = defaultdict(list)
    for item in task["windows"]:
        if not isinstance(item, dict) or not all(
            isinstance(item.get(k), str) for k in ("channel", "window_kind")
        ):
            raise ValueError("every window must identify its channel and kind")
        groups[item["channel"], item["window_kind"]].append(item)
    if {k: len(v) for k, v in groups.items()} != {k: n for k, n in meta.counts().items() if n}:
        raise ValueError("incomplete or unexpected window groups")
    batches = []
    for group, rows in groups.items():
        if not all(type(r.get("win_idx")) is int for r in rows):
            raise ValueError("every window must have an integer win_idx")
        rows.sort(key=lambda r: r["win_idx"])
        for offset in range(0, len(rows), BATCH_SIZE):
            batch = WindowBatch(rows=rows[offset : offset + BATCH_SIZE])
            if batch.rows[0].win_idx != offset:
                raise ValueError("missing or repeated window index")
            checked = batch.checked_rows(meta)
            batches.append(
                ((*group, offset), payload_digest(checked), _encode(batch.model_dump(exclude_unset=True)))
            )
    return meta, batches


def push_task(
    task: dict,
    *,
    api: str,
    device_sn: str,
    workstation_id: str,
    api_key: str,
    transport: Optional[httpx.BaseTransport] = None,
) -> dict:
    """Preflight the entire task before sending. Re-run with the same capture_uid after interruption."""
    meta, batches = _prepare(task)
    url = httpx.URL(api)
    local = url.host in ("localhost", "127.0.0.1", "::1") and meta.source_kind == "simulated"
    if (
        not url.host
        or url.userinfo
        or url.query
        or url.fragment
        or url.path != "/"
        or not (url.scheme == "https" or (url.scheme == "http" and local))
    ):
        raise ValueError("use an HTTPS origin, or loopback HTTP for simulations")
    if meta.feature_schema_version == SPECTRUM and not local:
        raise ValueError("phase-bearing spectra stay local")
    if not api_key:
        raise ValueError("set WORKSTATION_API_KEY")
    headers = {
        "X-Workstation-Key": api_key,
        "X-Device-SN": device_sn,
        "X-Workstation-ID": workstation_id,
        "Content-Type": "application/json",
    }
    with httpx.Client(
        base_url=url,
        headers=headers,
        timeout=60,
        transport=transport,
        follow_redirects=False,
        trust_env=False,
    ) as client:

        def request(method: str, path: str, data: bytes = b""):
            response = client.request(
                method, path, content=data, headers={"X-Content-SHA256": hashlib.sha256(data).hexdigest()}
            )
            response.raise_for_status()
            result = response.json()
            if result.get("capture_uid") != meta.capture_uid:
                raise RuntimeError("server acknowledged a different capture")
            return result

        receipt = request("POST", ROOT, _encode(meta.model_dump()))
        if receipt.get("manifest_sha256") != payload_digest(meta.model_dump(exclude={"groups"})):
            raise RuntimeError("server acknowledged different metadata")
        known = {
            (b["channel"], b["window_kind"], b["win_idx"]): b["batch_sha256"]
            for b in receipt.get("received_batches", [])
        }
        if any(key in known and known[key] != digest for key, digest, _ in batches):
            raise ValueError("capture_uid already contains different feature values")
        path = f"{ROOT}/{meta.capture_uid}"
        sent = 0
        for key, digest, data in batches:
            if key in known:
                continue
            ack = request("PUT", path + "/windows", data)
            if ack.get("batch_sha256") != digest:
                raise RuntimeError("server acknowledged different features")
            sent += 1
        done = request("POST", path + "/complete")
        if done.get("state") != "complete" or done.get("expected_windows") != len(task["windows"]):
            raise RuntimeError("capture did not complete")
        return {**done, "batches_sent": sent, "batches_skipped": len(batches) - sent}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--api", required=True)
    parser.add_argument("--device-sn", required=True)
    parser.add_argument("--workstation-id", required=True)
    args = parser.parse_args()
    try:
        with args.file.open(encoding="utf-8") as src:
            result = push_task(
                json.load(src, object_pairs_hook=_unique),
                api=args.api,
                device_sn=args.device_sn,
                workstation_id=args.workstation_id,
                api_key=os.getenv("WORKSTATION_API_KEY", ""),
            )
        print(json.dumps(result))
    except ValidationError as exc:
        parser.exit(1, f"Invalid feature file: {exc.errors(include_input=False)[0]['msg']}\n")
    except (OSError, ValueError, RuntimeError, httpx.HTTPError) as exc:
        parser.exit(1, f"MSFS upload failed: {exc}\n")
