"""MSFS v1.0. Names, shapes and units only. No waveform or DSP code."""

from __future__ import annotations

from typing import NamedTuple

MS = 1_000_000
BATCH_SIZE = 128
NOMINAL_HZ = {"EMG1": 1000, "EMG2": 1000, "PVDF": 128, "Audio": 16000}
FULL = "msfs-v1.0-full"
COMPACT = "msfs-v1.0-compact"
SPECTRUM = "msfs-v1.0-full-spectrum"
LABEL_RULE = "confirmed-window-coverage-50-v1"
# The interval is [t0 + i * hop, t0 + i * hop + width). Never pad a tail.
GRID = {
    ("EMG1", "emg_time"): (50, 20),
    ("EMG1", "emg_freq"): (250, 20),
    ("EMG2", "emg_time"): (50, 20),
    ("EMG2", "emg_freq"): (250, 20),
    ("PVDF", "pv_stat"): (250, 20),
    ("PVDF", "pv_dyn"): (500, 20),
    ("Audio", "audio_short"): (25, 10),
}
EMG_BANDS = ("20_50", "50_100", "100_200", "200_350", "350_450")
AUDIO_BANDS = ("50_200", "200_500", "500_1000", "1000_2000", "2000_4000", "4000_7500")


class Feature(NamedTuple):
    unit: str
    dtype: str = "float32"
    domain: str = "nonnegative"

    def describe(self) -> dict:
        return {"unit": self.unit, "dtype": self.dtype}


def _fields(names: str, unit: str, dtype="float32", domain="nonnegative") -> dict[str, Feature]:
    return {s: Feature(unit, dtype, domain) for s in names.split()}


def _bands(bands: tuple[str, ...], unit: str) -> dict[str, Feature]:
    # Each generic BP/RBP is represented exactly once per defined band.
    return {
        **{f"BP_{b}": Feature(unit) for b in bands},
        **{f"RBP_{b}": Feature("无量纲", domain="ratio") for b in bands},
    }


_L2 = {
    "emg_time": {
        **_fields("RMS MAV WL RawPeak STD", "μV"),
        "SSC": Feature("次", "int32"),
        "IEMG": Feature("μV·s", "float64"),
        "ZCR": Feature("无量纲", domain="ratio"),
        "LogEnergy": Feature("无量纲", domain="signed"),
    },
    "emg_freq": {
        **_fields("MNF MDF", "Hz", domain="emg_frequency"),
        "TP": Feature("μV²"),
        **_bands(EMG_BANDS, "μV²"),
    },
    "pv_stat": {
        **_fields("Voltage MIN MAX", "mV", domain="signed"),
        **_fields("RMS MAV WL PTP", "mV"),
    },
    "pv_dyn": {"DerivativeRMS": Feature("mV/s")},
    "audio_short": {
        **_fields("RMS Peak PTP STD Envelope", "FS"),
        "STE": Feature("FS²"),
        "LogEnergy": Feature("无量纲", domain="signed"),
        "CrestFactor": Feature("无量纲", domain="crest"),
        "EnvelopeSlope": Feature("FS/s", domain="signed"),
        **_fields("ZCR SpectralFlatness", "无量纲", domain="ratio"),
        **_fields(
            "SpectralCentroid SpectralBandwidth SpectralRolloff PeakFrequency", "Hz", domain="frequency"
        ),
        "SpectralFlux": Feature("无量纲"),
        "F0": Feature("Hz", domain="f0"),
        "HNR": Feature("dB", domain="signed"),
        **_bands(AUDIO_BANDS, "FS²"),
        "MelSpectrogram": Feature("相对能量", "float32[64]"),
        "LogMel": Feature("无量纲", "float32[64]", "signed"),
        **_fields("MFCC DeltaMFCC", "无量纲", "float32[13]", "signed"),
        "STFT": Feature("复系数", "complex64[257]", "signed"),
    },
}

