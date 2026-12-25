import assert from "node:assert/strict"
import test from "node:test"

import { measurements } from "../../e2e/measurement-fixture.ts"
import {
  compareMeasurements,
  hasMeasurement,
  MeasurementMismatch,
  readMeasurementHistory,
  verifyMeasurement,
  type SessionHistoryItem,
} from "./measurement-report.ts"
import { measurementReport } from "./measurement-text.ts"

const base = measurements()
const read = (rows: unknown = base, complete?: unknown) =>
  readMeasurementHistory(rows, 1, "A01", complete)
const sample = read()
const [current, low, sequential, first] = sample.sessionHistory
const compare = (rows: SessionHistoryItem[]) =>
  compareMeasurements(rows[0], { ...sample, sessionHistory: rows })

test("25 Dec skips low quality and a different task, using the last eligible earlier measurement", () => {
  const data = read([base[3], base[1], base[0], base[2]])
  const item = measurementReport(data.sessionHistory[0], data, null)
  assert.equal(item.previous?.sessionId, 3)
  assert.equal(item.countDelta, -1)
  assert.equal(item.delta, -0.1)
  assert.equal(item.prior.length, 1)
  assert.match(item.summary, /减少 0\.10 秒/)
  assert.doesNotMatch(item.summary, /改善|疗效|正常|好转/)
  assert.match(item.limitation, /无法判断/)
  assert.equal(compareMeasurements(first, sample).issue, "first")
  assert.equal(compareMeasurements(low, sample).issue, "quality")
  assert.equal(compareMeasurements(sequential, sample).previous, null)
})

test("sorts within a minute by the source instant and never uses a later record for an older selection", () => {
  const data = read(
    [0, 42, 13, 48].map((second, i) => ({
      ...base[0],
      session_id: i + 1,
      session_code: "S" + i,
      started_at: `2026-12-25T01:58:${String(second).padStart(2, "0")}Z`,
    }))
  )
  const selected = data.sessionHistory.find((row) => row.sessionId === 2)!
  const comparison = compareMeasurements(selected, data)
  assert.deepEqual(
    comparison.prior.map((row) => row.sessionId),
    [1, 3]
  )
  assert.equal(comparison.previous?.sessionId, 3)
  assert.equal(selected.startedAt, "2026-12-25 09:58")
})

test("comparison requires a matching participant, source, method and quality on both sides", () => {
  const mismatches: Partial<SessionHistoryItem>[] = [
    { patientId: 2 },
    { isSimulated: false },
    { isSimulated: null },
    { dataOrigin: "device" },
    { dataOrigin: "" },
    { algorithmVersion: "v0" },
    { algorithmVersion: "" },
    { eventDefinition: "other" },
    { eventDefinition: "" },
    { conditionCode: "standing" },
    { conditionCode: "" },
    { taskCode: "other" },
    { taskCode: "" },
    { doseMl: 10 },
    { doseMl: null },
    { textureCode: "paste" },
    { qualityPassed: false },
    { qualityPassed: null },
    { validEventCount: null },
    { validEventCount: 0 },
    { meanEventDurationS: null },
    { measuredAt: null },
  ]
  for (const change of mismatches) {
    assert.equal(
      compare([current, { ...first, ...change }]).previous,
      null,
      JSON.stringify(change)
    )
    assert.equal(
      compare([{ ...current, ...change }, first]).previous,
      null,
      JSON.stringify(change)
    )
  }
  assert.equal(
    compare([
      { ...current, doseMl: null, textureCode: "A" },
      { ...first, doseMl: null, textureCode: "A" },
    ]).previous?.sessionId,
    3
  )
  assert.equal(
    compare([current, { ...first, measuredAt: current.measuredAt }]).issue,
    "date"
  )
  assert.equal(
    compare([
      current,
      {
        ...low,
        qualityPassed: true,
        validEventCount: 2,
        meanEventDurationS: 1,
        algorithmVersion: "v2",
      },
      first,
    ]).previous,
    first
  )
})

test("legacy totals, a meal label, a grade or a latency do not become a task, valid count or event duration", () => {
  const legacy = read(
    base.map((row) => ({
      session_id: row.session_id,
      started_at: row.started_at,
      meal_label: "午餐",
      total_swallows: 0,
      swallow_grade: "I",
      latency_ms: 0,
      valid_count: 4,
      total_duration_s: 8,
    }))
  )
  const row = legacy.sessionHistory[0]
  assert.equal(row.taskCode, "")
  assert.equal(row.validEventCount, null)
  assert.equal(row.meanEventDurationS, null)
  assert.equal(row.totalSwallows, 0)
  assert.equal(row.latencyMs, 0)
  assert.equal(row.suspectedCount, null)
  assert.equal(row.isSimulated, null)
  const report = measurementReport(row, legacy, null)
  assert.equal(report.issue, "缺少任务或测量条件，暂无法比较")
  assert.match(report.summary, /吞咽 0 次/)
  assert.equal(report.review, "—")
  assert.equal(report.previous, null)
})

