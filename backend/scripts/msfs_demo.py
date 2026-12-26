"""Run a loopback-only HTTPS round trip in a fresh SQLite sandbox and save simulated exports."""

from __future__ import annotations

import argparse
import hashlib
import ipaddress
import json
import os
import secrets
import socket
import ssl
import tempfile
import threading
import time
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pyarrow.parquet as pq
import uvicorn

from app.msfs.catalog import FULL, SCHEMAS
from scripts.msfs_fixture import make_task
from sdk.msfs_uploader import push_task


def _certificate(root: Path):
    """Ephemeral identity for 127.0.0.1. Do not install this CA in the system trust store."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "MSFS loopback simulation")])
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(hours=2))
        .add_extension(
            x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), False
        )
        .sign(key, hashes.SHA256())
    )
    pem = root / "loopback.pem"
    private = root / "private.key"
    pem.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    private.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
    )
    return pem, private


@contextmanager
def local_https(app, root: Path):
    pem, key = _certificate(root)
    ctx = ssl.create_default_context(cafile=str(pem))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        server = uvicorn.Server(
            uvicorn.Config(
                app, log_level="warning", access_log=False, ssl_keyfile=str(key), ssl_certfile=str(pem)
            )
        )
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 20
            while not server.started:
                if time.monotonic() > deadline or not thread.is_alive():
                    raise RuntimeError("local API failed to start")
                thread.join(0.02)
            yield f"https://127.0.0.1:{port}", ctx
        finally:
            server.should_exit = True
            thread.join(timeout=15)
            if thread.is_alive():
                raise RuntimeError("local API failed to stop")


def _save(client: httpx.Client, dest: Path, params: dict) -> dict:
    h = hashlib.sha256()
    with client.stream("GET", "/api/v1/hospital/research/msfs/export", params=params) as response:
        response.raise_for_status()
        with dest.open("xb") as file:
            for data in response.iter_bytes():
                file.write(data)
                h.update(data)
    if h.hexdigest() != response.headers["X-Content-SHA256"]:
        raise RuntimeError("export integrity check failed")
    return {
        "rows": int(response.headers["X-MSFS-Rows"]),
        "bytes": dest.stat().st_size,
        "sha256": h.hexdigest(),
    }


def _check_pair(root: Path, level: str, expected: int) -> dict:
    states = Counter()
    parquet = pq.ParquetFile(root / f"{level}.parquet")
    with (root / f"{level}.jsonl").open(encoding="utf-8") as lines:
        for batch in parquet.iter_batches(batch_size=256):
            for row in batch.to_pylist():
                other = json.loads(next(lines))
                # A Parquet struct is a union of all applicable fields.
                for key in set(row["features"]) - set(other["features"]):
                    if row["features"].pop(key) is not None:
                        raise RuntimeError("unexpected feature in Parquet")
                if row != other or row["source_kind"] != "simulated":
                    raise RuntimeError("export formats disagree or source mismatch")
                if bool(row["loss_mask"]) != (row["label"] is not None):
                    raise RuntimeError("label mask mismatch")
                states[row["label_state"]] += 1
        if lines.readline() or sum(states.values()) != expected:
            raise RuntimeError("incomplete export")
    return dict(states)


def roundtrip(task: dict, output: Path, api: str, ctx: ssl.SSLContext, password: str, api_key: str) -> dict:
    if task.get("source_kind") != "simulated" or httpx.URL(api).host != "127.0.0.1":
        raise ValueError("only simulated loopback tasks are allowed")
    with (output / "task.json").open("x", encoding="utf-8") as f:
        json.dump(task, f, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    with (output / "task.json").open(encoding="utf-8") as f:
        submitted = json.load(f)
    receipt = push_task(
        submitted,
        api=api,
        api_key=api_key,
        device_sn="SIM-01",
        workstation_id="SIM-PC",
        transport=httpx.HTTPTransport(verify=ctx),
    )
    report = {
        "source": "simulated",
        "schema": task["feature_schema_version"],
        "receipt": receipt,
        "files": {},
    }
    with httpx.Client(base_url=api, verify=ctx, trust_env=False, timeout=180) as client:
        login = client.post(
            "/api/v1/auth/login",
            json={"username": "simulation", "password": password, "accept_consent": True},
        )
        login.raise_for_status()
        client.headers["Authorization"] = "Bearer " + login.json()["access_token"]
        params = {"capture_uid": task["capture_uid"], "source_kind": "simulated"}
        for level in ("L2", "L3"):
            for fmt in ("parquet", "jsonl"):
                dest = output / f"{level}.{fmt}"
                report["files"][dest.name] = _save(client, dest, {**params, "level": level, "fmt": fmt})
            expected = len(task["windows"]) if level == "L2" else len(task["annotations"]["events"])
            report[level] = _check_pair(output, level, expected)
        dest = output / "L2_labeled.parquet"
        info = _save(client, dest, {**params, "labeled_only": "true"})
        if pq.ParquetFile(dest).metadata.num_rows != report["L2"].get("labeled", 0):
            raise RuntimeError("labeled-only count differs")
        report["files"][dest.name] = info
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="new directory for synthetic data only")
    parser.add_argument("--schema", choices=sorted(SCHEMAS), default=FULL)
    parser.add_argument("--duration-ms", type=int, default=1000)
    parser.add_argument("--legacy", action="store_true")
    args = parser.parse_args()
    task = make_task(args.schema, args.duration_ms, legacy=args.legacy)
    args.output.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(prefix="msfs-") as tmp:
        root = Path(tmp)
        api_key = secrets.token_urlsafe(32)
        password = secrets.token_urlsafe(24)
        os.environ.update(
            SWALLOWCARE_ENV="test",
            DATABASE_URL=f"sqlite:///{root / 'test.db'}",
            SWALLOWCARE_RAW_STORAGE_DIR=str(root / "raw"),
            SEED_DEMO_DATA="0",
            SWALLOWCARE_SKIP_STARTUP_MIGRATION="0",
            WORKSTATION_API_KEY=api_key,
            JWT_SECRET_KEY=secrets.token_urlsafe(48),
        )
        # Import the server only after selecting a new private local database.
        from app.database import Base, SessionLocal, engine
        from app.main import app
        from app.models import (
            Device,
            Organization,
            Patient,
            RawDataFile,
            SwallowSession,
            User,
            WaveformClip,
        )
        from app.security import hash_password

        if str(engine.url) != os.environ["DATABASE_URL"]:
            raise RuntimeError("simulation requires a fresh, isolated process")
        Base.metadata.create_all(engine)
        with SessionLocal() as db:
            org = Organization(org_code="SIM", org_name="Simulation")
            db.add(org)
            db.flush()
            db.add(
                Device(
                    organization_id=org.id,
                    device_sn="SIM-01",
                    lifecycle_status="registered",
                    last_workstation_id="SIM-PC",
                )
            )
            db.add(
                User(
                    role="researcher",
                    organization_id=org.id,
                    openid="simulation",
                    username="simulation",
                    password_hash=hash_password(password),
                    display_name="Simulation",
                )
            )
            db.commit()
        with local_https(app, root) as (api, ctx):
            report = roundtrip(task, args.output, api, ctx, password, api_key)
        with SessionLocal() as db:
            report["clinical_or_raw_rows"] = sum(
                db.query(table).count() for table in (RawDataFile, Patient, SwallowSession, WaveformClip)
            )
        if report["clinical_or_raw_rows"] or any((root / "raw").glob("*")):
            raise RuntimeError("unexpected clinical rows or raw artifacts")
        engine.dispose()
    result = json.dumps(report, ensure_ascii=False, indent=2)
    (args.output / "verification.json").write_text(result + "\n", encoding="utf-8")
    print(result)


if __name__ == "__main__":
    main()
