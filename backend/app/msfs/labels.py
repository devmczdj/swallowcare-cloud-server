"""Project reviewed intervals onto a time grid. Never infer an event from a keypress or signal."""

from __future__ import annotations

from bisect import bisect_left, bisect_right
from itertools import accumulate
from typing import Annotated, Any, Literal, NamedTuple, Optional

from pydantic import Field, model_validator

from .catalog import EVENT_FEATURES
from .values import InvalidFeature, StrictModel, check_values

Code = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")]
TimeNS = Annotated[int, Field(ge=0, le=86_400_000_000_000)]
Positive = Literal["swallow", "swallow_dry", "swallow_water", "swallow_drink"]
Negative = Literal[
    "non_swallow_rest",
    "non_swallow_speech",
    "non_swallow_cough",
    "non_swallow_motion",
    "non_swallow_chew",
    "non_swallow_other",
]


class Interval(StrictModel):
    start_ns: TimeNS
    end_ns: TimeNS

    @model_validator(mode="after")
    def ordered(self):
        if self.start_ns >= self.end_ns:
            raise ValueError("expected start_ns < end_ns")
        return self


class Burst(Interval):
    channel: Literal["EMG1", "EMG2", "PVDF", "Audio"]


class Event(Interval):
    event_id: Code
    trial_id: Code
    review_status: Literal["pending", "confirmed", "rejected"]
    label_source: Literal["manual", "algorithm"]
    activity_label: Literal["swallow", "unknown"]
    label: Optional[Positive] = None
    truncated: bool = False
    annotation_rev: Optional[int] = Field(default=None, ge=1)
    annotator_id: Optional[Code] = None
    bursts: list[Burst] = Field(default_factory=list, max_length=256)
    features: dict[str, Any] = Field(default_factory=dict, max_length=64)
    invalid_features: list[InvalidFeature] = Field(default_factory=list, max_length=64)

    @property
    def verified(self) -> bool:
        return (
            self.review_status == "confirmed"
            and self.label_source == "manual"
            and self.activity_label == "swallow"
            and not self.truncated
            and self.label is not None
        )


class Background(Interval):
    review_status: Literal["confirmed"]
    label_source: Literal["manual"]
    label: Negative


class Exclusion(Interval):
    reason: Literal["operator_excluded", "artifact", "gap", "invalid", "aborted"]


class Annotations(StrictModel):
    events: list[Event] = Field(default_factory=list, max_length=2048)
    reviewed_backgrounds: list[Background] = Field(default_factory=list, max_length=2048)
    exclusions: list[Exclusion] = Field(default_factory=list, max_length=2048)
    uncertain: list[Interval] = Field(default_factory=list, max_length=2048)

    def check(self, duration: int, trials: set, uncalibrated: tuple, revision: int) -> None:
        if len({e.event_id for e in self.events}) != len(self.events):
            raise ValueError("duplicate event_id")
        for interval in (*self.events, *self.reviewed_backgrounds, *self.exclusions, *self.uncertain):
            if interval.end_ns > duration:
                raise ValueError("review interval falls outside this capture")
        for e in self.events:
            if e.trial_id not in trials or e.annotation_rev not in (None, revision):
                raise ValueError("event trial or revision does not match")
            if any(b.start_ns < e.start_ns or b.end_ns > e.end_ns for b in e.bursts):
                raise ValueError("burst falls outside its event")
            check_values(
                e.features, e.invalid_features, EVENT_FEATURES, complete=False, uncalibrated=uncalibrated
            )
            if e.truncated and any(k.endswith("_Duration") and v is not None for k, v in e.features.items()):
                raise ValueError("truncated events have no complete duration")
            for ch in ("EMG1", "EMG2", "Audio", "PVDF"):
                start, end = (e.features.get(f"{ch}_{k}") for k in ("Onset", "Offset"))
                if start is not None and end is not None and end <= start:
                    raise ValueError("modality offset must follow onset")


class Target(NamedTuple):
    label_state: str
    label: Optional[str]
    loss_mask: int
    event_id: Optional[str]


UNKNOWN = Target("unlabeled", None, 0, None)
EXCLUDED = Target("excluded", None, 0, None)


class LabelIndex:
    """Order-independent lookup, including nested intervals and windows spanning two events."""

    def __init__(self, annotations: Annotations):
        self.intervals = sorted(
            [
                *(e for e in annotations.events if e.review_status != "rejected"),
                *annotations.reviewed_backgrounds,
                *annotations.exclusions,
                *annotations.uncertain,
            ],
            key=lambda span: span.start_ns,
        )
        self.starts = [r.start_ns for r in self.intervals]
        self.max_ends = list(accumulate((r.end_ns for r in self.intervals), max))

    def project(self, a: int, b: int, *, aligned: bool = True, invalid: bool = False) -> Target:
        if invalid:
            return EXCLUDED
        if not aligned:
            return UNKNOWN
        left = bisect_right(self.max_ends, a)
        right = bisect_left(self.starts, b)
        touches = [r for r in self.intervals[left:right] if r.end_ns > a]
        if any(isinstance(r, Exclusion) for r in touches):
            return EXCLUDED
        if any(type(r) is Interval for r in touches):
            return UNKNOWN
        events = [r for r in touches if isinstance(r, Event)]
        backgrounds = [r for r in touches if isinstance(r, Background)]
        if events:
            if len(events) != 1 or not events[0].verified:
                return UNKNOWN
            event = events[0]
            start, end = max(a, event.start_ns), min(b, event.end_ns)
            if any(bg.start_ns < end and bg.end_ns > start for bg in backgrounds):
                return UNKNOWN
            # Denominator is the window length. No rounding, centre rule or event IoU.
            if 2 * (end - start) >= b - a:
                return Target("labeled", event.label, 1, event.event_id)
            return UNKNOWN
        if len(backgrounds) == 1 and backgrounds[0].start_ns <= a and b <= backgrounds[0].end_ns:
            return Target("labeled", backgrounds[0].label, 1, None)
        return UNKNOWN
