#!/usr/bin/env python3
"""V1.0 PC 上位机单向推送云端服务器联调模拟脚本（零外部依赖，直接服务服务端联调）。

严格验证 V1.0 端云单向边界：
- PC 上位机本地完成全部信号滤波、吞咽事件识别与指标汇总（云端零算法）；
- 携带 `X-Workstation-Key` 与幂等键 `idempotency_key` 单向推送至云端：
  1) `POST /api/v1/workstation/raw-files/upload`（64 位 SHA-256 逐位核验 + 原样冷存储落盘）
  2) `POST /api/v1/workstation/results/ingest`（结构化分析结果入库 + 审计留痕）

用法示例（在 backend/ 目录下）：
  # 1. 向本地已启动的 FastAPI 服务推送完整数据包（原始文件 + 评估结果）
  .venv/bin/python scripts/simulate_workstation_push.py --api http://127.0.0.1:8000

  # 2. 推送需关注（延迟/湿音偏高）样本
  .venv/bin/python scripts/simulate_workstation_push.py --scenario attention

  # 3. 演练 SHA-256 校验码防篡改拦截（触发 HTTP 422 并写入 audit_logs）
  .venv/bin/python scripts/simulate_workstation_push.py --tamper-drill

  # 4. 按需拆分上传（仅传原始文件 / 仅传结构化结果）
  .venv/bin/python scripts/simulate_workstation_push.py --upload-mode raw_only
  .venv/bin/python scripts/simulate_workstation_push.py --upload-mode result_only
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from sdk.cloud_uploader import WorkstationCloudUploader  # noqa: E402


def _build_sample_raw_csv(scenario: str, base_ts_us: int) -> bytes:
    lines = ["hw_ts_us,semg1_int16,semg2_int16,sound_db,vib_mv"]
    for step in range(25):
        ts = base_ts_us + step * 40_000
        active = 5 <= step <= 15
        if scenario == "attention":
            semg1 = 5400 if active else 980
            semg2 = 3800 if active else 910
            sound = 64.2 if active else 33.0
            vib = 1.12 if active else 0.24
        else:
            semg1 = 6800 if active else 920
            semg2 = 6450 if active else 890
            sound = 54.6 if active else 31.5
            vib = 0.94 if active else 0.22
        lines.append(f"{ts},{semg1},{semg2},{sound:.1f},{vib:.2f}")
    return ("\n".join(lines) + "\n").encode("utf-8")


def _build_events(scenario: str, base_ts_us: int) -> List[Dict[str, Any]]:
    if scenario == "attention":
        specs = [
            (1.12, "normal", "第1次吞咽基本平稳"),
            (1.38, "delay", "第2次吞咽启动略缓"),
            (1.46, "wet_cough", "第3次咽后高频湿音偏高"),
            (1.24, "delay", "第4次吞咽耗时偏长"),
            (1.05, "normal", "第5次吞咽恢复平稳"),
        ]
    else:
        specs = [
            (0.92, "normal", f"第{i + 1}次平稳吞咽")
            for i in range(5)
        ]

    events: List[Dict[str, Any]] = []
    for idx, (dur_s, label, summary) in enumerate(specs):
        start_us = base_ts_us + idx * 6_340_000
        end_us = start_us + int(dur_s * 1_000_000)
        events.append(
            {
                "event_seq": idx + 1,
                "start_hw_ts_us": start_us,
                "end_hw_ts_us": end_us,
                "duration_s": dur_s,
                "label": label,
                "confidence": 0.94,
                "summary": summary,
            }
        )
    return events


def _run_tamper_drill(api_base: str, api_key: str, device_sn: str, raw_bytes: bytes) -> None:
    real_sha = hashlib.sha256(raw_bytes).hexdigest()
    forged_sha = real_sha[:-4] + ("0000" if real_sha[-4:] != "0000" else "ffff")
    payload = {
        "device_sn": device_sn.upper(),
        "workstation_id": "PC-WS-LAB-01",
        "idempotency_key": f"TAMPER:{int(time.time() * 1000)}",
        "upload_source": "usb_realtime",
        "file_name": f"{device_sn}_tamper_drill.csv",
        "file_format": "csv",
        "content_base64": base64.b64encode(raw_bytes).decode("ascii"),
        "expected_sha256": forged_sha,
        "is_simulated": True,
        "data_origin": "simulated",
    }
    req = urllib.request.Request(
        url=f"{api_base.rstrip('/')}/api/v1/workstation/raw-files/upload",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "X-Workstation-Key": api_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raise SystemExit(f"[异常] 篡改校验码未被拦截，返回 HTTP {resp.status}")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        print(f"[防篡改演练通过] 真实 SHA-256 尾号={real_sha[-4:]}，伪造尾号={forged_sha[-4:]}")
        print(f"  -> 云端返回 HTTP {exc.code} 拒收并写入不可删改审计日志: {detail}")


def main() -> None:
    parser = argparse.ArgumentParser(description="V1.0 PC 上位机单向推送云端服务器联调工具")
    parser.add_argument("--api", default="http://127.0.0.1:8000", help="云端 FastAPI 服务地址")
    parser.add_argument(
        "--workstation-key",
        default="swallowcare-pc-workstation-v1-key",
        help="X-Workstation-Key 网关密钥",
    )
    parser.add_argument("--device-sn", default="NS-0108", help="目标已注册设备 SN")
    parser.add_argument(
        "--scenario",
        choices=["normal", "attention"],
        default="normal",
        help="模拟数据场景：normal（平稳 5 次吞咽）| attention（延迟与湿音需关注）",
    )
    parser.add_argument(
        "--upload-mode",
        choices=["full", "raw_only", "result_only"],
        default="full",
        help="上传粒度：full（原始文件+分析结果）| raw_only | result_only",
    )
    parser.add_argument(
        "--real-flag",
        action="store_true",
        help="标记 is_simulated=False 以测试 /api/v1/cloud-hub/summary 实时台账增量合并（默认打模拟水印）",
    )
    parser.add_argument(
        "--tamper-drill",
        action="store_true",
        help="故意伪造 SHA-256 尾号，验证云端 HTTP 422 拒收与审计留痕",
    )
    args = parser.parse_args()

    base_ts_us = int(time.time() * 1000) % 900_000_000 + 1_000_000
    raw_bytes = _build_sample_raw_csv(args.scenario, base_ts_us)

    if args.tamper_drill:
        _run_tamper_drill(args.api, args.workstation_key, args.device_sn, raw_bytes)
        return

    events = _build_events(args.scenario, base_ts_us)
    is_sim = not args.real_flag
    origin = "real_device" if args.real_flag else "simulated"

    with tempfile.TemporaryDirectory() as tmpdir:
        uploader = WorkstationCloudUploader(
            cloud_base_url=args.api,
            workstation_id="PC-WS-LAB-01",
            api_key=args.workstation_key,
            queue_path=Path(tmpdir) / "upload_queue.json",
        )
        task = uploader.enqueue_session_upload(
            device_sn=args.device_sn,
            raw_bytes=raw_bytes,
            file_name=f"{args.device_sn}_{args.scenario}_{base_ts_us}.csv",
            file_format="csv",
            upload_source="usb_realtime",
            task_title=f"上位机联调推送 ({args.scenario})",
            algo_version="ws_dsp_v1.0.0",
            events=events,
            hw_ts_start_us=base_ts_us,
            hw_ts_end_us=base_ts_us + 32_000_000,
            is_simulated=is_sim,
            data_origin=origin,
        )
        result = uploader.flush_queue(selected_task_ids=[task["task_id"]], upload_mode=args.upload_mode)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        if result["failed_now"] > 0:
            raise SystemExit(1)


if __name__ == "__main__":
    main()
