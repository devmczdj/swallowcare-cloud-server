"""Local integration with real auth and isolated SQL, without a patient or raw archive."""

from __future__ import annotations

import uuid
from copy import deepcopy
from itertools import groupby

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import Session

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
from scripts.msfs_fixture import make_task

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
    assert post({**header, "config_id": "OTHER"}).status_code == 409
    assert client.post(url + "/complete", headers=HEADERS, json={"raw": "unexpected"}).status_code == 422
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
    real_header = {**m, "source_kind": "device", "hardware_rev": "BOARD", "algorithm_version": "v1"}
    assert client.post(WS, headers=HEADERS, json=real_header).status_code == 403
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


RESEARCH = "/api/v1/hospital/research/msfs"


def export(client, task, *, uid=2, source="simulated", **params):
    ids = [t["capture_uid"] for t in task] if isinstance(task, list) else task["capture_uid"]
    return client.get(
        RESEARCH + "/export", headers=auth(uid), params={"source_kind": source, "capture_uid": ids, **params}
    )


@pytest.mark.parametrize("schema", ["msfs-v1.0-compact", FULL, SPECTRUM])
def test_export_roundtrip(client, engine, schema):
    import hashlib
    import io
    import json

    import pyarrow.parquet as pq

    task = make_task(schema)
    upload(client, task)
    j = export(client, task, fmt="jsonl")
    assert j.status_code == 200, j.text[:200]
    p = export(client, task)
    assert p.status_code == 200, p.content[:200]
    for result in [p, j]:
        assert result.headers["X-Content-SHA256"] == hashlib.sha256(result.content).hexdigest()
        assert result.headers["X-MSFS-Rows"] == "334"
        assert result.headers["Cache-Control"] == "private, no-store"
    rows = [json.loads(line) for line in j.content.splitlines()]
    table = pq.read_table(io.BytesIO(p.content))
    assert table.num_rows == len(rows) == 334
    assert len(json.loads(table.schema.metadata[b"msfs"])["groups"]) == 7
    for source, jrow, prow in zip(task["windows"], rows, table.to_pylist()):
        assert not {
            "condition",
            "markers",
            "trial_id",
            "record_id",
            "workstation_id",
            "device_id",
            "started_at",
            "annotator_id",
        } & set(jrow)
        assert jrow["is_simulated"] and jrow["source_kind"] == "simulated"
        assert jrow["features"] == source["features"]
        assert (jrow["label"] is None) == (jrow["loss_mask"] == 0)
        assert all(v is None for k, v in prow["features"].items() if k not in source["features"])
        prow["features"] = {k: prow["features"][k] for k in source["features"]}
        assert prow == jrow
    assert sum(r["loss_mask"] for r in rows) == 202
    assert sum(r["label_state"] == "excluded" for r in rows) == 16
    assert len(export(client, task, fmt="jsonl", labeled_only=True).content.splitlines()) == 202
    assert next(r for r in rows if r["channel"] == "PVDF")["features"]["PVDF_Voltage"] == 0
    assert next(r for r in rows if r["channel"] == "Audio")["features"]["Audio_SpectralFlux"] is None
    events = export(client, task, level="L3")
    assert events.status_code == 200
    event = pq.read_table(io.BytesIO(events.content)).to_pylist()[0]
    assert event["event_id"] == "E01" and event["loss_mask"] == 1
    assert event["features"] == task["annotations"]["events"][0]["features"]
    assert export(client, task, level="L3", fmt="jsonl").json() == event
    with Session(engine) as db:
        assert db.query(AuditLog).filter_by(action="msfs_export").count() == 5


