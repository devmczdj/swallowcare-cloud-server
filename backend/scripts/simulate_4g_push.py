#!/usr/bin/env python3
"""模拟二代 4G Cat.1 五点软磁吸颈环直连云端上报工具（供组会/中期/答辩实机联动演示）。

用法示例：
  .venv/bin/python scripts/simulate_4g_push.py --scenario normal
  .venv/bin/python scripts/simulate_4g_push.py --scenario choking
  .venv/bin/python scripts/simulate_4g_push.py --scenario overpressure
  .venv/bin/python scripts/simulate_4g_push.py --scenario detach
"""

from __future__ import annotations

import argparse
import json
import os
import urllib.request


SCENARIOS = {
    "normal": {
        "device_sn": "NS-0108",
        "battery_pct": 88,
        "signal_rssi": -69,
        "z_ref_kohm": 9.4,
        "z_emg1_kohm": 10.8,
        "z_emg2_kohm": 11.2,
        "z_mic_kohm": 8.1,
        "z_pdt_kohm": 9.9,
        "pdt_pressure_kpa": 24.8,
        "meal_slot": "snack",
        "latency_ms": 340.0,
        "total_duration_s": 1.45,
        "symmetry_pct": 84.0,
        "wet_voice_hfr": 0.16,
        "cough_detected": False,
    },
    "choking": {
        "device_sn": "NS-0108",
        "battery_pct": 84,
        "signal_rssi": -72,
        "z_ref_kohm": 9.8,
        "z_emg1_kohm": 11.5,
        "z_emg2_kohm": 12.1,
        "z_mic_kohm": 8.5,
        "z_pdt_kohm": 10.4,
        "pdt_pressure_kpa": 28.0,
        "meal_slot": "dinner",
        "latency_ms": 605.0,
        "total_duration_s": 2.62,
        "symmetry_pct": 56.5,
        "wet_voice_hfr": 0.76,
        "cough_detected": False,
    },
    "overpressure": {
        "device_sn": "NS-0108",
        "battery_pct": 85,
        "signal_rssi": -71,
        "z_ref_kohm": 9.6,
        "z_emg1_kohm": 11.0,
        "z_emg2_kohm": 11.4,
        "z_mic_kohm": 8.3,
        "z_pdt_kohm": 10.0,
        "pdt_pressure_kpa": 69.2,
    },
    "detach": {
        "device_sn": "NS-0108",
        "battery_pct": 85,
        "signal_rssi": -75,
        "z_ref_kohm": 9.9,
        "z_emg1_kohm": 11.8,
        "z_emg2_kohm": 61.5,
        "z_mic_kohm": 8.7,
        "z_pdt_kohm": 10.2,
        "pdt_pressure_kpa": 22.0,
    },
}


def main() -> None:
    parser = argparse.ArgumentParser(description="模拟 4G 颈环直传数据到 SwallowCare FastAPI（自动携带模拟数据水印）")
    parser.add_argument("--api", default="http://127.0.0.1:8000", help="FastAPI 地址")
    parser.add_argument("--scenario", choices=list(SCENARIOS.keys()), default="choking", help="上报场景")
    parser.add_argument("--idempotency-key", default=None, help="可选：幂等去重键（重试不重复入库）")
    parser.add_argument(
        "--workstation-key",
        default=os.environ.get("WORKSTATION_API_KEY", "swallowcare-pc-workstation-v1-key"),
        help="X-Workstation-Key 网关密钥",
    )
    args = parser.parse_args()

    payload = dict(SCENARIOS[args.scenario])
    payload["is_simulated"] = True
    payload["data_origin"] = "simulated"
    if args.idempotency_key:
        payload["idempotency_key"] = args.idempotency_key

    req = urllib.request.Request(
        url=f"{args.api.rstrip('/')}/api/v1/devices/telemetry/ingest",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Workstation-Key": args.workstation_key},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        print(f"[{resp.status}] Scenario={args.scenario} -> {resp.read().decode('utf-8')}")


if __name__ == "__main__":
    main()
