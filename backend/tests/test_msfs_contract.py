"""Non-clinical task contract, label boundaries and MSFS type fidelity."""

from __future__ import annotations

from itertools import groupby

import pytest
from pydantic import ValidationError

from app.msfs.catalog import (
    BATCH_SIZE,
    COMPACT,
    COMPACT_COLUMNS,
    EVENT_FEATURES,
    FULL,
    MS,
    SCHEMAS,
    SPECTRUM,
    count_windows,
)
from app.msfs.contract import Manifest, WindowBatch
from app.msfs.labels import EXCLUDED, UNKNOWN, Annotations, LabelIndex
from scripts.msfs_fixture import make_task


def test_dictionary_shapes_and_independent_windows():
    assert len(EVENT_FEATURES) == 48
    assert len(COMPACT_COLUMNS) == len(set(COMPACT_COLUMNS)) == 55
    assert COMPACT_COLUMNS[-13:] == tuple(f"Audio_MFCC_C{i}" for i in range(13))
    assert [sum(map(len, SCHEMAS[s].values())) for s in (COMPACT, FULL, SPECTRUM)] == [43, 86, 87]
    assert count_windows(49 * MS, 50, 20) == 0
    assert count_windows(50 * MS, 50, 20) == 1
    assert count_windows(1005 * MS - 1, 25, 10) == 98
    assert count_windows(1005 * MS, 25, 10) == 99


@pytest.mark.parametrize("version", [COMPACT, FULL, SPECTRUM])
@pytest.mark.parametrize("legacy", [False, True])
def test_all_features_validate(version, legacy):
    task = make_task(version, legacy=legacy)
    rows = task.pop("windows")
    m = Manifest(**task)
    assert list(m.counts().values()) == [48, 38, 48, 38, 38, 26, 98]
    assert len(rows) == 334
    assert all(r["end_ns"] <= m.record_length_ns for r in rows)
    for key, it in groupby(rows, lambda r: (r["channel"], r["window_kind"])):
        group = list(it)
        assert len(group) == m.counts()[key]
        for k in range(0, len(group), BATCH_SIZE):
            WindowBatch(rows=group[k : k + BATCH_SIZE]).checked_rows(m)
    pv = [r for r in rows if r["window_kind"] == "pv_stat"]
    assert pv[0]["features"]["PVDF_Voltage"] == 0
    if not legacy:
        assert pv[1]["first_sample_ns"] == 23_437_500
        assert {b["first_index"] - a["first_index"] for a, b in zip(pv, pv[1:])} == {2, 3}
    else:
        assert {r["n_expected"] for r in pv} == {213, 214}


@pytest.mark.parametrize(
    "case",
    [
        "wrong_emg",
        "wrong_pvdf",
        "no_source",
        "raw",
        "operator_name",
        "subject",
        "duplicate_channel",
        "trial",
        "duplicate_event",
        "outside",
        "raw_feature",
        "wrong_condition",
        "wrong_revision",
    ],
)
def test_invalid_manifests(case):
    task = make_task()
    del task["windows"]
    events = task["annotations"]["events"]
    if case == "wrong_emg":
        task["channels"][0]["nominal_hz"] = 2000
    if case == "wrong_pvdf":
        task["channels"][2]["nominal_hz"] = 200
    if case == "no_source":
        del task["source_kind"]
    if case == "raw":
        task["raw_bytes"] = "forbidden"
    if case == "operator_name":
        task["name"] = "not a research ID"
    if case == "subject":
        task["subject_id"] = "1"
    if case == "duplicate_channel":
        task["channels"][0] = task["channels"][1]
    if case == "trial":
        task["markers"][0]["trial_id"] = "other"
    if case == "duplicate_event":
        events.append(events[0])
    if case == "outside":
        events[0]["end_ns"] = task["record_length_ns"] + 1
    if case == "raw_feature":
        events[0]["features"]["samples"] = [1, 2]
    if case == "wrong_condition":
        task["trials"][0]["target_volume_ml"] = 5
    if case == "wrong_revision":
        events[0]["annotation_rev"] = 4
    with pytest.raises(ValidationError):
        Manifest(**task)


@pytest.mark.parametrize(
    "key,value",
    [
        ("Audio_MFCC", [0] * 12),
        ("Audio_LogMel", [1.0] * 65),
        ("Audio_SpectralFlux", 0.1),
        ("Audio_Peak", -1),
        ("Audio_RMS", True),
        ("Audio_ZCR", 1.5),
        ("Audio_F0", float("nan")),
        ("Audio_RMS", None),
        ("Audio_Peak", 1e80),
        ("Audio_RMS", "0.2"),
        ("Audio_STFT", [[0, 0]] * 257),
        ("Audio_PCM", [0] * 400),
        ("EMG1_RMS", 2),
    ],
)
def test_reject_invalid_features_and_undeclared_nulls(key, value):
    task = make_task()
    rows = [r for r in task.pop("windows") if r["channel"] == "Audio"]
    rows[0]["features"][key] = value
    with pytest.raises(ValueError):
        WindowBatch(rows=rows).checked_rows(Manifest(**task))


