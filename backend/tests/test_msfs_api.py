"""Local integration with real auth and isolated SQL, without a patient or raw archive."""

from __future__ import annotations

import uuid
from copy import deepcopy
from itertools import groupby

import pytest
from app.config import WORKSTATION_API_KEY
from app.database import Base, get_db
from app.main import app
from app.models import (
    AuditLog,
    Device,
    MsfsAnnotationSet,
    MsfsCapture,
    MsfsWindow,
    Organization,
    Patient,
    RawDataFile,
    SwallowSession,
    User,
    WaveformClip,
)
from app.msfs.catalog import BATCH_SIZE, FULL, SPECTRUM
from app.msfs.contract import MAX_BODY
from app.phase2_migration import upgrade
from app.security import create_access_token
from fastapi.testclient import TestClient
from scripts.msfs_fixture import make_task
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import Session

WS = "/api/v1/workstation/msfs/records"
HEADERS = {"X-Workstation-Key": WORKSTATION_API_KEY, "X-Device-SN": "SIM-01", "X-Workstation-ID": "SIM-PC"}


@pytest.fixture
def engine(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path}/isolated.db", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        for i in (1, 2):
            org = Organization(id=i, org_code=f"SIM-{i}", org_name=f"Test {i}")
            db.add(org)
            db.flush()
            db.add(
                Device(
                    id=i,
                    device_sn=f"SIM-0{i}",
                    organization_id=i,
                    lifecycle_status="registered",
                    last_workstation_id="SIM-PC",
                )
            )
        for i, role in enumerate(
            ("admin", "researcher", "patient", "family", "doctor", "researcher", "admin"), 1
        ):
            org = 2 if i == 6 else (None if i == 7 else 1)
            db.add(User(id=i, role=role, organization_id=org, openid=f"SIM-{i}", display_name="Sim"))
        db.commit()
    yield engine
    engine.dispose()


@pytest.fixture
def client(engine, monkeypatch):
    def local_db():
        with Session(engine, autoflush=False) as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, local_db)
    # No application lifespan here. The fixture creates the only database used by these requests.
    c = TestClient(app)
    yield c
    c.close()


def auth(uid=2):
    role = ("admin", "researcher", "patient", "family", "doctor", "researcher", "admin")[uid - 1]
    jwt = create_access_token(uid, role, f"SIM-{uid}")
    return {"Authorization": f"Bearer {jwt}"}


def split(task):
    header = {k: v for k, v in task.items() if k != "windows"}
    parts = []
    for _, it in groupby(task["windows"], lambda r: (r["channel"], r["window_kind"])):
        rows = list(it)
        parts.extend({"rows": rows[start : start + BATCH_SIZE]} for start in range(0, len(rows), BATCH_SIZE))
    return header, parts


def upload(client, task, headers=HEADERS):
    m, parts = split(task)
    url = f"{WS}/{m['capture_uid']}"
    response = client.post(WS, headers=headers, json=m)
    assert response.status_code == 200, response.text
    for part in parts:
        reply = client.put(url + "/windows", headers=headers, json=part)
        assert reply.status_code == 200, reply.text
    reply = client.post(url + "/complete", headers=headers)
    assert reply.status_code == 200, reply.text
    return url


def test_contract_defaults_and_legacy_misroutes(client):
    from app.schemas import StreamRegisterRequest

    index = client.get("/api/v1/workstation/contract").json()
    assert not index["msfs"]["raw_upload"] and not index["msfs"]["patient_required"]
    contract = client.get("/api/v1/workstation/msfs/contract").json()
    assert contract["nominal_hz"] == {"EMG1": 1000, "EMG2": 1000, "PVDF": 128, "Audio": 16000}
    assert contract["default_schema"] == FULL and len(contract["compact_columns"]) == 55
    defaults = StreamRegisterRequest(device_sn="SIM-01", hw_ts_start_raw_u32=5)
    assert (defaults.semg_fs_hz, defaults.pvdf_fs_hz, defaults.audio_fs_hz) == (1000, 128, 16000)
    for path, payload in [
        (
            "/api/v1/workstation/results/ingest",
            {"device_sn": "SIM-01", "idempotency_key": "DEMO", "subject_id": "S01", "window_features": []},
        ),
        ("/api/v1/streams/register", {"device_sn": "SIM-01", "hw_ts_start_raw_u32": 0, "record_id": "R1"}),
        ("/api/v1/streams/test/markers", {"markers": [{"raw_hw_ts_u32": 12, "condition": "DRY"}]}),
    ]:
        res = client.post(path, headers=HEADERS, json=payload)
        assert res.status_code == 422 and WS in res.text, res.text


