"""End-to-end integration tests for SwallowCare FastAPI Security Middleware.
Verifies:
1. All 4 Cross-Terminal Real-Time Cloud Sync Loops (Prescription Push, Voice Push + Receipt, Choking Alert Lock, Comfort/EAT-10 Sync)
2. Hardware Safety Redlines (>65 kPa PDT Over-Pressure Fuse, >=50 kΩ Electrode Detach Block)
3. Elderly Zero-Anxiety Cognitive Isolation Redline (0 English clinical acronyms / 0 waveform leaks)
4. Hospital PII Masking & Zero-PII Research Export Redline
5. JWT + RBAC Strict Isolation (Patient/Family forbidden from Hospital/Admin endpoints)
6. Zero Forbidden Bluetooth Pairing Strings across API payloads
"""

from __future__ import annotations

import json
import os
import tempfile

# Use an isolated temporary SQLite DB for every test run
_tmp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
_tmp_db.close()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_db.name}"
os.environ["CORS_ALLOWED_ORIGINS"] = "http://localhost:8000"
os.environ["SEED_DEMO_DATA"] = "1"

import pytest
from fastapi.testclient import TestClient

from app import config
from app.config import WORKSTATION_API_KEY
from app.main import app

WORKSTATION_HEADERS = {"X-Workstation-Key": WORKSTATION_API_KEY}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _login(client: TestClient, demo_role: str) -> dict:
    resp = client.post("/api/v1/auth/wx-login", json={"demo_role": demo_role, "accept_consent": True})
    assert resp.status_code == 200, resp.text
    return resp.json()


def _headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_health_and_zero_bluetooth_baseline(client: TestClient):
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["architecture_version"] == "V1.0"
    assert data["cloud_signal_analysis_deployed"] is False
    assert data["workstation_is_primary_gateway"] is True
    assert "PC Workstation" in data["architecture"]


def test_cors_preflight_only_allows_configured_origin(client: TestClient):
    headers = {"Access-Control-Request-Method": "GET"}
    allowed = client.options("/health", headers={**headers, "Origin": "http://localhost:8000"})
    assert allowed.status_code == 200
    assert allowed.headers["access-control-allow-origin"] == "http://localhost:8000"

    denied = client.options("/health", headers={**headers, "Origin": "https://untrusted.example"})
    assert denied.status_code == 400
    assert "access-control-allow-origin" not in denied.headers


def test_workstation_key_required_on_streams_and_telemetry(client: TestClient):
    routes = [
        ("POST", "/api/v1/streams/register"),
        ("POST", "/api/v1/streams/example/markers"),
        ("POST", "/api/v1/streams/example/sync-status"),
        ("POST", "/api/v1/streams/example/analyze"),
        ("GET", "/api/v1/streams/example"),
        ("POST", "/api/v1/devices/telemetry/ingest"),
    ]
    for method, path in routes:
        assert client.request(method, path, json={}).status_code == 401
        assert client.request(
            method, path, json={}, headers={"X-Workstation-Key": "incorrect"}
        ).status_code == 401


def test_rbac_strict_isolation(client: TestClient):
    """未授权请求被拒；患者/家属令牌无法越权访问医护工作台或 Web 管理后台。"""
    assert client.get("/api/v1/hospital/triage").status_code == 401

    patient_auth = _login(client, "patient")
    family_auth = _login(client, "family")
    doctor_auth = _login(client, "doctor")
    admin_auth = _login(client, "admin")

    assert client.get("/api/v1/hospital/triage", headers=_headers(patient_auth["access_token"])).status_code == 403
    assert client.get("/api/v1/hospital/triage", headers=_headers(family_auth["access_token"])).status_code == 403
    assert client.get("/api/v1/admin/overview", headers=_headers(doctor_auth["access_token"])).status_code == 403
    assert client.get("/api/v1/hospital/triage", headers=_headers(doctor_auth["access_token"])).status_code == 200
    assert client.get("/api/v1/admin/overview", headers=_headers(admin_auth["access_token"])).status_code == 200


def test_loop1_prescription_push_and_elderly_cognitive_isolation(client: TestClient):
    """闭环 1：医师 31 签发 IDDSI 3 + CTAR 处方 -> 长辈 04 纯中文转译（零英文缩写）+ 家属 27 换算联动。"""
    doc = _login(client, "doctor")
    pat = _login(client, "patient")
    fam = _login(client, "family")
    pid = pat["user"]["default_patient_id"]

    # Doctor issues upgraded IDDSI 3 prescription
    issue_resp = client.post(
        "/api/v1/hospital/prescriptions",
        headers=_headers(doc["access_token"]),
        json={
            "patient_id": pid,
            "iddsi_liquid_level": 3,
            "iddsi_food_level": 4,
            "bolus_limit_ml": 5,
            "ctar_sets_per_day": 4,
            "ctar_reps_per_set": 6,
            "ctar_hold_sec": 6,
            "voice_pack": "cantonese",
            "followup_date": "2026-12-01 09:00",
            "doctor_note": "升级至中稠防呛",
        },
    )
    assert issue_resp.status_code == 200
    rx_data = issue_resp.json()
    assert rx_data["issued"] is True
    assert rx_data["version_id"] >= 3

    # Elderly 04 receives plain Chinese translation with ZERO English medical acronyms!
    diet_resp = client.get(f"/api/v1/patient/{pid}/diet-guide", headers=_headers(pat["access_token"]))
    assert diet_resp.status_code == 200
    diet_json = json.dumps(diet_resp.json(), ensure_ascii=False)
    assert "芝麻糊流质状" in diet_json
    assert "一平勺增稠粉" in diet_json
    for forbidden in ("IDDSI", "sEMG", "FOIS", "VFSS", "kPa", "波形", "示波"):
        assert forbidden not in diet_json, f"Elderly screen leaked forbidden term: {forbidden}"

    # Family 27 calculator automatically locks to IDDSI 3 (200mL -> 1 scoop; 100mL -> 0.5 scoop)
    calc_resp = client.get(
        f"/api/v1/family/{pid}/thickener-calculator?volume_ml=100&drink_type=温水",
        headers=_headers(fam["access_token"]),
    )
    assert calc_resp.status_code == 200
    assert calc_resp.json()["calculator"]["recommended_scoops"] == 0.5


def test_loop2_family_voice_push_and_played_receipt(client: TestClient):
    """闭环 2：家属 15 推粤语叮嘱 -> 长辈 03 首页收到并点击收听 -> 回执同步回 15。"""
    fam = _login(client, "family")
    pat = _login(client, "patient")
    pid = pat["user"]["default_patient_id"]

    push = client.post(
        "/api/v1/family/voice-push",
        headers=_headers(fam["access_token"]),
        json={"patient_id": pid, "content_text": "老豆，今晚饮南瓜糊要慢慢食啊！", "audio_duration_sec": 7},
    )
    assert push.status_code == 200
    msg_id = push.json()["message_id"]

    home = client.get(f"/api/v1/patient/{pid}/home", headers=_headers(pat["access_token"])).json()
    assert home["family_voice_card"]["message_id"] == msg_id
    assert home["family_voice_card"]["is_played"] is False

    played = client.post(f"/api/v1/patient/{pid}/voice/{msg_id}/played", headers=_headers(pat["access_token"]))
    assert played.status_code == 200
    assert played.json()["played"] is True

    spoon_view = client.get(f"/api/v1/family/{pid}/voice-and-spoon", headers=_headers(fam["access_token"])).json()
    matched = [m for m in spoon_view["voice_messages"] if m["id"] == msg_id][0]
    assert "本人端已播放" in matched["receipt_label"] and "爸爸" not in matched["receipt_label"]


def test_loop3_4g_ingest_choking_alert_lock_and_mdt_waveform_review(client: TestClient, monkeypatch):
    """闭环 3：4G 直传湿音高危 -> 自动建告警与 5s 示波 -> 多家属防重拨抢单锁 -> 医护双签复核。"""
    fam1 = _login(client, "family")
    fam2 = _login(client, "collab_family")
    slp = _login(client, "slp")
    pid = fam1["user"]["default_patient_id"]

    monkeypatch.setattr(config, "CLOUD_SIGNAL_ANALYSIS_ENABLED", True)
    monkeypatch.setattr(config, "V2_TELEMETRY_ENABLED", True)
    # 4G Cat.1 direct telemetry ingest (no Bluetooth)
    ingest = client.post(
        "/api/v1/devices/telemetry/ingest",
        headers=WORKSTATION_HEADERS,
        json={
            "device_sn": "NS-0108",
            "battery_pct": 82,
            "signal_rssi": -70,
            "z_ref_kohm": 10.2,
            "z_emg1_kohm": 11.1,
            "z_emg2_kohm": 12.0,
            "z_mic_kohm": 8.9,
            "z_pdt_kohm": 10.5,
            "pdt_pressure_kpa": 27.5,
            "meal_slot": "dinner",
            "latency_ms": 610.0,
            "total_duration_s": 2.65,
            "symmetry_pct": 55.0,
            "wet_voice_hfr": 0.78,
            "cough_detected": False,
        },
    )
    assert ingest.status_code == 200
    ingest_data = ingest.json()
    assert ingest_data["ingested"] is True
    assert len(ingest_data["triggered_alerts"]) >= 1
    session_id = ingest_data["session_id"]

    # Family 1 claims alert -> Family 2 sees anti-duplicate lock!
    alerts = client.get(f"/api/v1/family/{pid}/alerts", headers=_headers(fam1["access_token"])).json()["alerts"]
    latest_alert_id = alerts[0]["alert_id"]

    claim1 = client.post(
        f"/api/v1/family/alerts/{latest_alert_id}/action",
        headers=_headers(fam1["access_token"]),
        json={"action": "claim"},
    )
    assert claim1.status_code == 200
    assert claim1.json()["locked_by_other"] is False

    claim2 = client.post(
        f"/api/v1/family/alerts/{latest_alert_id}/action",
        headers=_headers(fam2["access_token"]),
        json={"action": "claim"},
    )
    assert claim2.status_code == 200
    assert claim2.json()["locked_by_other"] is True

    # Family 1 confirms safety -> synced back to session 25 timeline
    res = client.post(
        f"/api/v1/family/alerts/{latest_alert_id}/action",
        headers=_headers(fam1["access_token"]),
        json={"action": "resolve", "resolution_note": "已视频确认爸爸喝浓汤平稳"},
    )
    assert res.status_code == 200
    assert res.json()["resolved"] is True

    # Clinician reviews 5s four-channel waveform clip
    wf = client.get(f"/api/v1/hospital/sessions/{session_id}/waveforms", headers=_headers(slp["access_token"]))
    assert wf.status_code == 200
    wf_data = wf.json()
    assert len(wf_data["clips"]) >= 1
    assert len(wf_data["clips"][0]["channels"]["emg1_uv"]) == 250  # 5s @ 50Hz Canvas 2D payload
    clip = wf_data["clips"][0]
    assert clip["is_simulated"] is True
    assert clip["data_origin"] == "simulated"
    assert "模拟数据" in clip["watermark_label"]
    clip_id = clip["clip_id"]

    rev = client.post(
        f"/api/v1/hospital/waveforms/{clip_id}/review",
        headers=_headers(slp["access_token"]),
        json={"decision": "confirmed_high_risk", "reviewer_note": "确认隐性误吸高危切片"},
    )
    assert rev.status_code == 200
    assert rev.json()["review_status"] == "confirmed_high_risk"
    assert rev.json()["updated_ticket_status"] is None
    from app.database import SessionLocal
    from app.models import Alert
    with SessionLocal() as db:
        closed = db.get(Alert, latest_alert_id)
        assert closed.clip_id == clip_id
        assert closed.workflow_stage == "CLOSED"
        assert closed.resolution_note == "已视频确认爸爸喝浓汤平稳"



def test_loop4_comfort_over_tight_and_eat10_hidden_score(client: TestClient):
    """闭环 4：长辈提交偏紧舒适度触发调松提示；提交 EAT-10 隐藏焦虑分值并同步至医护 29。"""
    pat = _login(client, "patient")
    doc = _login(client, "doctor")
    pid = pat["user"]["default_patient_id"]

    c_resp = client.post(
        f"/api/v1/patient/{pid}/comfort-7pt",
        headers=_headers(pat["access_token"]),
        json={
            "patient_id": pid,
            "region_scores": {"前颈正中": 2, "耳后参考": 6, "下颌左": 5, "下颌右": 5, "颈侧左": 5, "颈侧右": 5, "后颈磁吸": 4},
            "overall_feeling": "有点勒紧",
        },
    )
    assert c_resp.status_code == 200
    assert c_resp.json()["family_adjust_notified"] is True

    eat_resp = client.post(
        f"/api/v1/patient/{pid}/eat10",
        headers=_headers(pat["access_token"]),
        json={"patient_id": pid, "item_scores": [2, 1, 2, 1, 1, 0, 1, 1, 0, 1]},  # sum = 10 (>=3)
    )
    assert eat_resp.status_code == 200
    eat_body = json.dumps(eat_resp.json(), ensure_ascii=False)
    assert "10" not in eat_body  # Elderly side must NOT expose raw anxiety score!
    assert "EAT-10" not in eat_body
    assert "女儿和李主任" not in eat_body
    assert "家人和医护团队" in eat_resp.json()["calm_receipt"]

    profile = client.get(f"/api/v1/hospital/patients/{pid}/profile", headers=_headers(doc["access_token"])).json()
    assert any(item["score"] == 10.0 for item in profile["five_scales"]["EAT_10"])