test("no results, invalid input, missing values and actual zero are distinct", () => {
  for (const invalid of [
    null,
    undefined,
    -1,
    "",
    false,
    "0",
    NaN,
    Infinity,
    {},
  ]) {
    const data = read([
      {
        session_id: 7,
        valid_event_count: invalid,
        total_swallows: invalid,
        mean_event_duration_s: invalid,
      },
    ])
    const row = data.sessionHistory[0]
    assert.equal(hasMeasurement(row), false)
    assert.equal(measurementReport(row, data, null).summary, "")
  }
  const zero = { ...current, validEventCount: 0, meanEventDurationS: 0 }
  assert.equal(hasMeasurement(zero), true)
  assert.match(measurementReport(zero, sample, null).summary, /0 次.*0\.00 秒/)
  assert.equal(compare([zero, first]).previous, null)
  const stable = measurementReport(
    { ...current, meanEventDurationS: 1.2 },
    sample,
    null
  )
  assert.equal(stable.delta, 0)
  assert.match(stable.summary, /不变/)
  const longer = measurementReport(
    { ...current, meanEventDurationS: 1.215 },
    sample,
    null
  )
  assert.match(longer.summary, /增加 0\.015 秒/)
})

test("an incomplete list, ambiguous ID or malformed time does not establish a first measurement", () => {
  const capped = read(
    Array.from({ length: 14 }, (_, i) => ({
      ...base[0],
      session_id: i + 1,
      session_code: "S" + i,
      started_at: `2026-12-${i + 10}T08:23:01+08:00`,
    }))
  )
  assert.equal(
    compareMeasurements(capped.sessionHistory.at(-1)!, capped).issue,
    "history"
  )
  const truncated = read([base[0]], false)
  assert.equal(
    compareMeasurements(truncated.sessionHistory[0], truncated).issue,
    "history"
  )
  assert.equal(
    read([
      { session_id: 0 },
      { session_id: 0.2 },
      null,
      { session_id: 1, patient_id: 2 },
      { ...base[1], patient_code: "wrong" },
      base[0],
      base[0],
    ]).sessionHistory.length,
    0
  )
  assert.equal(
    read([base[0], { ...base[0], session_id: 11 }]).sessionHistory.length,
    0
  )
  const untrusted = read([
    base[0],
    { session_id: 55, started_at: "2026-02-30T10:00:00Z" },
  ])
  assert.equal(compareMeasurements(current, untrusted).issue, "date")
})

test("session, subject, version, source and unique clip identifiers must agree before professional review", () => {
  const ident = { ...current, patientCode: "A01" }
  const clip = {
    clip_id: 1,
    clip_index: 1,
    clip_code: "C1",
    is_simulated: true,
  }
  const response = {
    patient_code: "A01",
    session_id: 6,
    session_code: "A01-1225",
    is_simulated: true,
    data_origin: "simulated",
    recompute_version: 2,
    clips: [clip],
  }
  assert.doesNotThrow(() => verifyMeasurement(response, ident))
  const wrong = [
    { is_simulated: undefined },
    { data_origin: undefined },
    { patient_id: 12 },
    { patient_code: "A02" },
    { patient_code: undefined },
    { session_id: 5 },
    { session_id: undefined },
    { session_code: "another" },
    { data_origin: "clinical" },
    { is_simulated: false },
    { algorithm_version: "other" },
    { final_report: { session_id: 5, recompute_version: 2 } },
    { final_report: { session_id: 6, recompute_version: 1 } },
    { clips: [clip, clip] },
    { clips: [{ ...clip, clip_id: 0 }] },
    { clips: [clip, { ...clip, clip_code: "C2", clip_id: 2 }] },
    { workstation_algo_version: "wrong" },
    { clips: [{ ...clip, session_id: 2 }] },
    { clips: [{ ...clip, patient_code: "A02" }] },
    { clips: [{ ...clip, is_simulated: false }] },
  ]
  for (const change of wrong)
    assert.throws(
      () => verifyMeasurement({ ...response, ...change }, ident),
      MeasurementMismatch
    )
})

test("unknown or conflicting origins stay separated from simulated and device measurements", () => {
  const unchecked: Partial<SessionHistoryItem>[] = [
    { isSimulated: false, dataOrigin: "simulated", watermarkLabel: "" },
    { isSimulated: false, dataOrigin: "real_device" },
    { isSimulated: false, dataOrigin: "new_source", watermarkLabel: "" },
  ]
  for (const change of unchecked) {
    assert.equal(
      compare([
        { ...current, ...change },
        { ...first, ...change },
      ]).issue,
      "source"
    )
  }
  const real = {
    isSimulated: false,
    dataOrigin: "real_device",
    watermarkLabel: "",
  }
  assert.equal(
    compare([
      { ...current, ...real },
      { ...first, ...real },
    ]).previous?.sessionId,
    3
  )
  assert.equal(
    compareMeasurements(
      current,
      read([...base, { session_id: 50, patient_id: 99 }])
    ).issue,
    "unverified"
  )
})

test("a row must have a usable source, comparison inputs and assessment independently", () => {
  const report = measurementReport(
    { ...current, isSimulated: false },
    sample,
    null
  )
  assert.equal(report.source, "来源待核对")
  assert.match(report.watermark, /模拟数据/)
  const noCount = measurementReport(
    { ...current, validEventCount: null },
    sample,
    null
  )
  assert.match(noCount.summary, /1.10 秒，未提供有效次数/)
  assert.equal(noCount.delta, null)
  const noDuration = measurementReport(
    { ...current, meanEventDurationS: null },
    sample,
    null
  )
  assert.match(noDuration.summary, /4 次，未提供平均事件时长/)
  assert.equal(noDuration.delta, null)
  assert.equal(read(null).historyUnverified, true)
})
