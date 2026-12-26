"""Check uploaded feature values against a closed, versioned dictionary."""

from __future__ import annotations

import hashlib
import json
import math
import struct
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from .catalog import Feature


def payload_digest(payload) -> str:
    data = json.dumps(payload, allow_nan=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


class StrictModel(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", allow_inf_nan=False)


class InvalidFeature(StrictModel):
    feature_key: str = Field(min_length=1, max_length=64)
    is_valid: Literal[False] = False
    invalid_reason: Literal[
        "nonperiodic",
        "low_power",
        "missing_peak",
        "gap",
        "no_context",
        "no_cal",
        "unsynced",
        "truncated",
        "band_unavailable",
        "not_computed",
        "artifact",
        "low_quality",
        "no_baseline",
    ]


def _number(x: Any, feature: Feature, fs: float) -> float:
    if type(x) not in (float, int) or not -1.7976931348623157e308 <= x <= 1.7976931348623157e308:
        raise ValueError("expected a finite number")
    # Canonicalise once, so JSONL and typed Parquet describe the same stored value.
    if not feature.dtype.startswith("float64"):
        try:
            x = struct.unpack("<f", struct.pack("<f", x))[0]
        except (OverflowError, struct.error) as exc:
            raise ValueError("outside float32 range") from exc
    domain = feature.domain
    if (
        not math.isfinite(x)
        or (domain == "ratio" and not 0 <= x <= 1)
        or (domain == "nonnegative" and x < 0)
        or (domain == "positive" and x <= 0)
        or (domain == "negative" and x >= 0)
        or (domain == "crest" and x < 1)
        or (domain == "frequency" and not 0 <= x <= fs / 2)
        or (domain == "emg_frequency" and not 20 <= x <= min(450, fs / 2))
        or (domain == "f0" and not 0 < x <= fs / 2)
    ):
        raise ValueError("outside the permitted range")
    return float(x)


def _convert(x: Any, spec: Feature, fs: float):
    if spec.dtype == "int32":
        if type(x) is not int or not 0 <= x < 2**31:
            raise ValueError("expected a nonnegative int32")
        return x
    if "[" not in spec.dtype:
        return _number(x, spec, fs)
    size = spec.dtype.split("[")[1][:-1]
    if not isinstance(x, list) or len(x) > 1024 or (size and len(x) != int(size)):
        raise ValueError(f"expected {spec.dtype}")
    if spec.dtype.startswith("complex"):
        if any(not isinstance(p, list) or len(p) != 2 for p in x):
            raise ValueError("expected [real, imaginary] pairs")
        return [[_number(v, spec, fs) for v in pair] for pair in x]
    return [_number(v, spec, fs) for v in x]


def check_values(
    values: dict,
    invalid: list[InvalidFeature],
    schema: dict[str, Feature],
    *,
    fs: float = 0,
    complete: bool = True,
    uncalibrated: tuple = (),
) -> None:
    if values.keys() - schema.keys() or (complete and schema.keys() != values.keys()):
        raise ValueError("feature keys do not match this channel, window and schema")
    reasons = {i.feature_key: i.invalid_reason for i in invalid}
    if len(reasons) != len(invalid) or set(reasons) != {k for k, v in values.items() if v is None}:
        raise ValueError("each null needs exactly one invalid_reason, valid values need none")
    for key, value in values.items():
        spec = schema[key]
        if key.startswith(uncalibrated) and spec.unit.startswith("μV") and reasons.get(key) != "no_cal":
            raise ValueError("physical EMG features require calibration provenance or null + no_cal")
        if value is not None:
            try:
                values[key] = _convert(value, spec, fs)
            except ValueError as exc:
                raise ValueError(f"{key}: {exc}") from exc

    if values.get("PVDF_MIN") is not None and values.get("PVDF_MAX") is not None:
        if values["PVDF_MIN"] > values["PVDF_MAX"]:
            raise ValueError("PVDF_MIN exceeds PVDF_MAX")