def test_family_legacy_time_contract_and_iso_fields(client: TestClient):
    """小程序兼容：旧展示字段保持原格式，同时提供带 Z 的机器可读字段。"""
    fam = _login(client, "family")
    pat = _login(client, "patient")
    pid = pat["user"]["default_patient_id"]
    fam_headers = _headers(fam["access_token"])
    pat_headers = _headers(pat["access_token"])

    push = client.post("/api/v1/family/voice-push", headers=fam_headers, json={
        "patient_id": pid, "content_text": "兼容字段验证：慢慢食", "audio_duration_sec": 3,
    })
    assert push.status_code == 200, push.text
    message_id = push.json()["message_id"]
    assert client.post(
        f"/api/v1/patient/{pid}/voice/{message_id}/played", headers=pat_headers
    ).status_code == 200

    voice = client.get(f"/api/v1/family/{pid}/voice-and-spoon", headers=fam_headers).json()
    message = next(item for item in voice["voice_messages"] if item["id"] == message_id)
    assert len(message["created_at"]) == 5 and message["created_at"][2] == ":"
    assert message["created_at_iso"].endswith("Z")
    assert len(message["played_at"]) == 5 and message["played_at"][2] == ":"
    assert message["played_at_iso"].endswith("Z")

    sent = client.post("/api/v1/family/nurse-message", headers=fam_headers, json={
        "patient_id": pid, "content_text": "兼容字段验证：护师留言",
    })
    assert sent.status_code == 200, sent.text
    followup = client.get(
        f"/api/v1/family/{pid}/followup-and-chat", headers=fam_headers
    ).json()
    nurse_message = next(
        item for item in followup["nurse_messages"] if item["id"] == sent.json()["message_id"]
    )
    assert len(nurse_message["created_at"]) == 11
    assert nurse_message["created_at"][2] == "-" and nurse_message["created_at"][5] == " "
    assert nurse_message["created_at_iso"].endswith("Z")

    assert client.post(f"/api/v1/patient/{pid}/eat10", headers=pat_headers, json={
        "patient_id": pid, "item_scores": [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    }).status_code == 200
    trends = client.get(f"/api/v1/family/{pid}/trends", headers=fam_headers).json()
    assert trends["eat10_history"]
    for row in trends["eat10_history"]:
        assert len(row["date"]) == 5 and row["date"][2] == "-"
        assert row["date_iso"].endswith("Z")

    dashboard = client.get(f"/api/v1/family/{pid}/dashboard", headers=fam_headers).json()
    assert dashboard["meal_timeline"]
    session_id = dashboard["meal_timeline"][-1]["session_id"]
    detail = client.get(f"/api/v1/family/{pid}/sessions/{session_id}", headers=fam_headers).json()
    assert len(detail["started_at"]) == 16 and "T" not in detail["started_at"] and "Z" not in detail["started_at"]
    assert detail["started_at_iso"].endswith("Z")


def test_demo_seed_birth_year_matches_self_account_presence(client: TestClient):
    from app.database import SessionLocal
    from app.models import Patient

    with SessionLocal() as db:
        zhang = db.query(Patient).filter_by(patient_code="#0108").one()
        assert zhang.birth_year == 1958
        for code in ("#0112", "#0119"):
            assert db.query(Patient).filter_by(patient_code=code).one().birth_year is None


def test_hardware_safety_redlines_65kpa_and_50kohm(client: TestClient):
    """硬件安全红线：>65 kPa 痛觉熔断阻断；≥50 kΩ 电极脱落阻断；复位重检放行。"""
    fam = _login(client, "family")
    h = _headers(fam["access_token"])

    # Simulate electrode detached (>=50 kOhm)
    det = client.post("/api/v1/devices/NS-0108/simulate-state", headers=h, json={"action": "simulate_detach"}).json()
    assert det["self_check"]["can_start_monitoring"] is False
    assert det["self_check"]["overall_status"] == "ELECTRODE_DETACHED_BLOCKED"

    # Simulate over-pressure (>65 kPa)
    op = client.post("/api/v1/devices/NS-0108/simulate-state", headers=h, json={"action": "simulate_overpressure"}).json()
    assert op["self_check"]["can_start_monitoring"] is False
    assert op["self_check"]["overall_status"] == "OVER_PRESSURE_FUSE"

    # Reset back to normal
    ok = client.post("/api/v1/devices/NS-0108/simulate-state", headers=h, json={"action": "recheck_normal"}).json()
    assert ok["self_check"]["can_start_monitoring"] is True
    assert ok["self_check"]["overall_status"] == "ALL_CLEAR"


def test_hospital_pii_desensitization_and_research_export(client: TestClient):
    """医护端严禁泄露张建国明文全名，科研脱敏导出 0 PII 且支持 CSV/JSON。"""
    doc = _login(client, "doctor")
    h = _headers(doc["access_token"])

    triage_text = json.dumps(client.get("/api/v1/hospital/triage", headers=h).json(), ensure_ascii=False)
    assert "张*国" in triage_text
    assert "张建国" not in triage_text

    export_json = client.get("/api/v1/hospital/research/export?fmt=json", headers=h)
    assert export_json.status_code == 200
    export_text = json.dumps(export_json.json(), ensure_ascii=False)
    assert "张建国" not in export_text
    assert "张*国" not in export_text
    assert export_json.json()["pii_scrubbed"] is True

    export_csv = client.get("/api/v1/hospital/research/export?fmt=csv", headers=h)
    assert export_csv.status_code == 200
    assert "patient_uuid" in export_csv.text
    assert "张建国" not in export_csv.text


def test_stm32_hw_clock_wraparound_and_int32_adc_alignment():
    """硬件协议核心校验：STM32 32-bit 微秒计数器跨越 0xFFFFFFFF 溢出回绕展开 + int32 ADC 换算。"""
    from app.hw_alignment import STM32_U32_MOD, adc_int32_to_uv, unwrap_stm32_u32_us

    # 模拟跨越 71.58 分钟溢出回绕（0xFFFFFFFF -> 0x00000000）
    raw_ticks = [0xFFFFF000, 0xFFFFFF00, 0x00000200, 0x00001000]
    unwrapped, wraps = unwrap_stm32_u32_us(raw_ticks)
    assert wraps == 1
    assert unwrapped[0] == 0xFFFFF000
    assert unwrapped[2] == STM32_U32_MOD + 0x00000200
    assert unwrapped[2] - unwrapped[1] == 0x300  # 精确保持 768 us 差分，零时钟跳变

    # int32 原始 ADC 计数值 -> uV 线性标定
    uv = adc_int32_to_uv([0, 4474, -4474], uv_per_lsb=0.02235)
    assert uv[0] == 0.0
    assert abs(uv[1] - 100.0) < 0.1
    assert abs(uv[2] + 100.0) < 0.1


def test_continuous_stream_and_host_marker_slicing_e2e(client: TestClient, monkeypatch):
    """端到端校验：连续流注册（1kHz 2ch 舌骨上/舌骨下 int32 ADC）-> 上位机 Marker 跨溢出批录 -> 自动单次吞咽切片。"""
    doc = _login(client, "doctor")
    h = _headers(doc["access_token"])

    # 1. 注册一条起始于 STM32 32-bit 计数器接近溢出处的连续流
    reg = client.post(
        "/api/v1/streams/register",
        headers=WORKSTATION_HEADERS,
        json={
            "device_sn": "NS-0108",
            "meal_slot": "bedside_test",
            "meal_label": "实验员上位机连续流 · Marker 标记法测试",
            "source_mode": "host_stream",
            "hw_ts_start_raw_u32": 0xFFFF0000,
            "semg_fs_hz": 1000,
            "semg_channels": 2,
            "semg_ch1_site": "suprahyoid",
            "semg_ch2_site": "infrahyoid",
            "semg_format": "int32_adc",
            "semg_uv_per_lsb": 0.02235,
            "segmentation_mode": "host_marker",
        },
    )
    assert reg.status_code == 200, reg.text
    reg_data = reg.json()
    stream_code = reg_data["stream_code"]
    session_id = reg_data["session_id"]
    assert reg_data["clock_source"] == "stm32_hw_u32_us"
    assert reg_data["semg_spec"]["sample_rate_hz"] == 1000
    assert reg_data["semg_spec"]["format"] == "int32_adc"

    # 2. 显式开启分析，只有附带真实帧的 Marker 可以生成实测切片
    monkeypatch.setattr(config, "CLOUD_SIGNAL_ANALYSIS_ENABLED", True)
    mk_resp = client.post(
        f"/api/v1/streams/{stream_code}/markers",
        headers=WORKSTATION_HEADERS,
        json={
            "auto_slice_clips": True,
            "markers": [
                {
                    "raw_hw_ts_u32": 0xFFFF8000,
                    "rest_return_raw_u32": 0x002E0000,  # 跨 32-bit 溢出恢复至静息态！
                    "bolus_type": "water_5ml",
                    "note": "第 1 次 5mL 温水吞咽，等待恢复静息",
                    "ai_category": "normal",
                },
                {
                    "raw_hw_ts_u32": 0x00800000,
                    "rest_return_raw_u32": 0x00C80000,
                    "bolus_type": "iddsi2_5ml",
                    "note": "第 2 次 IDDSI 2 浓米汤吞咽（附带原始 int32 ADC 帧）",
                    "ai_category": "normal",
                    "emg_frames": [
                        {"hw_ts_u32": 0x00780000, "ch1_adc_int32": 1200, "ch2_adc_int32": 950},
                        {"hw_ts_u32": 0x00850000, "ch1_adc_int32": 6200, "ch2_adc_int32": 5100},
                        {"hw_ts_u32": 0x00C00000, "ch1_adc_int32": 800, "ch2_adc_int32": 720},
                    ],
                    "pvdf_points": [
                        {"hw_ts_u32": 0x00780000, "pressure_kpa": 24.0},
                        {"hw_ts_u32": 0x00880000, "pressure_kpa": 36.8},
                        {"hw_ts_u32": 0x00C00000, "pressure_kpa": 24.5},
                    ],
                    "audio_points": [
                        {"hw_ts_u32": 0x00780000, "audio_db": 31.0},
                        {"hw_ts_u32": 0x00890000, "audio_db": 58.2},
                        {"hw_ts_u32": 0x00C00000, "audio_db": 32.0},
                    ],
                },
            ],
        },
    )
    assert mk_resp.status_code == 200, mk_resp.text
    mk_data = mk_resp.json()
    assert mk_data["u32_wrap_count"] == 1
    assert mk_data["ingested_markers"] == 2
    assert mk_data["generated_clips"] == 1
    assert mk_data["markers"][0]["clip_id"] is None
    assert mk_data["hw_ts_end_us"] > mk_data["hw_ts_start_us"]

    # 3. 查询流详情 & 验证医护示波接口回传 STM32 硬件时钟域与 CH1 舌骨上 / CH2 舌骨下标签
    st = client.get(f"/api/v1/streams/{stream_code}", headers=WORKSTATION_HEADERS).json()
    assert st["u32_wrap_count"] == 1
    assert len(st["markers"]) == 2

    wf = client.get(f"/api/v1/hospital/sessions/{session_id}/waveforms", headers=h).json()
    assert wf["clock_domain"] == "stm32_hw_u32_us"
    assert "舌骨上肌群" in wf["channel_specs"][0]["label"]
    assert "舌骨下肌群" in wf["channel_specs"][1]["label"]
    assert len(wf["clips"]) == 1
    assert wf["clips"][0]["raw_emg_format"] == "int32_adc"
    assert wf["clips"][0]["peak_pressure_kpa"] > 30.0
    assert "emg1_adc_int32" in wf["clips"][0]["channels"]
    assert wf["data_origin"] == "real_device"
    assert wf["clips"][0]["is_simulated"] is False
    assert wf["clips"][0]["data_origin"] == "real_device"

    # A marker without automatic slicing forces analysis to generate a new clip.
    pending_marker = client.post(
        f"/api/v1/streams/{stream_code}/markers",
        headers=WORKSTATION_HEADERS,
        json={
            "auto_slice_clips": False,
            "markers": [{"raw_hw_ts_u32": 0x01000000, "bolus_type": "water_5ml"}],
        },
    )
    assert pending_marker.status_code == 200, pending_marker.text
    analyzed = client.post(
        f"/api/v1/streams/{stream_code}/analyze",
        headers=WORKSTATION_HEADERS,
        json={"plugin_name": "baseline_rule_v1", "create_alerts": False},
    )
    assert analyzed.status_code == 200, analyzed.text
    wf = client.get(f"/api/v1/hospital/sessions/{session_id}/waveforms", headers=h).json()
    assert [clip["data_origin"] for clip in wf["clips"]] == ["simulated", "real_device", "simulated"]

    from app.database import SessionLocal
    from app.models import WaveformClip

    with SessionLocal() as db:
        for clip in (wf["clips"][0], wf["clips"][2]):
            stored = db.get(WaveformClip, clip["clip_id"])
            assert json.loads(stored.channels_json)["_provenance"] == {
                "is_simulated": True,
                "data_origin": "simulated",
                "watermark_label": clip["watermark_label"],
            }


def test_idempotency_dedup_offline_sync_and_abnormal_shutdown(client: TestClient, monkeypatch):
    """工程加固 1/2/3：幂等去重键（流/Marker/4G遥测）+ 离线同步状态机 & 异常断电标 + 模拟数据水印与过滤。"""
    doc = _login(client, "doctor")
    adm = _login(client, "admin")
    h_doc = _headers(doc["access_token"])
    h_adm = _headers(adm["access_token"])

    # 1. 连续流注册幂等去重 + 离线未同步 + 异常断电标 + 模拟水印
    idem_stream = "NS-0108:OFFLINE-TEST:5000000"
    reg_payload = {
        "device_sn": "NS-0108",
        "idempotency_key": idem_stream,
        "meal_slot": "bedside_test",
        "meal_label": "弱网断电补传测试会话",
        "source_mode": "sd_offline_import",
        "data_origin": "simulated",
        "is_simulated": True,
        "sync_status": "unsynced",
        "is_offline_capture": True,
        "abnormal_shutdown": True,
        "hw_ts_start_raw_u32": 5_000_000,
    }
    r1 = client.post("/api/v1/streams/register", headers=WORKSTATION_HEADERS, json=reg_payload)
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    assert d1["deduplicated"] is False
    assert d1["sync_status"] == "unsynced"
    assert d1["is_offline_capture"] is True
    assert d1["abnormal_shutdown"] is True
    assert d1["is_simulated"] is True
    assert d1["watermark_label"] == "[模拟数据 · 仅供联调演示]"

    # 重复重试注册 -> 必须命中幂等去重，返回同一 stream_code/session_id，不重复落库
    r2 = client.post("/api/v1/streams/register", headers=WORKSTATION_HEADERS, json=reg_payload)
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["deduplicated"] is True
    assert d2["stream_code"] == d1["stream_code"]
    assert d2["session_id"] == d1["session_id"]

    stream_code = d1["stream_code"]
    session_id = d1["session_id"]

    # 2. Marker 批量上报重试幂等去重
    mk_payload = {
        "auto_slice_clips": True,
        "markers": [
            {"raw_hw_ts_u32": 6_500_000, "rest_return_raw_u32": 10_000_000, "bolus_type": "water_5ml", "note": "离线吞咽 #1"},
            {"raw_hw_ts_u32": 15_000_000, "rest_return_raw_u32": 19_000_000, "bolus_type": "water_5ml", "note": "离线吞咽 #2"},
        ],
    }
    m1 = client.post(f"/api/v1/streams/{stream_code}/markers", headers=WORKSTATION_HEADERS, json=mk_payload).json()
    assert m1["ingested_markers"] == 2
    assert m1["deduplicated_markers"] == 0
    assert m1["generated_clips"] == 2

    # 模拟断网重传相同 Marker 批次 -> 0 新增、2 去重、0 重复切片
    m2 = client.post(f"/api/v1/streams/{stream_code}/markers", headers=WORKSTATION_HEADERS, json=mk_payload).json()
    assert m2["ingested_markers"] == 0
    assert m2["deduplicated_markers"] == 2
    assert m2["generated_clips"] == 0
    assert all(item["deduplicated"] is True for item in m2["markers"])

    # 3. 离线同步状态流转：unsynced -> syncing -> synced（递增 recompute_version，保留 abnormal_shutdown）
    s_ing = client.post(
        f"/api/v1/streams/{stream_code}/sync-status",
        headers=WORKSTATION_HEADERS,
        json={"sync_status": "syncing", "note": "恢复 4G 信号开始断点续传"},
    ).json()
    assert s_ing["sync_status"] == "syncing"
    assert s_ing["recompute_version"] == 1

    s_done = client.post(
        f"/api/v1/streams/{stream_code}/sync-status",
        headers=WORKSTATION_HEADERS,
        json={"sync_status": "synced", "note": "续传完毕，保留异常断电标识提醒复核"},
    ).json()
    assert s_done["sync_status"] == "synced"
    assert s_done["abnormal_shutdown"] is True
    assert s_done["recompute_version"] == 2

    # 4. 4G 遥测上报接口同样支持幂等去重
    tel_payload = {
        "device_sn": "NS-0108",
        "idempotency_key": "NS-0108:TEL-IDEM-001:8888",
        "data_origin": "real_device",
        "is_simulated": False,
        "battery_pct": 88,
        "z_ref_kohm": 9.5,
        "z_emg1_kohm": 11.0,
        "z_emg2_kohm": 11.2,
        "z_mic_kohm": 8.4,
        "z_pdt_kohm": 10.1,
        "pdt_pressure_kpa": 25.0,
        "meal_slot": "snack",
        "latency_ms": 340.0,
        "total_duration_s": 1.45,
        "symmetry_pct": 85.0,
        "wet_voice_hfr": 0.15,
        "cough_detected": False,
    }
    telemetry_url = "/api/v1/devices/telemetry/ingest"
    disabled = client.post(telemetry_url, headers=WORKSTATION_HEADERS, json=tel_payload)
    assert disabled.status_code == 403 and "V2.0" in disabled.json()["detail"]
    monkeypatch.setattr(config, "V2_TELEMETRY_ENABLED", True)
    disabled = client.post(telemetry_url, headers=WORKSTATION_HEADERS, json=tel_payload)
    assert disabled.status_code == 403 and "云端分级" in disabled.json()["detail"]
    monkeypatch.setattr(config, "CLOUD_SIGNAL_ANALYSIS_ENABLED", True)
    t1 = client.post("/api/v1/devices/telemetry/ingest", headers=WORKSTATION_HEADERS, json=tel_payload).json()
    assert t1["deduplicated"] is False
    assert t1["is_simulated"] is False
    t2 = client.post("/api/v1/devices/telemetry/ingest", headers=WORKSTATION_HEADERS, json=tel_payload).json()
    assert t2["deduplicated"] is True
    assert t2["session_id"] == t1["session_id"]
    assert t2["triggered_alerts"] == []

    # 5. 医护波形、科研导出（支持过滤模拟数据）与管理后台全链路透出同步态/断电标/模拟水印
    wf = client.get(f"/api/v1/hospital/sessions/{session_id}/waveforms", headers=h_doc).json()
    assert wf["sync_status"] == "synced"
    assert wf["abnormal_shutdown"] is True
    assert wf["is_simulated"] is True
    assert wf["watermark_label"] == "[模拟数据 · 仅供联调演示]"
    assert wf["clips"][0]["is_simulated"] is True

    exp_all = client.get("/api/v1/hospital/research/export?fmt=json&exclude_simulated=false", headers=h_doc).json()
    exp_real = client.get("/api/v1/hospital/research/export?fmt=json&exclude_simulated=true", headers=h_doc).json()
    assert exp_all["record_count"] > exp_real["record_count"]
    assert all(r["is_simulated"] is False for r in exp_real["records"])

    ov = client.get("/api/v1/admin/overview", headers=h_adm).json()
    assert ov["simulated_sessions"] >= 5
    assert ov["abnormal_shutdown_sessions"] >= 1


def test_pluggable_algorithm_contract_and_hot_swap(client: TestClient, monkeypatch):
    """工程加固 4：可插拔算法标准 JSON 契约 + 防报警疲劳规则（单次不推强提醒）+ 算法研究生外部模型热插拔。"""
    doc = _login(client, "doctor")
    h_doc = _headers(doc["access_token"])

    # 1. 拉取算法契约（验证静态路由不被 /{stream_code} 拦截，且 HFR 双级阈值统一为 0.35 / 0.70）
    contract = client.get("/api/v1/streams/algorithm/contract")
    assert contract.status_code == 200, contract.text
    c_data = contract.json()
    assert c_data["unified_thresholds"]["hfr_warn"] == 0.35
    assert c_data["unified_thresholds"]["hfr_high_risk"] == 0.70
    assert c_data["unified_thresholds"]["consecutive_suspect_alert_count"] == 2
    assert any(p["name"] == "baseline_rule_v1" for p in c_data["registered_plugins"])
    assert "properties" in c_data["input_schema"]
    assert "properties" in c_data["output_schema"]

    # 2. 注册开源数据集开发验证流（自动打上 [开源数据集 · 仅作开发验证] 水印），录入 1 正常 + 1 单次延迟 Marker
    reg = client.post(
        "/api/v1/streams/register",
        headers=WORKSTATION_HEADERS,
        json={
            "device_sn": "NS-0108",
            "idempotency_key": "NS-0108:OPEN-DS-VERIFY:1000",
            "meal_slot": "bedside_test",
            "meal_label": "开源数据集算法验证流",
            "source_mode": "host_stream",
            "data_origin": "open_dataset",
            "is_simulated": False,
            "hw_ts_start_raw_u32": 1_000,
        },
    ).json()
    stream_code = reg["stream_code"]
    session_id = reg["session_id"]
    assert reg["watermark_label"] == "[开源数据集 · 仅作开发验证]"

    client.post(
        f"/api/v1/streams/{stream_code}/markers",
        headers=WORKSTATION_HEADERS,
        json={
            "auto_slice_clips": True,
            "markers": [
                {"raw_hw_ts_u32": 2_000_000, "rest_return_raw_u32": 5_000_000, "bolus_type": "water_5ml", "note": "平稳吞咽"},
                {"raw_hw_ts_u32": 9_000_000, "rest_return_raw_u32": 13_000_000, "bolus_type": "water_5ml", "note": "轻度启动延迟"},
            ],
        },
    )

    # 3. 运行内置规则插件 baseline_rule_v1 -> 单次延迟非高危，触发防报警疲劳抑制（不建强告警工单）
    disabled = client.post(f"/api/v1/streams/{stream_code}/analyze", headers=WORKSTATION_HEADERS, json={})
    assert disabled.status_code == 403 and "云端分析" in disabled.json()["detail"]
    monkeypatch.setattr(config, "CLOUD_SIGNAL_ANALYSIS_ENABLED", True)
    an1 = client.post(
        f"/api/v1/streams/{stream_code}/analyze",
        headers=WORKSTATION_HEADERS,
        json={"plugin_name": "baseline_rule_v1", "create_alerts": True},
    )
    assert an1.status_code == 200, an1.text
    a1_data = an1.json()
    assert a1_data["plugin_name"] == "baseline_rule_v1"
    assert a1_data["recompute_version"] == 2
    assert a1_data["alert_created"] is False
    assert a1_data["alert_suppressed_anti_fatigue"] is True
    assert a1_data["output"]["events"]
    assert all("confidence" not in event for event in a1_data["output"]["events"])
    assert a1_data["output"]["session_summary"]["suspected_count"] == 1
    assert a1_data["output"]["session_summary"]["max_consecutive_suspected"] == 1

    # 4. 零改动热插拔算法研究生外部模型（ml_tcn_grad_v2）回写连续 2 次疑似 + 高危湿音 -> 递增版本并放行告警
    monkeypatch.setattr(config, "CLOUD_SIGNAL_ANALYSIS_ENABLED", False)
    an2 = client.post(
        f"/api/v1/streams/{stream_code}/analyze",
        headers=WORKSTATION_HEADERS,
        json={
            "create_alerts": True,
            "external_result": {
                "plugin_name": "ml_tcn_grad_v2",
                "plugin_version": "2.1.0",
                "is_exploratory": True,
                "events": [
                    {
                        "event_seq": 1,
                        "marker_seq": 1,
                        "start_hw_ts_us": 1_000_000,
                        "end_hw_ts_us": 5_000_000,
                        "label": "delay",
                        "confidence": 0.91,
                        "emd_ms": 460.0,
                        "ptt_s": 2.05,
                        "symmetry_pct": 68.0,
                        "wet_voice_hfr": 0.42,
                        "peak_pressure_kpa": 33.0,
                        "summary": "TCN v2 检出第 1 次疑似咽期启动延迟。",
                    },
                    {
                        "event_seq": 2,
                        "marker_seq": 2,
                        "start_hw_ts_us": 8_000_000,
                        "end_hw_ts_us": 13_000_000,
                        "label": "wet_cough",
                        "confidence": 0.94,
                        "emd_ms": 580.0,
                        "ptt_s": 2.48,
                        "symmetry_pct": 59.0,
                        "wet_voice_hfr": 0.76,
                        "peak_pressure_kpa": 38.5,
                        "summary": "TCN v2 检出连续第 2 次疑似吞咽后湿音（HFR=0.76），建议结合 VFSS/FEES 复核。",
                    },
                ],
                "session_summary": {
                    "total_swallows": 2,
                    "valid_count": 0,
                    "suspected_count": 2,
                    "max_consecutive_suspected": 2,
                    "smooth_rate_pct": 0.0,
                    "exploratory_score_0_100": 32,
                    "swallow_grade": "IV",
                    "avg_emd_ms": 520.0,
                    "avg_ptt_s": 2.27,
                    "avg_symmetry_pct": 63.5,
                    "max_wet_voice_hfr": 0.76,
                    "silent_aspiration_flag": True,
                },
            },
        },
    )
    assert an2.status_code == 200, an2.text
    a2_data = an2.json()
    assert a2_data["plugin_name"] == "ml_tcn_grad_v2"
    assert a2_data["recompute_version"] == 3
    assert [event["confidence"] for event in a2_data["output"]["events"]] == [0.91, 0.94]
    assert a2_data["alert_created"] is True
    assert a2_data["alert_code"] is not None
    assert a2_data["watermark_label"] == "[开源数据集 · 仅作开发验证]"

    wf = client.get(f"/api/v1/hospital/sessions/{session_id}/waveforms", headers=h_doc).json()
    assert wf["algorithm_plugin"] == "ml_tcn_grad_v2"
    assert wf["recompute_version"] == 3
    assert wf["watermark_label"] == "[开源数据集 · 仅作开发验证]"
    assert wf["clips"][1]["plugin_name"] == "ml_tcn_grad_v2"
    assert wf["clips"][1]["ai_category"] == "wet_cough"


def test_v1_workstation_gateway_raw_integrity_and_audit(client: TestClient, tmp_path):
    """V1.0 官方架构端到端校验：PC上位机任务队列上传原始文件(SHA-256核验) + 上位机分析结果入库(云端零算法) + 下载与审计。"""
    import base64
    import hashlib
    import sys
    from pathlib import Path

    backend_root = str(Path(__file__).resolve().parents[1])
    if backend_root not in sys.path:
        sys.path.insert(0, backend_root)
    from sdk.cloud_uploader import WorkstationCloudUploader

    adm = _login(client, "admin")
    h_adm = _headers(adm["access_token"])

    # 1. 拉取 V1.0 网关契约，确认云端不部署正式分析算法
    contract = client.get("/api/v1/workstation/contract")
    assert contract.status_code == 200
    assert contract.json()["cloud_signal_analysis_deployed"] is False
    assert contract.json()["channel_schema"] == ["SEMG-1", "SEMG-2", "Sound", "Vib."]

    # 2. 缺失网关凭证应被 401 拒绝
    raw_bytes = b"hw_ts_us,semg1_int32,semg2_int32,sound_db,vib_v\n1000000,1500,1200,32.5,0.28\n2000000,6800,5200,58.1,0.91\n"
    raw_b64 = base64.b64encode(raw_bytes).decode("ascii")
    unauth = client.post(
        "/api/v1/workstation/raw-files/upload",
        json={
            "device_sn": "NS-0108",
            "idempotency_key": "RAW:UNAUTH:001",
            "file_name": "test.csv",
            "file_format": "csv",
            "content_base64": raw_b64,
            "expected_sha256": hashlib.sha256(raw_bytes).hexdigest(),
        },
    )
    assert unauth.status_code == 401

    # 3. 篡改 SHA-256 校验值 -> 云端强制 422 拒收并记入审计日志
    bad_hash = client.post(
        "/api/v1/workstation/raw-files/upload",
        headers={"X-Workstation-Key": "swallowcare-pc-workstation-v1-key"},
        json={
            "device_sn": "NS-0108",
            "idempotency_key": "RAW:CORRUPTED:001",
            "file_name": "corrupted.csv",
            "file_format": "csv",
            "content_base64": raw_b64,
            "expected_sha256": "0" * 64,
        },
    )
    assert bad_hash.status_code == 422

    # 4. 使用真实 PC 上位机 WorkstationCloudUploader 跑通“本地汇总 5 次吞咽(0.92s / 6.34s) -> 持久化队列 -> 断点续传上传云端”
    def _testclient_transport(method: str, url: str, headers: dict, body: dict):
        path = url.replace("http://testserver", "")
        r = client.request(method, path, headers=headers, json=body)
        return r.status_code, r.json()

    uploader = WorkstationCloudUploader(
        cloud_base_url="http://testserver",
        workstation_id="PC-WS-LAB-01",
        api_key="swallowcare-pc-workstation-v1-key",
        queue_path=tmp_path / "upload_queue.json",
        transport=_testclient_transport,
    )
    # 构造与老师宣传图一致的 5 次吞咽事件（平均时长 0.92s，事件间隔 6.34s）
    events = [
        {"event_seq": i + 1, "start_hw_ts_us": 1_000_000 + i * 6_340_000, "end_hw_ts_us": 1_920_000 + i * 6_340_000, "duration_s": 0.92, "label": "normal", "confidence": 0.94, "summary": f"第{i+1}次平稳吞咽"}
        for i in range(5)
    ]
    uploader.enqueue_session_upload(
        device_sn="NS-0108",
        raw_bytes=raw_bytes,
        file_name="NS-0108_20261122_usb_trial.csv",
        file_format="csv",
        upload_source="usb_realtime",
        task_title="V1.0 上位机实时采集分析任务（5次吞咽）",
        algo_version="ws_dsp_v1.0.0",
        events=events,
        hw_ts_start_us=1_000_000,
        hw_ts_end_us=30_000_000,
        is_simulated=False,
        data_origin="real_device",
    )
    res_flush = uploader.flush_queue()
    assert res_flush["synced_now"] == 1
    assert res_flush["failed_now"] == 0
    task_out = res_flush["tasks"][0]
    assert task_out["status"] == "synced"
    raw_file_code = task_out["raw_file_code"]
    session_id = task_out["session_id"]
    assert raw_file_code.startswith("RAW-")

    # 5. 受控下载原始文件 -> 字节级完全一致 + 审计留痕
    dl = client.get(f"/api/v1/workstation/raw-files/{raw_file_code}/download", headers=h_adm)
    assert dl.status_code == 200
    assert dl.content == raw_bytes
    assert dl.headers["x-content-sha256"] == hashlib.sha256(raw_bytes).hexdigest()

    # 6. 验证云端审计日志完整记录了拒收、上传、结果入库与下载
    audits = client.get("/api/v1/admin/audit-logs", headers=h_adm).json()["logs"]
    actions_statuses = {(a["action"], a["status"]) for a in audits}
    assert ("raw_file_upload", "rejected") in actions_statuses
    assert ("raw_file_upload", "success") in actions_statuses
    assert ("result_ingest", "success") in actions_statuses
    assert ("raw_file_download", "success") in actions_statuses

    # 7. 小程序只读应用端 (/api/v1/portal/*) 精确读出 PC 上位机上传的 5 次 / 0.92s / 6.34s 报告与原始文件索引
    doc = _login(client, "doctor")
    h_doc = _headers(doc["access_token"])
    report = client.get(f"/api/v1/portal/records/{session_id}/report", headers=h_doc).json()
    assert report["analysis_source"]["executed_on"] == "PC_WORKSTATION"
    assert report["analysis_source"]["cloud_signal_analysis_deployed"] is False
    assert report["v1_core_metrics"]["swallow_event_count"] == 5
    assert report["v1_core_metrics"]["avg_duration_s"] == 0.92
    assert report["v1_core_metrics"]["avg_interval_s"] == 6.34
    assert report["raw_file"]["file_code"] == raw_file_code
    assert report["raw_file"]["integrity_verified"] is True
    assert [c["label"].split(" ")[0] for c in report["channel_specs"]] == ["SEMG-1", "SEMG-2", "Sound", "Vib."]


def test_v1_miniprogram_portal_and_organization_management(client: TestClient):
    """V1.0 云端用户与组织管理 + 微信小程序 4 大模块（首页/设备/记录/趋势）全链路验证。"""
    adm = _login(client, "admin")
    doc = _login(client, "doctor")
    h_adm = _headers(adm["access_token"])
    h_doc = _headers(doc["access_token"])

    # 1. 组织管理：查询预置组织 + 新建组织
    orgs_before = client.get("/api/v1/admin/organizations", headers=h_adm).json()
    assert orgs_before["total"] >= 2
    assert any(o["org_code"] == "ORG-SCUT-LAB" for o in orgs_before["organizations"])

    created = client.post(
        "/api/v1/admin/organizations",
        headers=h_adm,
        json={"org_code": "ORG-GZH-ENT", "org_name": "广州三甲医院康复耳鼻喉协作组", "org_type": "hospital_dept", "contact_name": "王主任"},
    )
    assert created.status_code == 200
    assert created.json()["created"] is True

    # 2. 原始数据台账与管理总览
    raw_list = client.get("/api/v1/admin/raw-files", headers=h_adm).json()
    assert raw_list["total"] >= 1
    ov = client.get("/api/v1/admin/overview", headers=h_adm).json()
    assert ov["cloud_signal_analysis_deployed"] is False
    assert ov["total_organizations"] >= 3
    assert ov["verified_raw_files"] >= 1

    # 3. 微信小程序 V1.0 四大只读入口：首页 / 设备 / 监测记录 / 历史趋势
    p_ov = client.get("/api/v1/portal/overview", headers=h_doc).json()
    assert p_ov["cloud_signal_analysis_deployed"] is False
    assert p_ov["device_summary"]["connection_mode"] == "usb_sd_gateway"
    assert "Vib." in p_ov["device_summary"]["sensor_channels"]

    # 对象级授权：医生只看到本机构设备与记录，管理员看全量
    p_dev = client.get("/api/v1/portal/devices", headers=h_doc).json()
    assert p_dev["total"] >= 2
    assert {d["device_sn"] for d in p_dev["devices"]} >= {"NS-0108", "NS-0112"}
    assert "NS-0119" not in {d["device_sn"] for d in p_dev["devices"]}
    assert client.get("/api/v1/portal/devices", headers=h_adm).json()["total"] >= 4

    p_rec = client.get("/api/v1/portal/records", headers=h_adm).json()
    assert p_rec["total"] >= 5
    doc_rec = client.get("/api/v1/portal/records", headers=h_doc).json()
    assert doc_rec["total"] >= 4 and all(r["device_sn"] != "NS-0119" for r in doc_rec["records"])

    p_tr = client.get("/api/v1/portal/trends?days=14", headers=h_adm).json()
    assert p_tr["point_count"] >= 5


def test_cloud_hub_summary_and_static_web_mounts(client: TestClient):
    """云端平台联调校验：summary/live 均只读数据库，静态管理台与只读探测接口可用。"""
    # 1. 验证云端数据管理平台只读汇总接口
    assert client.get("/api/v1/cloud-hub/summary").status_code == 401
    assert client.get("/api/v1/portal/reports/latest").status_code == 401
    family_h = _headers(_login(client, "family")["access_token"])
    assert client.get("/api/v1/cloud-hub/summary", headers=family_h).status_code == 403
    h_admin = _headers(_login(client, "admin")["access_token"])
    summary_resp = client.get("/api/v1/cloud-hub/summary", headers=h_admin)
    assert summary_resp.status_code == 200, summary_resp.text
    payload = summary_resp.json()
    assert payload["status"] == "ok"
    assert payload["architecture_version"] == "V1.0"
    assert payload["cloud_signal_analysis_deployed"] is False
    assert payload["storage_policy"] == "STORE_AND_VERIFY_ONLY_ZERO_CLOUD_DSP"

    # 数据库真实记录计数校验
    live_counts = payload["db_live_counts"]
    assert live_counts["sessions_total"] >= 5
    assert live_counts["raw_files_total"] >= 1
    assert live_counts["audit_logs_total"] >= 1
    assert live_counts["real_workstation_sessions"] >= 1

    live = client.get("/api/v1/cloud-hub/live", headers=h_admin)
    assert live.status_code == 200, live.text
    live_payload = live.json()
    assert len(payload["departments"]) == len(live_payload["departments"])
    assert payload["summary"] == live_payload["summary"]
    assert payload["summary"]["department_count"] == len(live_payload["departments"])
    assert payload["summary"]["total_report_count"] == len(live_payload["reports"])
    assert payload["db_live_counts"]["sessions_total"] == len(live_payload["reports"])
    assert payload["recent_reports"] == live_payload["reports"][:20]
    assert "baseline_report_count" not in payload["summary"]
    assert "benchmark_record" not in payload
    assert len(payload["operation_logs"]) >= 1

    # 2. 验证 /web/ 云端数据管理平台静态页面及静态资源可访问性
    web_resp = client.get("/web/")
    assert web_resp.status_code == 200
    assert "text/html" in web_resp.headers.get("content-type", "")
    assert "咽安护数据中心" in web_resp.text

    web_css = client.get("/web/styles.css")
    assert web_css.status_code == 200
    assert "#2e535e" in web_css.text.lower()

    web_js = client.get("/web/app.js")
    assert web_js.status_code == 200
    assert "/api/v1/cloud-hub/live" in web_js.text
    assert "/api/v1/cloud-hub/summary" not in web_js.text

    # 3. 验证小程序只读探测接口可访问性
    mp_probe = client.get("/api/v1/portal/reports/latest", headers=h_admin)
    assert mp_probe.status_code == 200
    latest = mp_probe.json()
    assert latest["cloud_signal_analysis_deployed"] is False
    assert latest["latest_report_id"] == live_payload["reports"][0]["reportId"]
    assert latest["device_sn"] == live_payload["reports"][0]["deviceId"]
    assert latest["checksum_tail"] == live_payload["reports"][0]["checksumTail"]


def test_cloud_hub_and_clinical_assessment_share_utc_iso_time(client: TestClient):
    admin = _headers(_login(client, "admin")["access_token"])
    doctor = _headers(_login(client, "doctor")["access_token"])
    triage = client.get("/api/v1/hospital/triage", headers=doctor)
    assert triage.status_code == 200, triage.text
    patient_id = triage.json()["patients"][0]["patient_id"]
    assessment = client.get(
        f"/api/v1/hospital/patients/{patient_id}/assessment",
        headers=doctor,
    )
    assert assessment.status_code == 200, assessment.text
    session_id = assessment.json()["session_id"]

    live = client.get("/api/v1/cloud-hub/live", headers=admin)
    assert live.status_code == 200, live.text
    report = next(item for item in live.json()["reports"] if item["sessionId"] == session_id)
    clinical_time = assessment.json()["server_received_at"]
    assert report["uploadedAt"].endswith("Z")
    assert clinical_time.endswith("Z")
    assert report["uploadedAt"] == clinical_time


def test_cloud_hub_summary_is_database_only(client: TestClient):
    admin = _headers(_login(client, "admin")["access_token"])
    summary_response = client.get("/api/v1/cloud-hub/summary", headers=admin)
    live_response = client.get("/api/v1/cloud-hub/live", headers=admin)
    assert summary_response.status_code == live_response.status_code == 200
    summary = summary_response.json()
    live = live_response.json()
    assert summary["summary"]["department_count"] == len(live["departments"])
    assert summary["summary"]["total_report_count"] == live["summary"]["total_report_count"]
    assert summary["summary"]["staff_member_count"] == live["summary"]["staff_member_count"]
    assert "baseline_report_count" not in summary["summary"]
    assert "benchmark_record" not in summary or summary["benchmark_record"] is None


def test_cloud_audit_labels_hide_internal_codes():
    from app.main import _format_audit_log_for_cloud_web
    from app.models import AuditLog
    from app.timeutil import utc_now

    unknown = _format_audit_log_for_cloud_web(AuditLog(
        action="internal_magic",
        status="success",
        resource_code="OBJ-1",
        actor_name="测试人员",
        actor_type="user",
        created_at=utc_now(),
    ))
    assert unknown["actionType"] == "其他操作"
    assert unknown["rawAction"] == "internal_magic"
    assert "internal_magic" not in unknown["detail"]
    assert "success" not in unknown["detail"]

    review = _format_audit_log_for_cloud_web(AuditLog(
        action="waveform_review",
        status="success",
        resource_code="CLIP-1",
        actor_name="测试人员",
        actor_type="user",
        detail_json='{"from_status":"pending","to_status":"artifact_dismissed"}',
        created_at=utc_now(),
    ))
    assert "待复核 → 判为伪影" in review["detail"]
    assert "pending" not in review["detail"]
    assert "artifact_dismissed" not in review["detail"]


def test_demo_seed_is_opt_in_and_rejects_production(tmp_path, monkeypatch):
    import subprocess
    import sys

    from app import simulator

    monkeypatch.setattr(simulator, "SEED_DEMO_DATA", False)

    def unexpected_guard():
        raise AssertionError("disabled demo seeding must not inspect the database target")

    monkeypatch.setattr(simulator, "assert_demo_seed_allowed", unexpected_guard)
    simulator.seed_demo_data_if_empty(None)

    db_path = tmp_path / "no-auto-seed.db"
    env = {
        **os.environ,
        "DATABASE_URL": f"sqlite:///{db_path}",
        "SWALLOWCARE_ENV": "development",
    }
    env.pop("SEED_DEMO_DATA", None)
    result = subprocess.run(
        [sys.executable, "-c", """
from fastapi.testclient import TestClient
from app.database import SessionLocal
from app.main import app
from app.models import User
with TestClient(app):
    with SessionLocal() as db:
        assert db.query(User).count() == 0
"""],
        env=env, capture_output=True, text=True, timeout=20,
    )
    assert result.returncode == 0, result.stderr

    env["SWALLOWCARE_ENV"] = "production"
    env["JWT_SECRET_KEY"] = "x" * 48
    env["SEED_DEMO_DATA"] = "1"
    result = subprocess.run(
        [sys.executable, "-c", """
from app.simulator import assert_demo_seed_allowed
assert_demo_seed_allowed()
"""],
        env=env, capture_output=True, text=True, timeout=20,
    )
    assert result.returncode != 0 and "生产环境禁止" in result.stderr


def test_clinical_console_static_shell_and_permissions(client: TestClient):
    assert "临床控制台" in client.get("/console/").text
    assert client.get("/console/console.js").status_code == 200
    assert client.get("/web/").status_code == 200
    assert client.get("/api/v1/hospital/triage").status_code == 401
    for role in ("patient", "family"):
        headers = _headers(_login(client, role)["access_token"])
        for path in (
            "/hospital/triage", "/hospital/patients/1/assessment",
            "/hospital/sessions/1/review-audit", "/portal/trends?clinical_console=true",
            "/portal/records/1/report?clinical_console=true",
        ):
            assert client.get(f"/api/v1{path}", headers=headers).status_code == 403
        assert client.post("/api/v1/auth/clinician-verify", headers=headers, json={
            "mdt_role": "doctor", "hospital_name": "演示医院", "badge_no": "DEMO-1", "mdt_group": "演示组",
        }).status_code == 403


def test_clinical_console_assessment_additions(client: TestClient):
    headers = _headers(_login(client, "doctor")["access_token"])
    patient = client.get("/api/v1/hospital/triage", headers=headers).json()["patients"][0]
    assert set(patient["device_impedance_detail"]) == {"ref", "emg1", "emg2", "mic", "pdt"}
    assert patient["max_impedance_kohm"] == max(patient["device_impedance_detail"].values())
    assert patient["electrode_detached"] == (patient["max_impedance_kohm"] >= 50)
    assert patient["alert_level"] in {"red", "yellow", "normal"}
    assessment = client.get(f"/api/v1/hospital/patients/{patient['patient_id']}/assessment", headers=headers).json()
    assert patient["latest_total_swallows"] == assessment["total_swallows"]
    assert patient["latest_suspected_count"] == assessment["raw_suspected_count"]
    assert patient["latest_is_offline_capture"] == assessment["quality_gate"]["is_offline_capture"]
    assert assessment["exploratory_score_meta"]["validated"] is False
    assert "不直接等于" in assessment["pas_digest_reference"]
    assert assessment["pdf_archive"]["status"] == "pending_workstation_pdf"
    assert assessment["pdf_archive"]["filename"].endswith(f"_v{assessment['recompute_version']}.pdf")


def test_clinical_console_review_audit_records_manual_calibration(client: TestClient):
    headers = _headers(_login(client, "doctor")["access_token"])
    audit_url = "/api/v1/hospital/sessions/1/review-audit"
    waveforms = client.get("/api/v1/hospital/sessions/1/waveforms", headers=headers).json()
    if not waveforms["clips"]:
        from app.database import SessionLocal
        from app.models import WaveformClip

        with SessionLocal() as db:
            session_id = db.query(WaveformClip.session_id).order_by(WaveformClip.id).first()[0]
        audit_url = f"/api/v1/hospital/sessions/{session_id}/review-audit"
        waveforms = client.get(f"/api/v1/hospital/sessions/{session_id}/waveforms", headers=headers).json()
    clip = waveforms["clips"][0]
    review_url = f"/api/v1/hospital/waveforms/{clip['clip_id']}/review"
    assert client.post(review_url, headers=headers, json={"decision": "confirmed_high_risk"}).status_code == 200
    response = client.post(review_url, headers=headers, json={
        "grade_code": "delay", "onset_sec": 1.25, "offset_sec": 2.125,
        "recomputed_ptt_s": 0.875, "reviewer_note": "手动校准",
    })
    assert response.status_code == 200, response.text
    first, second, *_ = client.get(audit_url, headers=headers).json()
    assert first["id"] > second["id"]
    assert first["from_status"] == second["to_status"] == "confirmed_high_risk"
    assert first["grade_code"] == first["to_status"] == "delay"
    assert first["clip_id"] == clip["clip_id"]
    assert first["reviewer_note"] == "手动校准"
    assert (first["onset_sec"], first["offset_sec"], first["recomputed_ptt_s"]) == (1.25, 2.125, 0.875)


def test_batch3_legacy_suspected_count_and_archive_name(client: TestClient):
    from app.database import SessionLocal
    from app.models import Patient, SwallowSession

    with SessionLocal() as db:
        patient = db.query(Patient).filter_by(patient_code="#0108").one()
        patient_id = patient.id
        seed = db.query(SwallowSession).filter_by(session_code="SC-20261120-03").one()
        latest_id = seed.id
        # Keep this check independent of the other tests that create newer sessions.
        old_started = seed.started_at
        from datetime import datetime, timedelta
        seed.started_at = datetime.utcnow() + timedelta(minutes=1)
        db.commit()
    headers = _headers(_login(client, "nurse")["access_token"])
    try:
        triage = client.get("/api/v1/hospital/triage?daily_monitoring=true", headers=headers).json()
        card = next(p for p in triage["patients"] if p["patient_id"] == patient_id)
        assessment = client.get(f"/api/v1/hospital/patients/{patient_id}/assessment", headers=headers).json()
        assert triage["monitoring_timezone"] == "Asia/Shanghai"
        assert card["daily_training"]
        assert assessment["session_id"] == latest_id
        assert card["latest_suspected_count"] == assessment["suspected_count"] == 2
        assert assessment["valid_count"] + assessment["suspected_count"] == assessment["total_swallows"]
        assert assessment["pdf_archive"]["filename"] == "SwallowCare_0108_SC-20261120-03_v1.pdf"
    finally:
        with SessionLocal() as db:
            db.get(SwallowSession, latest_id).started_at = old_started
            db.commit()


def test_batch3_nurse_workflow_closes_loop(client: TestClient):
    from app.database import SessionLocal
    from app.models import CareMessage

    headers = _headers(_login(client, "nurse")["access_token"])
    queue = "/api/v1/hospital/mdt-tickets"
    ticket = next(t for t in client.get(queue, headers=headers).json()["tickets"] if t["workflow_stage"] != "CLOSED")
    patient_id = ticket["patient_id"]
    assessment = client.get(f"/api/v1/hospital/patients/{patient_id}/assessment", headers=headers)
    assert assessment.status_code == 200
    session_id = assessment.json()["session_id"]
    assert client.get(f"/api/v1/hospital/sessions/{session_id}/waveforms", headers=headers).status_code == 200

    base = "/api/v1/hospital/"
    wst = client.post(base + "scales/wst", headers=headers, json={
        "patient_id": patient_id, "elapsed_sec": 4.8, "swallow_count": 1, "choking_level": "none",
    })
    assert wst.status_code == 200 and wst.json()["wst_grade"] == 1
    vvst = client.post(base + "scales/vvst-fois", headers=headers, json={
        "patient_id": patient_id, "matrix_results": {"5": {"iddsi2": {"safety_issue": False, "efficiency_issue": False}}},
        "recommended_iddsi_liquid": 2, "recommended_bolus_ml": 5, "fois_level": 5,
    })
    assert vvst.status_code == 200 and vvst.json()["fois_level"] == 5
    draft = vvst.json()["prescription_draft"]
    last = client.get(f"{base}patients/{patient_id}/profile", headers=headers).json()["prescription_history"]
    rx = client.post(base + "prescriptions", headers=headers, json={
        "patient_id": patient_id, "iddsi_liquid_level": draft["iddsi_liquid_level"],
        "bolus_limit_ml": draft["bolus_limit_ml"], "iddsi_food_level": 5, "ctar_sets_per_day": 3,
        "ctar_reps_per_set": 5, "ctar_hold_sec": 5, "followup_date": "2027-01-15 09:00",
        "doctor_note": "工作流测试签发",
    })
    assert rx.status_code == 200, rx.text
    receipt = rx.json()
    assert receipt["version_id"] == max([r["version_id"] for r in last], default=0) + 1
    assert receipt["multi_terminal_preview"]["elderly_04_headline"]
    assert receipt["multi_terminal_preview"]["family_27_200ml_scoops"]
    reply = client.post(f"{queue}/{ticket['alert_id']}/reply", headers=headers, json={
        "reply_text": "Batch 3 演示回访", "close_ticket": True,
    })
    assert reply.status_code == 200 and reply.json()["synced_to_family_28"]
    refreshed = next(t for t in client.get(queue, headers=headers).json()["tickets"] if t["alert_id"] == ticket["alert_id"])
    assert refreshed["workflow_stage"] == "CLOSED"
    with SessionLocal() as db:
        assert db.query(CareMessage).filter_by(patient_id=patient_id, content_text="Batch 3 演示回访").one().sender_role == "nurse"


def test_batch4_professional_context_and_nurse_isolation(client: TestClient):
    from app.database import SessionLocal
    from app.models import SwallowSession

    with SessionLocal() as db:
        demo = db.query(SwallowSession).filter_by(session_code="SC-20261120-03").one()
        patient_id, session_id = demo.patient_id, demo.id

    doctor = _headers(_login(client, "doctor")["access_token"])
    nurse = _headers(_login(client, "nurse")["access_token"])
    slp = _headers(_login(client, "slp")["access_token"])
    base = "/api/v1/hospital"
    waveforms = f"{base}/sessions/{session_id}/waveforms"
    audit = f"{base}/sessions/{session_id}/review-audit?professional=true"
    assessment = f"{base}/patients/{patient_id}/assessment?session_id={session_id}"
    assert client.get("/console/professional.js").status_code == 200
    assert client.get(waveforms, headers=nurse).status_code == 200
    for path in (assessment, audit, waveforms + "?professional=true", base + "/research/export?professional=true"):
        assert client.get(path, headers=nurse).status_code == 403
    assert client.get(assessment, headers=doctor).json()["session_id"] == session_id
    assert client.get(assessment.replace(f"/patients/{patient_id}/", f"/patients/{patient_id + 1}/"), headers=doctor).status_code == 404
    scope = client.get(waveforms + "?professional=true", headers=slp).json()
    assert len(scope["clips"]) == 3 and scope["is_simulated"] is True
    first = scope["clips"][0]
    assert first["event_metrics"]["emd_ms"] == 590
    assert first["event_metrics"]["wet_voice_sec"] == 3.30
    review_path = f"{base}/waveforms/{first['clip_id']}/review"
    data = {"grade_code": "wet_voice", "onset_sec": 1.234, "offset_sec": 3.567, "recomputed_ptt_s": 2.333, "reviewer_note": "专业页手工边界"}
    assert client.post(review_path, headers=nurse, json=data).status_code == 403
    result = client.post(review_path, headers=slp, json=data)
    assert result.status_code == 200 and result.json()["review_status"] == "wet_voice"
    item = client.get(audit, headers=doctor).json()[0]
    assert item["clip_id"] == first["clip_id"] and item["to_status"] == "wet_voice"
    assert (item["onset_sec"], item["offset_sec"], item["recomputed_ptt_s"]) == (1.234, 3.567, 2.333)


def test_batch4_structured_research_exports(client: TestClient):
    headers = _headers(_login(client, "doctor")["access_token"])
    url = "/api/v1/hospital/research/export?professional=true"
    response = client.get(url, headers=headers).json()
    assert response["pii_scrubbed"] and response["records"]
    blocked = {"full_name", "phone_masked", "openid", "patient_code", "diagnosis", "session_code", "workstation_id"}
    assert not any(blocked.intersection(record) for record in response["records"])
    filtered = client.get(url + "&exclude_simulated=true", headers=headers).json()
    assert not any(record["is_simulated"] for record in filtered["records"])
    csv = client.get(url + "&fmt=csv", headers=headers)
    assert csv.status_code == 200 and csv.headers["content-type"].startswith("text/csv")
    assert "patient_uuid" in csv.text.splitlines()[0]
    assert not any(field in csv.text.splitlines()[0].split(",") for field in blocked)


def test_object_level_authorization_blocks_unbound_accounts(client: TestClient):
    """对象级授权：未绑定的新账号不能读写他人患者/设备；医护不能越过机构边界；演示身份切换不能冒充他人。"""
    stranger = client.post("/api/v1/auth/wx-login", json={"wx_code": "stranger-object-authz", "accept_consent": True})
    assert stranger.status_code == 200
    h = _headers(stranger.json()["access_token"])
    pid = _login(client, "patient")["user"]["default_patient_id"]

    for path in (
        f"/api/v1/patient/{pid}/home",
        f"/api/v1/family/{pid}/dashboard",
        f"/api/v1/family/{pid}/alerts",
        f"/api/v1/family/{pid}/care-circle",
        f"/api/v1/family/{pid}/followup-and-chat",
        "/api/v1/devices/NS-0108/self-check",
        "/api/v1/devices/NS-0108/protection",
        "/api/v1/portal/records/1/report",
    ):
        assert client.get(path, headers=h).status_code == 403, path

    assert client.post("/api/v1/family/voice-push", headers=h, json={
        "patient_id": pid, "content_text": "越权语音", "audio_duration_sec": 3,
    }).status_code == 403
    assert client.post("/api/v1/family/care-circle/invite", headers=h, json={
        "patient_id": pid, "member_name": "越权成员", "relation_role": "collab_family", "relation_label": "陌生人",
    }).status_code == 403
    assert client.post("/api/v1/devices/NS-0108/unbind", headers=h).status_code == 403
    assert client.post("/api/v1/devices/NS-0108/simulate-state", headers=h, json={"action": "simulate_detach"}).status_code == 403
    assert client.get("/api/v1/portal/devices", headers=h).json()["total"] == 0
    assert client.get("/api/v1/portal/records", headers=h).json()["total"] == 0

    # 设备仍归属原患者
    fam = _headers(_login(client, "family")["access_token"])
    assert client.get("/api/v1/devices/NS-0108/self-check", headers=fam).json()["patient_id"] == pid

    # 医护按机构隔离：#0119 属于课题组机构，康复中心医生不可见
    doctor = _headers(_login(client, "doctor")["access_token"])
    triage = client.get("/api/v1/hospital/triage", headers=doctor).json()["patients"]
    assert "#0119" not in {p["patient_code"] for p in triage}
    from app.database import SessionLocal
    from app.models import Patient
    with SessionLocal() as db:
        other_org_pid = db.query(Patient).filter_by(patient_code="#0119").one().id
    assert client.get(f"/api/v1/hospital/patients/{other_org_pid}/profile", headers=doctor).status_code == 403
    admin = _headers(_login(client, "admin")["access_token"])
    assert client.get(f"/api/v1/hospital/patients/{other_org_pid}/profile", headers=admin).status_code == 200

    # 非演示账号不能通过 switch-mode 拿到他人令牌
    switched = client.post("/api/v1/auth/switch-mode", headers=h, json={"target_role": "patient"})
    assert switched.status_code == 403


def test_production_guards(monkeypatch, client: TestClient):
    """生产环境：拒绝占位 wx_code 登录、演示切换与故障模拟；默认 JWT 密钥启动即失败。"""
    import subprocess
    import sys
    from app.routers import auth as auth_router, devices as devices_router

    fam_token = _login(client, "family")["access_token"]
    monkeypatch.setattr(auth_router, "APP_ENV", "production")
    monkeypatch.setattr(devices_router, "APP_ENV", "production")
    resp = client.post("/api/v1/auth/wx-login", json={"wx_code": "any-string", "accept_consent": True})
    assert resp.status_code in {501, 503}
    assert client.post("/api/v1/auth/switch-mode", headers=_headers(fam_token), json={"target_role": "patient"}).status_code == 403
    assert client.post(
        "/api/v1/devices/NS-0108/simulate-state", headers=_headers(fam_token), json={"action": "simulate_detach"}
    ).status_code == 403
    script = (
        "import os; os.environ['SWALLOWCARE_ENV']='production';"
        "os.environ.pop('JWT_SECRET_KEY', None);"
        "import app.config"
    )
    proc = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True)
    assert proc.returncode != 0 and "JWT_SECRET_KEY" in proc.stderr
    script_ok = (
        "import os; os.environ['SWALLOWCARE_ENV']='production';"
        "os.environ['JWT_SECRET_KEY']='x'*48;"
        "import app.config"
    )
    assert subprocess.run([sys.executable, "-c", script_ok], capture_output=True, text=True).returncode == 0


