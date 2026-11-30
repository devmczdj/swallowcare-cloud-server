#!/usr/bin/env python3
"""V1.0 PC Workstation Cloud Data Gateway Client (Task Queue + Resumable Upload + SHA-256 + Idempotency).

Directly fulfills V1.0 architecture responsibilities for the PC Workstation layer:
- Local signal analysis (all DSP / swallow event recognition / metric calculation happens here, NEVER on cloud).
- Result packaging (`swallow_event_count`, `avg_duration_s`, `avg_interval_s`, events, structured report).
- Persistent local upload task queue (`upload_queue.json`) supporting offline capture, retry & resumable sync.
- Active HTTPS upload to Cloud Server:
  1) `POST /api/v1/workstation/raw-files/upload` (with SHA-256 integrity checksum + idempotency_key)
  2) `POST /api/v1/workstation/results/ingest` (pre-computed analysis results + report linked to raw_file_code)
"""

from __future__ import annotations

import base64
import hashlib
import json
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple


TransportFn = Callable[[str, str, Dict[str, str], Dict[str, Any]], Tuple[int, Dict[str, Any]]]


def _default_urllib_transport(
    method: str, url: str, headers: Dict[str, str], body: Dict[str, Any]
) -> Tuple[int, Dict[str, Any]]:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url=url,
        data=data,
        headers={**headers, "Content-Type": "application/json"},
        method=method.upper(),
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = {"detail": raw}
        return exc.code, parsed


def compute_workstation_metrics(events: List[Dict[str, Any]]) -> Dict[str, Any]:
    """PC 上位机本地汇总 V1.0 核心指标：吞咽事件次数、平均时长 (s)、平均事件间隔 (s)。"""
    valid_events = [e for e in events if e.get("label") != "artifact"]
    count = len(valid_events)
    if count == 0:
        return {
            "swallow_event_count": 0,
            "avg_duration_s": 0.0,
            "avg_interval_s": 0.0,
            "suspected_count": 0,
            "max_consecutive_suspected": 0,
            "smooth_rate_pct": 100.0,
        }

    durations = [float(e.get("duration_s", 0.92)) for e in valid_events]
    avg_dur = round(sum(durations) / len(durations), 2)

    # Calculate inter-swallow interval from hardware microsecond timestamps
    sorted_evs = sorted(valid_events, key=lambda e: int(e.get("start_hw_ts_us", 0)))
    intervals: List[float] = []
    for i in range(1, len(sorted_evs)):
        delta_us = int(sorted_evs[i]["start_hw_ts_us"]) - int(sorted_evs[i - 1]["start_hw_ts_us"])
        if delta_us > 0:
            intervals.append(delta_us / 1_000_000.0)
    avg_interval = round(sum(intervals) / len(intervals), 2) if intervals else 0.0

    suspected = 0
    consec = 0
    max_consec = 0
    for e in sorted_evs:
        if e.get("label") in {"delay", "wet_cough"}:
            suspected += 1
            consec += 1
            max_consec = max(max_consec, consec)
        else:
            consec = 0

    smooth_pct = round(((count - suspected) / count) * 100.0, 1)
    return {
        "swallow_event_count": count,
        "avg_duration_s": avg_dur,
        "avg_interval_s": avg_interval,
        "suspected_count": suspected,
        "max_consecutive_suspected": max_consec,
        "smooth_rate_pct": smooth_pct,
    }


