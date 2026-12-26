"""Generate a local, synthetic feature file. No signal input, DSP or network access."""

from __future__ import annotations

import argparse
import json
import uuid
from pathlib import Path

from app.msfs.catalog import (
    EVENT_FEATURES,
    FULL,
    GRID,
    MS,
    NOMINAL_HZ,
    SCHEMAS,
    Feature,
    count_windows,
)


def _example(field: Feature, i: int):
    # Shape and type examples only. No values are estimated from a person.
    x = (i % 7 + 1) / 64
    if field.dtype == "int32":
        return 2
    if field.dtype == "complex64[257]":
        return [[x, 0.0 if j in (0, 256) else -x] for j in range(257)]
    if field.dtype == "float64[]":
        return [0.05]
    if "[" in field.dtype:
        return [x + j / 128 for j in range(int(field.dtype.split("[")[1][:-1]))]
    return {"emg_frequency": 100.0, "crest": 2.0, "f0": 160.0, "negative": -x}.get(field.domain, x)


def _event(i: int, start_ms: int) -> dict:
    values = {key: _example(field, i) for key, field in EVENT_FEATURES.items()}
    for ch in NOMINAL_HZ:
        values.update(
            {f"{ch}_Onset": start_ms / 1000, f"{ch}_Offset": (start_ms + 300) / 1000, f"{ch}_Duration": 0.3}
        )
    values["Audio_PeakTime"] = (start_ms + 100) / 1000
    return dict(
        event_id=f"E{i:02d}",
        trial_id=f"T{i:02d}",
        start_ns=start_ms * MS,
        end_ns=(start_ms + 300) * MS,
        review_status="confirmed",
        label_source="manual",
        activity_label="swallow",
        label="swallow_dry",
        features=values,
        annotation_rev=1,
    )


def _ceil(n: int, d: int) -> int:
    return -(-n // d)


def make_task(
    version: str = FULL, duration_ms: int = 1000, *, legacy: bool = False, subject: str = "S98"
) -> dict:
    """One second yields 334 rows. A 55.303 s run simulates five independent events."""
    if not 1000 <= duration_ms <= 120000:
        raise ValueError("simulator supports 1000 to 120000 ms")
    duration = duration_ms * MS
    rates = dict(NOMINAL_HZ)
    if legacy:
        rates.update(PVDF=854.56, Audio=15957.12)
    channels = [
        dict(
            channel=ch,
            nominal_hz=None if legacy and ch == "PVDF" else NOMINAL_HZ[ch],
            sample_rate_hz=rate,
            processing_hz=rate,
            clock_id="SIM_ALIGNED",
            sync_status="aligned",
        )
        for ch, rate in rates.items()
    ]
    events = (
        [_event(1, 425)]
        if duration_ms < 10000
        else [_event(i + 1, (i + 1) * duration_ms // 6) for i in range(5)]
    )
    annotations = dict(
        events=events,
        reviewed_backgrounds=[
            dict(
                start_ns=a * MS, end_ns=b * MS, label=label, review_status="confirmed", label_source="manual"
            )
            for a, b, label in [(0, 300, "non_swallow_rest"), (800, 900, "non_swallow_speech")]
        ],
        exclusions=[dict(start_ns=duration - 40 * MS, end_ns=duration, reason="operator_excluded")],
    )
    rows = []
    for (channel, kind), (width, hop) in GRID.items():
        hz100 = round(rates[channel] * 100)
        fields = SCHEMAS[version][channel, kind]
        for i in range(count_windows(duration, width, hop)):
            a = i * hop * MS
            b = a + width * MS
            first = _ceil(a * hz100, 10**11)
            count = _ceil(b * hz100, 10**11) - first
            values = {k: _example(v, i) for k, v in fields.items()}
            # Nontrivial float32 decimal that previously changed in a MySQL JSON round trip.
            if "EMG1_RawPeak" in values and i == 1:
                values["EMG1_RawPeak"] = 13.600000381469727
            invalid = []
            if "PVDF_Voltage" in values and not i:
                values["PVDF_Voltage"] = 0.0
            if channel == "Audio":
                for key in ("Audio_SpectralFlux", "Audio_DeltaMFCC"):
                    edge = (
                        i < 1
                        if key.endswith("Flux")
                        else (i < 2 or i + 2 >= count_windows(duration, width, hop))
                    )
                    if key in values and edge:
                        values[key] = None
                        invalid.append(dict(feature_key=key, invalid_reason="no_context"))
            rows.append(
                dict(
                    channel=channel,
                    window_kind=kind,
                    win_idx=i,
                    start_ns=a,
                    end_ns=b,
                    first_index=first,
                    first_sample_ns=first * 10**11 // hz100,
                    n_expected=count,
                    n_valid=count,
                    features=values,
                    invalid_features=invalid,
                )
            )
    return dict(
        capture_uid=str(uuid.uuid4()),
        record_id=f"Record_{subject}_DRY_20300102_120001",
        session_id="SIM_VISIT_01",
        subject_id=subject,
        condition="DRY",
        started_at="2030-01-02T12:00:00+08:00",
        record_length_ns=duration,
        hardware_profile="legacy" if legacy else "msfs_v1",
        hardware_rev="SIMULATED",
        source_kind="simulated",
        profile_id="SIM_LEGACY" if legacy else "SIM_1000_128_16000",
        config_id="SIM_CONFIG_01",
        algorithm_version="fixture-only",
        feature_schema_version=version,
        channels=channels,
        trials=[dict(trial_id=e["trial_id"], task_code="DRY") for e in events],
        markers=[dict(trial_id=e["trial_id"], marker_time_ns=e["start_ns"] - 75 * MS) for e in events],
        annotations=annotations,
        windows=rows,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--schema", choices=sorted(SCHEMAS), default=FULL)
    parser.add_argument("--duration-ms", type=int, default=1000)
    parser.add_argument("--legacy", action="store_true")
    args = parser.parse_args()
    task = make_task(args.schema, args.duration_ms, legacy=args.legacy)
    with args.output.open("x", encoding="utf-8") as dest:
        json.dump(task, dest, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    print("SIMULATED", task["capture_uid"], len(task["windows"]), "windows")