@pytest.fixture
def phase1_scope(client):
    from uuid import uuid4

    from app.database import SessionLocal
    from app.models import Device, Organization, Patient

    suffix = uuid4().hex[:10]
    with SessionLocal() as db:
        orgs = [Organization(org_code=f"PH1-{suffix}-{i}", org_name=f"测试机构 {i}") for i in range(2)]
        db.add_all(orgs)
        db.flush()
        patients = [
            Patient(patient_uuid=str(uuid4()), patient_code=f"PH1-{suffix}-{i}",
                    full_name="测试受试者", call_name="演示称呼", diagnosis="测试档案",
                    organization_id=org.id)
            for i, org in enumerate(orgs)
        ]
        db.add_all(patients)
        db.flush()
        devices = [
            Device(device_sn=f"PH1-{suffix.upper()}-{i}", patient_id=patient.id,
                   organization_id=patient.organization_id)
            for i, patient in enumerate(patients)
        ]
        db.add_all(devices)
        db.commit()
        return tuple((org.id, patient.id, device.device_sn) for org, patient, device in zip(orgs, patients, devices))


def _phase1_user(
    role, *, org_id=None, badge=False, patient_id=None, device_sn=None, medical=False,
    display_name=None, relation_role=None, relation_label=None,
):
    from uuid import uuid4

    from app.database import SessionLocal
    from app.models import CareBinding, User
    from app.security import create_access_token

    with SessionLocal() as db:
        user = User(openid=f"phase1-{uuid4().hex}", role=role, display_name=display_name or f"测试 {role}",
                    organization_id=org_id, badge_verified=badge)
        db.add(user)
        db.flush()
        if patient_id is not None:
            db.add(CareBinding(
                user_id=user.id, patient_id=patient_id, device_sn=device_sn,
                relation_role=relation_role or role,
                relation_label=relation_label or "测试绑定",
                can_view_medical=medical,
            ))
        db.commit()
        return _headers(create_access_token(user.id, user.role, user.openid))


def _phase1_session(db, patient_id, device_sn, suffix, **fields):
    from uuid import uuid4

    from app.models import SwallowSession

    session = SwallowSession(session_code=f"PH1-{suffix}-{uuid4().hex[:8]}", patient_id=patient_id, device_sn=device_sn,
                             meal_slot="bedside_test", meal_label="测试会话", **fields)
    db.add(session)
    db.flush()
    return session


def test_phase1_portal_overview_scopes_all_session_data(client, phase1_scope):
    from datetime import datetime, timedelta

    from app.database import SessionLocal
    from app.models import Device

    (_, patient_id, device_sn), (_, former_patient_id, other_device_sn) = phase1_scope
    with SessionLocal() as db:
        device = db.query(Device).filter_by(device_sn=device_sn).one()
        device.patient_id = former_patient_id
        _phase1_session(db, former_patient_id, device_sn, "old", started_at=datetime.now())
        db.flush()
        device.patient_id = patient_id
        current = _phase1_session(db, patient_id, device_sn, "current",
                                  started_at=datetime.now() - timedelta(minutes=1)).id
        _phase1_session(db, patient_id, other_device_sn, "other-device")
        db.commit()

    path = "/api/v1/portal/overview"
    caregiver = _phase1_user("family", patient_id=patient_id, device_sn=device_sn, medical=True)
    overview = client.get(path, params={"device_sn": device_sn}, headers=caregiver).json()
    assert overview["device_summary"]["device_sn"] == device_sn
    assert overview["record_count"] == 1
    assert overview["latest_analysis"]["session_id"] == current
    assert [point["session_id"] for point in overview["trend_preview"]] == [current]

    stranger = _phase1_user("family")
    for headers, params in ((stranger, {}), (stranger, {"device_sn": device_sn}),
                            (caregiver, {"device_sn": other_device_sn})):
        response = client.get(path, headers=headers, params=params)
        assert response.status_code == 200
        payload = response.json()
        assert payload["device_summary"] is None
        assert payload["record_count"] == 0
        assert payload["latest_analysis"] is None
        assert payload["trend_preview"] == []


def test_phase1_medical_permission_and_report_projection(client, phase1_scope):
    from app.database import SessionLocal

    (org_id, patient_id, device_sn), _ = phase1_scope
    report_data = {
        "summary": "测试纯文字摘要", "swallow_event_count": 0, "avg_duration_s": 0.0,
        "avg_interval_s": {"unexpected": "非汇总指标"},
        "events": [{"preview_channels": {"audio_db": [0, 1]}}],
        "preview_channels": {"times": [0]},
        "full_name": "测试全名", "phone": "测试号码", "openid": "测试账号标识",
        "metadata": {"full_name": "测试资料"},
    }
    with SessionLocal() as db:
        session_id = _phase1_session(db, patient_id, device_sn, "report",
                                     report_summary_json=json.dumps(report_data)).id
        db.commit()
    portal = "/api/v1/portal"
    report_path = f"{portal}/records/{session_id}/report"
    family = _phase1_user("family", patient_id=patient_id, device_sn=device_sn)
    unverified = _phase1_user("doctor", org_id=org_id)
    for headers in (family, unverified):
        assert client.get(report_path, headers=headers).status_code == 403
        assert client.get(f"{portal}/records", params={"device_sn": device_sn}, headers=headers).json()["total"] == 0
        assert client.get(f"{portal}/trends", params={"device_sn": device_sn}, headers=headers).json()["point_count"] == 0
        overview = client.get(f"{portal}/overview", params={"device_sn": device_sn}, headers=headers).json()
        assert overview["record_count"] == 0 and overview["latest_analysis"] is None and not overview["trend_preview"]
    family_base = f"/api/v1/family/{patient_id}"
    for endpoint in ("dashboard", "trends", f"sessions/{session_id}", "followup-and-chat"):
        assert client.get(f"{family_base}/{endpoint}", headers=family).status_code == 403
    assert client.get(f"{family_base}/care-circle", headers=family).status_code == 200

    family_medical = _phase1_user("family", patient_id=patient_id, device_sn=device_sn, medical=True)
    patient = _phase1_user("patient", patient_id=patient_id, device_sn=device_sn, medical=True)
    for headers in (family_medical, patient):
        response = client.get(report_path, headers=headers)
        assert response.status_code == 200
        payload = response.json()
        assert payload["workstation_report"] == {
            "summary": "测试纯文字摘要", "swallow_event_count": 0, "avg_duration_s": 0.0,
        }
        assert payload["session_id"] == session_id and "v1_core_metrics" in payload
    assert client.get(f"{family_base}/sessions/{session_id}", headers=family_medical).status_code == 200
    doctor = _phase1_user("doctor", org_id=org_id, badge=True)
    assert client.get(report_path, headers=doctor).json()["workstation_report"] == report_data


def test_phase1_raw_files_share_institution_and_download_guards(client, phase1_scope, tmp_path, monkeypatch):
    from hashlib import sha256

    from app import security
    from app.database import SessionLocal
    from app.models import RawDataFile
    from app.routers import workstation

    (org_id, patient_id, device_sn), (other_org_id, other_patient_id, other_device_sn) = phase1_scope
    files = {f"RAW-{device_sn}": (org_id, patient_id, device_sn),
             f"RAW-{other_device_sn}": (other_org_id, other_patient_id, other_device_sn)}
    own_code, other_code = files
    content = b"phase1 synthetic raw file"
    monkeypatch.setattr(workstation, "RAW_STORAGE_DIR", tmp_path)
    with SessionLocal() as db:
        for code, (organization_id, subject_id, serial) in files.items():
            db.add(RawDataFile(file_code=code, organization_id=organization_id, patient_id=subject_id,
                               device_sn=serial, file_name="test.bin", storage_uri="local://test.bin",
                               is_simulated=True, sha256_checksum=sha256(content).hexdigest()))
            (tmp_path / f"{code}.bin").write_bytes(content)
        db.commit()

    path = "/api/v1/admin/raw-files"
    download = "/api/v1/workstation/raw-files/{}/download"
    doctor = _phase1_user("doctor", org_id=org_id, badge=True)
    nurse = _phase1_user("nurse", org_id=org_id, badge=True)
    researcher = _phase1_user("researcher", org_id=other_org_id)
    unverified = _phase1_user("doctor", org_id=org_id)
    for headers in (doctor, nurse):
        assert {row["file_code"] for row in client.get(path, headers=headers).json()["files"]} == {own_code}
        assert client.get(path, params={"device_sn": other_device_sn}, headers=headers).json()["files"] == []
        assert client.get(download.format(own_code), headers=headers).content == content
        assert client.get(download.format(other_code), headers=headers).status_code == 403
    assert {row["file_code"] for row in client.get(path, headers=researcher).json()["files"]} == {other_code}
    assert client.get(download.format(own_code), headers=researcher).status_code == 403
    assert client.get(download.format(other_code), headers=researcher).content == content
    assert client.get(path, headers=unverified).json()["files"] == []
    assert client.get(download.format(own_code), headers=unverified).status_code == 403
    admin = _headers(_login(client, "admin")["access_token"])
    assert {own_code, other_code} <= {row["file_code"] for row in client.get(path, headers=admin).json()["files"]}
    assert client.get(download.format(other_code), headers=admin).content == content
    assert client.get(download.format(own_code), headers=WORKSTATION_HEADERS).content == content
    monkeypatch.setattr(security, "WORKSTATION_API_KEY", "")
    assert client.get(download.format(own_code), headers={"X-Workstation-Key": ""}).status_code == 401