_EMG_COMPACT = (
    "RMS",
    "MAV",
    "WL",
    "ZCR",
    "SSC",
    "RawPeak",
    "MNF",
    "MDF",
    "LogEnergy",
    *(f"RBP_{b}" for b in EMG_BANDS),
)
COMPACT_KEYS = (
    *(f"{ch}_{name}" for ch in ("EMG1", "EMG2") for name in _EMG_COMPACT),
    *("PVDF_" + s for s in ["Voltage", "RMS", "MAX", "MAV", "MIN", "WL", "DerivativeRMS"]),
    *(
        "Audio_" + s
        for s in [
            "RMS",
            "ZCR",
            "SpectralCentroid",
            "SpectralBandwidth",
            "SpectralRolloff",
            "SpectralFlatness",
            "SpectralFlux",
            "MFCC",
        ]
    ),
)
COMPACT_COLUMNS = (*COMPACT_KEYS[:-1], *(f"Audio_MFCC_C{i}" for i in range(13)))


def _schema(version: str) -> dict:
    groups = {}
    for ch, kind in GRID:
        items = {f"{ch}_{k}": v for k, v in _L2[kind].items()}
        if version == COMPACT:
            items = {k: items[k] for k in COMPACT_KEYS if k in items}
        if version != SPECTRUM:
            items.pop("Audio_STFT", None)
        groups[ch, kind] = items
    return groups


SCHEMAS = {v: _schema(v) for v in (FULL, COMPACT, SPECTRUM)}

_EVENT_TIME = {**_fields("Onset Offset", "s", "float64"), "Duration": Feature("s", "float64", "positive")}
_RISE = _fields("TimeToPeak RiseTime FallTime", "s", "float64")
_EMG_EVENT = {
    **_EVENT_TIME,
    **_RISE,
    "EnvelopePeak": Feature("μV"),
    **_fields("AUC EventIEMG", "μV·s", "float64"),
    "BurstCount": Feature("次", "int32"),
    "InterBurstInterval": Feature("s", "float64[]"),
    "BaselineRecovery": Feature("无量纲", domain="signed"),
}
_PVDF_EVENT = {
    **_EVENT_TIME,
    **_RISE,
    "PositivePeak": Feature("mV", domain="positive"),
    "NegativePeak": Feature("mV", domain="negative"),
    "PeakInterval": Feature("s", "float64", "signed"),
    "PeakRatio": Feature("无量纲", domain="positive"),
    **_fields("PositiveAUC NegativeAUC", "mV·s", "float64"),
    "AreaRatio": Feature("无量纲"),
    **_fields("MaxSlope MinSlope", "mV/s", domain="signed"),
    "PeakCount": Feature("次", "int32"),
}
_AUDIO_EVENT = {
    **_EVENT_TIME,
    "PeakTime": Feature("s", "float64"),
    "PeakEnergy": Feature("FS²"),
    "AUC": Feature("FS·s", "float64"),
    "SoundBurstCount": Feature("次", "int32"),
    "InterPeakInterval": Feature("s", "float64[]", "positive"),
}
EVENT_FEATURES = {
    f"{ch}_{k}": v
    for ch, fields in (
        ("EMG1", _EMG_EVENT),
        ("EMG2", _EMG_EVENT),
        ("PVDF", _PVDF_EVENT),
        ("Audio", _AUDIO_EVENT),
    )
    for k, v in fields.items()
}


def count_windows(span_ns: int, width_ms: int, hop_ms: int) -> int:
    return max(0, 1 + (span_ns - width_ms * MS) // (hop_ms * MS))


def describe_groups(version: str) -> list[dict]:
    return [
        {
            "channel": ch,
            "window_kind": kind,
            "window_ms": width,
            "hop_ms": hop,
            "features": {name: field.describe() for name, field in SCHEMAS[version][ch, kind].items()},
        }
        for (ch, kind), (width, hop) in GRID.items()
    ]
