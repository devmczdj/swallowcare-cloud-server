"""Pluggable swallowing analysis algorithm contract & default rule-based baseline plugin.

Design goal (aligned across software teammates & algorithm graduate student):
- Software backend owns stream ingestion, STM32 hardware-clock alignment, idempotent deduplication,
  offline sync state, and storage.
- Algorithm graduate student owns clinical swallow segmentation & aspiration risk models.
- Both sides connect ONLY through the stable `AlgorithmInputPayload` -> `AlgorithmOutputPayload` contract:
  1) Local Python plugin: subclass `SwallowAlgorithmPlugin` and register in `ALGORITHM_REGISTRY`.
  2) External microservice / offline batch callback: POST `AlgorithmOutputPayload` directly into
     `POST /api/v1/streams/{stream_code}/analyze` via `external_result` with zero backend code edits.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Dict, List, Optional

from pydantic import BaseModel, Field

from .config import HFR_HIGH_RISK_THRESHOLD, HFR_WARN_THRESHOLD, NON_DIAGNOSTIC_DISCLAIMER
from .msfs.catalog import NOMINAL_HZ


def format_data_watermark(is_simulated: bool, data_origin: str) -> str:
    """Standardized data provenance watermark so simulated/open-dataset runs never mix silently with real clinical runs."""
    if data_origin == "open_dataset":
        return "[开源数据集 · 仅作开发验证]"
    if is_simulated or data_origin == "simulated":
        return "[模拟数据 · 仅供联调演示]"
    if data_origin == "sd_offline_import":
        return "[离线 SD 卡导入]"
    return ""


# ---------- Stable Pluggable Algorithm JSON Contract ----------

class AlgorithmMarkerInput(BaseModel):
    marker_seq: int
    marker_hw_ts_us: int
    rest_return_hw_ts_us: Optional[int] = None
    bolus_type: str = "water_5ml"
    note: str = ""


class AlgorithmInputPayload(BaseModel):
    """Standard input sent to any swallowing analysis algorithm plugin (Python or HTTP)."""
    stream_code: str
    session_code: str
    device_sn: str
    clock_domain: str = "stm32_hw_u32_us"
    semg_fs_hz: int = NOMINAL_HZ["EMG1"]
    semg_channels: int = 2
    semg_ch1_site: str = "suprahyoid"
    semg_ch2_site: str = "infrahyoid"
    semg_format: str = "int32_adc"
    semg_uv_per_lsb: float = 0.02235
    pvdf_fs_hz: int = NOMINAL_HZ["PVDF"]
    audio_fs_hz: int = NOMINAL_HZ["Audio"]
    raw_stream_url: str = ""
    segmentation_mode: str = "host_marker"
    is_simulated: bool = False
    data_origin: str = "real_device"
    markers: List[AlgorithmMarkerInput] = Field(default_factory=list)


class AlgorithmEventOutput(BaseModel):
    """Single swallowing event output returned by an algorithm plugin (aligned strictly on STM32 hardware clock)."""
    event_seq: int
    marker_seq: Optional[int] = None
    start_hw_ts_us: int
    end_hw_ts_us: int
    label: str = Field(..., description="normal | delay | wet_cough | artifact")
    confidence: Optional[float] = Field(
        default=None,
        ge=0.0,
        le=1.0,
        exclude_if=lambda value: value is None,
        description="仅在算法明确提供时返回；规则基线不提供置信度。",
    )
    emd_ms: float = 350.0
    ptt_s: float = 1.55
    symmetry_pct: float = 82.0
    wet_voice_hfr: float = 0.18
    peak_pressure_kpa: float = 28.0
    summary: str = ""


class AlgorithmSessionSummary(BaseModel):
    """Session-level exploratory summary (explicitly non-diagnostic)."""
    total_swallows: int
    valid_count: int
    suspected_count: int
    max_consecutive_suspected: int = 0
    smooth_rate_pct: float
    exploratory_score_0_100: int = Field(ge=0, le=100)
    swallow_grade: str = Field(..., description="I | II | III | IV")
    avg_emd_ms: float = 350.0
    avg_ptt_s: float = 1.55
    avg_symmetry_pct: float = 82.0
    max_wet_voice_hfr: float = 0.18
    silent_aspiration_flag: bool = False


class AlgorithmOutputPayload(BaseModel):
    """Standard output returned by any swallowing algorithm plugin."""
    plugin_name: str
    plugin_version: str
    is_exploratory: bool = True
    non_diagnostic_disclaimer: str = NON_DIAGNOSTIC_DISCLAIMER
    events: List[AlgorithmEventOutput] = Field(default_factory=list)
    session_summary: AlgorithmSessionSummary


# ---------- Plugin Interface & Default Baseline Rule Plugin ----------

class SwallowAlgorithmPlugin(ABC):
    name: str
    version: str
    description: str

    @abstractmethod
    def analyze(self, payload: AlgorithmInputPayload) -> AlgorithmOutputPayload:
        """Analyze a continuous stream + markers and emit standardized event/session predictions."""


class BaselineRulePlugin(SwallowAlgorithmPlugin):
    """Default runnable Phase-1 rule plugin (replaces nothing clinical; hot-swappable with ML models)."""

    name = "baseline_rule_v1"
    version = "1.0.0"
    description = (
        "阶段 1 可插拔规则基线插件：基于上位机 Marker 与静息恢复边界计算探索性吞咽汇总，"
        "采用统一 HFR 阈值（0.35 关注 / 0.70 高危）与连续 2 次疑似防疲劳规则；后续零改动替换为算法研究生模型。"
    )

    def analyze(self, payload: AlgorithmInputPayload) -> AlgorithmOutputPayload:
        events: List[AlgorithmEventOutput] = []
        suspected_count = 0
        consecutive = 0
        max_consecutive = 0
        max_hfr = 0.16
        emds: List[float] = []
        ptts: List[float] = []
        syms: List[float] = []

        valid_markers = [m for m in payload.markers if m.bolus_type != "rest_baseline"]
        for idx, m in enumerate(valid_markers, start=1):
            start_us = max(0, m.marker_hw_ts_us - 1_000_000)
            end_us = (
                m.rest_return_hw_ts_us
                if (m.rest_return_hw_ts_us and m.rest_return_hw_ts_us > m.marker_hw_ts_us)
                else (m.marker_hw_ts_us + 4_000_000)
            )
            dur_s = round(max(0.8, min(4.5, (end_us - m.marker_hw_ts_us) / 1_000_000.0)), 2)

            # Deterministic rule heuristics from marker note / bolus metadata for Phase-1 pipeline verification
            note_lower = (m.note or "").lower()
            if any(k in note_lower for k in ("湿音", "呛", "wet", "aspiration")):
                label = "wet_cough"
                hfr = max(HFR_HIGH_RISK_THRESHOLD + 0.04, 0.74)
                emd = 540.0
                sym = 61.0
                summary = f"Marker #{m.marker_seq}（{m.bolus_type}）疑似吞咽后高频湿音（HFR={hfr:.2f} ≥ {HFR_HIGH_RISK_THRESHOLD:.2f}），建议结合 VFSS/FEES 复核。"
            elif any(k in note_lower for k in ("延迟", "慢", "delay")):
                label = "delay"
                hfr = HFR_WARN_THRESHOLD + 0.05
                emd = 445.0
                sym = 71.0
                summary = f"Marker #{m.marker_seq}（{m.bolus_type}）疑似咽期启动偏慢（EMD={emd:.0f}ms），建议复核 5s 波形切片。"
            elif any(k in note_lower for k in ("说话", "伪影", "咳嗽", "artifact")):
                label = "artifact"
                hfr = 0.19
                emd = 0.0
                sym = 78.0
                summary = f"Marker #{m.marker_seq} 疑似说话/体动伪影，不计入有效吞咽异常分母。"
            else:
                label = "normal"
                hfr = 0.16
                emd = 340.0
                sym = 84.5
                summary = f"Marker #{m.marker_seq}（{m.bolus_type}）肌电与力学时序平稳，未见明显湿音残留。"

            if label in {"delay", "wet_cough"}:
                suspected_count += 1
                consecutive += 1
                max_consecutive = max(max_consecutive, consecutive)
            elif label == "normal":
                consecutive = 0

            max_hfr = max(max_hfr, hfr)
            if emd > 0:
                emds.append(emd)
            ptts.append(dur_s)
            syms.append(sym)

            events.append(
                AlgorithmEventOutput(
                    event_seq=idx,
                    marker_seq=m.marker_seq,
                    start_hw_ts_us=start_us,
                    end_hw_ts_us=end_us,
                    label=label,
                    emd_ms=emd,
                    ptt_s=dur_s,
                    symmetry_pct=sym,
                    wet_voice_hfr=hfr,
                    peak_pressure_kpa=36.0 if label == "wet_cough" else 28.5,
                    summary=summary,
                )
            )

        non_artifact = [e for e in events if e.label != "artifact"]
        total_swallows = len(non_artifact)
        valid_count = sum(1 for e in non_artifact if e.label == "normal")
        smooth_pct = round((valid_count / total_swallows) * 100.0, 1) if total_swallows > 0 else 100.0
        silent_flag = any(e.label == "wet_cough" and e.wet_voice_hfr >= HFR_HIGH_RISK_THRESHOLD for e in non_artifact)

        if silent_flag:
            grade = "IV"
            score = max(25, int(round(smooth_pct * 0.45)))
        elif suspected_count >= 2 or max_hfr >= HFR_WARN_THRESHOLD:
            grade = "III"
            score = max(55, int(round(smooth_pct * 0.78)))
        elif suspected_count == 1:
            grade = "II"
            score = max(75, int(round(smooth_pct * 0.90)))
        else:
            grade = "I"
            score = min(98, max(88, int(round(smooth_pct * 0.96))))

        return AlgorithmOutputPayload(
            plugin_name=self.name,
            plugin_version=self.version,
            is_exploratory=True,
            non_diagnostic_disclaimer=NON_DIAGNOSTIC_DISCLAIMER,
            events=events,
            session_summary=AlgorithmSessionSummary(
                total_swallows=total_swallows,
                valid_count=valid_count,
                suspected_count=suspected_count,
                max_consecutive_suspected=max_consecutive,
                smooth_rate_pct=smooth_pct,
                exploratory_score_0_100=score,
                swallow_grade=grade,
                avg_emd_ms=round(sum(emds) / len(emds), 1) if emds else 340.0,
                avg_ptt_s=round(sum(ptts) / len(ptts), 2) if ptts else 1.50,
                avg_symmetry_pct=round(sum(syms) / len(syms), 1) if syms else 84.0,
                max_wet_voice_hfr=round(max_hfr, 2),
                silent_aspiration_flag=silent_flag,
            ),
        )


ALGORITHM_REGISTRY: Dict[str, SwallowAlgorithmPlugin] = {
    BaselineRulePlugin.name: BaselineRulePlugin(),
}


def run_algorithm_plugin(plugin_name: str, payload: AlgorithmInputPayload) -> AlgorithmOutputPayload:
    plugin = ALGORITHM_REGISTRY.get(plugin_name)
    if plugin is None:
        raise KeyError(f"未注册的算法插件: {plugin_name}，当前可用: {list(ALGORITHM_REGISTRY.keys())}")
    return plugin.analyze(payload)
