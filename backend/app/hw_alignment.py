"""STM32 32-bit hardware microsecond clock alignment & host-Marker swallow slicing engine.

Hardware acquisition baseline (confirmed with hardware/host team):
1. sEMG: 1000 Hz, 2 channels (CH1 suprahyoid 舌骨上肌群, CH2 infrahyoid 舌骨下肌群), raw int32 ADC counts.
2. Clock Domain: STM32 32-bit hardware microsecond counter (uint32, wraps every 2^32 us ≈ 71.58 min).
   - Every EMG frame packet carries a device hardware timestamp.
   - PVDF (pressure) / sEMG / Audio share the EXACT SAME STM32 hardware time domain.
   - NEVER use host/server wall-clock time for cross-modal waveform alignment!
3. Segmentation (Phase 1 -> Phase 2):
   - Phase 1 (current): continuous stream recording + host manual Marker before each swallow,
     followed by resting baseline return before the next swallow.
   - Phase 2 (future): automatic swallowing event segmentation reuses the exact same
     `stream_markers` / `waveform_clips` schema with `marker_source='auto_detector'`.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

STM32_U32_MOD: int = 1 << 32  # 4,294,967,296 us ≈ 71.582788 min
STM32_WRAP_THRESHOLD: int = 1 << 31  # Half-range threshold to distinguish wrap-around from tiny jitter
DEFAULT_SEMG_UV_PER_LSB: float = 0.02235  # Placeholder typical ADS1299 24-bit@Gain24 right-aligned in int32


def unwrap_stm32_u32_us(
    raw_u32_timestamps: Sequence[int],
    initial_wraps: int = 0,
    prev_raw_u32: Optional[int] = None,
) -> Tuple[List[int], int]:
    """Unwrap STM32 32-bit unsigned microsecond counter ticks into monotonic 64-bit microseconds.

    Handles 71.58-minute rollover (0xFFFFFFFF -> 0x00000000) without losing precision.
    """
    wraps = initial_wraps
    unwrapped: List[int] = []
    last_raw = prev_raw_u32

    for ts in raw_u32_timestamps:
        raw = int(ts) & 0xFFFFFFFF
        if last_raw is not None and raw < last_raw and (last_raw - raw) > STM32_WRAP_THRESHOLD:
            wraps += 1
        unwrapped.append(wraps * STM32_U32_MOD + raw)
        last_raw = raw

    return unwrapped, wraps


def adc_int32_to_uv(
    samples_int32: Sequence[int],
    uv_per_lsb: float = DEFAULT_SEMG_UV_PER_LSB,
) -> List[float]:
    """Convert raw int32 sEMG ADC counts to microvolts (uV) without mutating raw counts."""
    scale = float(uv_per_lsb)
    return [round(int(v) * scale, 3) for v in samples_int32]


def _interp_series_on_grid(
    src_ts_us: Sequence[int],
    src_vals: Sequence[float],
    grid_ts_us: Sequence[int],
    default_val: float = 0.0,
) -> List[float]:
    """Linear interpolation strictly on the STM32 hardware microsecond timeline (no host clock)."""
    if not src_ts_us or not src_vals or len(src_ts_us) != len(src_vals):
        return [default_val for _ in grid_ts_us]

    out: List[float] = []
    n = len(src_ts_us)
    j = 0
    for tg in grid_ts_us:
        while j + 1 < n and src_ts_us[j + 1] <= tg:
            j += 1
        if tg <= src_ts_us[0]:
            out.append(float(src_vals[0]))
        elif j + 1 >= n:
            out.append(float(src_vals[-1]))
        else:
            t0, t1 = src_ts_us[j], src_ts_us[j + 1]
            v0, v1 = float(src_vals[j]), float(src_vals[j + 1])
            frac = (tg - t0) / max(1, (t1 - t0))
            out.append(v0 + frac * (v1 - v0))
    return out


def align_and_slice_marker_episode(
    marker_hw_ts_us: int,
    rest_return_hw_ts_us: Optional[int] = None,
    emg_frames: Optional[Sequence[Dict[str, Any]]] = None,
    pvdf_points: Optional[Sequence[Dict[str, Any]]] = None,
    audio_points: Optional[Sequence[Dict[str, Any]]] = None,
    uv_per_lsb: float = DEFAULT_SEMG_UV_PER_LSB,
    pre_ms: int = 1000,
    default_post_ms: int = 4000,
    target_fs_hz: int = 50,
    base_wraps: int = 0,
) -> Dict[str, Any]:
    """Align multi-modal frames strictly on STM32 hardware microsecond clock and slice 1 swallow episode.

    - Window start: marker_hw_ts_us - pre_ms * 1000
    - Window end:   max(marker_hw_ts_us + default_post_ms * 1000, rest_return_hw_ts_us) capped at 10s
      (default 5.0s window for standard WeChat Mini-Program Canvas 2D rendering @ 50Hz = 250 pts).
    """
    win_start_us = max(0, int(marker_hw_ts_us) - pre_ms * 1000)
    if rest_return_hw_ts_us is not None and rest_return_hw_ts_us > marker_hw_ts_us:
        span_us = min(10_000_000, max(5_000_000, int(rest_return_hw_ts_us) - win_start_us))
        win_end_us = win_start_us + span_us
    else:
        win_end_us = win_start_us + (pre_ms + default_post_ms) * 1000

    window_sec = round((win_end_us - win_start_us) / 1_000_000.0, 3)
    n_pts = max(10, int(round(window_sec * target_fs_hz)))
    step_us = int(round(1_000_000 / target_fs_hz))
    grid_ts_us = [win_start_us + i * step_us for i in range(n_pts)]
    times_sec = [round((tg - win_start_us) / 1_000_000.0, 3) for tg in grid_ts_us]

    # 1. Unwrap & decode sEMG int32 ADC frames on STM32 hardware clock
    emg_ts_unwrapped: List[int] = []
    emg1_adc_raw: List[int] = []
    emg2_adc_raw: List[int] = []
    if emg_frames:
        raw_ts = [int(f["hw_ts_u32"]) for f in emg_frames]
        emg_ts_unwrapped, _ = unwrap_stm32_u32_us(raw_ts, initial_wraps=base_wraps)
        for f in emg_frames:
            emg1_adc_raw.append(int(f["ch1_adc_int32"]))
            emg2_adc_raw.append(int(f["ch2_adc_int32"]))

    emg1_uv_src = [abs(v) for v in adc_int32_to_uv(emg1_adc_raw, uv_per_lsb)] if emg1_adc_raw else []
    emg2_uv_src = [abs(v) for v in adc_int32_to_uv(emg2_adc_raw, uv_per_lsb)] if emg2_adc_raw else []

    emg1_grid = [round(v, 2) for v in _interp_series_on_grid(emg_ts_unwrapped, emg1_uv_src, grid_ts_us, 0.0)]
    emg2_grid = [round(v, 2) for v in _interp_series_on_grid(emg_ts_unwrapped, emg2_uv_src, grid_ts_us, 0.0)]
    emg1_adc_grid = [int(round(v)) for v in _interp_series_on_grid(emg_ts_unwrapped, [float(x) for x in emg1_adc_raw], grid_ts_us, 0.0)]
    emg2_adc_grid = [int(round(v)) for v in _interp_series_on_grid(emg_ts_unwrapped, [float(x) for x in emg2_adc_raw], grid_ts_us, 0.0)]

    # 2. Unwrap PVDF pressure frames on SAME STM32 hardware clock
    pvdf_ts_unwrapped: List[int] = []
    pvdf_vals: List[float] = []
    if pvdf_points:
        pvdf_ts_unwrapped, _ = unwrap_stm32_u32_us([int(p["hw_ts_u32"]) for p in pvdf_points], initial_wraps=base_wraps)
        pvdf_vals = [float(p["pressure_kpa"]) for p in pvdf_points]
    pvdf_grid = [round(v, 2) for v in _interp_series_on_grid(pvdf_ts_unwrapped, pvdf_vals, grid_ts_us, 24.0)]

    # 3. Unwrap Audio frames on SAME STM32 hardware clock
    audio_ts_unwrapped: List[int] = []
    audio_vals: List[float] = []
    if audio_points:
        audio_ts_unwrapped, _ = unwrap_stm32_u32_us([int(a["hw_ts_u32"]) for a in audio_points], initial_wraps=base_wraps)
        audio_vals = [float(a["audio_db"]) for a in audio_points]
    audio_grid = [round(v, 2) for v in _interp_series_on_grid(audio_ts_unwrapped, audio_vals, grid_ts_us, 32.0)]

    # 4. Compute lightweight physiological summary metrics over the aligned episode
    rms_ch1 = round(math.sqrt(sum(v * v for v in emg1_grid) / max(1, len(emg1_grid))), 2)
    rms_ch2 = round(math.sqrt(sum(v * v for v in emg2_grid) / max(1, len(emg2_grid))), 2)
    denom = max(rms_ch1, rms_ch2, 1e-6)
    sym_pct = round(min(100.0, (min(rms_ch1, rms_ch2) / denom) * 100.0), 1) if (rms_ch1 > 0 or rms_ch2 > 0) else 80.0
    peak_kpa = round(max(pvdf_grid) if pvdf_grid else 24.0, 2)

    return {
        "clock_domain": "stm32_hw_u32_us",
        "hw_ts_start_us": win_start_us,
        "hw_ts_end_us": win_end_us,
        "marker_offset_sec": round((marker_hw_ts_us - win_start_us) / 1_000_000.0, 3),
        "window_sec": window_sec,
        "sample_rate_hz": target_fs_hz,
        "raw_emg_format": "int32_adc",
        "emg_uv_per_lsb": uv_per_lsb,
        "metrics": {
            "emg1_suprahyoid_rms_uv": rms_ch1,
            "emg2_infrahyoid_rms_uv": rms_ch2,
            "symmetry_pct": sym_pct,
            "peak_pressure_kpa": peak_kpa,
        },
        "channels": {
            "times": times_sec,
            "hw_ts_offset_ms": [round((tg - win_start_us) / 1000.0, 2) for tg in grid_ts_us],
            "emg1_uv": emg1_grid,
            "emg2_uv": emg2_grid,
            "emg1_adc_int32": emg1_adc_grid,
            "emg2_adc_int32": emg2_adc_grid,
            "pressure_kpa": pvdf_grid,
            "audio_db": audio_grid,
        },
    }