def test_gateway_scope_and_closed_json(client, engine):
    header, parts = split(make_task())
    assert client.post(WS, headers=auth(), json=header).status_code == 401
    for key, value, code in [
        ("X-Device-SN", "other", 403),
        ("X-Workstation-ID", "other", 403),
        ("X-Workstation-Key", "wrong", 401),
        ("X-Content-SHA256", "0" * 64, 422),
    ]:
        assert client.post(WS, headers={**HEADERS, key: value}, json=header).status_code == code
    for extra in [
        {"patient_id": 1},
        {"raw_bytes": "secret-sample"},
        {"content_base64": "secret-sample"},
        {"preview_channels": {"emg": [1, 2]}},
        {"organization_id": 2},
    ]:
        reply = client.post(WS, headers=HEADERS, json={**header, **extra})
        assert reply.status_code == 422 and "secret-sample" not in reply.text
    headers = {**HEADERS, "Content-Type": "application/json"}
    assert client.post(WS, headers=headers, content=b'{"a":1,"a":2}').status_code == 422
    assert client.post(WS, headers=headers, content=b" " * (MAX_BODY + 1)).status_code == 413
    assert client.post(WS, headers=HEADERS, content=b"{}").status_code == 415
    with Session(engine) as db:
        assert not db.query(MsfsCapture).count()
    assert client.post(WS, headers=HEADERS, json=header).status_code == 200
    cross = {**HEADERS, "X-Device-SN": "SIM-02"}
    url = f"{WS}/{header['capture_uid']}"
    assert client.put(url + "/windows", headers=cross, json=parts[0]).status_code == 404
    assert client.post(url + "/complete", headers=cross).status_code == 404
    with Session(engine) as db:
        db.get(Device, 1).lifecycle_status = "retired"
        db.commit()
    assert client.put(url + "/windows", headers=HEADERS, json=parts[0]).status_code == 403


def test_idempotent_atomic_batches_and_completion(client, engine):
    task = make_task(duration_ms=3000)
    header, parts = split(task)
    url = f"{WS}/{header['capture_uid']}"
    post = lambda data: client.post(WS, headers=HEADERS, json=data)
    put = lambda part: client.put(url + "/windows", headers=HEADERS, json=part)
    assert post(header).json()["state"] == "receiving"
    assert post(header).json()["deduplicated"]
    assert post({**header, "subject_id": "S01"}).status_code == 409
    assert client.post(url + "/complete", headers=HEADERS).status_code == 409
    assert client.put(url + "/annotations/2", headers=HEADERS, json={}).status_code == 409
    bad = deepcopy(parts[0])
    bad["rows"][-1]["features"]["EMG1_RMS"] = -1
    assert put(bad).status_code == 422
    with Session(engine) as db:
        assert not db.query(MsfsWindow).count()
    assert put(parts[0]).json()["windows"] == BATCH_SIZE
    assert put(parts[0]).json()["deduplicated"]
    bad["rows"][-1]["features"]["EMG1_RMS"] = 5
    assert put(bad).status_code == 409
    for part in reversed(parts[1:]):
        assert put(part).status_code == 200
    assert client.post(url + "/complete", headers=HEADERS).json()["state"] == "complete"
    assert client.post(url + "/complete", headers=HEADERS).json()["deduplicated"]
    assert put(parts[0]).json()["deduplicated"]
    assert put(bad).status_code == 409
    # Different captures can legitimately have the same second-based file name.
    assert post({**header, "capture_uid": str(uuid.uuid4())}).status_code == 200
    with Session(engine) as db:
        assert db.query(MsfsWindow).count() == len(task["windows"])
        assert db.query(MsfsCapture).count() == 2
        assert db.query(AuditLog).filter_by(action="msfs_complete").count() == 1
        assert not any(db.query(t).count() for t in (RawDataFile, SwallowSession, Patient, WaveformClip))


def test_versioned_reviews(client, engine):
    task = make_task()
    original = task.pop("annotations")
    url = upload(client, task)
    original["events"][0]["annotation_rev"] = 2
    edit = lambda rev, body: client.put(url + f"/annotations/{rev}", headers=HEADERS, json=body)
    assert edit(3, {}).status_code == 409
    assert edit(2, {"events": [{**original["events"][0], "trial_id": "unknown"}]}).status_code == 422
    assert edit(2, original).status_code == 200
    assert edit(2, original).json()["deduplicated"]
    assert edit(2, {}).status_code == 409
    assert edit(3, {}).status_code == 200
    assert edit(1, {}).status_code == 422
    assert upload(client, task) == url
    with Session(engine) as db:
        assert db.query(MsfsAnnotationSet).count() == 3
        assert db.query(MsfsWindow).count() == 334


def test_no_phase_for_production_or_device(client, monkeypatch):
    m, _ = split(make_task(SPECTRUM))
    m["annotations"] = {}
    assert client.post(WS, headers=HEADERS, json={**m, "source_kind": "device"}).status_code == 403
    monkeypatch.setattr("app.routers.msfs.APP_ENV", "production")
    assert client.post(WS, headers=HEADERS, json=m).status_code == 403


def test_sql_upgrade_twice_preserves_existing_data(engine):
    with engine.begin() as conn:
        for name in ("msfs_annotation_sets", "msfs_windows", "msfs_captures"):
            conn.exec_driver_sql("DROP TABLE " + name)
    upgrade(engine)
    upgrade(engine)
    assert set(Base.metadata.tables) == set(inspect(engine).get_table_names())
    with Session(engine) as db:
        assert db.get(Device, 1).device_sn == "SIM-01" and db.query(User).count() == 7
        assert not db.query(MsfsCapture).count()