def test_sources_roles_and_review_history(client, engine):
    import io
    import json

    import pyarrow.parquet as pq

    t = make_task()
    annotations = t.pop("annotations")
    m, _ = split(t)
    url = f"{WS}/{m['capture_uid']}"
    assert client.post(WS, headers=HEADERS, json=m).status_code == 200
    assert export(client, t).status_code == 409
    query = lambda **params: client.get(RESEARCH + "/records", headers=auth(), params=params).json()[
        "records"
    ]
    assert not query(source_kind="simulated")
    assert upload(client, t) == url
    assert not query() and not query(source_kind="simulated", subject_id="S02")
    assert query(source_kind="simulated", subject_id="S98")[0]["window_count"] == 334
    info = client.get(
        RESEARCH + "/records/" + t["capture_uid"], headers=auth(), params={"source_kind": "simulated"}
    )
    assert info.json()["channels"][2]["sample_rate_hz"] == 128
    assert "markers" not in info.json()
    assert export(client, t, source="device").status_code == 404
    assert export(client, t, source="external").status_code == 404
    assert client.get(RESEARCH + "/records", headers=HEADERS).status_code == 401
    for uid in (3, 4, 5, 7):
        assert export(client, t, uid=uid).status_code == 403
    assert export(client, t, uid=6).status_code == 404
    assert export(client, t, uid=1, fmt="jsonl").status_code == 200
    assert export(client, t, fmt="csv").status_code == 422
    assert export(client, t, revision=2).status_code == 404
    assert all(
        json.loads(line)["label_state"] == "unlabeled"
        for line in export(client, t, fmt="jsonl").content.splitlines()
    )
    for level in ("L2", "L3"):
        empty = export(client, t, level=level, labeled_only=True)
        assert empty.status_code == 200
        assert pq.read_table(io.BytesIO(empty.content)).num_rows == 0
    annotations["events"][0]["annotation_rev"] = 2
    assert client.put(url + "/annotations/2", headers=HEADERS, json=annotations).status_code == 200
    assert export(client, t, revision=1, fmt="jsonl", labeled_only=True).content == b""
    newest = export(client, t, fmt="jsonl", labeled_only=True)
    assert newest.headers["X-MSFS-Rows"] == "202"
    assert query(source_kind="simulated")[0]["annotation_rev"] == 2
    assert all(json.loads(line)["annotation_rev"] == 2 for line in newest.content.splitlines())
    assert export(client, t, fmt="jsonl", revision=2, labeled_only=True).content == newest.content
    with Session(engine) as db:
        db.get(Organization, 1).status = "disabled"
        db.commit()
    assert export(client, t).status_code == 403


def test_cohort_integrity(client):
    base = make_task()
    other = make_task(subject="S02")
    upload(client, base)
    upload(client, other)
    assert export(client, [base, other], fmt="jsonl").headers["X-MSFS-Rows"] == "668"
    assert export(client, [base, base]).status_code == 422
    for incompatible in (
        make_task(legacy=True),
        make_task("msfs-v1.0-compact"),
        {**make_task(), "algorithm_version": "other"},
    ):
        upload(client, incompatible)
        assert export(client, [base, incompatible]).status_code == 409
    ext = make_task()
    ext.update(source_kind="external", profile_id="EXTERNAL", algorithm_version="external", hardware_rev="A")
    for channel in ext["channels"][:2]:
        channel["calibration_id"] = "REF"
    upload(client, ext)
    assert export(client, [base, ext]).status_code == 404
    assert export(client, ext, source="external", fmt="jsonl").status_code == 200


def test_recheck_persisted_data_before_sending_any_bytes(client, engine):
    task = make_task()
    upload(client, task)
    with Session(engine) as db:
        last = db.query(MsfsWindow).filter_by(channel="Audio", win_idx=97).one()
        last.features = {**last.features, "Audio_Peak": 9.0}
        db.commit()
    reply = export(client, task, fmt="jsonl")
    assert reply.status_code == 409 and b"features failed integrity" in reply.content
    assert b"subject_id" not in reply.content
    with Session(engine) as db:
        assert db.query(AuditLog).filter_by(action="msfs_export").count() == 0


def test_unsynced_and_invalid_sample_masks(client):
    import json

    t = make_task()
    t["channels"][0]["sync_status"] = "uncertain"
    row = t["windows"][0]
    row.update(n_valid=0, first_sample_ns=None)
    row["features"] = {k: None for k in row["features"]}
    row["invalid_features"] = [{"feature_key": k, "invalid_reason": "gap"} for k in row["features"]]
    upload(client, t)
    rows = [json.loads(r) for r in export(client, t, fmt="jsonl").content.splitlines()]
    assert all(r["loss_mask"] == 0 for r in rows if r["channel"] == "EMG1")
    assert rows[0]["label_state"] == "excluded"
    invalid = make_task()
    invalid["quality"] = {"record_grade": "I"}
    upload(client, invalid)
    assert export(client, invalid, labeled_only=True, fmt="jsonl").content == b""
    assert export(client, invalid, labeled_only=True, fmt="jsonl", level="L3").content == b""


