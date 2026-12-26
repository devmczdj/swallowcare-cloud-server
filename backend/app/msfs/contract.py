"""One pseudonymous task per capture, immutable acquisition metadata, no raw samples."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import Field, model_validator

from .catalog import (
    BATCH_SIZE,
    GRID,
    LABEL_RULE,
    MS,
    NOMINAL_HZ,
    SCHEMAS,
    count_windows,
    describe_groups,
)
from .labels import Annotations, Code, Interval, LabelIndex, TimeNS
from .values import InvalidFeature, StrictModel, check_values

Source = Literal["device", "external", "simulated"]
ChannelName = Literal["EMG1", "EMG2", "PVDF", "Audio"]
MAX_BODY = 4 * 1024 * 1024


class Channel(StrictModel):
    channel: ChannelName
    nominal_hz: Optional[float] = Field(default=None, gt=0, le=192000)
    sample_rate_hz: Optional[float] = Field(default=None, gt=0, le=192000)
    processing_hz: float = Field(gt=0, le=192000)
    t0_ns: TimeNS = 0
    end_ns: Optional[TimeNS] = None
    clock_id: Code
    sync_status: Literal["aligned", "uncertain", "failed"]
    sync_error_ns: Optional[TimeNS] = None
    calibration_id: Optional[Code] = None
    adc_scale_uv_per_lsb: Optional[float] = Field(default=None, gt=0)
    site_code: Optional[Code] = None


class Trial(StrictModel):
    trial_id: Code
    task_code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,39}$")
    target_volume_ml: Optional[float] = Field(default=None, ge=0, le=5000)
    measured_volume_ml: Optional[float] = Field(default=None, ge=0, le=5000)
    texture_code: Optional[Code] = None


class Marker(StrictModel):
    trial_id: Code
    marker_time_ns: TimeNS
    label_source: Literal["button", "manual"] = "button"
    purpose: Literal["anchor_only"] = "anchor_only"
    marker_code: Optional[Code] = None


class Quality(StrictModel):
    record_grade: Optional[Literal["V", "P", "I"]] = None
    rx_missing_frames: Optional[int] = Field(default=None, ge=0)
    rx_checksum_errors: Optional[int] = Field(default=None, ge=0)
    disk_errors: Optional[int] = Field(default=None, ge=0)


class Manifest(StrictModel):
    capture_uid: str = Field(pattern=r"^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")
    subject_id: str = Field(pattern=r"^S[0-9]{2,8}$")
    session_id: Code
    record_id: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
    condition: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,39}$")
    source_kind: Source
    profile_id: Code
    hardware_profile: Literal["msfs_v1", "legacy"] = "msfs_v1"
    hardware_rev: Optional[Code] = None
    device_id: Optional[Code] = None
    started_at: Optional[str] = Field(default=None, min_length=19, max_length=40)
    record_length_ns: TimeNS
    config_id: Code
    preprocess_id: Optional[Code] = None
    algorithm_version: Code
    feature_schema_version: Literal["msfs-v1.0-compact", "msfs-v1.0-full", "msfs-v1.0-full-spectrum"]
    label_rule_version: Literal["confirmed-window-coverage-50-v1"] = LABEL_RULE
    channels: list[Channel] = Field(min_length=4, max_length=4)
    trials: list[Trial] = Field(min_length=1, max_length=2048)
    markers: list[Marker] = Field(default_factory=list, max_length=4096)
    quality: Quality = Field(default_factory=Quality)
    annotations: Annotations = Field(default_factory=Annotations)
    groups: Optional[list[dict]] = Field(default=None, min_length=7, max_length=7)

    @property
    def by_channel(self) -> dict[str, Channel]:
        return {c.channel: c for c in self.channels}

    @property
    def uncalibrated(self) -> tuple:
        if self.source_kind == "simulated":
            return ()
        return tuple(
            c.channel + "_" for c in self.channels if c.channel.startswith("EMG") and not c.calibration_id
        )

    def counts(self) -> dict[tuple[str, str], int]:
        channels = self.by_channel
        return {
            g: count_windows(
                (channels[g[0]].end_ns or self.record_length_ns) - channels[g[0]].t0_ns, width, hop
            )
            for g, (width, hop) in GRID.items()
        }

    def check_annotations(self, annotations: Annotations, revision: int) -> None:
        annotations.check(
            self.record_length_ns, {t.trial_id for t in self.trials}, self.uncalibrated, revision
        )

    @model_validator(mode="after")
    def consistent(self):
        # A task file name is an index only. It must never select another person, task or clock.
        filename = re.fullmatch(r"Record_(S[0-9]+)_([A-Z0-9_]+)_[0-9]{8}_[0-9]{6}", self.record_id)
        if filename and filename.groups() != (self.subject_id, self.condition):
            raise ValueError("record_id conflicts with the declared subject or task")
        if self.source_kind != "simulated" and (
            self.hardware_rev == "SIMULATED" or self.algorithm_version == "fixture-only"
        ):
            raise ValueError("simulation metadata cannot be relabeled as a device or external capture")
        if (
            self.started_at is not None
            and datetime.fromisoformat(self.started_at.replace("Z", "+00:00")).tzinfo is None
        ):
            raise ValueError("supply a time zone for started_at or omit it")
        if set(self.by_channel) != set(NOMINAL_HZ):
            raise ValueError("each of the four channels is required exactly once")
        for c in self.channels:
            if (
                not c.t0_ns
                < (c.end_ns if c.end_ns is not None else self.record_length_ns)
                <= self.record_length_ns
            ):
                raise ValueError("invalid channel span")
            if self.hardware_profile == "msfs_v1" and c.nominal_hz != NOMINAL_HZ[c.channel]:
                raise ValueError("MSFS nominal rates must be 1000/1000/128/16000 Hz")
            if self.hardware_profile == "legacy" and c.sample_rate_hz is None:
                raise ValueError("legacy signals need a measured sample rate")
            if not c.channel.startswith("EMG") and c.adc_scale_uv_per_lsb is not None:
                raise ValueError("ADC to μV provenance applies only to EMG")
        trials = {t.trial_id for t in self.trials}
        if len(trials) != len(self.trials) or any(t.task_code != self.condition for t in self.trials):
            raise ValueError("trial IDs must be unique and belong to the same task")
        if self.condition == "DRY" and any(t.target_volume_ml or t.measured_volume_ml for t in self.trials):
            raise ValueError("DRY cannot have a nonzero water volume")
        if any(m.trial_id not in trials or m.marker_time_ns >= self.record_length_ns for m in self.markers):
            raise ValueError("marker outside the capture or unknown trial")
        self.check_annotations(self.annotations, 1)
        counts = self.counts()
        if not sum(counts.values()):
            raise ValueError("capture has no complete window")
        if self.groups is not None:
            expected = describe_groups(self.feature_schema_version)
            for g in expected:
                g["window_count"] = counts[g["channel"], g["window_kind"]]
            if any(g not in expected for g in self.groups) or any(g not in self.groups for g in expected):
                raise ValueError("declared group definitions or counts differ from the server dictionary")
        return self


class Window(Interval):
    channel: ChannelName
    window_kind: Literal["emg_time", "emg_freq", "pv_stat", "pv_dyn", "audio_short"]
    win_idx: int = Field(ge=0, le=10_000_000)
    first_index: int = Field(ge=0, le=2**63 - 1)
    first_sample_ns: Optional[TimeNS] = None
    n_expected: int = Field(ge=1, le=100000)
    n_valid: int = Field(ge=0, le=100000)
    quality_flags: list[Literal["gap", "motion", "clip", "uncalibrated", "unsynced", "invalid"]] = Field(
        default_factory=list, max_length=6
    )
    features: dict[str, Any] = Field(min_length=1, max_length=40)
    invalid_features: list[InvalidFeature] = Field(default_factory=list, max_length=40)
    # Optional client assertions are checked, never trusted as training targets.
    window_id: Optional[Code] = None
    valid_fraction: Optional[float] = Field(default=None, ge=0, le=1)
    label_state: Optional[Literal["labeled", "unlabeled", "excluded"]] = None
    label: Optional[Code] = None
    loss_mask: Optional[int] = Field(default=None, ge=0, le=1)
    event_id: Optional[Code] = None


def project_window(index: LabelIndex, meta: Manifest, channel: Channel, row: dict):
    flags = row["quality_flags"]
    return index.project(
        row["start_ns"],
        row["end_ns"],
        aligned=channel.sync_status == "aligned" and "unsynced" not in flags,
        invalid=meta.quality.record_grade == "I" or not row["n_valid"] or "invalid" in flags,
    )


class WindowBatch(StrictModel):
    rows: list[Window] = Field(min_length=1, max_length=BATCH_SIZE)

    def checked_rows(self, meta: Manifest) -> list[dict]:
        first = self.rows[0]
        group = (first.channel, first.window_kind)
        offset = first.win_idx
        n = meta.counts().get(group, 0)
        if offset % BATCH_SIZE or len(self.rows) != min(BATCH_SIZE, n - offset):
            raise ValueError("expected a complete, aligned batch within this window group")
        c = meta.by_channel[first.channel]
        width, hop = GRID[group]
        specs = SCHEMAS[meta.feature_schema_version][group]
        index = LabelIndex(meta.annotations)
        result = []
        for i, r in enumerate(self.rows, offset):
            start = c.t0_ns + i * hop * MS
            if (
                (r.channel, r.window_kind) != group
                or r.win_idx != i
                or r.start_ns != start
                or r.end_ns != start + width * MS
            ):
                raise ValueError("window group, index or half-open interval does not match the grid")
            if r.n_valid > r.n_expected or (
                r.valid_fraction is not None and abs(r.valid_fraction - r.n_valid / r.n_expected) > 1e-6
            ):
                raise ValueError("invalid sample counts or valid_fraction")
            if r.n_valid and (r.first_sample_ns is None or not r.start_ns <= r.first_sample_ns < r.end_ns):
                raise ValueError("first valid sample must be inside this window")
            if not r.n_valid and (
                r.first_sample_ns is not None or any(v is not None for v in r.features.values())
            ):
                raise ValueError("empty windows require null features and no first valid sample")
            check_values(
                r.features, r.invalid_features, specs, fs=c.processing_hz, uncalibrated=meta.uncalibrated
            )
            ssc = r.features.get(r.channel + "_SSC")
            if ssc is not None and ssc > max(0, r.n_valid - 2):
                raise ValueError("SSC exceeds the possible number of sign changes")
            data = r.model_dump(exclude={"label_state", "label", "loss_mask", "event_id", "valid_fraction"})
            target = project_window(index, meta, c, data)
            if any(getattr(r, k) != v for k, v in target._asdict().items() if k in r.model_fields_set):
                raise ValueError("window target disagrees with reviewed intervals")
            result.append(data)
        return result