def test_unconfirmed_emg_calibration_never_uses_placeholder():
    task = make_task()
    rows = [r for r in task.pop("windows") if r["channel"] == "EMG1" and r["window_kind"] == "emg_time"]
    task.update(source_kind="device", hardware_rev="BOARD_A", algorithm_version="test-cal")
    task["annotations"] = {}
    with pytest.raises(ValueError, match="calibration"):
        WindowBatch(rows=rows).checked_rows(Manifest(**task))
    task["channels"][0]["calibration_id"] = "CAL_CH1_A"
    WindowBatch(rows=rows).checked_rows(Manifest(**task))
    del task["channels"][0]["calibration_id"]
    for r in rows:
        for k, field in SCHEMAS[FULL]["EMG1", "emg_time"].items():
            if field.unit.startswith("μV"):
                r["features"][k] = None
                r["invalid_features"].append(dict(feature_key=k, invalid_reason="no_cal"))
    WindowBatch(rows=rows).checked_rows(Manifest(**task))


@pytest.mark.parametrize("case", ["sample", "idx", "tail", "group", "count", "label", "short", "unreviewed"])
def test_reject_malformed_windows(case):
    task = make_task()
    rows = task.pop("windows")[:48]
    if case == "sample":
        rows[1]["first_sample_ns"] = rows[1]["end_ns"]
    if case == "idx":
        rows[2]["win_idx"] = 1
    if case == "tail":
        rows[-1]["end_ns"] += 11 * MS
    if case == "group":
        rows[1]["window_kind"] = "emg_freq"
    if case == "count":
        rows[1]["n_valid"] += 1
    if case == "label":
        rows[1]["label"] = "swallow_dry"
    if case == "short":
        rows.pop()
    if case == "unreviewed":
        rows[18]["loss_mask"] = 1
    with pytest.raises(ValueError):
        WindowBatch(rows=rows).checked_rows(Manifest(**task))


def _span(start=25, end=90, **fields):
    return dict(
        {
            "start_ns": start,
            "end_ns": end,
            "event_id": "E01",
            "trial_id": "T01",
            "review_status": "confirmed",
            "label_source": "manual",
            "activity_label": "swallow",
            "label": "swallow_dry",
        },
        **fields,
    )


@pytest.mark.parametrize(
    "event",
    [
        _span(26),
        _span(50),
        _span(20, 30),
        _span(review_status="pending"),
        _span(truncated=True),
        _span(label_source="algorithm"),
        _span(review_status="rejected"),
        _span(activity_label="unknown"),
    ],
)
def test_never_use_centre_unconfirmed_or_short_overlap(event):
    assert LabelIndex(Annotations(events=[event])).project(0, 50) == UNKNOWN


def test_masks_conflicts_and_background():
    events = [_span()]
    assert LabelIndex(Annotations(events=events)).project(0, 50) == ("labeled", "swallow_dry", 1, "E01")
    assert LabelIndex(Annotations(events=events)).project(0, 50, aligned=False) == UNKNOWN
    assert LabelIndex(Annotations(events=events + [_span(0, 23, event_id="E02")])).project(0, 50) == UNKNOWN
    assert (
        LabelIndex(Annotations(events=events, uncertain=[dict(start_ns=48, end_ns=75)])).project(0, 50)
        == UNKNOWN
    )
    bad = [dict(start_ns=35, end_ns=75, reason="artifact")]
    assert LabelIndex(Annotations(events=events, exclusions=bad)).project(0, 50) == EXCLUDED
    bg = [
        dict(
            start_ns=0, end_ns=50, label="non_swallow_rest", review_status="confirmed", label_source="manual"
        )
    ]
    assert LabelIndex(Annotations(reviewed_backgrounds=bg)).project(0, 50) == (
        "labeled",
        "non_swallow_rest",
        1,
        None,
    )
    assert LabelIndex(Annotations(reviewed_backgrounds=bg)).project(1, 51) == UNKNOWN
    assert LabelIndex(Annotations(events=events, reviewed_backgrounds=bg)).project(0, 50) == UNKNOWN
    assert LabelIndex(Annotations()).project(0, 50) == UNKNOWN


def test_prevent_mixed_subject_task_and_relabelled_simulations():
    task = make_task()
    del task["windows"]
    for mismatch in (
        {"subject_id": "S99"},
        {"record_id": "Record_S98_WATER_5ML_20300102_120001"},
        {"source_kind": "device"},
        {"source_kind": "external"},
    ):
        with pytest.raises(ValidationError):
            Manifest(**{**task, **mismatch})
    # The file suffix is not used to infer clock offsets or deduplicate repeats.
    Manifest(**{**task, "record_id": "Record_S98_DRY_20300102_130409"})


def test_confirmed_swallow_does_not_need_a_task_subtype():
    review = Annotations(events=[_span(label=None)])
    assert LabelIndex(review).project(0, 50) == ("labeled", "swallow", 1, "E01")