def test_sdk_lost_ack_resumes_by_digest(client, engine):
    import httpx

    from sdk.msfs_uploader import push_task

    t = make_task()
    puts = []

    def gateway(request):
        response = client.request(
            request.method, request.url.path, headers=request.headers, content=request.content
        )
        if request.method == "PUT":
            puts.append(request.url.path)
            if len(puts) == 2:
                # The transaction committed, but the workstation never saw the second ACK.
                raise httpx.ReadTimeout("test interruption")
        return httpx.Response(response.status_code, content=response.content)

    params = dict(
        api="https://localhost",
        device_sn="SIM-01",
        workstation_id="SIM-PC",
        api_key=WORKSTATION_API_KEY,
        transport=httpx.MockTransport(gateway),
    )
    with pytest.raises(httpx.ReadTimeout):
        push_task(t, **params)
    with Session(engine) as db:
        assert db.query(MsfsWindow).count() == 86
    assert export(client, t).status_code == 409
    result = push_task(t, **params)
    assert (result["batches_sent"], result["batches_skipped"]) == (5, 2)
    assert push_task(t, **params)["batches_skipped"] == 7
    assert len(puts) == 7
    t["windows"][0]["features"]["EMG1_RMS"] = 45
    with pytest.raises(ValueError, match="different feature values"):
        push_task(t, **params)
    assert len(puts) == 7
    assert export(client, t, fmt="jsonl").headers["X-MSFS-Rows"] == "334"


def test_sdk_preflight_blocks_raw_and_insecure_uploads():
    import httpx

    from sdk.msfs_uploader import push_task

    def no_network(request):
        pytest.fail("invalid task left the workstation")

    def attempt(t, url="https://localhost"):
        with pytest.raises(ValueError):
            push_task(
                t,
                api=url,
                device_sn="SIM-01",
                workstation_id="SIM-PC",
                api_key="test",
                transport=httpx.MockTransport(no_network),
            )

    t = make_task()
    attempt(t, "http://example.org")
    attempt(t, "https://user@example.org")
    attempt({**t, "raw_file": "local"})
    attempt(make_task(SPECTRUM), "https://example.org")
    attempt({**t, "windows": t["windows"][:-1]})
    t["windows"][-1]["features"]["Audio_PCM"] = [1, 2]
    attempt(t)


def test_mysql_numeric_json_preserves_float_digits():
    from sqlalchemy.dialects import mysql

    dialect = mysql.dialect()
    examples = {"float32": 13.600000381469727, "float64": 0.11999999731779099, "values": [0, None]}
    for field in (MsfsCapture.manifest, MsfsAnnotationSet.annotations, MsfsWindow.features):
        impl = field.type.dialect_impl(dialect)
        assert impl.compile(dialect=dialect) == "LONGTEXT"
        stored = impl.bind_processor(dialect)(examples)
        assert impl.result_processor(dialect, None)(stored) == examples


def test_training_reader_keeps_labels_and_ids_out_of_inputs(client, tmp_path):
    from scripts.read_msfs_training import examples

    task = make_task()
    upload(client, task)
    output = tmp_path / "export.parquet"
    output.write_bytes(export(client, task).content)
    with pytest.raises(ValueError, match="simulations are disabled"):
        list(examples(output, "Audio", "audio_short"))
    rows = list(examples(output, "Audio", "audio_short", allow_simulated=True))
    assert len(rows) == 66
    for subject, x, y, info in rows:
        assert subject == "S98" and y is not None
        assert all(k.startswith("Audio_") for k in x)
        assert len(x["Audio_MFCC"]) == 13 and "Audio_STFT" not in x
        assert info["capture_uid"] == task["capture_uid"]
    assert rows[0][1]["Audio_SpectralFlux"] is None
    assert rows[0][3]["invalid_features"][0]["invalid_reason"] == "no_context"
    with pytest.raises(ValueError, match="unknown channel"):
        list(examples(output, "Audio", "emg_freq"))


def test_simultaneous_retries_record_only_one_completion(client, engine):
    from concurrent.futures import ThreadPoolExecutor

    def twice(request):
        with ThreadPoolExecutor(max_workers=2) as workers:
            responses = list(workers.map(lambda _: request(), range(2)))
        assert all(r.status_code == 200 for r in responses)
        assert sorted(r.json()["deduplicated"] for r in responses) == [False, True]

    header, parts = split(make_task())
    path = f"{WS}/{header['capture_uid']}"
    twice(lambda: client.post(WS, headers=HEADERS, json=header))
    twice(lambda: client.put(path + "/windows", headers=HEADERS, json=parts[0]))
    for part in parts[1:]:
        assert client.put(path + "/windows", headers=HEADERS, json=part).is_success
    twice(lambda: client.post(path + "/complete", headers=HEADERS))
    twice(lambda: client.put(path + "/annotations/2", headers=HEADERS, json={}))
    with Session(engine) as db:
        assert db.query(MsfsWindow).count() == 334
        assert db.query(MsfsAnnotationSet).count() == 2
        for action in ("msfs_register", "msfs_complete", "msfs_annotations"):
            assert db.query(AuditLog).filter_by(action=action).count() == 1