def test_phase1_workstation_raw_file_link_immutable(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import RawDataFile

    (org_id, patient_id, device_sn), (_, other_patient_id, other_device_sn) = phase1_scope
    code = f"RAW-{device_sn}"
    with SessionLocal() as db:
        db.add(RawDataFile(file_code=code, organization_id=org_id, patient_id=patient_id,
                           device_sn=device_sn, file_name="binding.bin", storage_uri="local://binding.bin",
                           sha256_checksum="0" * 64, is_simulated=True))
        db.commit()
    path = "/api/v1/workstation/results/ingest"
    body = {"device_sn": device_sn, "patient_id": patient_id, "idempotency_key": f"{code}-initial",
            "raw_file_code": code, "swallow_event_count": 0, "avg_duration_s": 0, "is_simulated": True}

    def ingest(**changes):
        return client.post(path, headers=WORKSTATION_HEADERS, json={**body, **changes})

    assert ingest(device_sn=other_device_sn).status_code == 409
    assert ingest(patient_id=other_patient_id).status_code == 409
    result = ingest()
    assert result.status_code == 200, result.text
    linked_session = result.json()["session_id"]
    retry = ingest()
    assert retry.status_code == 200 and retry.json()["deduplicated"]
    assert retry.json()["session_id"] == linked_session
    assert ingest(idempotency_key=f"{code}-other-session").status_code == 409
    assert ingest(patient_id=other_patient_id).status_code == 409
    with SessionLocal() as db:
        raw = db.query(RawDataFile).filter_by(file_code=code).one()
        assert (raw.session_id, raw.patient_id, raw.device_sn) == (linked_session, patient_id, device_sn)


def test_phase1_raw_file_claim_is_atomic_under_concurrency(client, phase1_scope):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from app.database import SessionLocal
    from app.models import RawDataFile, SwallowSession

    (org_id, patient_id, device_sn), _ = phase1_scope
    code = f"RAW-ATOMIC-{device_sn}"
    with SessionLocal() as db:
        db.add(RawDataFile(file_code=code, organization_id=org_id, patient_id=patient_id,
                           device_sn=device_sn, file_name="atomic.bin", storage_uri="local://atomic.bin",
                           sha256_checksum="1" * 64, is_simulated=True))
        db.commit()

    gate = Barrier(2, timeout=5)
    url = "/api/v1/workstation/results/ingest"

    def ingest(key):
        gate.wait()
        return client.post(url, headers=WORKSTATION_HEADERS, json={
            "device_sn": device_sn,
            "patient_id": patient_id,
            "idempotency_key": key,
            "raw_file_code": code,
            "swallow_event_count": 0,
            "avg_duration_s": 0,
            "is_simulated": True,
        })

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = [future.result() for future in (
            executor.submit(ingest, f"{code}-claim-a"),
            executor.submit(ingest, f"{code}-claim-b"),
        )]
    assert sorted(result.status_code for result in results) == [200, 409]
    winning_session = next(result.json()["session_id"] for result in results if result.status_code == 200)
    with SessionLocal() as db:
        raw = db.query(RawDataFile).filter_by(file_code=code).one()
        assert raw.session_id == winning_session
        assert db.query(SwallowSession).filter(
            SwallowSession.idempotency_key.in_([f"{code}-claim-a", f"{code}-claim-b"])
        ).count() == 1


def test_phase1_review_signatures_and_calibration(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import WaveformClip

    (org_id, patient_id, device_sn), _ = phase1_scope
    with SessionLocal() as db:
        empty_id = _phase1_session(db, patient_id, device_sn, "no-clip").id
        session_id = _phase1_session(db, patient_id, device_sn, "review",
                                     total_swallows=5, abnormal_event_count=2).id
        suspect, normal = [
            WaveformClip(clip_code=f"P1-{device_sn[-12:]}-{category}", session_id=session_id,
                         patient_id=patient_id, trigger_time_label="00:00:00", window_sec=2.5,
                         ai_category=category, ai_summary="测试片段", channels_json="{}")
            for category in ("wet_cough", "normal")
        ]
        db.add_all([suspect, normal])
        db.flush()
        suspect_id, normal_id = suspect.id, normal.id
        db.commit()
    doctor = _phase1_user("doctor", org_id=org_id, badge=True, display_name="测试医师")
    slp = _phase1_user("slp", org_id=org_id, badge=True, display_name="测试治疗师")
    nurse = _phase1_user("nurse", org_id=org_id, badge=True)
    admin = _headers(_login(client, "admin")["access_token"])
    base = "/api/v1/hospital"
    assessment_path = f"{base}/patients/{patient_id}/assessment"
    audit_path = f"{base}/sessions/{session_id}/review-audit"

    def assess(target=session_id):
        response = client.get(assessment_path, params={"session_id": target}, headers=doctor)
        assert response.status_code == 200, response.text
        return response.json()

    def review(headers, clip_id=suspect_id, **payload):
        return client.post(f"{base}/waveforms/{clip_id}/review", headers=headers, json=payload)

    assert assess(empty_id)["ai_review_badge"] == "暂无波形切片"
    assert assess()["ai_review_badge"] == "AI 初筛待复核"
    assert review(nurse, decision="confirmed_high_risk").status_code == 403
    assert review(nurse, grade_code="artifact").status_code == 403
    for bounds in ({"onset_sec": 1}, {"offset_sec": 2}, {"onset_sec": -1, "offset_sec": 2},
                   {"onset_sec": 1, "offset_sec": 2.501}, {"onset_sec": 2, "offset_sec": 2},
                   {"onset_sec": 2, "offset_sec": 1}, {"recomputed_ptt_s": 1}):
        assert review(doctor, grade_code="artifact", **bounds).status_code == 422
    assert client.get(audit_path, headers=doctor).json() == []

    assert review(slp, decision="artifact_dismissed", onset_sec=0.25, offset_sec=2.5,
                  recomputed_ptt_s=9.0).status_code == 200
    audited = client.get(audit_path, headers=doctor).json()[0]
    assert audited["recomputed_ptt_s"] == 2.25
    data = assess()
    assert (data["raw_suspected_count"], data["suspected_count"], data["valid_count"]) == (2, 1, 4)
    assert data["ai_review_badge"] == "AI 初筛待复核"
    assert review(admin, normal_id, grade_code="delay").status_code == 200
    with SessionLocal() as db:
        assert not db.get(WaveformClip, normal_id).reviewed_by_doctor
    assert assess()["ai_review_badge"] == "单方已复核待双签"
    assert assess()["suspected_count"] == 2

    assert review(doctor, grade_code="normal").status_code == 200
    assert review(slp, normal_id, grade_code="wet_voice").status_code == 200
    assert assess()["ai_review_badge"] == "单方已复核待双签"
    assert review(doctor, normal_id, grade_code="wet_voice").status_code == 200
    data = assess()
    assert data["ai_review_badge"] == "MDT 已复核双签"
    assert (data["raw_suspected_count"], data["suspected_count"], data["valid_count"]) == (2, 2, 3)
    assert "疑似吞咽异常 2 次" in data["conclusion_headline"]
    with SessionLocal() as db:
        for clip_id in (suspect_id, normal_id):
            clip = db.get(WaveformClip, clip_id)
            assert (clip.reviewed_by_slp, clip.reviewed_by_doctor) == ("测试治疗师", "测试医师")


def test_phase2_workstation_missing_measurements_and_report_metadata(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import SwallowSession

    (org_id, patient_id, device_sn), _ = phase1_scope
    body = {"device_sn": device_sn, "idempotency_key": f"{device_sn}-no-metrics",
            "swallow_event_count": 0, "avg_duration_s": 0}
    url = "/api/v1/workstation/results/ingest"
    response = client.post(url, headers=WORKSTATION_HEADERS, json=body)
    assert response.status_code == 200, response.text
    session_id = response.json()["session_id"]
    with SessionLocal() as db:
        session = db.get(SwallowSession, session_id)
        for name in ("smooth_rate_pct", "swallow_grade", "safety_score", "latency_ms",
                     "total_duration_s", "symmetry_pct", "wet_voice_hfr"):
            assert getattr(session, name) is None
    doctor = _phase1_user("doctor", org_id=org_id, badge=True)
    assessment = client.get(f"/api/v1/hospital/patients/{patient_id}/assessment", headers=doctor).json()
    assert assessment["safety_score"] is None
    assert all(metric["value"] is None and metric["abnormal"] is None for metric in assessment["biomarkers"])
    portal = client.get(f"/api/v1/portal/records/{session_id}/report", headers=doctor).json()
    assert all(value is None for value in portal["extended_metrics"].values())
    assert portal["v1_core_metrics"]["avg_duration_s"] == 0
    admin = _headers(_login(client, "admin")["access_token"])
    summaries = "/api/v1/cloud-hub/summary"
    result = client.get(summaries, headers=admin)
    report = next(row for row in result.json()["recent_reports"] if row["reportId"] == response.json()["session_code"])
    assert report["rawFileAvailable"] is False
    for name in ("rawId", "checksum", "rawSizeMB", "status", "maxDurationSec", "muscleResponseSec", "residueSound"):
        assert report[name] is None
    assert report["swallowCount"] == report["avgDurationSec"] == 0

    reported = client.post(url, headers=WORKSTATION_HEADERS, json={
        **body, "idempotency_key": f"{device_sn}-with-metrics", "avg_emd_ms": 0, "smooth_rate_pct": 0,
        "max_duration_s": 1.25, "status": "attention", "avg_ptt_s": 9.0,
    })
    assert reported.status_code == 200, reported.text
    listed = client.get(summaries, headers=admin).json()["recent_reports"]
    report = next(row for row in listed if row["reportId"] == reported.json()["session_code"])
    assert (report["status"], report["maxDurationSec"], report["muscleResponseSec"]) == ("attention", 1.25, 0)


def test_phase2_unsigned_prescription_is_pending_and_concurrent_issues_serialize(client, phase1_scope):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from app.database import SessionLocal
    from app.models import Prescription

    (org_id, patient_id, device_sn), _ = phase1_scope
    family = _phase1_user("family", patient_id=patient_id, device_sn=device_sn, medical=True)
    doctor = _phase1_user("doctor", org_id=org_id, badge=True, display_name="签发测试")
    with SessionLocal() as db:
        unsigned = Prescription(patient_id=patient_id, version_id=1, is_active=True)
        db.add(unsigned)
        db.commit()
        assert unsigned.signed_by_doctor == unsigned.signed_by_slp == ""
    diet = f"/api/v1/patient/{patient_id}/diet-guide"
    before = client.get(diet, headers=family).json()
    assert before["has_active_prescription"] is False and before["version_id"] is None
    assert before["diet_guide"] is None and "等待" in before["message"]
    ctar = client.get(f"/api/v1/patient/{patient_id}/ctar-plan", headers=family).json()
    assert ctar["sets_target"] is None and ctar["hold_sec"] is None
    assert client.post(f"/api/v1/patient/{patient_id}/ctar-complete", headers=family).status_code == 409
    family_calc = client.get(f"/api/v1/family/{patient_id}/thickener-calculator", headers=family).json()
    assert family_calc["locked_prescription_version"] is None and family_calc["calculator"] is None

    gate = Barrier(2, timeout=5)
    payload = {
        "patient_id": patient_id, "iddsi_liquid_level": 2, "iddsi_food_level": 5, "bolus_limit_ml": 5,
        "ctar_sets_per_day": 3, "ctar_reps_per_set": 5, "ctar_hold_sec": 5, "followup_date": "2027-01-15 09:00",
    }

    def issue():
        gate.wait()
        response = client.post("/api/v1/hospital/prescriptions", headers=doctor, json=payload)
        assert response.status_code == 200, response.text
        return response.json()["version_id"]

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = [executor.submit(issue) for _ in range(2)]
        assert sorted(result.result() for result in results) == [2, 3]
    with SessionLocal() as db:
        active = db.query(Prescription).filter_by(patient_id=patient_id, is_active=True).one()
        assert (active.version_id, active.signed_by_doctor) == (3, "签发测试")
    after = client.get(diet, headers=family).json()
    assert after["has_active_prescription"] is True and after["version_id"] == 3 and after["diet_guide"]


def test_phase2_archive_retries_missing_bytes_integrity_and_filename(client, phase1_scope, tmp_path, monkeypatch):
    from base64 import b64encode
    from hashlib import sha256
    from urllib.parse import quote

    from app.database import SessionLocal
    from app.models import AuditLog
    from app.routers import workstation

    (_, _, device_sn), (_, _, other_sn) = phase1_scope
    monkeypatch.setattr(workstation, "RAW_STORAGE_DIR", tmp_path)
    content, other_content = b"raw-archive", b"another-file"
    filename = "采集\r\n记录.csv"
    body = {"device_sn": device_sn, "idempotency_key": f"{device_sn}-raw", "file_format": "csv",
            "file_name": filename, "expected_sha256": sha256(content).hexdigest(),
            "content_base64": b64encode(content).decode()}

    def upload(**changes):
        return client.post("/api/v1/workstation/raw-files/upload", json={**body, **changes}, headers=WORKSTATION_HEADERS)

    stored = upload()
    assert stored.status_code == 200, stored.text
    code = stored.json()["file_code"]
    assert upload().json()["deduplicated"] is True
    assert upload(device_sn=other_sn).status_code == 409
    assert upload(expected_sha256=sha256(other_content).hexdigest(),
                  content_base64=b64encode(other_content).decode()).status_code == 409
    assert upload(content_base64=b64encode(other_content).decode()).status_code == 422
    download = f"/api/v1/workstation/raw-files/{code}/download"
    response = client.get(download, headers=WORKSTATION_HEADERS)
    assert response.status_code == 200 and response.content == content
    header = response.headers["content-disposition"]
    assert f"filename*=UTF-8''{quote('采集__记录.csv')}" in header
    assert 'filename="' in header and header.isascii() and "\r" not in header and "\n" not in header
    assert response.headers["x-content-sha256"] == sha256(content).hexdigest()

    archive = tmp_path / f"{code}.csv"
    archive.write_bytes(other_content)
    assert client.get(download, headers=WORKSTATION_HEADERS).status_code == 409
    archive.unlink()
    assert client.get(download, headers=WORKSTATION_HEADERS).status_code == 404
    with SessionLocal() as db:
        audits = db.query(AuditLog).filter_by(action="raw_file_download", resource_code=code).order_by(AuditLog.id).all()
        assert [record.status for record in audits] == ["success", "integrity_mismatch", "missing_file"]

    monkeypatch.setattr(workstation, "MAX_RAW_UPLOAD_BYTES", 2)
    assert upload(idempotency_key=f"{device_sn}-large", expected_sha256=sha256(b"abc").hexdigest(),
                  content_base64="YWJj").status_code == 413
    assert list(tmp_path.iterdir()) == []


def test_phase2_archive_cleans_files_when_commit_fails(client, phase1_scope, tmp_path, monkeypatch):
    from base64 import b64encode
    from hashlib import sha256

    from sqlalchemy import event

    from app.database import SessionLocal
    from app.models import RawDataFile
    from app.routers import workstation

    (_, _, device_sn), _ = phase1_scope
    monkeypatch.setattr(workstation, "RAW_STORAGE_DIR", tmp_path)
    key, content = f"{device_sn}-reject-commit", b"test cleanup"

    def fail_commit(session):
        assert any(tmp_path.glob("RAW-*"))
        raise RuntimeError("test commit failure")

    event.listen(SessionLocal.class_, "before_commit", fail_commit)
    try:
        with pytest.raises(RuntimeError, match="test commit failure"):
            client.post("/api/v1/workstation/raw-files/upload", headers=WORKSTATION_HEADERS, json={
                "device_sn": device_sn, "idempotency_key": key, "file_name": "capture.bin",
                "expected_sha256": sha256(content).hexdigest(), "content_base64": b64encode(content).decode(),
            })
    finally:
        event.remove(SessionLocal.class_, "before_commit", fail_commit)
    assert list(tmp_path.iterdir()) == []
    with SessionLocal() as db:
        assert db.query(RawDataFile).filter_by(idempotency_key=key).first() is None


def test_phase2_environment_and_production_empty_database(tmp_path):
    import subprocess
    import sys

    env = {
        **os.environ, "JWT_SECRET_KEY": "x" * 48, "SWALLOWCARE_ENV": " Production ",
        "CLOUD_SIGNAL_ANALYSIS_ENABLED": "false", "V2_TELEMETRY_ENABLED": "false",
        "DATABASE_URL": f"sqlite:///{tmp_path / 'production.db'}",
    }
    for updates, message in (
        ({"SWALLOWCARE_ENV": "unknown"}, "SWALLOWCARE_ENV"),
        ({"CLOUD_SIGNAL_ANALYSIS_ENABLED": "true"}, "CLOUD_SIGNAL_ANALYSIS_ENABLED"),
        ({"V2_TELEMETRY_ENABLED": "true"}, "V2_TELEMETRY_ENABLED"),
    ):
        result = subprocess.run([sys.executable, "-c", "import app.config"],
                                env={**env, **updates}, capture_output=True, text=True, timeout=15)
        assert result.returncode != 0 and message in result.stderr
    result = subprocess.run([sys.executable, "-c", """
from fastapi.testclient import TestClient
from app.database import SessionLocal
from app.main import app
from app.models import User, SwallowSession
with TestClient(app) as client, SessionLocal() as db:
    assert client.get('/health').status_code == 200
    assert db.query(User).count() == db.query(SwallowSession).count() == 0
"""], env=env, capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stderr


def test_phase2_stale_device_bindings_and_patient_organization(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import Patient

    (org_id, original_patient, device_sn), _ = phase1_scope
    scoped_family = _phase1_user("family", patient_id=original_patient, device_sn=device_sn, medical=True)
    admin = _headers(_login(client, "admin")["access_token"])
    self_check = f"/api/v1/devices/{device_sn}/self-check"
    assert client.get(self_check, headers=scoped_family).status_code == 200
    assert client.post(f"/api/v1/devices/{device_sn}/unbind", headers=admin).status_code == 200
    assert client.get(self_check, headers=scoped_family).status_code == 403
    new_family = _phase1_user("family")
    bound = client.post("/api/v1/devices/bind", headers=new_family, json={
        "device_sn": device_sn, "patient_full_name": "测试新患者", "patient_call_name": "测试",
        "gender": "男", "birth_year": 1960, "diagnosis": "测试",
    })
    assert bound.status_code == 200, bound.text
    assert "已自动激活" not in bound.json()["esim_status"]
    assert client.get(self_check, headers=new_family).json()["online_status"] == "offline"
    assert "birth_year" not in bound.json()["patient"]
    patient_id = bound.json()["patient"]["id"]
    assert patient_id != original_patient
    with SessionLocal() as db:
        assert db.get(Patient, patient_id).organization_id == org_id
        assert db.get(Patient, patient_id).birth_year is None

    assert client.get(self_check, headers=new_family).status_code == 200
    assert client.get(self_check, headers=scoped_family).status_code == 403

    collab_family = _phase1_user("family", patient_id=patient_id, device_sn=device_sn)
    self_invite_url = f"/api/v1/family/{patient_id}/self-invite"
    assert client.post(self_invite_url, headers=collab_family).status_code == 403
    assert client.post(self_invite_url, headers=admin).status_code == 403
    invite = client.post(self_invite_url, headers=new_family)
    assert invite.status_code == 200, invite.text
    invite_code = invite.json()["invite_code"]
    assert invite.json()["expires_at"].endswith("Z")
    assert invite.json()["expires_in_hours"] == 24
    with SessionLocal() as db:
        from app.models import PatientSelfInvite

        stored = (
            db.query(PatientSelfInvite)
            .filter(PatientSelfInvite.patient_id == patient_id)
            .order_by(PatientSelfInvite.id.desc())
            .first()
        )
        assert stored is not None
        assert stored.code_hash != invite_code
        assert len(stored.code_hash) == 64
        assert stored.used_at is None
    assert client.post("/api/v1/auth/accept-self-invite", json={
        "invite_code": invite_code, "accept_consent": True,
    }).status_code == 422
    assert client.post("/api/v1/auth/accept-self-invite", json={
        "invite_code": invite_code, "wx_code": "   ", "accept_consent": True,
    }).status_code == 400
    with SessionLocal() as db:
        from app.models import PatientSelfInvite

        stored = (
            db.query(PatientSelfInvite)
            .filter(PatientSelfInvite.patient_id == patient_id)
            .order_by(PatientSelfInvite.id.desc())
            .first()
        )
        assert stored is not None and stored.used_at is None
    assert client.post("/api/v1/auth/accept-self-invite", json={
        "invite_code": invite_code, "wx_code": "patient-self-consent", "accept_consent": False,
    }).status_code == 400
    self_wx_code = f"patient-self-{invite_code[:16]}"
    accepted = client.post("/api/v1/auth/accept-self-invite", json={
        "invite_code": invite_code, "display_name": "测试本人",
        "wx_code": self_wx_code, "accept_consent": True,
    })
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["user"]["role"] == "patient"
    assert accepted.json()["patient_id"] == patient_id
    assert accepted.json()["self_invite_accepted"] is True
    relogin = client.post("/api/v1/auth/wx-login", json={
        "wx_code": self_wx_code,
        "accept_consent": True,
    })
    assert relogin.status_code == 200, relogin.text
    assert relogin.json()["user"]["role"] == "patient"
    assert relogin.json()["user"]["default_patient_id"] == patient_id
    patient_user = _headers(accepted.json()["access_token"])
    assert client.post("/api/v1/auth/accept-self-invite", json={
        "invite_code": invite_code, "wx_code": self_wx_code, "accept_consent": True,
    }).status_code == 409
    assert client.post(self_invite_url, headers=new_family).status_code == 409
    home = client.get(f"/api/v1/patient/{patient_id}/home", headers=patient_user)
    assert home.status_code == 200
    assert home.json()["needs_birth_year"] is True
    me = client.get("/api/v1/auth/me", headers=patient_user)
    assert me.status_code == 200
    assert me.json()["profile"]["birth_year"] is None
    assert me.json()["profile"]["needs_birth_year"] is True
    assert me.json()["profile"]["birth_year_updated_at"] is None
    assert client.put(f"/api/v1/patient/{patient_id}/birth-year", headers=new_family, json={
        "birth_year": 1960,
    }).status_code == 403
    assert client.patch("/api/v1/auth/me/profile", headers=new_family, json={
        "birth_year": 1960,
    }).status_code == 403
    assert client.put(f"/api/v1/patient/{patient_id}/birth-year", headers=patient_user, json={
        "birth_year": 1800,
    }).status_code == 422

    with SessionLocal() as db:
        patient_uuid = db.get(Patient, patient_id).patient_uuid
        _phase1_session(db, patient_id, device_sn, "no-birth-year")
        db.commit()
    doctor = _phase1_user("doctor", org_id=org_id, badge=True)
    exported = client.get("/api/v1/hospital/research/export", headers=doctor).json()
    exported_row = next(row for row in exported["records"] if row["patient_uuid"] == patient_uuid)
    assert exported_row["birth_decade"] == ""

    updated = client.patch("/api/v1/auth/me/profile", headers=patient_user, json={
        "birth_year": 1960,
    })
    assert updated.status_code == 200, updated.text
    assert updated.json()["profile"]["birth_year"] == 1960
    assert updated.json()["profile"]["needs_birth_year"] is False
    assert updated.json()["profile"]["birth_year_updated_at"].endswith("Z")
    assert client.get("/api/v1/auth/me", headers=patient_user).json()["profile"]["birth_year"] == 1960
    assert client.get(f"/api/v1/patient/{patient_id}/home", headers=patient_user).json()["needs_birth_year"] is False
    legacy = client.put(f"/api/v1/patient/{patient_id}/birth-year", headers=patient_user, json={
        "birth_year": 1961,
    })
    assert legacy.status_code == 200, legacy.text
    assert legacy.json()["birth_year"] == 1961
    assert client.get("/api/v1/auth/me", headers=patient_user).json()["profile"]["birth_year"] == 1961

    from app.models import AuditLog

    with SessionLocal() as db:
        audit = (
            db.query(AuditLog)
            .filter(AuditLog.action == "patient_birth_year_update", AuditLog.resource_code == bound.json()["patient"]["patient_code"])
            .order_by(AuditLog.id.desc())
            .first()
        )
        assert audit is not None
        assert "1961" not in audit.detail_json
        assert "1960" not in audit.detail_json

    from datetime import timedelta

    from app.models import CareBinding, PatientSelfInvite
    from app.patient_invite import hash_invite_code
    from app.timeutil import utc_now

    with SessionLocal() as db:
        primary = db.query(CareBinding).filter(
            CareBinding.patient_id == patient_id,
            CareBinding.relation_role == "primary_family",
        ).one()
        second_code = "second-self-account-invite-code"
        expired_code = "expired-self-account-invite-code"
        db.add(PatientSelfInvite(
            patient_id=patient_id,
            invited_by_user_id=primary.user_id,
            code_hash=hash_invite_code(second_code),
            expires_at=utc_now() + timedelta(hours=1),
        ))
        db.add(PatientSelfInvite(
            patient_id=patient_id,
            invited_by_user_id=primary.user_id,
            code_hash=hash_invite_code(expired_code),
            expires_at=utc_now() - timedelta(minutes=1),
        ))
        db.commit()
    assert client.post("/api/v1/auth/accept-self-invite", json={
        "invite_code": second_code, "wx_code": "second-self-account", "accept_consent": True,
    }).status_code == 409
    assert client.post("/api/v1/auth/accept-self-invite", json={
        "invite_code": expired_code, "wx_code": "expired-self-account", "accept_consent": True,
    }).status_code == 410

    linked = client.get("/api/v1/auth/me", headers=scoped_family).json()["linked_patients"][0]
    assert linked["device_sn"] is None and linked["device_online"] == "offline"
    assert client.patch(f"/api/v1/admin/devices/{device_sn}/lifecycle", headers=admin,
                        json={"lifecycle_status": "retired"}).status_code == 200
    assert client.get(self_check, headers=new_family).status_code == 403


def test_phase2_alert_claim_atomic_terminal_and_unpaginated_counts(client, phase1_scope):
    from concurrent.futures import ThreadPoolExecutor
    from datetime import datetime, timedelta
    from threading import Barrier

    from app.database import SessionLocal
    from app.models import Alert

    (org_id, patient_id, device_sn), (_, other_id, other_sn) = phase1_scope
    with SessionLocal() as db:
        def alert(index, **fields):
            return Alert(alert_code=f"ALT-{phase1_scope[0][1]}-{index}", patient_id=patient_id,
                         device_sn=device_sn, title_family="测试", title_doctor="测试", detail_text="", **fields)

        oldest = alert("old", alert_type="wet_voice_aspiration", severity="high",
                       created_at=datetime.now() - timedelta(days=5))
        terminal = alert("terminal", alert_type="wet_voice_aspiration", severity="high", status="ARTIFACT_DISMISSED")
        db.add_all([oldest, terminal] + [alert(i, alert_type="electrode_detached", severity="high") for i in range(33)])
        db.add(Alert(alert_code=f"OUTSIDE-{other_id}", patient_id=other_id, device_sn=other_sn,
                     title_family="测试", title_doctor="测试", detail_text="",
                     alert_type="wet_voice_aspiration", severity="high"))
        db.commit()
        alert_id, terminal_id = oldest.id, terminal.id
    nurse = _phase1_user("nurse", org_id=org_id, badge=True)
    board = client.get("/api/v1/hospital/mdt-tickets", headers=nurse).json()
    assert board["total"] == 30 and board["pending_total"] == 34 and board["pending_high_risk"] == 1
    assert alert_id not in {item["alert_id"] for item in board["tickets"]}

    family = [_phase1_user("family", patient_id=patient_id, device_sn=device_sn, medical=True,
                           display_name=f"测试照护人{i}") for i in range(2)]
    gate = Barrier(2, timeout=5)
    url = f"/api/v1/family/alerts/{alert_id}/action"

    def claim(headers):
        gate.wait()
        result = client.post(url, headers=headers, json={"action": "claim"})
        assert result.status_code == 200, result.text
        return result.json()

    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = [executor.submit(claim, headers) for headers in family]
        claims = [future.result() for future in futures]
    assert sorted(item["locked_by_other"] for item in claims) == [False, True]
    assert claims[0]["claimed_by_name"] == claims[1]["claimed_by_name"]
    winning_headers = family[0 if not claims[0]["locked_by_other"] else 1]
    assert client.post(url, headers=winning_headers, json={"action": "resolve"}).json()["resolved"] is True
    for target in (url, f"/api/v1/family/alerts/{terminal_id}/action"):
        assert client.post(target, headers=winning_headers, json={"action": "claim"}).status_code == 409
    assert client.get("/api/v1/hospital/mdt-tickets", headers=nurse).json()["pending_high_risk"] == 0


def test_phase2_clinical_day_window_and_csv_text_escaping(client, phase1_scope):
    import csv
    import io
    from datetime import datetime, timedelta, timezone

    from app.database import SessionLocal
    from app.models import Patient

    (org_id, patient_id, device_sn), _ = phase1_scope
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    offset = timedelta(hours=8)
    midnight = (now + offset).replace(hour=0, minute=0, second=0, microsecond=0) - offset
    with SessionLocal() as db:
        db.get(Patient, patient_id).patient_uuid = "  =测试文本"
        _phase1_session(db, patient_id, device_sn, "yesterday", started_at=midnight - timedelta(seconds=1),
                        total_swallows=7, smooth_rate_pct=77)
        _phase1_session(db, patient_id, device_sn, "old", started_at=now - timedelta(days=15),
                        total_swallows=8, smooth_rate_pct=55)
        recent = _phase1_session(db, patient_id, device_sn, "today", started_at=midnight,
                                 total_swallows=2, smooth_rate_pct=0, latency_ms=-1.25, swallow_grade="\t测试文本")
        recent_id = recent.id
        db.commit()
    family = _phase1_user("family", patient_id=patient_id, device_sn=device_sn, medical=True)
    dashboard = client.get(f"/api/v1/family/{patient_id}/dashboard", headers=family).json()
    assert dashboard["kpi"]["total_swallows_today"] == 2
    assert dashboard["kpi"]["smooth_rate_pct"] == 0
    assert [item["session_id"] for item in dashboard["meal_timeline"]] == [recent_id]
    series = client.get("/api/v1/portal/trends?days=14", headers=family).json()["series"]
    assert len(series) == 2 and series[-1]["session_id"] == recent_id
    doctor = _phase1_user("doctor", org_id=org_id, badge=True)
    response = client.get("/api/v1/hospital/research/export?fmt=csv", headers=doctor)
    assert response.status_code == 200
    rows = list(csv.DictReader(io.StringIO(response.text)))
    row = next(row for row in rows if row["swallow_event_count"] == "2")
    assert row["patient_uuid"] == "'  =测试文本"
    assert row["swallow_grade"] == "'\t测试文本"
    assert row["latency_ms"] == "-1.25"


def test_phase2_real_markers_only_slice_explicitly_and_preserve_missing_channels(client, phase1_scope, monkeypatch):
    (_, _, device_sn), _ = phase1_scope
    stream = client.post("/api/v1/streams/register", headers=WORKSTATION_HEADERS, json={
        "device_sn": device_sn, "meal_slot": "bedside_test", "meal_label": "通道测试", "hw_ts_start_raw_u32": 0,
    })
    assert stream.status_code == 200, stream.text
    url = f"/api/v1/streams/{stream.json()['stream_code']}/markers"
    source = {"bolus_type": "water_5ml", "emg_frames": [
        {"hw_ts_u32": 1000000, "ch1_adc_int32": 20, "ch2_adc_int32": 10},
        {"hw_ts_u32": 1100000, "ch1_adc_int32": 24, "ch2_adc_int32": 12},
    ]}
    monkeypatch.setattr(config, "CLOUD_SIGNAL_ANALYSIS_ENABLED", False)
    pending = client.post(url, headers=WORKSTATION_HEADERS, json={
        "auto_slice_clips": True, "markers": [{**source, "raw_hw_ts_u32": 1000000}],
    }).json()
    assert pending["ingested_markers"] == 1 and pending["generated_clips"] == 0
    monkeypatch.setattr(config, "CLOUD_SIGNAL_ANALYSIS_ENABLED", True)
    sliced = client.post(url, headers=WORKSTATION_HEADERS, json={
        "auto_slice_clips": True, "markers": [{**source, "raw_hw_ts_u32": 2000000}],
    }).json()
    assert sliced["generated_clips"] == 1
    admin = _headers(_login(client, "admin")["access_token"])
    waveform = client.get(f"/api/v1/hospital/sessions/{stream.json()['session_id']}/waveforms", headers=admin).json()
    clip = waveform["clips"][0]
    assert clip["peak_pressure_kpa"] is None
    assert clip["channels"]["pressure_kpa"] == clip["channels"]["audio_db"] == []
    assert clip["channels"]["emg1_uv"]


def test_phase2_sqlite_migration_preserves_existing_rows_references_and_indexes(tmp_path):
    from sqlalchemy import create_engine, inspect

    from app.phase2_migration import _exec_add_column, upgrade

    engine = create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    with engine.begin() as connection:
        for ddl in (
            "CREATE TABLE swallow_sessions (\n id INTEGER PRIMARY KEY AUTOINCREMENT,\n smooth_rate_pct FLOAT NOT NULL DEFAULT 92.0\n)",
            "CREATE TABLE waveform_clips (\n id INTEGER PRIMARY KEY,\n session_id INTEGER REFERENCES swallow_sessions(id),\n peak_pressure_kpa FLOAT NOT NULL DEFAULT 39.0\n)",
            "CREATE TABLE prescriptions (\n id INTEGER PRIMARY KEY,\n signed_by_doctor VARCHAR(64) NOT NULL DEFAULT '演示',\n signed_by_slp VARCHAR(64) DEFAULT '演示'\n)",
            "CREATE INDEX clip_session_index ON waveform_clips(session_id)",
            "INSERT INTO swallow_sessions VALUES (1, 52.0), (3, 85.0)",
            "DELETE FROM swallow_sessions WHERE id=3",
            "INSERT INTO waveform_clips VALUES (2, 1, 34.0)",
            "INSERT INTO prescriptions VALUES (4, '既有签名', '')",
        ):
            connection.exec_driver_sql(ddl)
    try:
        upgrade(engine)
        upgrade(engine)
        with engine.begin() as connection:
            connection.exec_driver_sql("CREATE TABLE migration_probe (id INTEGER PRIMARY KEY)")
            _exec_add_column(connection, "sqlite", "ALTER TABLE migration_probe ADD COLUMN note TEXT NULL")
            _exec_add_column(connection, "sqlite", "ALTER TABLE migration_probe ADD COLUMN note TEXT NULL")
            assert connection.exec_driver_sql("SELECT * FROM swallow_sessions").one() == (1, 52.0)
            assert connection.exec_driver_sql("SELECT * FROM waveform_clips").one() == (2, 1, 34.0)
            assert connection.exec_driver_sql("SELECT * FROM prescriptions").one() == (4, "既有签名", "")
            connection.exec_driver_sql("INSERT INTO swallow_sessions DEFAULT VALUES")
            connection.exec_driver_sql("INSERT INTO prescriptions (id) VALUES (5)")
            assert connection.exec_driver_sql("SELECT * FROM swallow_sessions WHERE id > 1").one() == (4, None)
            assert connection.exec_driver_sql("SELECT * FROM prescriptions WHERE id=5").one() == (5, "", "")
            assert connection.exec_driver_sql("PRAGMA foreign_key_check").fetchall() == []
            assert inspect(connection).get_indexes("waveform_clips")[0]["name"] == "clip_session_index"
    finally:
        engine.dispose()


def test_phase2_sqlite_migration_adds_clinical_scale_proxy_columns(tmp_path):
    from sqlalchemy import create_engine, inspect

    from app.phase2_migration import upgrade

    engine = create_engine(f"sqlite:///{tmp_path / 'legacy-scales.db'}")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE clinical_scales (\n"
            " id INTEGER PRIMARY KEY,\n"
            " patient_id INTEGER NOT NULL,\n"
            " scale_type VARCHAR(24) NOT NULL,\n"
            " score_value FLOAT NOT NULL,\n"
            " grade_label VARCHAR(64) NOT NULL,\n"
            " recorded_by_role VARCHAR(24) NOT NULL,\n"
            " payload_json TEXT NOT NULL DEFAULT '{}'\n"
            ")"
        )
        connection.exec_driver_sql(
            "INSERT INTO clinical_scales "
            "(patient_id, scale_type, score_value, grade_label, recorded_by_role) "
            "VALUES (1, 'EAT_10', 8, '旧记录', 'patient')"
        )
    try:
        upgrade(engine)
        upgrade(engine)
        with engine.begin() as connection:
            columns = {column["name"] for column in inspect(connection).get_columns("clinical_scales")}
            assert {"recorded_by_user_id", "recorded_by_name", "on_behalf"} <= columns
            row = connection.exec_driver_sql(
                "SELECT recorded_by_user_id, recorded_by_name, on_behalf FROM clinical_scales"
            ).one()
            assert row == (None, None, 0)
    finally:
        engine.dispose()


def test_phase2_sqlite_migration_makes_patient_birth_year_nullable(tmp_path, monkeypatch):
    from sqlalchemy import create_engine, inspect

    from app.phase2_migration import upgrade

    engine = create_engine(f"sqlite:///{tmp_path / 'legacy-patients.db'}")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE patients (\n"
            " id INTEGER PRIMARY KEY,\n"
            " birth_year INTEGER NOT NULL DEFAULT 1958,\n"
            " full_name VARCHAR(64) NOT NULL\n"
            ")"
        )
        connection.exec_driver_sql("INSERT INTO patients VALUES (1, 1958, '既有患者')")
    try:
        upgrade(engine)
        upgrade(engine)
        with engine.begin() as connection:
            column = next(
                item for item in inspect(connection).get_columns("patients")
                if item["name"] == "birth_year"
            )
            assert column["nullable"] is True
            assert column["default"] in (None, "NULL")
            columns = {item["name"]: item for item in inspect(connection).get_columns("patients")}
            assert "birth_year_updated_at" in columns
            assert columns["birth_year_updated_at"]["nullable"] is True
            connection.exec_driver_sql(
                "INSERT INTO patients (id, birth_year, full_name) VALUES (2, NULL, '待补录患者')"
            )
            rows = connection.exec_driver_sql(
                "SELECT id, birth_year, full_name FROM patients ORDER BY id"
            ).all()
            assert rows == [(1, 1958, "既有患者"), (2, None, "待补录患者")]
            assert inspect(connection).has_table("patient_self_invites")
    finally:
        engine.dispose()

    monkeypatch.setenv("SWALLOWCARE_SKIP_STARTUP_MIGRATION", "1")
    monkeypatch.setattr("app.main.seed_demo_data_if_empty", lambda _db: None)
    with TestClient(app) as skipped:
        assert skipped.get("/health").status_code == 200


def test_phase2_migration_backfills_seed_provenance_without_touching_real_sessions(tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.database import Base, get_db
    from app.models import (
        Device,
        Organization,
        Patient,
        RawDataFile,
        RecordingStream,
        SwallowSession,
        User,
        WaveformClip,
    )
    from app.phase2_migration import upgrade
    from app.security import create_access_token

    db_engine = create_engine(
        f"sqlite:///{tmp_path / 'legacy-seed-provenance.db'}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(bind=db_engine)
    TestingSession = sessionmaker(bind=db_engine, autocommit=False, autoflush=False)

    with TestingSession() as db:
        org = Organization(org_code="ORG-LEGACY", org_name="遗留演示机构")
        db.add(org)
        db.flush()
        doctor = User(
            openid="wx_legacy_doctor",
            username="legacy_doctor",
            organization_id=org.id,
            role="doctor",
            display_name="遗留医生",
            badge_verified=True,
        )
        patient = Patient(
            patient_uuid="legacy-patient-uuid",
            patient_code="#LEGACY",
            organization_id=org.id,
            full_name="遗留患者",
            call_name="遗留",
            diagnosis="吞咽随访",
        )
        db.add_all([doctor, patient])
        db.flush()
        device = Device(device_sn="NS-LEGACY", organization_id=org.id, patient_id=patient.id)
        db.add(device)
        db.flush()
        seed_session = SwallowSession(
            session_code="SC-1001-03",
            idempotency_key="NS-1001:SC-1001-03:clinical",
            patient_id=patient.id,
            device_sn=device.device_sn,
            meal_slot="lunch",
            meal_label="遗留演示",
            data_origin="real_device",
            is_simulated=False,
        )
        real_session = SwallowSession(
            session_code="REAL-DEVICE-SESSION",
            idempotency_key="REAL-DEVICE-001",
            patient_id=patient.id,
            device_sn=device.device_sn,
            meal_slot="lunch",
            meal_label="真实采集",
            data_origin="real_device",
            is_simulated=False,
        )
        lookalike_session = SwallowSession(
            session_code="WS-REAL-001",
            idempotency_key="NS-9999:WS-REAL-001:clinical",
            patient_id=patient.id,
            device_sn=device.device_sn,
            meal_slot="lunch",
            meal_label="真实采集但键名相似",
            data_origin="real_device",
            is_simulated=False,
        )
        db.add_all([seed_session, real_session, lookalike_session])
        db.flush()
        stream = RecordingStream(
            stream_code="STR-LEGACY",
            session_id=seed_session.id,
            patient_id=patient.id,
            device_sn=device.device_sn,
            data_origin="real_device",
            is_simulated=False,
        )
        db.add(stream)
        db.flush()
        lookalike_stream = RecordingStream(
            stream_code="STR-REAL",
            session_id=lookalike_session.id,
            patient_id=patient.id,
            device_sn=device.device_sn,
            data_origin="real_device",
            is_simulated=False,
        )
        db.add(lookalike_stream)
        db.flush()
        db.add_all([
            WaveformClip(
                clip_code="CLIP-LEGACY",
                session_id=seed_session.id,
                patient_id=patient.id,
                stream_id=stream.id,
                trigger_time_label="12:00:00",
                ai_summary="遗留切片",
                channels_json="{}",
                data_origin="real_device",
                is_simulated=False,
            ),
            RawDataFile(
                file_code="RAW-LEGACY",
                organization_id=org.id,
                session_id=seed_session.id,
                stream_id=stream.id,
                patient_id=patient.id,
                device_sn=device.device_sn,
                file_name="legacy.csv",
                sha256_checksum="a" * 64,
                storage_uri="local://raw_files/RAW-LEGACY.csv",
                data_origin="real_device",
                is_simulated=False,
            ),
            WaveformClip(
                clip_code="CLIP-REAL",
                session_id=lookalike_session.id,
                patient_id=patient.id,
                stream_id=lookalike_stream.id,
                trigger_time_label="12:01:00",
                ai_summary="真实切片",
                channels_json="{}",
                data_origin="real_device",
                is_simulated=False,
            ),
            RawDataFile(
                file_code="RAW-REAL",
                organization_id=org.id,
                session_id=lookalike_session.id,
                stream_id=lookalike_stream.id,
                patient_id=patient.id,
                device_sn=device.device_sn,
                file_name="real.csv",
                sha256_checksum="b" * 64,
                storage_uri="local://raw_files/RAW-REAL.csv",
                data_origin="real_device",
                is_simulated=False,
            ),
        ])
        db.commit()
        doctor_id = doctor.id

    upgrade(db_engine)
    upgrade(db_engine)

    with TestingSession() as db:
        seed = db.query(SwallowSession).filter_by(session_code="SC-1001-03").one()
        real = db.query(SwallowSession).filter_by(session_code="REAL-DEVICE-SESSION").one()
        lookalike = db.query(SwallowSession).filter_by(session_code="WS-REAL-001").one()
        assert seed.is_simulated is True and seed.data_origin == "simulated"
        assert real.is_simulated is False and real.data_origin == "real_device"
        assert lookalike.is_simulated is False and lookalike.data_origin == "real_device"
        assert db.query(RecordingStream).filter_by(stream_code="STR-LEGACY").one().is_simulated is True
        assert db.query(WaveformClip).filter_by(clip_code="CLIP-LEGACY").one().is_simulated is True
        assert db.query(RawDataFile).filter_by(file_code="RAW-LEGACY").one().is_simulated is True
        assert db.query(RecordingStream).filter_by(stream_code="STR-LEGACY").one().data_origin == "simulated"
        assert db.query(WaveformClip).filter_by(clip_code="CLIP-LEGACY").one().data_origin == "simulated"
        assert db.query(RawDataFile).filter_by(file_code="RAW-LEGACY").one().data_origin == "simulated"
        assert db.query(RecordingStream).filter_by(stream_code="STR-REAL").one().is_simulated is False
        assert db.query(WaveformClip).filter_by(clip_code="CLIP-REAL").one().is_simulated is False
        assert db.query(RawDataFile).filter_by(file_code="RAW-REAL").one().is_simulated is False
        assert db.query(RecordingStream).filter_by(stream_code="STR-REAL").one().data_origin == "real_device"
        assert db.query(WaveformClip).filter_by(clip_code="CLIP-REAL").one().data_origin == "real_device"
        assert db.query(RawDataFile).filter_by(file_code="RAW-REAL").one().data_origin == "real_device"

    def _override_db():
        with TestingSession() as session:
            yield session

    app.dependency_overrides[get_db] = _override_db
    try:
        token = create_access_token(user_id=doctor_id, role="doctor", openid="wx_legacy_doctor")
        with TestClient(app) as tc:
            exported = tc.get(
                "/api/v1/hospital/research/export?fmt=json&exclude_simulated=true",
                headers=_headers(token),
            )
            assert exported.status_code == 200, exported.text
            assert {row["session_code"] for row in exported.json()["records"]} == {
                "REAL-DEVICE-SESSION", "WS-REAL-001",
            }
    finally:
        app.dependency_overrides.pop(get_db, None)
        db_engine.dispose()


def test_real_password_login_works_in_production_and_rejects_bad_credentials(client, monkeypatch):
    from app.routers import auth as auth_router

    monkeypatch.setattr(auth_router, "APP_ENV", "production")
    bad_pw = client.post("/api/v1/auth/login", json={
        "username": "dr_li", "password": "wrong-password", "accept_consent": True,
    })
    assert bad_pw.status_code == 401
    bad_user = client.post("/api/v1/auth/login", json={
        "username": "nobody_here", "password": "Swallow@2026", "accept_consent": True,
    })
    assert bad_user.status_code == 401
    no_consent = client.post("/api/v1/auth/login", json={
        "username": "dr_li", "password": "Swallow@2026", "accept_consent": False,
    })
    assert no_consent.status_code == 400

    ok = client.post("/api/v1/auth/login", json={
        "username": "DR_LI", "password": "Swallow@2026", "accept_consent": True,
    })
    assert ok.status_code == 200, ok.text
    payload = ok.json()
    assert payload["user"]["username"] == "dr_li"
    assert payload["user"]["role"] == "doctor"
    h = _headers(payload["access_token"])
    me = client.get("/api/v1/auth/me", headers=h)
    assert me.status_code == 200 and me.json()["user"]["username"] == "dr_li"
    assert client.get("/api/v1/hospital/triage", headers=h).status_code == 200


def test_cloud_hub_live_returns_real_db_records_and_natural_audit_logs(client):
    assert client.get("/api/v1/cloud-hub/live").status_code == 401
    dr_token = client.post("/api/v1/auth/login", json={
        "username": "dr_li", "password": "Swallow@2026", "accept_consent": True,
    }).json()["access_token"]
    assert client.get("/api/v1/cloud-hub/live", headers=_headers(dr_token)).status_code == 403

    admin_token = client.post("/api/v1/auth/login", json={
        "username": "admin", "password": "Admin@2026", "accept_consent": True,
    }).json()["access_token"]
    live = client.get("/api/v1/cloud-hub/live", headers=_headers(admin_token))
    assert live.status_code == 200, live.text
    body = live.json()
    assert "baseline_report_count" not in body["summary"]
    assert body["summary"]["department_count"] >= 2
    assert body["summary"]["total_report_count"] == len(body["reports"])
    assert all("张建国" not in str(row) for row in body["reports"])
    assert all(row["uploadedAt"] for row in body["reports"])
    assert all(
        {"syncStatus", "integrityVerified", "hasDiskBytes"} <= set(raw)
        for raw in body["raw_files"]
    )
    assert all("****" in m["phoneMasked"] or m["phoneMasked"] == "—" for m in body["members"])
    assert any(log["actionType"] == "复核" and "波形切片" in log["detail"] for log in body["operation_logs"])


def test_clinical_seed_builds_isolated_multi_institution_dataset_and_verifiable_raw_files(tmp_path, monkeypatch):
    import hashlib
    from datetime import datetime
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app import config
    from app.clinical_seed import seed_realistic_clinical_data
    from app.database import Base, get_db
    from app.models import DailyCheckin, Organization, Patient, RawDataFile, SwallowSession, User
    from app.phase2_migration import LEGACY_CLINICAL_SEED_SESSION_KEYS
    from app.routers import workstation as ws_router

    raw_dir = tmp_path / "raw_files"
    db_engine = create_engine(f"sqlite:///{tmp_path / 'clinical.db'}", connect_args={"check_same_thread": False})
    TestingSession = sessionmaker(bind=db_engine, autocommit=False, autoflush=False)
    Base.metadata.create_all(bind=db_engine)
    monkeypatch.setattr(config, "RAW_STORAGE_DIR", raw_dir)
    monkeypatch.setattr(ws_router, "RAW_STORAGE_DIR", raw_dir)

    with TestingSession() as db:
        fixed_now = datetime(2026, 12, 6, 23, 30)
        assert seed_realistic_clinical_data(db, raw_storage_dir=raw_dir, now=fixed_now) is True
        assert seed_realistic_clinical_data(db, raw_storage_dir=raw_dir) is False
        assert db.query(Organization).count() == 2
        assert db.query(User).count() == 7
        assert db.query(Patient).count() == 8
        patient_1001 = db.query(Patient).filter_by(patient_code="#1001").one()
        assert patient_1001.birth_year == 1958
        assert all(
            patient.birth_year is None
            for patient in db.query(Patient).filter(Patient.patient_code != "#1001").all()
        )
        assert db.query(DailyCheckin).filter_by(
            patient_id=patient_1001.id, checkin_date="2026-12-07",
        ).count() == 1
        assert {
            (session.session_code, session.idempotency_key)
            for session in db.query(SwallowSession).all()
        } == set(LEGACY_CLINICAL_SEED_SESSION_KEYS)
        rf = db.query(RawDataFile).filter_by(file_code="RAW-1001-03").one()

    def _override_db():
        with TestingSession() as s:
            yield s

    app.dependency_overrides[get_db] = _override_db
    try:
        with TestClient(app) as tc:
            li_token = tc.post("/api/v1/auth/login", json={
                "username": "dr_li", "password": "Swallow@2026", "accept_consent": True,
            }).json()["access_token"]
            zhou_token = tc.post("/api/v1/auth/login", json={
                "username": "dr_zhou", "password": "Swallow@2026", "accept_consent": True,
            }).json()["access_token"]
            admin_token = tc.post("/api/v1/auth/login", json={
                "username": "admin", "password": "Admin@2026", "accept_consent": True,
            }).json()["access_token"]

            li_triage = tc.get("/api/v1/hospital/triage", headers=_headers(li_token)).json()["patients"]
            li_codes = {p["patient_code"] for p in li_triage}
            zhou_codes = {p["patient_code"] for p in tc.get("/api/v1/hospital/triage", headers=_headers(zhou_token)).json()["patients"]}
            assert li_codes == {"#1001", "#1002", "#1003", "#1004", "#1005", "#1006"}
            assert zhou_codes == {"#2001", "#2002"}
            assert {p["hospital_name"] for p in li_triage} == {"华南康复随访中心 · 吞咽康复科"}
            assert {p["workstation_id"] for p in li_triage} == {"PC-WS-REHAB-01", "PC-WS-REHAB-02"}

            p1003_id = next(p["patient_id"] for p in li_triage if p["patient_code"] == "#1003")
            profile_1003 = tc.get(
                f"/api/v1/hospital/patients/{p1003_id}/profile",
                headers=_headers(li_token),
            ).json()
            assert len(profile_1003["session_history"]) == 4
            assert profile_1003["session_history"][0]["session_code"] == "SC-1003-04"
            assert profile_1003["session_history"][0]["smooth_rate_pct"] == 72.0
            assert all(
                item["is_simulated"] is True and item["watermark_label"]
                for item in profile_1003["session_history"]
            )

            hub = tc.get("/api/v1/cloud-hub/live", headers=_headers(admin_token)).json()
            assert hub["summary"]["department_count"] == 2
            assert hub["summary"]["device_total"] == 9
            assert hub["summary"]["patient_count"] == 8
            assert hub["reports"]
            assert all(row["isSimulated"] is True and row["dataOrigin"] == "simulated" for row in hub["reports"])
            assert hub["raw_files"]
            assert all(row["isSimulated"] is True and row["dataOrigin"] == "simulated" for row in hub["raw_files"])

            export_real = tc.get(
                "/api/v1/hospital/research/export?fmt=json&exclude_simulated=true",
                headers=_headers(li_token),
            ).json()
            assert export_real["record_count"] == 0
            export_all = tc.get(
                "/api/v1/hospital/research/export?fmt=json&exclude_simulated=false",
                headers=_headers(li_token),
            ).json()
            assert export_all["records"]
            assert all(row["is_simulated"] is True for row in export_all["records"])

            dl = tc.get("/api/v1/workstation/raw-files/RAW-1001-03/download", headers=_headers(admin_token))
            assert dl.status_code == 200
            assert hashlib.sha256(dl.content).hexdigest() == rf.sha256_checksum
    finally:
        app.dependency_overrides.pop(get_db, None)
        db_engine.dispose()


def test_startup_seed_uses_beijing_checkin_date(tmp_path, monkeypatch):
    from datetime import datetime
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app import simulator
    from app.database import Base
    from app.models import DailyCheckin, Patient

    engine = create_engine(
        f"sqlite:///{tmp_path / 'startup-seed.db'}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autocommit=False, autoflush=False)
    monkeypatch.setattr(simulator, "SEED_DEMO_DATA", True)
    monkeypatch.setattr(simulator, "assert_demo_seed_allowed", lambda: None)
    monkeypatch.setattr(simulator, "utc_now", lambda: datetime(2026, 12, 6, 23, 30))
    try:
        with TestingSession() as db:
            simulator.seed_demo_data_if_empty(db)
            patient = db.query(Patient).filter_by(patient_code="#0108").one()
            assert db.query(DailyCheckin).filter_by(
                patient_id=patient.id, checkin_date="2026-12-07",
            ).count() == 1
    finally:
        engine.dispose()


def test_session_final_signoff_persists_across_clinicians_and_enforces_rules(client, phase1_scope):
    from uuid import uuid4

    from app.database import SessionLocal
    from app.models import WaveformClip

    (org_id, patient_id, device_sn), (other_org_id, _, _) = phase1_scope
    with SessionLocal() as db:
        sess = _phase1_session(db, patient_id, device_sn, "final", recompute_version=2, total_swallows=5)
        rule_clip = WaveformClip(
            clip_code=f"CLIP-F1-{uuid4().hex[:6]}",
            session_id=sess.id,
            patient_id=patient_id,
            clip_index=1,
            trigger_time_label="12:01:00",
            ai_category="wet_voice",
            ai_summary="测试湿音切片",
            channels_json=json.dumps({"emg1_uv": [0.0], "emg2_uv": [0.0], "pvdf_kpa": [0.0], "audio_db": [0.0]}),
        )
        ok_clip = WaveformClip(
            clip_code=f"CLIP-F2-{uuid4().hex[:6]}",
            session_id=sess.id,
            patient_id=patient_id,
            clip_index=2,
            trigger_time_label="12:02:00",
            ai_category="normal",
            ai_summary="正常切片",
            channels_json=json.dumps({"emg1_uv": [0.0], "emg2_uv": [0.0], "pvdf_kpa": [0.0], "audio_db": [0.0]}),
        )
        db.add_all([rule_clip, ok_clip])
        db.commit()
        session_id = sess.id
        rule_clip_id = rule_clip.id

    nurse = _phase1_user("nurse", org_id=org_id, badge=True)
    doctor = _phase1_user("doctor", org_id=org_id, badge=True, display_name="主治张医生")
    colleague_slp = _phase1_user("slp", org_id=org_id, badge=True, display_name="协同王治疗师")
    outsider = _phase1_user("doctor", org_id=other_org_id, badge=True)
    admin = _headers(_login(client, "admin")["access_token"])

    endpoint = f"/api/v1/hospital/sessions/{session_id}/final"
    assert client.post(endpoint, headers=nurse, json={"opinion": "无权", "resolutions": []}).status_code == 403
    assert client.post(endpoint, headers=outsider, json={
        "opinion": "跨机构", "resolutions": [{"clip_id": rule_clip_id, "decision": "accept"}],
    }).status_code == 403
    assert client.post("/api/v1/hospital/sessions/999999/final", headers=doctor, json={
        "opinion": "不存在", "resolutions": [],
    }).status_code == 404
    assert client.post(endpoint, headers=doctor, json={"opinion": "漏规则", "resolutions": []}).status_code == 422

    ok = client.post(endpoint, headers=doctor, json={
        "opinion": "建议结合 VFSS 复核。",
        "resolutions": [{"clip_id": rule_clip_id, "decision": "accept"}],
    })
    assert ok.status_code == 200, ok.text
    saved = ok.json()
    assert saved["signed_by"] == "主治张医生"
    assert saved["opinion"] == "建议结合 VFSS 复核。"
    assert saved["resolutions"] == [[rule_clip_id, "accept"]]

    dup = client.post(endpoint, headers=colleague_slp, json={
        "opinion": "重复定稿", "resolutions": [{"clip_id": rule_clip_id, "decision": "reject"}],
    })
    assert dup.status_code == 409
    locked_review = client.post(
        f"/api/v1/hospital/waveforms/{rule_clip_id}/review",
        headers=doctor,
        json={"decision": "artifact_dismissed", "reviewer_note": "定稿后尝试改判"},
    )
    assert locked_review.status_code == 409

    for h in (doctor, colleague_slp):
        assess = client.get(
            f"/api/v1/hospital/patients/{patient_id}/assessment",
            params={"session_id": session_id},
            headers=h,
        )
        assert assess.status_code == 200
        assert assess.json()["final_report"]["signed_by"] == "主治张医生"
        assert assess.json()["final_report"]["opinion"] == "建议结合 VFSS 复核。"

    hub = client.get("/api/v1/cloud-hub/live", headers=admin).json()
    assert any(log["actionType"] == "定稿" and "临床复核定稿" in log["detail"] for log in hub["operation_logs"])


def test_patient_medical_scope_and_self_reporter_binding(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import CareBinding

    (_, patient_id, device_sn), (_, other_patient_id, other_device_sn) = phase1_scope
    family = _phase1_user(
        "family", patient_id=patient_id, device_sn=device_sn, medical=False,
        display_name="家属代填测试",
    )
    family_base = f"/api/v1/patient/{patient_id}"

    assert client.get(f"{family_base}/home", headers=family).status_code == 200
    assert client.get(f"{family_base}/diet-guide", headers=family).status_code == 403
    assert client.get(f"{family_base}/ctar-plan", headers=family).status_code == 403
    assert client.post(f"{family_base}/ctar-complete", headers=family).status_code == 403
    proxy_comfort = client.post(f"{family_base}/comfort-7pt", headers=family, json={
        "patient_id": patient_id,
        "region_scores": {"前颈正中": 5},
        "overall_feeling": "松紧刚好",
    })
    assert proxy_comfort.status_code == 200
    assert proxy_comfort.json()["on_behalf"] is True
    assert proxy_comfort.json()["filled_by"] == "家属代填测试"
    proxy_eat10 = client.post(f"{family_base}/eat10", headers=family, json={
        "patient_id": patient_id,
        "item_scores": [0] * 10,
    })
    assert proxy_eat10.status_code == 200
    assert proxy_eat10.json()["on_behalf"] is True
    assert proxy_eat10.json()["filled_by"] == "家属代填测试"

    patient = _phase1_user("patient", patient_id=patient_id, device_sn=device_sn)
    with SessionLocal() as db:
        from app.security import decode_access_token

        token = patient["Authorization"].split()[1]
        patient_user_id = int(decode_access_token(token)["sub"])
        db.add(CareBinding(
            user_id=patient_user_id,
            patient_id=other_patient_id,
            device_sn=other_device_sn,
            relation_role="primary_family",
            relation_label="非本人绑定",
            alert_priority=1,
            can_view_medical=True,
        ))
        db.commit()

    own = f"/api/v1/patient/{patient_id}"
    assert client.post(f"{own}/eat10", headers=patient, json={
        "patient_id": patient_id,
        "item_scores": [0] * 10,
    }).status_code == 200
    assert client.post(f"{own}/eat10", headers=patient, json={
        "patient_id": other_patient_id,
        "item_scores": [0] * 10,
    }).status_code == 422
    assert client.post(f"/api/v1/patient/{other_patient_id}/eat10", headers=patient, json={
        "patient_id": other_patient_id,
        "item_scores": [0] * 10,
    }).status_code == 403
    assert client.get(f"/api/v1/patient/{other_patient_id}/diet-guide", headers=patient).status_code == 403
    assert client.get(f"/api/v1/patient/{other_patient_id}/ctar-plan", headers=patient).status_code == 403


def test_family_proxy_submissions_are_attributed_and_visible_to_doctor(client, phase1_scope):
    import json

    from app.database import SessionLocal
    from app.models import ClinicalScale

    (org_id, patient_id, device_sn), _ = phase1_scope
    family = _phase1_user(
        "family", patient_id=patient_id, device_sn=device_sn, medical=False,
        display_name="王阿姨（主照护人）",
    )
    base = f"/api/v1/patient/{patient_id}"

    comfort = client.post(f"{base}/comfort-7pt", headers=family, json={
        "patient_id": patient_id,
        "region_scores": {"前颈正中": 6, "后颈磁吸": 5},
        "overall_feeling": "松紧刚好",
    })
    assert comfort.status_code == 200, comfort.text
    eat10 = client.post(f"{base}/eat10", headers=family, json={
        "patient_id": patient_id,
        "item_scores": [0] * 10,
    })
    assert eat10.status_code == 200, eat10.text

    with SessionLocal() as db:
        eat_row = (
            db.query(ClinicalScale)
            .filter(ClinicalScale.patient_id == patient_id, ClinicalScale.scale_type == "EAT_10")
            .order_by(ClinicalScale.id.desc())
            .first()
        )
        comfort_row = (
            db.query(ClinicalScale)
            .filter(ClinicalScale.patient_id == patient_id, ClinicalScale.scale_type == "COMFORT_7PT")
            .order_by(ClinicalScale.id.desc())
            .first()
        )
        assert eat_row is not None and comfort_row is not None
        assert eat_row.recorded_by_role == "family"
        assert eat_row.on_behalf is True
        assert eat_row.recorded_by_name == "王阿姨（主照护人）"
        assert comfort_row.on_behalf is True
        assert comfort_row.recorded_by_name == "王阿姨（主照护人）"
        payload = json.loads(eat_row.payload_json)
        assert payload["on_behalf"] is True
        assert payload["submitted_by"]["name"] == "王阿姨（主照护人）"
        assert payload["submitted_by"]["relation_role"] == "family"

    doctor = _phase1_user("doctor", org_id=org_id, badge=True)
    profile = client.get(f"/api/v1/hospital/patients/{patient_id}/profile", headers=doctor)
    assert profile.status_code == 200, profile.text
    rows = profile.json()["five_scales"]["EAT_10"]
    proxy_row = next(row for row in rows if row["recorded_by_name"] == "王阿姨（主照护人）")
    assert proxy_row["on_behalf"] is True
    assert proxy_row["proxy_role"] == "family"

    caregiver = _phase1_user(
        "family", patient_id=patient_id, device_sn=device_sn, medical=False,
        display_name="周护工", relation_role="caregiver", relation_label="护工（白班）",
    )
    caregiver_eat = client.post(f"{base}/eat10", headers=caregiver, json={
        "patient_id": patient_id,
        "item_scores": [1] * 10,
    })
    assert caregiver_eat.status_code == 200, caregiver_eat.text
    assert caregiver_eat.json()["on_behalf"] is True
    assert caregiver_eat.json()["filled_by_relation"] == "护工（白班）"
    assert "护工代填" in caregiver_eat.json()["calm_receipt"]
    caregiver_profile = client.get(
        f"/api/v1/hospital/patients/{patient_id}/profile", headers=doctor,
    ).json()
    caregiver_row = next(
        row for row in caregiver_profile["five_scales"]["EAT_10"]
        if row["recorded_by_name"] == "周护工"
    )
    assert caregiver_row["on_behalf"] is True
    assert caregiver_row["proxy_role"] == "caregiver"
    assert caregiver_row["relation_label"] == "护工（白班）"

    family_viewer = _phase1_user(
        "family", patient_id=patient_id, device_sn=device_sn, medical=True,
        display_name="家属查看账号",
    )
    trends = client.get(f"/api/v1/family/{patient_id}/trends", headers=family_viewer)
    assert trends.status_code == 200, trends.text
    trend_row = next(
        row for row in trends.json()["eat10_history"]
        if row["recorded_by_name"] == "王阿姨（主照护人）"
    )
    assert trend_row["on_behalf"] is True

    stranger = _phase1_user("family", display_name="未绑定家属")
    assert client.post(f"{base}/comfort-7pt", headers=stranger, json={
        "patient_id": patient_id,
        "region_scores": {"前颈正中": 5},
        "overall_feeling": "松紧刚好",
    }).status_code == 403
    assert client.post(f"{base}/eat10", headers=stranger, json={
        "patient_id": patient_id,
        "item_scores": [0] * 10,
    }).status_code == 403


def test_care_circle_invite_cannot_escalate_permissions(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import CareBinding
    from app.security import decode_access_token

    (_, patient_id, device_sn), _ = phase1_scope
    primary = _phase1_user("family", patient_id=patient_id, device_sn=device_sn, medical=False)
    collab = _phase1_user("family", patient_id=patient_id, device_sn=device_sn, medical=True)

    def user_id(headers):
        token = headers["Authorization"].split()[1]
        return int(decode_access_token(token)["sub"])

    with SessionLocal() as db:
        # 将第二个绑定降为协同家属，确保其不能发起邀请。
        collab_binding = db.query(CareBinding).filter_by(
            user_id=user_id(collab), patient_id=patient_id,
        ).one()
        collab_binding.relation_role = "collab_family"
        # 主照护人自身优先级为 2，后续用于验证不能授予更小的数值（更高优先级）。
        primary_binding = db.query(CareBinding).filter_by(
            user_id=user_id(primary), patient_id=patient_id,
        ).one()
        primary_binding.relation_role = "primary_family"
        primary_binding.alert_priority = 2
        db.commit()

    url = "/api/v1/family/care-circle/invite"
    payload = {
        "patient_id": patient_id,
        "member_name": "新成员",
        "relation_role": "collab_family",
        "relation_label": "协同家属",
        "alert_priority": 2,
        "can_view_medical": False,
    }
    assert client.post(url, headers=collab, json=payload).status_code == 403
    assert client.post(url, headers=primary, json={**payload, "relation_role": "primary_family"}).status_code == 403
    assert client.post(url, headers=primary, json={**payload, "can_view_medical": True}).status_code == 403
    assert client.post(url, headers=primary, json={**payload, "alert_priority": 1}).status_code == 403
    assert client.post(url, headers=primary, json=payload).status_code == 200

    admin = _headers(_login(client, "admin")["access_token"])
    assert client.post(url, headers=admin, json={**payload, "relation_role": "primary_family"}).status_code == 409


def test_clinical_seed_rejects_production_and_non_sqlite(tmp_path):
    import subprocess
    import sys

    env = {
        **os.environ,
        "JWT_SECRET_KEY": "x" * 48,
        "DATABASE_URL": f"sqlite:///{tmp_path / 'production-seed.db'}",
        "SWALLOWCARE_ENV": "production",
    }
    result = subprocess.run(
        [sys.executable, "-m", "app.clinical_seed"],
        env=env, capture_output=True, text=True, timeout=20,
    )
    assert result.returncode != 0 and "生产环境禁止" in result.stderr
    assert not (tmp_path / "production-seed.db").exists()

    non_sqlite_url = "my" + "sql+pymysql://127.0.0.1/demo"
    env.update({"SWALLOWCARE_ENV": "development", "DATABASE_URL": non_sqlite_url})
    result = subprocess.run(
        [sys.executable, "-m", "app.clinical_seed"],
        env=env, capture_output=True, text=True, timeout=20,
    )
    assert result.returncode != 0 and "仅允许写入本地 SQLite" in result.stderr


def test_admin_member_device_binding_writes_persist_and_mask_phones(client, phase1_scope):
    from uuid import uuid4

    from app.database import SessionLocal
    from app.models import CareBinding, Device, Organization

    (org_id, patient_id, device_sn), (other_org_id, _, _) = phase1_scope
    family = _phase1_user("family", patient_id=patient_id, device_sn=device_sn, medical=False, display_name="家属测试")
    with SessionLocal() as db:
        binding_id = (
            db.query(CareBinding)
            .filter(CareBinding.device_sn == device_sn, CareBinding.patient_id == patient_id)
            .order_by(CareBinding.id.desc())
            .first()
            .id
        )
        other_org_name = db.get(Organization, other_org_id).org_name

    admin = _headers(_login(client, "admin")["access_token"])
    raw_phone = "13800138899"
    uname = f"rn_test_{uuid4().hex[:6]}"
    created = client.post("/api/v1/admin/members", headers=admin, json={
        "username": uname,
        "password": "Password123",
        "display_name": "陈护师",
        "role": "nurse",
        "organization_id": org_id,
        "badge_no": "RN-9988",
        "phone": raw_phone,
    })
    assert created.status_code == 200, created.text
    assert created.json()["user"]["phone_masked"] == "138****8899"
    assert client.post("/api/v1/admin/members", headers=admin, json={
        "username": uname, "password": "Password123", "display_name": "重复", "role": "nurse", "organization_id": org_id,
    }).status_code == 409
    assert client.post("/api/v1/auth/login", json={
        "username": uname, "password": "Password123", "accept_consent": True,
    }).status_code == 200

    new_sn = f"NS-NEW-{uuid4().hex[:5].upper()}"
    reg = client.post("/api/v1/admin/devices/register", headers=admin, json={
        "device_sn": new_sn,
        "organization_id": org_id,
        "last_workstation_id": "WS-CHECK-01",
        "online_status": "online",
    })
    assert reg.status_code == 200, reg.text
    assert reg.json()["last_workstation_id"] == "WS-CHECK-01"

    b_upd = client.patch(f"/api/v1/admin/bindings/{binding_id}", headers=admin, json={
        "relation_label": "长女（已核验）",
        "can_view_medical": True,
    })
    assert b_upd.status_code == 200, b_upd.text
    assert b_upd.json()["relation_label"] == "长女（已核验）"
    assert b_upd.json()["can_view_medical"] is True

    live_before_unbind = client.get("/api/v1/cloud-hub/live", headers=admin).json()
    dev_entry = next(d for d in live_before_unbind["devices"] if d["id"] == device_sn)
    assert any(b["bindingId"] == binding_id and b["relationLabel"] == "长女（已核验）" for b in dev_entry["bindings"])

    assert client.post(f"/api/v1/devices/{device_sn}/unbind", headers=admin).status_code == 200
    rebound = client.patch(f"/api/v1/admin/devices/{device_sn}/lifecycle", headers=admin, json={
        "lifecycle_status": "registered",
        "organization_id": other_org_id,
        "last_workstation_id": "WS-MOVED-02",
        "online_status": "online",
    })
    assert rebound.status_code == 200, rebound.text
    assert rebound.json()["hospital_name"] == other_org_name
    assert rebound.json()["last_workstation_id"] == "WS-MOVED-02"
    assert rebound.json()["online_status"] == "online"

    live_after = client.get("/api/v1/cloud-hub/live", headers=admin).json()
    logs_blob = client.get("/api/v1/admin/audit-logs", headers=admin).text
    assert raw_phone not in logs_blob
    assert raw_phone not in json.dumps(live_after, ensure_ascii=False)
    assert any(m["username"] == uname and m["phoneMasked"] == "138****8899" for m in live_after["members"])
    assert any(d["id"] == new_sn and d["lastWorkstationId"] == "WS-CHECK-01" for d in live_after["devices"])
    with SessionLocal() as db:
        assert db.query(Device).filter_by(device_sn=device_sn).one().organization_id == other_org_id
    assert client.get(f"/api/v1/devices/{device_sn}/self-check", headers=family).status_code == 403


def test_self_invite_relogin_rotation_concurrency_and_production_guard(client, phase1_scope, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from uuid import uuid4

    (_, patient_id, device_sn), _ = phase1_scope
    primary = _phase1_user(
        "family", patient_id=patient_id, device_sn=device_sn, relation_role="primary_family",
        display_name="主照护人测试",
    )
    first_invite = client.post(f"/api/v1/family/{patient_id}/self-invite", headers=primary)
    assert first_invite.status_code == 200, first_invite.text
    second_invite = client.post(f"/api/v1/family/{patient_id}/self-invite", headers=primary)
    assert second_invite.status_code == 200, second_invite.text
    assert client.post("/api/v1/auth/accept-self-invite", json={
        "invite_code": first_invite.json()["invite_code"],
        "wx_code": f"expired-{uuid4().hex[:16]}",
        "accept_consent": True,
    }).status_code == 410

    fresh_wx_code = f"patient-self-{uuid4().hex[:10]}"
    gate = Barrier(2, timeout=5)

    def _claim(wx_code):
        gate.wait()
        return client.post("/api/v1/auth/accept-self-invite", json={
            "invite_code": second_invite.json()["invite_code"],
            "wx_code": wx_code,
            "accept_consent": True,
        })

    with ThreadPoolExecutor(max_workers=2) as executor:
        f1 = executor.submit(_claim, fresh_wx_code)
        f2 = executor.submit(_claim, fresh_wx_code)
        responses = [f1.result(), f2.result()]
    assert sorted(r.status_code for r in responses) == [200, 409]

    relogin = client.post("/api/v1/auth/wx-login", json={
        "wx_code": fresh_wx_code,
        "accept_consent": True,
    })
    assert relogin.status_code == 200, relogin.text
    assert relogin.json()["user"]["role"] == "patient"
    assert relogin.json()["user"]["default_patient_id"] == patient_id

    monkeypatch.setattr("app.routers.family.APP_ENV", "production")
    assert client.post(f"/api/v1/family/{patient_id}/self-invite", headers=primary).status_code == 501


def test_mixed_case_member_login_and_localized_lifecycle_audit(client, phase1_scope):
    from uuid import uuid4

    (org_id, _, device_sn), _ = phase1_scope
    admin = _headers(_login(client, "admin")["access_token"])
    mixed_username = f"Dr_Mixed_{uuid4().hex[:6]}"
    created = client.post("/api/v1/admin/members", headers=admin, json={
        "username": mixed_username,
        "password": "Password123",
        "display_name": "混合大小写医师",
        "role": "doctor",
        "organization_id": org_id,
        "badge_no": "MD-MIX-01",
        "phone": "13900136677",
    })
    assert created.status_code == 200, created.text
    assert created.json()["user"]["username"] == mixed_username.lower()
    assert client.post("/api/v1/auth/login", json={
        "username": mixed_username,
        "password": "Password123",
        "accept_consent": True,
    }).status_code == 200

    assert client.patch(f"/api/v1/admin/devices/{device_sn}/lifecycle", headers=admin, json={
        "lifecycle_status": "retired",
    }).status_code == 200
    logs = client.get("/api/v1/cloud-hub/live", headers=admin).json()["operation_logs"]
    lifecycle_log = next(row for row in logs if device_sn in row["detail"] and row["rawAction"] == "device_lifecycle")
    assert "已报废" in lifecycle_log["detail"]
    assert "retired" not in lifecycle_log["detail"]


def test_self_scale_clears_proxy_role_and_home_hides_birth_year_from_non_self(client, phase1_scope):
    (org_id, patient_id, device_sn), _ = phase1_scope
    patient_user = _phase1_user("patient", patient_id=patient_id, device_sn=device_sn)
    family_user = _phase1_user("family", patient_id=patient_id, device_sn=device_sn, medical=True)
    doctor = _phase1_user("doctor", org_id=org_id, badge=True)

    assert client.patch("/api/v1/auth/me/profile", headers=patient_user, json={"birth_year": 1958}).status_code == 200
    assert client.get(f"/api/v1/patient/{patient_id}/home", headers=patient_user).json()["birth_year"] == 1958
    family_home = client.get(f"/api/v1/patient/{patient_id}/home", headers=family_user).json()
    assert family_home["birth_year"] is None
    assert family_home["needs_birth_year"] is False

    assert client.post(f"/api/v1/patient/{patient_id}/eat10", headers=patient_user, json={
        "patient_id": patient_id,
        "item_scores": [0] * 10,
    }).status_code == 200
    assert client.post("/api/v1/hospital/scales/wst", headers=doctor, json={
        "patient_id": patient_id,
        "elapsed_sec": 8.2,
        "swallow_count": 1,
        "choking_level": "none",
    }).status_code == 200

    profile = client.get(f"/api/v1/hospital/patients/{patient_id}/profile", headers=doctor).json()
    self_eat = next(row for row in profile["five_scales"]["EAT_10"] if row["recorded_by"] == "patient")
    assert self_eat["on_behalf"] is False
    assert self_eat["proxy_role"] is None
    assert self_eat["relation_label"] is None
    doc_wst = profile["five_scales"]["WST"][0]
    assert doc_wst["on_behalf"] is False
    assert doc_wst["proxy_role"] is None

    trends = client.get(f"/api/v1/family/{patient_id}/trends", headers=family_user).json()
    assert trends["eat10_history"][0]["on_behalf"] is False
    assert trends["eat10_history"][0]["proxy_role"] is None


def test_bootstrap_admin_production_idempotent_and_login(tmp_path):
    import subprocess
    import sys

    db_path = tmp_path / "prod-bootstrap.db"
    base_env = {
        **os.environ,
        "SWALLOWCARE_ENV": "production",
        "JWT_SECRET_KEY": "x" * 48,
        "DATABASE_URL": f"sqlite:///{db_path}",
    }

    bad = subprocess.run(
        [sys.executable, "-m", "app.bootstrap_admin"],
        env={**base_env, "BOOTSTRAP_ADMIN_USERNAME": "CloudAdmin", "BOOTSTRAP_ADMIN_PASSWORD": "short"},
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert bad.returncode != 0

    valid_env = {
        **base_env,
        "BOOTSTRAP_ADMIN_USERNAME": "CloudAdmin",
        "BOOTSTRAP_ADMIN_PASSWORD": "CloudAdmin2026!",
    }
    first = subprocess.run(
        [sys.executable, "-m", "app.bootstrap_admin"],
        env=valid_env,
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert first.returncode == 0, first.stderr
    assert "CloudAdmin2026!" not in first.stdout and "CloudAdmin2026!" not in first.stderr
    first_payload = json.loads(first.stdout)
    assert first_payload["status"] == "created"
    assert first_payload["username"] == "cloudadmin"
    assert first_payload["org_code"] == "ORG-SC-REHAB"

    second = subprocess.run(
        [sys.executable, "-m", "app.bootstrap_admin"],
        env=valid_env,
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert second.returncode == 0, second.stderr
    assert json.loads(second.stdout)["status"] == "existing"

    script = (
        "from fastapi.testclient import TestClient\n"
        "from app.main import app\n"
        "with TestClient(app) as client:\n"
        "    login = client.post('/api/v1/auth/login', json={'username': 'cloudadmin', 'password': 'CloudAdmin2026!', 'accept_consent': True})\n"
        "    assert login.status_code == 200, login.text\n"
        "    token = login.json()['access_token']\n"
        "    live = client.get('/api/v1/cloud-hub/live', headers={'Authorization': f'Bearer {token}'})\n"
        "    assert live.status_code == 200, live.text\n"
        "    data = live.json()\n"
        "    assert [d['id'] for d in data['departments']] == ['ORG-SC-REHAB']\n"
        "    assert [m['username'] for m in data['members']] == ['cloudadmin']\n"
    )
    verify = subprocess.run(
        [sys.executable, "-c", script],
        env=base_env,
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert verify.returncode == 0, verify.stderr


def test_clinical_seed_staging_demo_requires_double_opt_in_and_strong_passwords(tmp_path):
    import sqlite3
    import subprocess
    import sys

    db_path = tmp_path / "staging-demo.db"
    base_env = {
        **os.environ,
        "SWALLOWCARE_ENV": "production",
        "JWT_SECRET_KEY": "x" * 48,
        "DATABASE_URL": f"sqlite:///{db_path}",
        "SWALLOWCARE_RAW_STORAGE_DIR": str(tmp_path / "raw_files"),
    }

    missing_flag = subprocess.run(
        [sys.executable, "-m", "app.clinical_seed", "--allow-staging-demo"],
        env=base_env,
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert missing_flag.returncode != 0
    assert not db_path.exists()

    weak_pw = subprocess.run(
        [sys.executable, "-m", "app.clinical_seed", "--allow-staging-demo"],
        env={
            **base_env,
            "ALLOW_CLOUD_DEMO_SEED": "YES_STAGING_DEMO",
            "SEED_ADMIN_PASSWORD": "Admin@2026",
            "SEED_STAFF_PASSWORD": "Swallow@2026",
        },
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert weak_pw.returncode != 0
    assert not db_path.exists()

    good_env = {
        **base_env,
        "ALLOW_CLOUD_DEMO_SEED": "YES_STAGING_DEMO",
        "SEED_ADMIN_PASSWORD": "SC-ProdAdm-9876",
        "SEED_STAFF_PASSWORD": "SC-ProdStf-5432",
    }

    protected_db = tmp_path / "protected-reset.db"
    with sqlite3.connect(protected_db) as connection:
        connection.execute("CREATE TABLE organizations (id INTEGER PRIMARY KEY, org_code TEXT)")
        connection.execute("INSERT INTO organizations (id, org_code) VALUES (1, 'ORG-KEEP')")

    rejected_reset = subprocess.run(
        [sys.executable, "-m", "app.clinical_seed", "--allow-staging-demo", "--reset"],
        env={**good_env, "DATABASE_URL": f"sqlite:///{protected_db}"},
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert rejected_reset.returncode != 0
    with sqlite3.connect(protected_db) as connection:
        assert connection.execute("SELECT org_code FROM organizations WHERE id=1").fetchone() == ("ORG-KEEP",)

    seeded = subprocess.run(
        [sys.executable, "-m", "app.clinical_seed", "--allow-staging-demo"],
        env=good_env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert seeded.returncode == 0, seeded.stderr
    combined_out = seeded.stdout + seeded.stderr
    assert "SC-ProdAdm-9876" not in combined_out
    assert "SC-ProdStf-5432" not in combined_out
    assert len(list((tmp_path / "raw_files").glob("*.csv"))) == 8

    with sqlite3.connect(db_path) as connection:
        before_counts = tuple(
            connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            for table in ("organizations", "users", "patients")
        )
    rejected_nonempty = subprocess.run(
        [sys.executable, "-m", "app.clinical_seed", "--allow-staging-demo"],
        env=good_env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert rejected_nonempty.returncode != 0
    assert "云端演示模式仅允许写入全新空库" in rejected_nonempty.stderr
    with sqlite3.connect(db_path) as connection:
        after_counts = tuple(
            connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            for table in ("organizations", "users", "patients")
        )
    assert after_counts == before_counts

    verify_script = (
        "from fastapi.testclient import TestClient\n"
        "from app.main import app\n"
        "with TestClient(app) as client:\n"
        "    assert client.post('/api/v1/auth/login', json={'username': 'admin', 'password': 'Admin@2026', 'accept_consent': True}).status_code == 401\n"
        "    adm = client.post('/api/v1/auth/login', json={'username': 'admin', 'password': 'SC-ProdAdm-9876', 'accept_consent': True})\n"
        "    assert adm.status_code == 200, adm.text\n"
        "    assert client.post('/api/v1/auth/login', json={'username': 'dr_li', 'password': 'Swallow@2026', 'accept_consent': True}).status_code == 401\n"
        "    doc = client.post('/api/v1/auth/login', json={'username': 'dr_li', 'password': 'SC-ProdStf-5432', 'accept_consent': True})\n"
        "    assert doc.status_code == 200, doc.text\n"
        "    live = client.get('/api/v1/cloud-hub/live', headers={'Authorization': f\"Bearer {adm.json()['access_token']}\"}) \n"
        "    assert live.status_code == 200, live.text\n"
        "    dept_ids = {d['id'] for d in live.json()['departments']}\n"
        "    assert {'ORG-SC-REHAB', 'ORG-SCUT-LAB'} <= dept_ids\n"
    )
    verify = subprocess.run(
        [sys.executable, "-c", verify_script],
        env=base_env,
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert verify.returncode == 0, verify.stderr


def test_clinical_seed_staging_rejects_nonempty_legacy_db_before_ddl(tmp_path):
    import sqlite3
    import subprocess
    import sys

    db_path = tmp_path / "legacy-staging.db"
    with sqlite3.connect(db_path) as connection:
        connection.execute(
            "CREATE TABLE patients (id INTEGER PRIMARY KEY, full_name TEXT NOT NULL)"
        )
        connection.execute("INSERT INTO patients (id, full_name) VALUES (1, '既有患者')")

    result = subprocess.run(
        [sys.executable, "-m", "app.clinical_seed", "--allow-staging-demo"],
        env={
            **os.environ,
            "SWALLOWCARE_ENV": "production",
            "JWT_SECRET_KEY": "x" * 48,
            "DATABASE_URL": f"sqlite:///{db_path}",
            "SWALLOWCARE_RAW_STORAGE_DIR": str(tmp_path / "raw_files"),
            "ALLOW_CLOUD_DEMO_SEED": "YES_STAGING_DEMO",
            "SEED_ADMIN_PASSWORD": "SC-ProdAdm-9876",
            "SEED_STAFF_PASSWORD": "SC-ProdStf-5432",
        },
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert result.returncode != 0
    assert "云端演示模式仅允许写入全新空库" in result.stderr
    with sqlite3.connect(db_path) as connection:
        columns = {
            row[1] for row in connection.execute("PRAGMA table_info(patients)").fetchall()
        }
        assert "birth_year_updated_at" not in columns
        assert connection.execute(
            "SELECT id, full_name FROM patients"
        ).fetchall() == [(1, "既有患者")]


def test_clinical_seed_staging_rejects_nonempty_auxiliary_table_before_ddl(tmp_path):
    import sqlite3
    import subprocess
    import sys

    db_path = tmp_path / "auxiliary-staging.db"
    with sqlite3.connect(db_path) as connection:
        connection.execute("CREATE TABLE alerts (id INTEGER PRIMARY KEY, status TEXT)")
        connection.execute("INSERT INTO alerts (id, status) VALUES (1, 'pending')")

    result = subprocess.run(
        [sys.executable, "-m", "app.clinical_seed", "--allow-staging-demo"],
        env={
            **os.environ,
            "SWALLOWCARE_ENV": "production",
            "JWT_SECRET_KEY": "x" * 48,
            "DATABASE_URL": f"sqlite:///{db_path}",
            "SWALLOWCARE_RAW_STORAGE_DIR": str(tmp_path / "raw_files"),
            "ALLOW_CLOUD_DEMO_SEED": "YES_STAGING_DEMO",
            "SEED_ADMIN_PASSWORD": "SC-ProdAdm-9876",
            "SEED_STAFF_PASSWORD": "SC-ProdStf-5432",
        },
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert result.returncode != 0
    assert "云端演示模式仅允许写入全新空库" in result.stderr
    with sqlite3.connect(db_path) as connection:
        assert connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='users'"
        ).fetchone() is None


def test_scoped_triage_batching_and_tied_session_order(client, phase1_scope):
    """The chart and queue must agree even when two recordings start simultaneously."""
    from uuid import uuid4

    from sqlalchemy import event

    from app.database import SessionLocal, engine
    from app.models import Alert, Patient, WaveformClip
    from app.timeutil import utc_now

    (org_id, pid, sn), (_, foreign_pid, foreign_sn) = phase1_scope
    auth = _phase1_user("doctor", org_id=org_id, badge=True)
    path = "/api/v1/hospital/triage"
    now = utc_now()
    with SessionLocal() as db:
        _phase1_session(db, pid, sn, "old", started_at=now, abnormal_event_count=5)
        latest = _phase1_session(db, pid, sn, "new", started_at=now)
        latest_id = latest.id
        db.add(WaveformClip(
            clip_code=f"Q-{pid}", session_id=latest.id, patient_id=pid, clip_index=1,
            trigger_time_label="test", ai_category="delay", ai_summary="test", channels_json="[]",
        ))
        for who, device in ((pid, sn), (foreign_pid, foreign_sn)):
            db.add(Alert(
                alert_code=f"T-{who}", patient_id=who, device_sn=device, title_family="test",
                title_doctor="test", detail_text="", alert_type="wet_voice_aspiration", severity="high",
            ))
        db.commit()

    def measured():
        statements = []

        def track(conn, cursor, statement, params, context, many):
            if statement.lstrip().upper().startswith("SELECT"):
                statements.append(statement)

        event.listen(engine, "before_cursor_execute", track)
        try:
            response = client.get(path, headers=auth, params={"daily_monitoring": True, "include_followups": True})
            assert response.status_code == 200, response.text
        finally:
            event.remove(engine, "before_cursor_execute", track)
        assert not any("channels_json" in sql for sql in statements)
        return response.json(), len(statements)

    small, initial_count = measured()
    assert len(small["patients"]) == 1
    card = small["patients"][0]
    assert (card["patient_id"], card["latest_session_id"]) == (pid, latest_id)
    assert card["latest_suspected_count"] == 1 and card["alert_level"] == "yellow"
    assert card["daily_training"][0]["suspected_count"] == 6
    assert card["pending_tickets"] == small["kpi"]["high_risk_pending"] == 1
    assert client.get(path, headers=auth, params={"keyword": "测试受试者"}).json()["patients"] == []
    assert client.get(path, headers=auth, params={"keyword": sn.lower()}).json()["patients"][0]["patient_id"] == pid

    with SessionLocal() as db:
        for i in range(20):
            person = Patient(
                patient_uuid=str(uuid4()), patient_code=f"B-{pid}-{i}", full_name="样本名",
                call_name="样本", diagnosis="样本", organization_id=org_id,
            )
            db.add(person)
            db.flush()
            _phase1_session(db, person.id, f"B-{i}", str(i), started_at=now)
        db.commit()
    large, final_count = measured()
    assert len(large["patients"]) == 21
    assert initial_count == final_count and final_count <= 14
    assert all(p["patient_id"] != foreign_pid for p in large["patients"])
    assert large["kpi"] == small["kpi"]
    assert client.get(path, headers=auth, params={"risk_filter": "IV"}).json()["kpi"] == small["kpi"]


def test_legacy_streaks_and_ticket_watermarks_are_scoped_per_patient(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import Alert, Patient, RecordingStream, WaveformClip

    (org_id, pid, sn), (_, foreign_pid, foreign_sn) = phase1_scope
    auth = _phase1_user("nurse", org_id=org_id, badge=True)
    with SessionLocal() as db:
        other = db.get(Patient, foreign_pid)
        other.organization_id = org_id
        for who, device, indices in ((pid, sn, (1, 2)), (foreign_pid, foreign_sn, (3, 5))):
            session = _phase1_session(db, who, device, "legacy", is_simulated=who == pid)
            stream = RecordingStream(stream_code=f"ST-{who}", patient_id=who, session_id=session.id, device_sn=device)
            db.add(stream)
            db.flush()
            for index in indices:
                db.add(WaveformClip(
                    clip_code=f"CL-{who}-{index}", patient_id=who, session_id=session.id, stream_id=stream.id,
                    clip_index=index, trigger_time_label="test", ai_category="wet_voice", ai_summary="",
                    channels_json="[]",
                ))
            db.add(Alert(
                alert_code=f"AL-{who}", patient_id=who, device_sn=device, title_family="test",
                title_doctor="test", detail_text="", alert_type="wet_voice_aspiration", severity="medium",
                session_id=session.id,
            ))
        db.commit()
    cards = client.get("/api/v1/hospital/triage", headers=auth).json()["patients"]
    assert {p["patient_id"]: p["alert_level"] for p in cards} == {pid: "red", foreign_pid: "yellow"}
    data = client.get("/api/v1/hospital/mdt-tickets", headers=auth).json()
    assert data["pending_high_risk"] == 1
    reviews = {row["patient_id"]: row for row in data["tickets"]}
    assert reviews[pid]["review_alert_level"] == "red"
    assert reviews[foreign_pid]["review_alert_level"] == "yellow"
    assert reviews[pid]["watermark_label"] != reviews[foreign_pid]["watermark_label"]


def test_followups_opt_in_scope_and_time_sources(client, phase1_scope):
    from datetime import datetime

    from app.database import SessionLocal
    from app.models import Patient, Prescription

    (org_id, pid, _), (_, other_id, _) = phase1_scope
    auth = _phase1_user("doctor", org_id=org_id, badge=True)
    path = "/api/v1/hospital/triage"
    params = {"daily_monitoring": True, "include_followups": True}

    def plan():
        response = client.get(path, params=params, headers=auth)
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["followup_timezone"] == data["monitoring_timezone"] == "Asia/Shanghai"
        assert [p["patient_id"] for p in data["patients"]] == [pid]
        assert "私密备注" not in response.text and "隐藏内容" not in response.text
        return data["patients"][0]["followup"]

    assert plan() is None
    with SessionLocal() as db:
        db.get(Patient, pid).next_followup_at = datetime(2027, 1, 31, 16, 5)
        db.add_all([
            Prescription(patient_id=pid, version_id=8, signed_by_doctor=" ", followup_date="2027-04-12 11:00"),
            Prescription(patient_id=pid, version_id=9, signed_by_doctor="医生", is_active=False),
            Prescription(patient_id=other_id, signed_by_doctor="外院医生", followup_date="2027-12-24 14:00"),
        ])
        db.commit()

    assert plan() == {"date": "2027-02-01", "time": "00:05", "source": "profile", "version": None}
    legacy = client.get(path, headers=auth).json()
    assert "followup" not in legacy["patients"][0] and "followup_timezone" not in legacy
    with SessionLocal() as db:
        db.add_all([
            Prescription(patient_id=pid, version_id=2, signed_by_slp="治疗师", followup_date="2028-02-29T12:35"),
            Prescription(patient_id=pid, version_id=1, signed_by_doctor="医生", followup_date="2027-01-01 09:30"),
        ])
        db.commit()
    assert plan() == {"date": "2028-02-29", "time": "12:35", "source": "prescription", "version": 2}

    for version, value, day in [(3, "2027-05-07", "2027-05-07"), (4, "2027-02-29", None), (5, "隐藏内容", None)]:
        with SessionLocal() as db:
            db.add(Prescription(
                patient_id=pid, version_id=version, signed_by_doctor="医生",
                followup_date=value, doctor_note="私密备注",
            ))
            db.commit()
        assert plan() == {"date": day, "time": None, "source": "prescription", "version": version}

    new_plan = client.post("/api/v1/hospital/prescriptions", headers=auth, json={
        "patient_id": pid, "iddsi_liquid_level": 2, "iddsi_food_level": 5, "followup_date": "2027-08-07 10:05",
    })
    assert new_plan.status_code == 200
    assert plan() == {
        "date": "2027-08-07", "time": "10:05", "source": "prescription", "version": new_plan.json()["version_id"],
    }
    assert client.get(path, headers=_headers(_login(client, "patient")["access_token"]), params=params).status_code == 403


def test_prescription_without_date_never_invents_or_restores_a_visit(client, phase1_scope):
    from datetime import datetime

    from app.database import SessionLocal
    from app.models import Patient, Prescription

    (org_id, pid, _), _ = phase1_scope
    auth = _phase1_user("doctor", org_id=org_id, badge=True)
    with SessionLocal() as db:
        db.get(Patient, pid).next_followup_at = datetime(2027, 5, 4, 5)
        original = Prescription(patient_id=pid, version_id=1, signed_by_doctor="医生")
        db.add(original)
        db.commit()
        assert original.followup_date == ""

    base = {"patient_id": pid, "iddsi_liquid_level": 2, "iddsi_food_level": 5}
    # Preserve an actual date even if it happens to equal the old development default.
    for extra, day, time in [
        ({"followup_date": "2026-11-27 09:00"}, "2026-11-27", "09:00"),
        ({}, None, None),
        ({"followup_date": ""}, None, None),
    ]:
        issued = client.post("/api/v1/hospital/prescriptions", headers=auth, json={**base, **extra})
        assert issued.status_code == 200
        response = client.get("/api/v1/hospital/triage", params={"include_followups": True}, headers=auth)
        assert response.status_code == 200
        assert response.json()["patients"][0]["followup"] == {
            "date": day, "time": time, "version": issued.json()["version_id"], "source": "prescription",
        }
        with SessionLocal() as db:
            assert Prescription.active_for_patient(db, pid).followup_date == extra.get("followup_date", "")


def test_mdt_paging_filters_before_limit_and_never_widens_scope(client, phase1_scope):
    from datetime import datetime
    from uuid import uuid4

    from app.database import SessionLocal
    from app.models import Alert, Patient

    (org_id, first, device), (_, foreign, other_device) = phase1_scope
    auth = _phase1_user("nurse", org_id=org_id, badge=True)
    path = "/api/v1/hospital/mdt-tickets"
    timestamp = datetime(2026, 10, 3, 15, 30)

    def alert(pid, code, stage="WAIT_SLP"):
        return Alert(
            patient_id=pid, device_sn=other_device if pid == foreign else device,
            alert_code=f"PAGE-{first}-{code}", created_at=timestamp, workflow_stage=stage,
            title_family="测试", title_doctor="测试", detail_text="",
            alert_type="wet_voice_aspiration" if stage == "WAIT_NURSE" else "electrode_detached",
            severity="high",
        )

    with SessionLocal() as db:
        patient = Patient(
            patient_uuid=str(uuid4()), patient_code=f"PAGE-{first}", full_name="另一人",
            call_name="测试", diagnosis="测试", organization_id=org_id,
        )
        db.add(patient)
        db.flush()
        second = patient.id
        db.add_all([alert(first, "old", "WAIT_NURSE"), alert(first, "done", "CLOSED")])
        db.add_all([alert(second, i) for i in range(35)])
        db.add(alert(foreign, "outside", "WAIT_NURSE"))
        db.commit()

    legacy = client.get(path, headers=auth).json()
    assert set(legacy) == {"total", "pending_total", "pending_high_risk", "tickets"}
    assert legacy["total"] == 30 and legacy["pending_total"] == 36 and legacy["pending_high_risk"] == 1
    initial = client.get(path, headers=auth, params={"include_pagination": True}).json()
    meta = initial.pop("pagination")
    assert initial == legacy and meta["matching_total"] == 37 and meta["page_size"] == 30
    assert meta["by_patient"] == [
        {"patient_id": first, "pending_total": 1, "pending_high_risk": 1},
        {"patient_id": second, "pending_total": 35, "pending_high_risk": 0},
    ]
    with SessionLocal() as db:
        db.add(alert(second, "new"))
        db.commit()

    def read(**params):
        response = client.post(path + "/query", headers=auth, json=params)
        assert response.status_code == 200, response.text
        assert "另一人" not in response.text and "outside" not in response.text
        return response.json()

    tail = read(page=2, snapshot_id=meta["snapshot_id"])
    assert tail["total"] == 7 and tail["pagination"]["matching_total"] == 37
    combined = [row["alert_id"] for row in legacy["tickets"] + tail["tickets"]]
    assert len(set(combined)) == 37 and combined == sorted(combined, reverse=True)
    assert read()["pagination"]["matching_total"] == 38
    scoped = read(patient_ids=[first, first, foreign], page=200, page_size=1)
    assert scoped["pagination"]["matching_total"] == scoped["pagination"]["page"] == 2
    assert scoped["tickets"][0]["alert_code"] == f"PAGE-{first}-old"
    assert scoped["pending_total"] == scoped["pending_high_risk"] == 1
    stage = read(stage="WAIT_NURSE")
    assert stage["tickets"] == scoped["tickets"] and stage["pending_total"] == 37
    for ids in [[], [foreign]]:
        empty = read(patient_ids=ids)
        assert empty["tickets"] == [] and empty["pending_total"] == empty["pending_high_risk"] == 0
    for body in [{"patient_id": first}, {"patient_ids": [2**65]}, {"page": 0}, {"page_size": 101}, {"stage": "bad"}]:
        assert client.post(path + "/query", headers=auth, json=body).status_code == 422
    family = _phase1_user("family", patient_id=first, device_sn=device, medical=True)
    assert client.post(path + "/query", headers=family, json={}).status_code == 403


def test_mobile_followup_plan_agrees_across_roles_and_preserves_missing_dates(client, phase1_scope):
    from datetime import datetime
    from app.database import SessionLocal
    from app.models import Patient

    (org, pid, sn), (_, foreign, _) = phase1_scope
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn, medical=True)
    doctor = _phase1_user("doctor", org_id=org, badge=True)

    def read(path, headers):
        response = client.get("/api/v1/" + path, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    def verify(plan, label):
        queue = read("hospital/triage?include_followups=true", doctor)
        assert [row["patient_id"] for row in queue["patients"]] == [pid]
        assert queue["patients"][0]["followup"] == plan
        card = read(f"family/{pid}/followup-and-chat", family)
        assert card["followup_card"]["followup_date"] == label
        for payload in (card, read(f"patient/{pid}/diet-guide", patient), read(f"family/{pid}/trends", family)):
            assert payload["patient_id"] == pid
            assert payload["followup_timezone"] == queue["followup_timezone"] == "Asia/Shanghai"
            assert payload["followup"] == plan
            assert "内部备注" not in str(payload)

    verify(None, None)
    with SessionLocal() as db:
        db.get(Patient, pid).next_followup_at = datetime(2026, 12, 31, 16, 15)
        db.commit()
    verify({"source": "profile", "version": None, "date": "2027-01-01", "time": "00:15"}, "2027-01-01 00:15")
    for raw, date, clock, label in (
        ("2027-05-10T08:30:00", "2027-05-10", "08:30", "2027-05-10 08:30"),
        ("2027-05-15", "2027-05-15", None, "2027-05-15"),
        ("内部备注，电话核对", None, None, None),
        ("", None, None, None),
    ):
        issued = client.post("/api/v1/hospital/prescriptions", headers=doctor, json={
            "patient_id": pid, "iddsi_liquid_level": 2, "iddsi_food_level": 5, "followup_date": raw,
        })
        assert issued.status_code == 200, issued.text
        verify({"source": "prescription", "version": issued.json()["version_id"],
                "date": date, "time": clock}, label)
    for endpoint in ("alerts", "care-circle", "followup-and-chat"):
        assert read(f"family/{pid}/{endpoint}", family)["patient_id"] == pid
        assert client.get(f"/api/v1/family/{foreign}/{endpoint}", headers=family).status_code == 403


def test_mobile_portal_distinguishes_empty_records_from_revoked_access(client, phase1_scope):
    from datetime import timedelta
    from app.database import SessionLocal
    from app.models import CareBinding
    from app.timeutil import utc_now

    (_, pid, sn), (_, other, _) = phase1_scope
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)

    def scope(endpoint, patient_id, visible):
        r = client.get(f"/api/v1/portal/{endpoint}", params={"patient_id": patient_id}, headers=family)
        assert r.status_code == 200
        data = r.json()
        assert data["patient_id"] == patient_id and data["can_view_medical"] is visible
        return data["records" if endpoint == "records" else "series"]

    me = client.get("/api/v1/auth/me", headers=family).json()
    assert me["linked_patients"][0]["can_view_medical"] is True
    for endpoint in ("records", "trends"):
        assert scope(endpoint, pid, True) == []
        assert scope(endpoint, other, False) == []
        assert scope(endpoint, 2147483600, False) == []
        assert client.get(f"/api/v1/portal/{endpoint}?patient_id=0", headers=family).status_code == 422
    with SessionLocal() as db:
        # MySQL DATETIME(0) can round a just-created sample into the next second.
        sid = _phase1_session(db, pid, sn, "scope", started_at=utc_now() - timedelta(minutes=1)).id
        db.commit()
    for endpoint in ("records", "trends"):
        assert [(row["patient_id"], row["session_id"]) for row in scope(endpoint, pid, True)] == [(pid, sid)]
    report = f"/api/v1/portal/records/{sid}/report"
    assert client.get(report, headers=family).json()["patient_id"] == pid
    with SessionLocal() as db:
        db.query(CareBinding).filter_by(user_id=me["user"]["id"], patient_id=pid).one().can_view_medical = False
        db.commit()
    assert client.get("/api/v1/auth/me", headers=family).json()["linked_patients"][0]["can_view_medical"] is False
    for endpoint in ("records", "trends"):
        assert scope(endpoint, pid, False) == []
    assert client.get(report, headers=family).status_code == 403
    assert client.get(f"/api/v1/family/{pid}/followup-and-chat", headers=family).status_code == 403


def test_mobile_checkin_reads_are_side_effect_free_and_shared(client, phase1_scope, monkeypatch):
    from datetime import datetime
    from app.database import SessionLocal
    from app.models import DailyCheckin, Prescription
    from app.routers import patient as patient_routes

    (org, pid, sn), (_, other, _) = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    doctor = _phase1_user("doctor", org_id=org, badge=True)
    patient_url = f"/api/v1/patient/{pid}"
    path = patient_url + "/checkin"
    with SessionLocal() as db:
        db.add(Prescription(patient_id=pid, signed_by_doctor="测试医师", ctar_sets_per_day=2))
        db.commit()

    def snapshot():
        state = client.get(path, headers=patient).json()
        dashboard = client.get(f"/api/v1/family/{pid}/dashboard", headers=family).json()
        profile = client.get(f"/api/v1/hospital/patients/{pid}/profile", headers=doctor).json()
        assert state == dashboard["today_checkin"] == profile["today_checkin"]
        home = client.get(patient_url + "/home", headers=patient).json()
        assert home["has_checkin"] == state["has_record"]
        assert home["checkin_date"] == state["checkin_date"]
        assert all(meal["done"] == state[meal["slot"] + "_done"] for meal in home["meals_today"])
        return state

    empty = snapshot()
    assert empty["has_record"] is False and empty["updated_at_iso"] is None
    assert empty["checkin_timezone"] == "Asia/Shanghai"
    training = client.get(patient_url + "/ctar-plan", headers=patient).json()
    assert training["sets_completed_today"] == 0 and training["calendar_14d"] == []
    for body, status in [
        ({"patient_id": other, "lunch_done": True}, 422),
        ({"patient_id": pid}, 422),
        ({"patient_id": pid, "checkin_date": "2000-01-01", "dinner_done": True}, 409),
        ({"patient_id": pid, "expected_revision": "x", "breakfast_done": True}, 422),
    ]:
        assert client.put(path, headers=patient, json=body).status_code == status
    with SessionLocal() as db:
        assert db.query(DailyCheckin).filter_by(patient_id=pid).count() == 0

    body = {"patient_id": pid, "checkin_date": empty["checkin_date"],
            "expected_revision": empty["revision"], "lunch_done": True}
    updated = client.put(path, headers=patient, json=body)
    assert updated.status_code == 200, updated.text
    current = snapshot()
    assert updated.json() == {"updated": True, **current}
    assert current["has_record"] and current["updated_at_iso"].endswith("Z")
    assert current["lunch_done"] and not current["all_meals_done"]
    # Old clients can patch only the changed fields. Replaying a value is a no-op.
    legacy = client.put(path, headers=patient, json={"patient_id": pid, "lunch_done": True})
    assert legacy.json() == updated.json()
    assert client.put(path, headers=patient, json={**body, "lunch_done": False}).status_code == 409
    assert current == snapshot()
    assert client.put(f"/api/v1/patient/{other}/checkin", headers=patient,
                      json={"patient_id": other, "dinner_done": True}).status_code == 403

    monkeypatch.setattr(patient_routes, "utc_now", lambda: datetime(2028, 2, 29, 15, 59, 59))
    late = client.get(path, headers=patient).json()
    assert late["checkin_date"] == "2028-02-29"
    monkeypatch.setattr(patient_routes, "utc_now", lambda: datetime(2028, 2, 29, 16, 0, 0))
    assert client.put(path, headers=patient, json={
        "patient_id": pid, "checkin_date": late["checkin_date"], "dinner_done": True,
    }).status_code == 409
    first = client.get(path, headers=patient).json()
    assert first["checkin_date"] == "2028-03-01" and not first["has_record"]


def test_mobile_checkin_concurrent_first_writes_and_cached_versions(client, phase1_scope):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from app.database import SessionLocal
    from app.models import DailyCheckin, Prescription

    (_, pid, sn), _ = phase1_scope
    user = _phase1_user("patient", patient_id=pid, device_sn=sn)
    path = f"/api/v1/patient/{pid}/checkin"
    with SessionLocal() as db:
        db.add(Prescription(patient_id=pid, signed_by_doctor="测试医生"))
        db.commit()

    def parallel(requests):
        barrier = Barrier(len(requests), timeout=8)

        def submit(payload):
            barrier.wait()
            if payload is None:
                return client.post(f"/api/v1/patient/{pid}/ctar-complete", headers=user)
            return client.put(path, headers=user, json={"patient_id": pid, **payload})

        with ThreadPoolExecutor(max_workers=len(requests)) as pool:
            return list(pool.map(submit, requests))

    first = parallel([{"breakfast_done": True}, {"lunch_done": True}, None, None])
    assert [r.status_code for r in first] == [200] * 4
    assert sorted(r.json()["sets_completed_today"] for r in first[-2:]) == [1, 2]
    with SessionLocal() as db:
        assert db.query(DailyCheckin).filter_by(patient_id=pid).count() == 1
    current = client.get(path, headers=user).json()
    assert current["breakfast_done"] and current["lunch_done"] and current["ctar_sets_completed"] == 2
    updates = parallel([{"expected_revision": current["revision"], "thickened_cups": i} for i in (1, 2)])
    assert sorted(r.status_code for r in updates) == [200, 409]
    saved = next(r.json() for r in updates if r.status_code == 200)
    assert saved == {"updated": True, **client.get(path, headers=user).json()}


def test_mobile_checkin_legacy_duplicates_show_one_current_day(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import DailyCheckin, Prescription
    from app.timeutil import cn_date_key, utc_now

    (org, pid, sn), _ = phase1_scope
    user = _phase1_user("patient", patient_id=pid, device_sn=sn)
    staff = _phase1_user("nurse", org_id=org, badge=True)
    now = utc_now()
    day = cn_date_key(now)
    with SessionLocal() as db:
        db.add(Prescription(patient_id=pid, signed_by_slp="测试治疗师", ctar_sets_per_day=2))
        db.add_all([DailyCheckin(patient_id=pid, checkin_date=day, updated_at=now, ctar_sets_completed=i)
                    for i in (0, 2)])
        db.commit()
    plan = client.get(f"/api/v1/patient/{pid}/ctar-plan", headers=user).json()
    assert plan["calendar_14d"] == [{"date": day, "completed": True, "sets_done": 2}]
    profile = client.get(f"/api/v1/hospital/patients/{pid}/profile", headers=staff).json()
    assert profile["home_adherence"]["days_tracked"] == 1
    assert profile["home_adherence"]["ctar_sets_target"] == 2
    assert profile["home_adherence"]["target_version"] == plan["version_id"]
    assert profile["home_adherence"]["ctar_adherence_pct"] == 100
    assert profile["prescription_history"][0]["signed_by"] == "测试治疗师"
    assert profile["today_checkin"]["ctar_sets_completed"] == 2
    with SessionLocal() as db:
        assert db.query(DailyCheckin).filter_by(patient_id=pid).count() == 2


def test_mobile_meal_observations_are_explicit_and_shared_only_with_authorized_readers(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import DailyCheckin, MealObservation

    (org, pid, sn), (other_org, other, _) = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    limited = _phase1_user("family", patient_id=pid, device_sn=sn, medical=False)
    doctor = _phase1_user("doctor", org_id=org, badge=True)
    nurse = _phase1_user("nurse", org_id=org, badge=True)
    outside = _phase1_user("doctor", org_id=other_org, badge=True)
    unverified = _phase1_user("nurse", org_id=org, patient_id=pid, device_sn=sn, medical=True)
    path = f"/api/v1/patient/{pid}/checkin"
    url = path + "/meals/lunch"
    initial = client.get(path, headers=patient).json()
    assert initial["meal_entries"] == {}
    body = {"patient_id": pid, "checkin_date": initial["checkin_date"], "expected_revision": initial["revision"],
            "effort": 1, "signs": [1, 0], "helper": 1}

    for account in (family, doctor, nurse, limited, outside, unverified):
        assert client.put(url, headers=account, json=body).status_code == 403
    for account in (doctor, nurse, unverified):
        assert client.put(path, headers=account, json={"patient_id": pid, "lunch_done": True}).status_code == 403
    for change in (
        {"effort": -1}, {"effort": True}, {"helper": "0"}, {"helper": 2}, {"signs": []},
        {"signs": [2, 1]}, {"signs": [1, 1]}, {"signs": [3]}, {"signs": [False]},
        {"patient_id": other}, {"recorded_by_user_id": 999}, {"checkin_date": None},
    ):
        assert client.put(url, headers=patient, json={**body, **change}).status_code == 422
    assert client.put(path + "/meals/late", headers=patient, json=body).status_code == 422
    assert client.put(url, headers=patient, json={**body, "checkin_date": "2000-01-01"}).status_code == 409
    assert client.get(path, headers=patient).json() == initial

    ack = client.put(url, headers=patient, json=body)
    assert ack.status_code == 200, ack.text
    fresh = client.get(path, headers=patient).json()
    assert ack.json() == {"updated": True, **fresh}
    assert fresh["lunch_done"] and not fresh["breakfast_done"]
    entry = fresh["meal_entries"]["lunch"]
    assert entry["signs"] == [0, 1] and entry["effort"] == 1 and entry["helper"] == 1
    assert entry["recorded_at_iso"].endswith("Z") and "recorded_by_user_id" not in entry
    assert client.put(url, headers=patient, json=body).status_code == 409
    same = client.put(url, headers=patient, json={**body, "expected_revision": fresh["revision"]})
    assert same.json() == ack.json()
    for account in (limited, outside, unverified):
        assert client.get(path + "/history", headers=account).status_code == 403
        assert client.get(f"/api/v1/family/{pid}/dashboard", headers=account).status_code == 403
    assert "meal_entries" not in client.get(path, headers=limited).json()
    assert client.get(path + "/history?days=31", headers=patient).status_code == 422
    for account in (patient, family, doctor, nurse):
        history = client.get(path + "/history?days=7", headers=account).json()
        assert history["records"] == [fresh] and history["patient_id"] == pid
    assert client.get(f"/api/v1/family/{pid}/dashboard", headers=family).json()["today_checkin"] == fresh
    assert client.get(f"/api/v1/hospital/patients/{pid}/profile", headers=nurse).json()["today_checkin"] == fresh
    with SessionLocal() as db:
        row = db.query(DailyCheckin).filter_by(patient_id=pid).one()
        item = db.query(MealObservation).filter_by(checkin_id=row.id).one()
        assert item.family_assisted and item.recorded_by_user_id == client.get(
            "/api/v1/auth/me", headers=patient,
        ).json()["user"]["id"]


def test_mobile_meal_correction_withdrawal_and_legacy_completion_do_not_resurrect_details(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import DailyCheckin, MealObservation

    (_, pid, sn), _ = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    path = f"/api/v1/patient/{pid}/checkin"

    def current():
        state = client.get(path, headers=patient).json()
        return {"patient_id": pid, "checkin_date": state["checkin_date"], "expected_revision": state["revision"]}

    def meal(effort, signs):
        response = client.put(path + "/meals/snack", headers=patient,
                              json={**current(), "effort": effort, "signs": signs, "helper": 0})
        assert response.status_code == 200, response.text
        return response.json()

    legacy = client.put(path, headers=patient, json={"patient_id": pid, "breakfast_done": True})
    assert legacy.json()["meal_entries"] == {}
    first = meal(2, [0])
    correction = meal(0, [2])
    assert first["revision"] != correction["revision"]
    assert correction["meal_entries"]["snack"]["effort"] == 0
    assert correction["meal_entries"]["snack"]["signs"] == [2]
    assert set(correction["meal_entries"]) == {"snack"}
    assert client.put(path, headers=patient, json={"patient_id": pid, "snack_done": False}).status_code == 409
    assert client.put(path, headers=family, json={**current(), "snack_done": False}).status_code == 403
    removed = client.put(path, headers=patient, json={**current(), "snack_done": False})
    assert removed.status_code == 200 and not removed.json()["snack_done"] and removed.json()["meal_entries"] == {}
    retried = client.put(path, headers=patient, json={"patient_id": pid, "snack_done": True})
    assert retried.json()["snack_done"] and retried.json()["meal_entries"] == {}
    history = client.get(path + "/history", headers=family).json()["records"]
    assert len(history) == 1 and history[0]["meal_entries"] == {}
    with SessionLocal() as db:
        row = db.query(DailyCheckin).filter_by(patient_id=pid).one()
        changes = db.query(MealObservation).filter_by(checkin_id=row.id).order_by(MealObservation.id).all()
        assert [(c.effort, c.withdrawn) for c in changes] == [(2, False), (0, False), (None, True)]


def test_mobile_meal_parallel_edits_have_one_winner(client, phase1_scope):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    (_, pid, sn), _ = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    path = f"/api/v1/patient/{pid}/checkin"
    before = client.get(path, headers=patient).json()
    gate = Barrier(2, timeout=8)

    def edit(effort):
        gate.wait()
        return client.put(path + "/meals/dinner", headers=patient, json={
            "patient_id": pid, "checkin_date": before["checkin_date"], "expected_revision": before["revision"],
            "effort": effort, "signs": [2], "helper": 0,
        })

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(edit, (0, 1)))
    assert sorted(response.status_code for response in results) == [200, 409]
    winner = next(r.json() for r in results if r.status_code == 200)
    assert {"updated": True, **client.get(path, headers=patient).json()} == winner


def test_sqlite_reference_matches_application_table_and_column_names():
    from contextlib import closing
    from pathlib import Path
    import sqlite3

    from app.database import Base

    script = (Path(__file__).resolve().parents[1] / "sql" / "schema.sql").read_text(encoding="utf-8")
    with closing(sqlite3.connect(":memory:")) as db:
        db.executescript(script)
        db.executescript(script)
        names = db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        assert {row[0] for row in names} == set(Base.metadata.tables)
        for name, table in Base.metadata.tables.items():
            assert {c[1] for c in db.execute(f'PRAGMA table_info("{name}")')} == set(table.columns.keys()), name
        assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_storage_upgrade_preserves_legacy_checkins_and_messages_without_backfill():
    from sqlalchemy import create_engine, inspect
    from sqlalchemy.orm import Session

    from app.checkins import checkin_snapshot
    from app.database import Base
    from app.models import CareMessage, CareMessageLink, DailyCheckin, MealObservation, Patient
    from app.phase2_migration import upgrade

    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine, tables=[
        table for table in Base.metadata.sorted_tables
        if table.name not in {"meal_observations", "meal_observation_links", "care_message_links"}
    ])
    with Session(engine) as db:
        patient = Patient(patient_uuid="migration", patient_code="MIG", full_name="测试", call_name="测试", diagnosis="")
        db.add(patient)
        db.flush()
        db.add(DailyCheckin(patient_id=patient.id, checkin_date="2026-02-01", lunch_done=True, thickened_cups=2))
        db.add(CareMessage(patient_id=patient.id, channel="nurse_chat", sender_role="family",
                           sender_name="测试", content_text="历史留言"))
        db.commit()
    assert not inspect(engine).has_table("meal_observations")
    upgrade(engine)
    upgrade(engine)
    with Session(engine) as db:
        assert inspect(engine).has_table("meal_observation_links")
        saved = checkin_snapshot(db, db.query(DailyCheckin).one())
        assert saved["lunch_done"] and saved["checkin_date"] == "2026-02-01" and saved["thickened_cups"] == 2
        assert saved["meal_entries"] == {} and db.query(MealObservation).count() == 0
        assert db.query(CareMessage).one().content_text == "历史留言" and db.query(CareMessageLink).count() == 0
    engine.dispose()


def test_mobile_alert_owner_scope_and_paging(client, phase1_scope):
    from datetime import datetime
    from app.database import SessionLocal
    from app.models import Alert, SwallowSession

    (_, pid, sn), (_, other, other_sn) = phase1_scope
    owner = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    second = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    foreign = _phase1_user("family", patient_id=other, device_sn=other_sn, medical=True)
    with SessionLocal() as db:
        own_session = _phase1_session(db, pid, sn, "mine")
        foreign_session = _phase1_session(db, other, other_sn, "other")
        def alert(i, **fields):
            return Alert(alert_code=f"MA-{pid}-{i}", patient_id=pid, device_sn=sn, title_family="提醒",
                         title_doctor="提醒", detail_text="", created_at=datetime(2026, 1, 1),
                         alert_type=fields.pop("alert_type", "electrode_detach"), **fields)
        actual = [alert(i, session_id=own_session.id) for i in range(12)]
        broken = alert(12, session_id=foreign_session.id)
        question = alert(13, alert_type="nurse_message")
        closed = alert(14, workflow_stage="CLOSED", status="RESOLVED")
        db.add_all([*actual, broken, question, closed])
        db.commit()
        active = [broken.id] + [a.id for a in reversed(actual)]
        own_id, foreign_id, question_id = own_session.id, foreign_session.id, question.id

    path = f"/api/v1/family/{pid}/alerts"
    def action(aid, account, verb, **fields):
        return client.post(f"/api/v1/family/alerts/{aid}/action", headers=account, json={"action": verb, **fields})

    first = client.get(path, headers=owner).json()
    assert first["pending_total"] == 13 and len(first["alerts"]) == 10
    assert first["next_before_alert_id"] == first["alerts"][-1]["alert_id"]
    assert all(item["patient_id"] == pid and item["alert_id"] != question_id for item in first["alerts"])
    assert action(question_id, owner, "claim").status_code == 409
    assert client.get(f"/api/v1/family/{pid}/dashboard", headers=owner).json()["active_alert"]["alert_id"] == active[0]
    assert client.get(path + "?page_size=51", headers=owner).status_code == 422
    assert client.get(f"/api/v1/family/{other}/alerts?before_alert_id={active[1]}", headers=foreign).status_code == 404
    page = client.get(path + "?open_only=true&page_size=2", headers=owner).json()
    assert [a["alert_id"] for a in page["alerts"]] == active[:2]
    target = page["next_before_alert_id"]
    assert action(target, owner, "resolve").status_code == 409
    assert action(target, foreign, "claim").status_code == 403
    assert action(target, owner, "claim", patient_id=other).status_code == 422
    claimed = action(target, owner, "claim", patient_id=pid).json()
    assert not claimed["locked_by_other"] and claimed["patient_id"] == pid and claimed["alert_id"] == target
    assert action(target, second, "claim").json()["locked_by_other"]
    assert action(target, second, "resolve", resolution_note="误操作").status_code == 409
    done = action(target, owner, "resolve").json()
    assert done["resolution_note"] == "" and done["synced_to_session"] and done["status"] == "RESOLVED"
    assert action(target, owner, "resolve").status_code == 409
    with SessionLocal() as db:
        resolved = db.get(Alert, target)
        assert resolved.workflow_stage == "CLOSED"
        # Simulate a pre-upgrade row; stage filters must agree with the returned ticket.
        resolved.workflow_stage = "WAIT_SLP"
        db.commit()
    clinician = _phase1_user("doctor", org_id=phase1_scope[0][0], badge=True)
    queue = "/api/v1/hospital/mdt-tickets"
    for stage in ("CLOSED", "WAIT_SLP"):
        page = client.post(queue + "/query", headers=clinician, json={"stage": stage}).json()
        matching = [row["workflow_stage"] for row in page["tickets"] if row["alert_id"] == target]
        assert matching == (["CLOSED"] if stage == "CLOSED" else [])
    assert client.get(f"{queue}/{target}/messages", headers=clinician).json()["workflow_stage"] == "CLOSED"
    # A cursor still works when its alert is no longer in the open queue.
    rest = client.get(path + f"?open_only=true&page_size=20&before_alert_id={target}", headers=owner).json()
    assert [a["alert_id"] for a in rest["alerts"]] == active[2:]
    assert rest["pending_total"] == 12 and rest["next_before_alert_id"] is None
    assert action(active[0], owner, "claim").status_code == 200
    assert not action(active[0], owner, "resolve", resolution_note="已记录").json()["synced_to_session"]
    with SessionLocal() as db:
        events = json.loads(db.get(SwallowSession, own_id).timeline_events_json)
        assert len(events) == 1 and events[0]["title"].endswith("已记录跟进结果")
        assert json.loads(db.get(SwallowSession, foreign_id).timeline_events_json) == []


def test_mobile_chat_threads_retries_and_authorization(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import Alert, CareMessage, CareMessageLink, Device

    (org, pid, sn), (other_org, other, other_sn) = phase1_scope
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    limited = _phase1_user("family", patient_id=pid, device_sn=sn)
    foreign = _phase1_user("family", patient_id=other, device_sn=other_sn, medical=True)
    nurse = _phase1_user("nurse", org_id=org, badge=True)
    unverified = _phase1_user("nurse", org_id=org)
    outside = _phase1_user("doctor", org_id=other_org, badge=True)
    send = "/api/v1/family/nurse-message"
    chat = f"/api/v1/family/{pid}/followup-and-chat"
    request = {"patient_id": pid, "content_text": "  问题一  ", "client_message_id": "case_a_1"}
    with SessionLocal() as db:
        db.add(CareMessage(patient_id=pid, channel="nurse_chat", sender_role="nurse",
                           sender_name="测试", content_text="历史留言"))
        db.query(Device).filter_by(patient_id=pid).update({"lifecycle_status": "retired"})
        db.commit()

    for guest in (limited, foreign, nurse):
        assert client.post(send, json=request, headers=guest).status_code == 403
    for invalid in ({"content_text": "   "}, {"image_tag": "a" * 65}, {"client_message_id": "?"}):
        assert client.post(send, json={**request, **invalid}, headers=family).status_code == 422
    sent = client.post(send, json=request, headers=family)
    assert sent.status_code == 200, sent.text
    first = sent.json()
    assert first["sent"] and not first["replayed"] and first["patient_id"] == pid
    aid = first["alert_id"]
    replay = client.post(send, json=request, headers=family)
    assert replay.json() == {**first, "replayed": True}
    conflict = client.post(send, json={**request, "content_text": "不同的内容"}, headers=family)
    assert conflict.status_code == 409
    second = client.post(send, json={"patient_id": pid, "content_text": "问题二"}, headers=family).json()
    assert second["alert_id"] != aid
    # An independent account can safely use the same local request ID.
    another = client.post(send, json={**request, "patient_id": other}, headers=foreign).json()
    assert another["patient_id"] == other and another["alert_id"] != aid
    queue = client.get("/api/v1/hospital/mdt-tickets", headers=nurse).json()
    assert queue["pending_total"] == 2
    ticket = next(row for row in queue["tickets"] if row["alert_id"] == aid)
    assert ticket["detail_text"] == "问题一" and ticket["device_sn"] == ""
    assert not client.get(f"/api/v1/family/{pid}/alerts", headers=family).json()["alerts"]
    assert client.get(f"/api/v1/family/{pid}/dashboard", headers=family).json()["active_alert"] is None
    reply = f"/api/v1/hospital/mdt-tickets/{aid}/reply"
    text = {"patient_id": pid, "client_message_id": "reply_a_1", "reply_text": " 针对问题一的回复 "}
    for guest in (outside, unverified, family):
        assert client.post(reply, json=text, headers=guest).status_code == 403
    for invalid in ({"patient_id": other}, {"reply_text": "  "}, {"close_ticket": "true"}):
        assert client.post(reply, json={**text, **invalid}, headers=nurse).status_code == 422
    receipt = client.post(reply, json=text, headers=nurse).json()
    assert receipt["replied"] and receipt["synced_to_family_28"] and receipt["patient_id"] == pid
    assert receipt["ticket_status"] == "PENDING" and receipt["alert_id"] == aid
    assert client.post(reply, json=text, headers=nurse).json() == {**receipt, "replayed": True}
    assert client.post(reply, json={**text, "close_ticket": True}, headers=nurse).status_code == 409
    assert client.post(f"/api/v1/hospital/mdt-tickets/{second['alert_id']}/reply",
                       json=text, headers=nurse).status_code == 409
    closed = client.post(reply, headers=nurse, json={"reply_text": "处理完毕", "close_ticket": True}).json()
    assert closed["workflow_stage"] == "CLOSED" and closed["ticket_status"] == "RESOLVED"
    assert client.post(reply, headers=nurse, json={"reply_text": "重复回复"}).status_code == 409

    def messages(**params):
        result = client.get(chat, params=params, headers=family)
        assert result.status_code == 200, result.text
        return result.json()

    all_rows = messages()["nurse_messages"]
    assert [row["content_text"] for row in all_rows] == ["历史留言", "问题一", "问题二", "针对问题一的回复", "处理完毕"]
    assert all_rows[0]["alert_id"] is None
    assert all(item["patient_id"] == pid and "sender_user_id" not in item for item in all_rows)
    assert messages(alert_id=another["alert_id"])["nurse_messages"] == []
    thread = messages(alert_id=aid)["nurse_messages"]
    assert [row["id"] for row in thread] == [first["message_id"], receipt["message_id"], closed["message_id"]]
    assert all(row["workflow_stage"] == "CLOSED" and row["alert_id"] == aid for row in thread)
    assert messages(alert_id=second["alert_id"])["nurse_messages"] == [all_rows[2]]
    history = f"/api/v1/hospital/mdt-tickets/{aid}/messages"
    for guest in (family, unverified, outside):
        assert client.get(history, headers=guest).status_code == 403
    current = client.get(history, headers=nurse, params={"message_limit": 2}).json()
    assert current["patient_id"] == pid and current["alert_id"] == aid and current["workflow_stage"] == "CLOSED"
    assert current["next_before_message_id"] == receipt["message_id"]
    assert [m["content_text"] for m in current["messages"]] == ["针对问题一的回复", "处理完毕"]
    assert all(m["is_reply"] and m["sender_role"] == "nurse" for m in current["messages"])
    earlier = client.get(history, headers=nurse, params={"before_message_id": current["next_before_message_id"]}).json()
    assert [m["message_id"] for m in earlier["messages"]] == [first["message_id"]]
    question = earlier["messages"][0]
    assert not question["is_reply"] and question["sender_role"] == "family"
    assert set(question) == {"message_id", "is_reply", "sender_role", "content_text", "created_at_iso"}
    assert client.get(history, headers=nurse, params={"before_message_id": second["message_id"]}).status_code == 404
    assert client.get(chat, headers=limited).status_code == 403
    assert client.get(chat, headers=foreign).status_code == 403
    assert client.get(chat, headers=family, params={"before_message_id": another["message_id"]}).status_code == 404
    assert client.get(chat, headers=family, params={"message_limit": 101}).status_code == 422
    page = messages(message_limit=2)
    assert page["nurse_messages"] == all_rows[-2:] and page["next_before_message_id"] == receipt["message_id"]
    older = messages(before_message_id=page["next_before_message_id"])
    assert older["nurse_messages"] == all_rows[:-2] and older["next_before_message_id"] is None
    with SessionLocal() as db:
        assert db.query(Alert).filter_by(patient_id=pid).count() == 2
        assert db.query(CareMessageLink).filter_by(alert_id=aid).count() == 3
        assert db.get(Alert, aid).resolution_note == "处理完毕"


def test_mobile_retry_during_send_and_competing_closures_are_atomic(client, phase1_scope):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from app.database import SessionLocal
    from app.models import Alert, CareMessage

    (org, pid, sn), _ = phase1_scope
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    nurse = _phase1_user("nurse", org_id=org, badge=True)
    doctor = _phase1_user("doctor", org_id=org, badge=True)

    def race(path, requests):
        gate = Barrier(2, timeout=8)
        def send(req):
            headers, body = req
            gate.wait()
            return client.post(path, headers=headers, json=body)
        with ThreadPoolExecutor(max_workers=2) as executor:
            return list(executor.map(send, requests))

    request = (family, {"patient_id": pid, "content_text": "同一次发送", "client_message_id": "simulated_send"})
    results = race("/api/v1/family/nurse-message", [request, request])
    assert [r.status_code for r in results] == [200, 200]
    assert sorted(r.json()["replayed"] for r in results) == [False, True]
    first, second = [r.json() for r in results]
    assert (first["alert_id"], first["message_id"]) == (second["alert_id"], second["message_id"])
    reply = f"/api/v1/hospital/mdt-tickets/{first['alert_id']}/reply"
    close = {"patient_id": pid, "close_ticket": True, "client_message_id": "simulated_close"}
    replies = [(nurse, {**close, "reply_text": "第一位回复"}), (doctor, {**close, "reply_text": "第二位回复"})]
    results = race(reply, replies)
    assert sorted(r.status_code for r in results) == [200, 409]
    index = next(i for i, r in enumerate(results) if r.status_code == 200)
    sender, body = replies[index]
    retry = client.post(reply, headers=sender, json=body)
    assert retry.json() == {**results[index].json(), "replayed": True}
    with SessionLocal() as db:
        ticket = db.query(Alert).filter_by(patient_id=pid).one()
        assert ticket.resolution_note == body["reply_text"] and ticket.workflow_stage == "CLOSED"
        assert db.query(CareMessage).filter_by(patient_id=pid, channel="nurse_chat").count() == 2


def test_mobile_portal_batches_lists_scopes_transfers_and_paginates_ties(client, phase1_scope):
    from datetime import timedelta
    from sqlalchemy import event

    from app.database import SessionLocal, engine
    from app.models import Device, RawDataFile
    from app.timeutil import utc_now

    (org, pid, sn), (_, other, _) = phase1_scope
    doctor = _phase1_user("doctor", org_id=org, badge=True)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    now = (utc_now() - timedelta(minutes=1)).replace(microsecond=0)

    def file(db, sid, subject, code, serial=sn):
        db.add(RawDataFile(file_code=code, organization_id=org, patient_id=subject,
                           device_sn=serial, session_id=sid, file_name="test.bin", storage_uri="local://test.bin",
                           sha256_checksum="0" * 64, is_simulated=True))

    def measured(endpoint, **params):
        statements = []
        def track(conn, cursor, statement, *args):
            if statement.lstrip().upper().startswith("SELECT"):
                statements.append(statement)

        event.listen(engine, "before_cursor_execute", track)
        try:
            response = client.get("/api/v1/portal/" + endpoint, headers=doctor, params={"patient_id": pid, **params})
            assert response.status_code == 200, response.text
        finally:
            event.remove(engine, "before_cursor_execute", track)
        assert not any("timeline_events_json" in q or "report_summary_json" in q or "storage_uri" in q
                       for q in statements)
        return response.json(), len(statements)

    with SessionLocal() as db:
        first = _phase1_session(db, pid, sn, "first", started_at=now).id
        foreign = _phase1_session(db, other, sn, "prior", started_at=now).id
        file(db, foreign, other, f"PAST-{pid}")
        file(db, first, other, f"WRONG-{pid}")
        file(db, first, pid, f"DISPLACED-{pid}", serial="OTHER-DEVICE")
        file(db, first, pid, f"RIGHT-{pid}")
        db.commit()
    small, base_count = measured("records", limit=200)
    assert small["records"][0]["raw_file"]["file_code"] == f"RIGHT-{pid}"
    assert not small["has_more"] and small["next_before_session_id"] is None
    devices, base_devices = measured("devices")
    assert devices["total"] == 1 and devices["devices"][0]["raw_file_count"] == 1
    assert devices["devices"][0]["record_count"] == 1
    with SessionLocal() as db:
        for n in range(16):
            db.add(Device(device_sn=f"DEVICE-{pid}-{n}", patient_id=pid, organization_id=org))
        ids = [first] + [_phase1_session(db, pid, sn, f"test{i}", started_at=now).id for i in range(40)]
        db.commit()
    large, large_count = measured("records", limit=200)
    more_devices, large_devices = measured("devices")
    assert len(large["records"]) == 41 and large_count == base_count
    assert more_devices["total"] == 17 and large_devices == base_devices
    assert sum(item["record_count"] for item in more_devices["devices"]) == 41
    assert measured("trends", days=7)[0]["has_more"]
    records = "/api/v1/portal/records"
    first_page = measured("records", limit=3)[0]
    assert first_page["has_more"] and first_page["next_before_session_id"] == ids[-3]
    with SessionLocal() as db:
        _phase1_session(db, pid, sn, "inserted", started_at=now)
        db.commit()
    rest = measured("records", limit=38, before_session_id=ids[-3])[0]
    assert not rest["has_more"] and rest["next_before_session_id"] is None
    assert [s["session_id"] for s in first_page["records"] + rest["records"]] == list(reversed(ids))
    assert client.get(records, params={"before_session_id": foreign}, headers=doctor).status_code == 404
    assert client.get("/api/v1/portal/devices", params={"patient_id": other}, headers=doctor).json()["total"] == 0
    assert client.get(f"{records}/{first}/report", headers=doctor).json()["raw_file"]["file_code"] == f"RIGHT-{pid}"
    assert client.get(f"{records}/{first}/report", headers=family).json()["raw_file"] is None
    assert all(r["raw_file"] is None for r in client.get(records, headers=family).json()["records"])


def test_mobile_private_api_responses_do_not_enter_shared_caches(client, phase1_scope):
    (org, pid, sn), (_, foreign_id, _) = phase1_scope
    login = client.post("/api/v1/auth/wx-login", json={"demo_role": "patient", "accept_consent": True})
    assert login.status_code == 200
    assert login.headers.get("cache-control") == "private, no-store"
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    nurse = _phase1_user("nurse", org_id=org, badge=True)
    for endpoint, headers, status in [
        ("auth/me", {}, 401),
        ("auth/me", patient, 200),
        ("portal/records", family, 200),
        (f"patient/{pid}/checkin", patient, 200),
        (f"family/{pid}/followup-and-chat", family, 200),
        (f"hospital/patients/{pid}/profile", nurse, 200),
        (f"hospital/patients/{foreign_id}/profile", nurse, 403),
    ]:
        response = client.get(f"/api/v1/{endpoint}", headers=headers)
        assert response.status_code == status, endpoint
        assert response.headers.get("cache-control") == "private, no-store", endpoint
    for public in ("/health", "/web/"):
        assert "no-store" not in client.get(public).headers.get("cache-control", "")


def test_mobile_capabilities_describe_the_protocol_without_granting_access(client, phase1_scope):
    (_, pid, sn), _ = phase1_scope
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=False)
    me = client.get("/api/v1/auth/me", headers=family).json()
    assert me["interaction_capabilities"] == {
        "checkin_revision": True, "meal_observations": True, "message_replay": True, "training_version": True,
        "ticket_messages": True, "claim_before_resolve": True, "record_cursor": True,
        "family_meal_observation": True, "meal_followup": True, "meal_history_30d": True,
    }
    assert me["linked_patients"][0]["can_view_medical"] is False
    assert client.get(f"/api/v1/patient/{pid}/checkin/history", headers=family).status_code == 403
    assert client.post("/api/v1/family/nurse-message", headers=family, json={
        "patient_id": pid, "client_message_id": "test_1234", "content_text": "联调",
    }).status_code == 403


def test_mobile_family_summary_and_portal_use_the_same_beijing_calendar(client, phase1_scope, monkeypatch):
    from datetime import datetime, timedelta
    from uuid import uuid4
    from app.database import SessionLocal
    from app.models import Alert, ClinicalScale, CareMessage
    from app.routers import family, v1_portal

    (_, pid, sn), (_, other, _) = phase1_scope
    actor = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    # Beijing 2027-01-01 00:03. The 14-day window starts on Dec 19 at 00:00.
    now = datetime(2026, 12, 31, 16, 3)
    start = datetime(2026, 12, 18, 16)
    monkeypatch.setattr(family, "utc_now", lambda: now)
    monkeypatch.setattr(v1_portal, "utc_now", lambda: now)
    with SessionLocal() as db:
        for when, label, score in [
            (start - timedelta(seconds=1), "刚过期", 1), (start, "边界", 6),
            (now, "当天", 4), (now + timedelta(seconds=1), "未来", 1),
        ]:
            _phase1_session(db, pid, sn, label, started_at=when, smooth_rate_pct=score)
            for kind in ["EAT_10", "COMFORT_7PT"]:
                db.add(ClinicalScale(patient_id=pid, scale_type=kind, score_value=score, grade_label=label,
                                     recorded_by_role="patient", created_at=when))
            for owner, kind in [(pid, "followup"), (pid, "nurse_message"), (other, "followup")]:
                db.add(Alert(patient_id=owner, alert_code=uuid4().hex, device_sn="", alert_type=kind,
                             title_family=label, title_doctor=label, detail_text=label, created_at=when))
        db.add(CareMessage(patient_id=pid, channel="nurse_chat", sender_name="测试", sender_role="family",
                           content_text="更早的留言仍保留", created_at=start - timedelta(days=1)))
        db.commit()

    def read(url):
        result = client.get("/api/v1/" + url, headers=actor)
        assert result.status_code == 200
        return result.json()

    portal = read(f"portal/trends?patient_id={pid}&days=14")
    trend = read(f"family/{pid}/trends")
    chat = read(f"family/{pid}/followup-and-chat")
    summary = chat["portable_summary_14d"]
    for view in (portal, trend, summary):
        assert view["start_date"] == "2026-12-19" and view["end_date"] == "2027-01-01"
        assert view["window_timezone"] == "Asia/Shanghai"
    assert [s["smooth_rate_pct"] for s in portal["series"]] == [6, 4]
    assert [s["smooth_pct"] for s in trend["trajectory_14d"]] == [6, 4]
    assert trend["comfort_14d_avg"] == 5
    assert [row["label"] for row in trend["eat10_history"]] == ["边界", "当天"]
    assert summary["latest_eat10"] == summary["latest_comfort"] == "当天"
    assert summary["total_alerts"] == 2 and len(chat["nurse_messages"]) == 1
    assert read(f"family/{pid}/trends?range_days=7")["comfort_14d_avg"] == 4
    assert read(f"portal/trends?patient_id={pid}&days=1")["point_count"] == 1


def test_mobile_device_cards_use_saved_state_and_never_invent_a_patient_device(client, phase1_scope):
    from datetime import datetime
    from uuid import uuid4
    from app.database import SessionLocal
    from app.models import Device, Alert

    (_, pid, sn), _ = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    restricted = _phase1_user("family", patient_id=pid, device_sn=sn)
    assert "4G" not in _login(client, "patient")["network_declaration"]
    with SessionLocal() as db:
        device = db.query(Device).filter_by(device_sn=sn).one()
        device.last_heartbeat_at = datetime(2026, 1, 1, 1, 2, 3)
        device.online_status = "offline"
        db.add(Device(device_sn=uuid4().hex, patient_id=pid, lifecycle_status="retired",
                      last_heartbeat_at=datetime(2026, 1, 2)))
        alert = Alert(patient_id=pid, alert_code=uuid4().hex, device_sn=sn, alert_type="wet_voice_aspiration",
                      title_family="测试", title_doctor="测试", detail_text="测试")
        db.add(alert)
        db.commit()
        alert_id = alert.id
    url = f"/api/v1/patient/{pid}"
    dashboard = f"/api/v1/family/{pid}/dashboard"
    home = client.get(url + "/home", headers=patient).json()
    status = client.get(dashboard, headers=family).json()["device_status"]
    assert status["has_device"] and status["device_sn"] == sn and status["connection_mode"] == "usb_sd_gateway"
    assert status["last_heartbeat_at"] == home["last_heartbeat_at"] == "2026-01-01T01:02:03Z"
    assert home["collar_guard_text"] == status["network_badge"] == "设备上次记录为离线"
    assert home["show_gentle_banner"] is True
    assert client.get(url + "/home", headers=restricted).json()["show_gentle_banner"] is False
    check = client.get(f"/api/v1/devices/{sn}/self-check", headers=patient).json()
    assert check["check_source"] == "stored_device_state" and check["online_status"] == "offline"
    notice = client.get(f"/api/v1/devices/{sn}/protection", headers=patient).json()["service_notice_preview"]
    assert notice["preview_only"] and sn in notice["patient_label"]
    with SessionLocal() as db:
        db.query(Device).filter_by(device_sn=sn).one().lifecycle_status = "retired"
        db.get(Alert, alert_id).workflow_stage = "CLOSED"
        db.commit()
    home = client.get(url + "/home", headers=patient).json()
    status = client.get(dashboard, headers=family).json()["device_status"]
    assert not home["show_gentle_banner"] and "平稳" not in home["calm_status_headline"]
    assert not status["has_device"] and status["device_sn"] == "" and status["last_heartbeat_at"] is None
    assert status["network_badge"] == home["collar_guard_text"] == "暂无已绑定的可用设备"
    receipt = client.post(url + "/comfort-7pt", headers=patient, json={
        "patient_id": pid, "region_scores": {"前颈正中": 2}, "overall_feeling": "有点勒紧",
    })
    assert receipt.status_code == 200
    with SessionLocal() as db:
        generated = db.query(Alert).filter_by(patient_id=pid, alert_type="over_pressure_65kpa").one()
        assert generated.device_sn == ""


def test_mobile_contact_and_playback_receipts_require_actual_actions(client, phase1_scope, monkeypatch):
    from datetime import datetime
    from app.routers import patient as routes

    (org, pid, sn), (_, other, _) = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    clinician = _phase1_user("doctor", org_id=org, badge=True)
    proxy = _phase1_user("patient", patient_id=pid, device_sn=sn, relation_role="collab_family")
    base = f"/api/v1/patient/{pid}"
    help_url = base + "/gentle-self-help"
    info = client.get(help_url, headers=patient).json()
    assert info["can_call_family"] is False and info["steps"] == [] and "晓芸" not in str(info)
    circle = client.get(f"/api/v1/family/{pid}/care-circle", headers=family).json()
    assert not circle["automatic_call_enabled"] and not circle["invite_share_code"]

    def ack(actor, action, subject=pid):
        return client.post(help_url + "/ack", headers=actor, json={"patient_id": subject, "action": action})

    for action in ("call_family", "feeling_better"):
        result = ack(patient, action)
        assert result.status_code == 200
        receipt = result.json()
        assert receipt["recorded"] is receipt["delivered"] is receipt["can_call_family"] is False
        assert "未" in receipt["calm_receipt"] and "晓芸" not in receipt["calm_receipt"]
    assert ack(patient, "call_family", other).status_code == 422
    assert ack(patient, "invalid").status_code == 422
    assert ack(family, "call_family").status_code == 403
    assert ack(proxy, "call_family").status_code == 403

    endpoint = "/api/v1/family/voice-push"
    body = {"patient_id": pid, "content_text": "测试卡片", "audio_duration_sec": 3}
    assert client.post(endpoint, headers=clinician, json=body).status_code == 403
    assert client.post(endpoint, headers=family, json={**body, "content_text": "  "}).status_code == 422
    card = client.post(endpoint, headers=family, json=body).json()
    assert card["pushed"] and not card["external_notification_sent"]
    url = base + f"/voice/{card['message_id']}/played"
    for actor in (family, clinician, proxy):
        assert client.post(url, headers=actor).status_code == 403
    assert not client.get(base + "/home", headers=patient).json()["family_voice_card"]["is_played"]
    monkeypatch.setattr(routes, "utc_now", lambda: datetime(2026, 12, 24, 12, 0, 0))
    first = client.post(url, headers=patient).json()
    assert first["played_at"] == "2026-12-24T12:00:00Z"
    monkeypatch.setattr(routes, "utc_now", lambda: datetime(2026, 12, 24, 12, 0, 5))
    assert client.post(url, headers=patient).json() == first
    assert client.get(base + "/home", headers=patient).json()["family_voice_card"]["is_played"]


def test_mobile_training_counts_only_calendar_days_and_rejects_obsolete_plans(client, phase1_scope, monkeypatch):
    from datetime import datetime
    from app.database import SessionLocal
    from app.models import DailyCheckin, Prescription
    from app.routers import hospital, patient

    (org, pid, sn), _ = phase1_scope
    actor = _phase1_user("patient", patient_id=pid, device_sn=sn)
    helper = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    restricted = _phase1_user("family", patient_id=pid, device_sn=sn)
    staff = _phase1_user("nurse", org_id=org, badge=True)
    for module in (hospital, patient):
        monkeypatch.setattr(module, "utc_now", lambda: datetime(2027, 1, 13, 16, 3))
    url = f"/api/v1/patient/{pid}"
    diary = url + "/checkin"
    before = client.get(diary, headers=actor).json()
    body = {"patient_id": pid, "checkin_date": before["checkin_date"], "ctar_sets_completed": 2,
            "expected_revision": before["revision"], "expected_prescription_version": 1}
    assert client.put(diary, headers=actor, json=body).status_code == 409
    assert client.get(diary, headers=actor).json() == before
    with SessionLocal() as db:
        db.add(Prescription(patient_id=pid, version_id=1, signed_by_doctor="测试", ctar_sets_per_day=2))
        for day in ("2026-12-31", "2027-01-01", "2027-01-10", "2027-01-13"):
            db.add(DailyCheckin(patient_id=pid, checkin_date=day, ctar_sets_completed=2))
        db.commit()
    assert client.post(url + "/ctar-complete", headers=staff).status_code == 403
    assert client.put(diary, headers=restricted, json=body).status_code == 403
    assert client.put(diary, headers=actor, json=body).status_code == 200
    assert client.put(diary, headers=actor, json=body).status_code == 409
    plan = client.get(url + "/ctar-plan", headers=actor).json()
    profile = client.get(f"/api/v1/hospital/patients/{pid}/profile", headers=staff).json()["home_adherence"]
    history = client.get(diary + "/history?days=14", headers=helper).json()
    for view in (plan, profile, history):
        assert (view["start_date"], view["end_date"]) == ("2027-01-01", "2027-01-14")
        assert view["checkin_timezone"] == "Asia/Shanghai"
    assert [row["date"] for row in plan["calendar_14d"]] == [
        record["checkin_date"] for record in reversed(history["records"])
    ]
    assert plan["streak_days"] == 2 and plan["completed_days"] == profile["days_tracked"] == 4
    assert profile["ctar_adherence_pct"] == 100
    old = client.get(diary, headers=helper).json()
    with SessionLocal() as db:
        db.add(Prescription(patient_id=pid, version_id=2, signed_by_doctor="测试", ctar_sets_per_day=3))
        db.commit()
    edit = {**body, "expected_revision": old["revision"], "ctar_sets_completed": 3, "lunch_done": True}
    assert client.put(diary, headers=helper, json=edit).status_code == 409
    assert client.get(diary, headers=actor).json() == old
    edit["expected_prescription_version"] = 2
    assert client.put(diary, headers=helper, json=edit).status_code == 200
    updated = client.get(url + "/ctar-plan", headers=actor).json()
    assert updated["version_id"] == 2 and updated["sets_completed_today"] == 3
    assert updated["streak_days"] == updated["completed_days"] == 1


def test_mobile_family_can_only_observe_unrecorded_main_meals(client, phase1_scope):
    from datetime import timedelta
    from app.database import SessionLocal
    from app.models import Alert, DailyCheckin, MealObservation, MealObservationLink
    from app.timeutil import cn_datetime, utc_now

    (org, pid, sn), (_, foreign, other_sn) = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    limited = _phase1_user("family", patient_id=pid, device_sn=sn)
    other = _phase1_user("family", patient_id=foreign, device_sn=other_sn, medical=True)
    nurse = _phase1_user("nurse", org_id=org, badge=True)
    path = f"/api/v1/patient/{pid}/checkin"
    url = path + "/family-observations/"
    initial = client.get(path, headers=family).json()
    body = {"patient_id": pid, "checkin_date": initial["checkin_date"], "expected_revision": initial["revision"],
            "effort": None, "signs": [1, 0], "helper": 2}
    for actor in (patient, limited, other, nurse):
        assert client.put(url + "lunch", headers=actor, json=body).status_code == 403
    for change in ({"effort": 0}, {"helper": 1}, {"helper": "2"}, {"signs": [1, 2]}, {"signs": [1, 1]},
                   {"patient_id": foreign}, {"request_family_followup": True}):
        assert client.put(url + "lunch", headers=family, json={**body, **change}).status_code == 422
    assert client.put(url + "snack", headers=family, json=body).status_code == 422
    assert client.get(path, headers=patient).json() == initial

    response = client.put(url + "lunch", headers=family, json=body)
    assert response.status_code == 200, response.text
    saved = client.get(path, headers=patient).json()
    assert response.json() == {"updated": True, **saved}
    entry = saved["meal_entries"]["lunch"]
    assert entry["helper"] == 2 and entry["effort"] is None and entry["signs"] == [0, 1]
    assert "family_followup" not in entry and "recorded_by_user_id" not in entry
    assert "meal_entries" not in client.get(path, headers=limited).json()
    assert client.get(f"/api/v1/hospital/patients/{pid}/profile", headers=nurse).json()["today_checkin"] == saved
    assert client.put(url + "dinner", headers=family, json=body).status_code == 409
    body["expected_revision"] = saved["revision"]
    assert client.put(url + "lunch", headers=family, json=body).status_code == 409
    with SessionLocal() as db:
        assert db.query(Alert).filter_by(patient_id=pid).count() == 0
        item = db.get(MealObservation, entry["entry_id"])
        assert db.get(MealObservationLink, item.id).source == "family"
        assert item.recorded_by_user_id == client.get("/api/v1/auth/me", headers=family).json()["user"]["id"]
        today = cn_datetime(utc_now()).date()
        for age in (29, 30):
            db.add(DailyCheckin(patient_id=pid, checkin_date=(today - timedelta(days=age)).isoformat(), lunch_done=True))
        db.commit()
    history = client.get(path + "/history?days=30", headers=family).json()
    assert len(history["records"]) == 2 and history["records"][-1]["checkin_date"] == history["start_date"]
    assert len(client.get(path + "/history?days=14", headers=patient).json()["records"]) == 1

    confirmed = client.put(path + "/meals/lunch", headers=patient, json={**body, "effort": 1, "helper": 0})
    assert confirmed.json()["meal_entries"]["lunch"]["helper"] == 0
    body["expected_revision"] = confirmed.json()["revision"]
    assert client.put(url + "lunch", headers=family, json=body).status_code == 409
    legacy = client.put(path, headers=patient, json={"patient_id": pid, "dinner_done": True}).json()
    body["expected_revision"] = legacy["revision"]
    assert client.put(url + "dinner", headers=family, json=body).status_code == 409
    assert set(client.get(path, headers=family).json()["meal_entries"]) == {"lunch"}


def test_mobile_meal_followup_is_opt_in_and_does_not_generate_a_clinical_ticket(client, phase1_scope):
    from app.database import SessionLocal
    from app.models import Alert
    (org, pid, sn), (_, other, other_sn) = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    restricted = _phase1_user("family", patient_id=pid, device_sn=sn)
    nurse = _phase1_user("nurse", org_id=org, badge=True)
    foreign = _phase1_user("family", patient_id=other, device_sn=other_sn, medical=True)
    path = f"/api/v1/patient/{pid}/checkin"

    def read():
        return client.get(path, headers=patient).json()

    def write(signs, request=False):
        current = read()
        return client.put(path + "/meals/lunch", headers=patient, json={
            "patient_id": pid, "checkin_date": current["checkin_date"], "expected_revision": current["revision"],
            "helper": 0, "effort": 1, "signs": signs, "request_family_followup": request,
        })

    assert write([1], True).status_code == 409
    assert not read()["has_record"]
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True, display_name="测试家属甲")
    second = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    assert write([1], "true").status_code == 422
    assert "family_followup" not in write([1]).json()["meal_entries"]["lunch"]
    family_url = f"/api/v1/family/{pid}"
    assert not client.get(family_url + "/alerts", headers=family).json()["alerts"]
    ack = write([1], True).json()
    request = ack["meal_entries"]["lunch"]["family_followup"]
    aid = request["alert_id"]
    assert request == {"alert_id": aid, "status": "PENDING", "claimed_at_iso": None, "resolved_at_iso": None}
    assert write([1], True).json() == ack
    changed = write([2], True).json()
    assert changed["meal_entries"]["lunch"]["family_followup"] == request
    with SessionLocal() as db:
        assert db.query(Alert).filter_by(patient_id=pid).count() == 1
    data = client.get(family_url + "/alerts?open_only=true", headers=family).json()
    assert data["pending_total"] == len(data["alerts"]) == 1 and not data["golden_three_steps"]
    row = data["alerts"][0]
    assert (row["checkin_date"], row["meal_slot"], row["alert_type"]) == (ack["checkin_date"], "lunch", "meal_followup")
    assert row["severity"] == "info"
    assert client.get(family_url + "/followup-and-chat", headers=family).json()["portable_summary_14d"]["total_alerts"] == 0
    hospital = "/api/v1/hospital"
    assert client.get(hospital + "/triage", headers=nurse).json()["kpi"]["pending_review_total"] == 0
    tickets = hospital + "/mdt-tickets"
    assert client.get(tickets, headers=nurse).json()["tickets"] == []
    assert client.get(f"{tickets}/{aid}/messages", headers=nurse).status_code == 404
    assert client.post(f"{tickets}/{aid}/reply", headers=nurse, json={"reply_text": "测试"}).status_code == 404
    action = f"/api/v1/family/alerts/{aid}/action"
    claim = {"patient_id": pid, "action": "claim"}
    for actor in (patient, restricted, foreign, nurse):
        assert client.post(action, headers=actor, json=claim).status_code == 403
    assert not client.post(action, headers=family, json=claim).json()["locked_by_other"]
    assert client.post(action, headers=second, json=claim).json()["locked_by_other"]
    in_progress = read()["meal_entries"]["lunch"]["family_followup"]
    assert in_progress["status"] == "CLAIMED" and in_progress["claimed_at_iso"].endswith("Z")
    resolve = {"patient_id": pid, "action": "resolve", "resolution_note": "仅家属侧提供的跟进说明"}
    assert client.post(action, headers=second, json=resolve).status_code == 409
    assert client.post(action, headers=family, json=resolve).json()["resolved"]
    done = read()
    receipt = done["meal_entries"]["lunch"]["family_followup"]
    assert receipt["status"] == "RESOLVED" and receipt["resolved_at_iso"].endswith("Z")
    assert "测试家属甲" not in str(done) and resolve["resolution_note"] not in str(done)
    assert client.get(path + "/history", headers=family).json()["records"][0] == done
    assert client.get(f"{hospital}/patients/{pid}/profile", headers=nurse).json()["today_checkin"] == done
    assert write([0], True).json()["meal_entries"]["lunch"]["family_followup"] == receipt
    assert not client.get(family_url + "/alerts?open_only=true", headers=family).json()["alerts"]


def test_mobile_meal_followup_withdrawal_and_concurrent_request(client, phase1_scope):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from app.database import SessionLocal
    from app.models import Alert, MealObservationLink

    (_, pid, sn), _ = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    viewer = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True, relation_role="viewer")
    path = f"/api/v1/patient/{pid}/checkin"
    reminders = f"/api/v1/family/{pid}/alerts"
    admin = _phase1_user("admin")
    before = client.get("/api/v1/admin/overview", headers=admin).json()["open_alerts"]
    initial = client.get(path, headers=patient).json()
    gate = Barrier(2, timeout=8)

    def submit(_):
        gate.wait()
        return client.put(path + "/meals/lunch", headers=patient, json={
            "patient_id": pid, "checkin_date": initial["checkin_date"], "expected_revision": initial["revision"],
            "helper": 0, "effort": 0, "signs": [2], "request_family_followup": True,
        })

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(submit, range(2)))
    assert sorted(r.status_code for r in results) == [200, 409]
    winner = next(r.json() for r in results if r.status_code == 200)
    assert {"updated": True, **client.get(path, headers=patient).json()} == winner
    assert client.get("/api/v1/admin/overview", headers=admin).json()["open_alerts"] == before
    assert client.get(reminders, headers=family).json()["pending_total"] == 1
    aid = winner["meal_entries"]["lunch"]["family_followup"]["alert_id"]
    action = f"/api/v1/family/alerts/{aid}/action"
    claim = {"patient_id": pid, "action": "claim"}
    assert client.post(action, headers=viewer, json=claim).status_code == 403
    assert client.post(action, headers=family, json=claim).json()["status"] == "CLAIMED"
    cancel = {"patient_id": pid, "checkin_date": initial["checkin_date"],
              "expected_revision": winner["revision"], "lunch_done": False}
    assert client.put(path, headers=patient, json=cancel).status_code == 409
    cancel["expected_revision"] = client.get(path, headers=patient).json()["revision"]
    result = client.put(path, headers=patient, json=cancel)
    assert result.status_code == 200 and result.json()["meal_entries"] == {}
    assert not client.get(reminders + "?open_only=true", headers=family).json()["alerts"]
    assert client.get(reminders, headers=family).json()["alerts"][0]["status"] == "CLOSED"
    for operation in ("claim", "resolve"):
        assert client.post(action, headers=family, json={**claim, "action": operation}).status_code == 409
    legacy = client.put(path, headers=patient, json={"patient_id": pid, "lunch_done": True})
    assert legacy.json()["meal_entries"] == {}
    with SessionLocal() as db:
        assert db.query(Alert).filter_by(patient_id=pid).one().workflow_stage == "CLOSED"
        assert db.query(MealObservationLink).filter_by(alert_id=aid).count() == 1


def test_mobile_meal_receipt_stays_on_the_same_day_and_preserves_existing_alerts(client, phase1_scope, monkeypatch):
    from datetime import datetime, timedelta
    from uuid import uuid4
    from app.database import SessionLocal
    from app.models import Alert
    from app.routers import patient as routes

    (_, pid, sn), _ = phase1_scope
    patient = _phase1_user("patient", patient_id=pid, device_sn=sn)
    family = _phase1_user("family", patient_id=pid, device_sn=sn, medical=True)
    path = f"/api/v1/patient/{pid}/checkin"
    now = datetime(2026, 12, 24, 15, 59, 59, 990000)
    monkeypatch.setattr(routes, "utc_now", lambda: now)
    with SessionLocal() as db:
        db.add(Alert(patient_id=pid, alert_code=uuid4().hex, device_sn=sn, alert_type="wet_voice_aspiration",
                     title_family="设备提醒", title_doctor="测试", detail_text="测试", created_at=now - timedelta(hours=1)))
        db.commit()
    today = client.get(path, headers=patient).json()
    body = {"patient_id": pid, "checkin_date": today["checkin_date"], "expected_revision": today["revision"],
            "effort": 1, "signs": [0], "helper": 1, "request_family_followup": True}
    saved = client.put(path + "/meals/dinner", headers=patient, json=body).json()
    assert saved == {"updated": True, **client.get(path, headers=patient).json()}
    assert saved["meal_entries"]["dinner"]["recorded_at_iso"] == "2026-12-24T15:59:59Z"
    assert saved["checkin_date"] == "2026-12-24"
    dashboard = client.get(f"/api/v1/family/{pid}/dashboard", headers=family).json()
    assert dashboard["active_alert"]["alert_type"] == "wet_voice_aspiration"
    mixed = client.get(f"/api/v1/family/{pid}/alerts", headers=family).json()
    assert mixed["pending_total"] == 2 and not mixed["golden_three_steps"] and not mixed["prohibition_badge"]
    now += timedelta(milliseconds=20)
    assert client.put(path + "/meals/dinner", headers=patient, json={**body, "expected_revision": saved["revision"]}).status_code == 409
    assert not client.get(path, headers=patient).json()["has_record"]
    assert client.get(path + "/history", headers=patient).json()["records"][0]["revision"] == saved["revision"]