class WorkstationCloudUploader:
    """PC 上位机本地持久化任务队列与云端网关上传器（支持弱网断点续传与幂等重试）。"""

    def __init__(
        self,
        cloud_base_url: str = "http://127.0.0.1:8000",
        workstation_id: str = "PC-WS-LAB-01",
        api_key: str = "swallowcare-pc-workstation-v1-key",
        queue_path: Optional[Path] = None,
        transport: Optional[TransportFn] = None,
    ) -> None:
        self.cloud_base_url = cloud_base_url.rstrip("/")
        self.workstation_id = workstation_id
        self.api_key = api_key
        self.queue_path = Path(queue_path) if queue_path else (Path(__file__).resolve().parent.parent / "upload_queue.json")
        self.transport: TransportFn = transport or _default_urllib_transport

    def _headers(self) -> Dict[str, str]:
        return {"X-Workstation-Key": self.api_key}

    def _load_queue(self) -> List[Dict[str, Any]]:
        if not self.queue_path.exists():
            return []
        try:
            return json.loads(self.queue_path.read_text(encoding="utf-8"))
        except Exception:
            return []

    def _save_queue(self, tasks: List[Dict[str, Any]]) -> None:
        self.queue_path.parent.mkdir(parents=True, exist_ok=True)
        self.queue_path.write_text(json.dumps(tasks, ensure_ascii=False, indent=2), encoding="utf-8")

    def enqueue_session_upload(
        self,
        *,
        device_sn: str,
        raw_bytes: bytes,
        file_name: str,
        file_format: str = "csv",
        upload_source: str = "usb_realtime",
        task_title: str = "PC上位机多模态吞咽监测任务",
        algo_version: str = "ws_dsp_v1.0.0",
        events: List[Dict[str, Any]],
        hw_ts_start_us: int = 0,
        hw_ts_end_us: int = 0,
        is_simulated: bool = False,
        data_origin: str = "real_device",
        abnormal_shutdown: bool = False,
        patient_id: Optional[int] = None,
        report_extra: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """将原始数据与本地算好的分析结果打包进入本地持久化任务队列（先落本地再异步上传，断网不丢数据）。"""
        sha256_hex = hashlib.sha256(raw_bytes).hexdigest().lower()
        base_idem = f"{device_sn.upper()}:{sha256_hex[:16]}:{hw_ts_start_us}"
        metrics = compute_workstation_metrics(events)

        task: Dict[str, Any] = {
            "task_id": base_idem,
            "status": "unsynced",  # unsynced | raw_uploaded | synced | failed
            "created_at": datetime.utcnow().isoformat(),
            "attempts": 0,
            "raw_file_code": None,
            "session_code": None,
            "session_id": None,
            "raw_payload": {
                "device_sn": device_sn.upper(),
                "workstation_id": self.workstation_id,
                "idempotency_key": f"RAW:{base_idem}",
                "upload_source": upload_source,
                "file_name": file_name,
                "file_format": file_format,
                "content_base64": base64.b64encode(raw_bytes).decode("ascii"),
                "expected_sha256": sha256_hex,
                "patient_id": patient_id,
                "hw_ts_start_us": hw_ts_start_us,
                "hw_ts_end_us": hw_ts_end_us,
                "is_simulated": is_simulated,
                "data_origin": data_origin,
                "abnormal_shutdown": abnormal_shutdown,
            },
            "result_payload": {
                "device_sn": device_sn.upper(),
                "workstation_id": self.workstation_id,
                "workstation_algo_version": algo_version,
                "idempotency_key": f"RES:{base_idem}",
                "raw_file_code": None,
                "patient_id": patient_id,
                "upload_source": upload_source,
                "task_title": task_title,
                "started_at_iso": datetime.utcnow().isoformat(),
                "hw_ts_start_us": hw_ts_start_us,
                "hw_ts_end_us": hw_ts_end_us,
                "swallow_event_count": metrics["swallow_event_count"],
                "avg_duration_s": metrics["avg_duration_s"],
                "avg_interval_s": metrics["avg_interval_s"],
                "suspected_count": metrics["suspected_count"],
                "max_consecutive_suspected": metrics["max_consecutive_suspected"],
                "smooth_rate_pct": metrics["smooth_rate_pct"],
                "is_simulated": is_simulated,
                "data_origin": data_origin,
                "sync_status": "synced",
                "is_offline_capture": upload_source == "sd_offline_import",
                "abnormal_shutdown": abnormal_shutdown,
                "events": events,
                "report_summary": {
                    "computed_locally_on": self.workstation_id,
                    **(report_extra or {}),
                },
            },
        }

        tasks = self._load_queue()
        if not any(t.get("task_id") == base_idem for t in tasks):
            tasks.append(task)
            self._save_queue(tasks)
        return task

    def flush_queue(
        self,
        *,
        selected_task_ids: Optional[List[str]] = None,
        upload_mode: str = "full",
    ) -> Dict[str, Any]:
        """按断点续传或选择性单独上传机制推送云端：
        - selected_task_ids: 指定需要单独上传的 task_id 列表（None 表示刷新全部待传记录）
        - upload_mode: "full" (完整包: 原始数据+分析结果) | "result_only" (仅单独上传分析结果) | "raw_only" (仅单独上传原始数据)
        """
        selected_set = set(selected_task_ids) if selected_task_ids is not None else None
        tasks = self._load_queue()
        synced_count = 0
        failed_count = 0

        for task in tasks:
            if selected_set is not None and task.get("task_id") not in selected_set:
                continue
            if selected_set is None and task.get("status") == "synced":
                continue
            if upload_mode == "full" and task.get("status") == "synced":
                continue

            task["attempts"] = int(task.get("attempts", 0)) + 1

            # Step 1: Upload raw data file when mode includes raw
            if upload_mode in {"full", "raw_only"} and not task.get("raw_file_code"):
                code, resp = self.transport(
                    "POST",
                    f"{self.cloud_base_url}/api/v1/workstation/raw-files/upload",
                    self._headers(),
                    task["raw_payload"],
                )
                if code != 200 or not resp.get("uploaded"):
                    task["status"] = "failed"
                    task["last_error"] = resp
                    failed_count += 1
                    continue
                task["raw_file_code"] = resp["file_code"]
                task["status"] = "raw_uploaded"
                if upload_mode == "raw_only":
                    task.pop("last_error", None)
                    synced_count += 1
                    continue

            # Step 2: Upload pre-computed analysis results when mode includes result
            if upload_mode in {"full", "result_only"} and not task.get("session_code"):
                task["result_payload"]["raw_file_code"] = task.get("raw_file_code")
                code2, resp2 = self.transport(
                    "POST",
                    f"{self.cloud_base_url}/api/v1/workstation/results/ingest",
                    self._headers(),
                    task["result_payload"],
                )
                if code2 != 200 or not resp2.get("ingested"):
                    task["status"] = "failed"
                    task["last_error"] = resp2
                    failed_count += 1
                    continue

                task["session_id"] = resp2["session_id"]
                task["session_code"] = resp2["session_code"]

            task["status"] = "synced" if (task.get("raw_file_code") and task.get("session_code")) else (
                "result_only_synced" if task.get("session_code") else "raw_uploaded"
            )
            task.pop("last_error", None)
            synced_count += 1

        self._save_queue(tasks)
        return {
            "total_tasks": len(tasks),
            "synced_now": synced_count,
            "failed_now": failed_count,
            "tasks": [
                {
                    "task_id": t["task_id"],
                    "status": t["status"],
                    "raw_file_code": t.get("raw_file_code"),
                    "session_id": t.get("session_id"),
                    "session_code": t.get("session_code"),
                    "attempts": t.get("attempts"),
                }
                for t in tasks
            ],
        }
