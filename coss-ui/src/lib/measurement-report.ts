import { formatBeijingDateTime } from "./dashboard-data.ts"
import { isRecord, text } from "./live-data.ts"

export type SessionHistoryItem = {
  patientId: number
  sessionId: number
  sessionCode: string
  mealLabel: string
  startedAt: string
  measuredAt: number | null
  swallowGrade: string
  safetyScore: number | null
  smoothRatePct: number | null
  totalSwallows: number | null
  suspectedCount: number | null
  latencyMs: number | null
  wetVoiceHfr: number | null
  isSimulated: boolean | null
  dataOrigin: string
  watermarkLabel: string
  // Optional, session-scoped fields. Older profiles do not supply these.
  taskCode: string
  taskLabel: string
  conditionCode: string
  conditionLabel: string
  doseMl: number | null
  textureCode: string
  eventDefinition: string
  algorithmVersion: string
  qualityPassed: boolean | null
  validEventCount: number | null
  meanEventDurationS: number | null
  reviewStatus: string
  reportNote: string
  waveformAvailable: boolean | null
}

export type MeasurementHistory = {
  sessionHistory: SessionHistoryItem[]
  historyComplete: boolean
  historyUnverified: boolean
}

// GET /profile currently returns at most the newest 14 sessions.
const HISTORY_LIMIT = 14
const flag = (value: unknown) => (typeof value === "boolean" ? value : null)
const field = (value: unknown) =>
  typeof value === "string" && value.trim() !== "—" ? value.trim() : ""
const metric = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null
export const measurementCount = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null

function timestamp(input: string) {
  // Keep the full instant for ordering. The minute-resolution label is for display only.
  const parts =
    /^(\d{4}-\d{2}-\d{2})[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/.exec(
      input
    )
  if (!parts) return null
  const date = new Date(parts[1])
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== parts[1]
  )
    return null
  const ms = Date.parse(input.replace(" ", "T") + (parts[2] ? "" : "+08:00"))
  return Number.isFinite(ms) ? ms : null
}

export function readMeasurementHistory(
  rows: unknown,
  patientId: number,
  patientCode: string,
  complete?: unknown
): MeasurementHistory {
  const list = Array.isArray(rows) ? rows : []
  const ids = new Map<number, number>()
  const codes = new Map<string, number>()
  for (const row of list) {
    if (isRecord(row)) {
      const id = measurementCount(row.session_id)
      if (id) ids.set(id, (ids.get(id) ?? 0) + 1)
      const code = field(row.session_code)
      if (code) codes.set(code, (codes.get(code) ?? 0) + 1)
    }
  }
  const sessionHistory: SessionHistoryItem[] = []
  for (const row of list) {
    if (!isRecord(row)) continue
    const sessionId = measurementCount(row.session_id)
    const sessionCode = field(row.session_code)
    if (
      !sessionId ||
      ids.get(sessionId) !== 1 ||
      (sessionCode && codes.get(sessionCode) !== 1) ||
      ("patient_id" in row && row.patient_id !== patientId) ||
      ("patient_code" in row &&
        (!patientCode || row.patient_code !== patientCode))
    )
      continue
    const measuredAt = timestamp(field(row.started_at))
    sessionHistory.push({
      patientId,
      sessionId,
      sessionCode,
      mealLabel: field(row.meal_label),
      startedAt:
        measuredAt == null
          ? "—"
          : formatBeijingDateTime(new Date(measuredAt).toISOString()),
      measuredAt,
      swallowGrade: text(row.swallow_grade, "—"),
      safetyScore: metric(row.safety_score),
      smoothRatePct: metric(row.smooth_rate_pct),
      totalSwallows: measurementCount(row.total_swallows),
      suspectedCount: measurementCount(row.suspected_count),
      latencyMs: metric(row.latency_ms),
      wetVoiceHfr: metric(row.wet_voice_hfr),
      isSimulated: flag(row.is_simulated),
      dataOrigin: field(row.data_origin),
      watermarkLabel: field(row.watermark_label),
      taskCode: field(row.task_code),
      taskLabel: field(row.task_label),
      conditionCode: field(row.condition_code),
      conditionLabel: field(row.condition_label),
      doseMl: metric(row.dose_ml),
      textureCode: field(row.texture_code),
      eventDefinition: field(row.event_definition),
      algorithmVersion: field(row.algorithm_version),
      qualityPassed: flag(row.quality_passed),
      validEventCount: measurementCount(row.valid_event_count),
      meanEventDurationS: metric(row.mean_event_duration_s),
      reviewStatus: field(row.review_status),
      reportNote: field(row.report_note),
      waveformAvailable: flag(row.waveform_available),
    })
  }
  const historyUnverified =
    !Array.isArray(rows) || list.length !== sessionHistory.length
  if (sessionHistory.every((s) => s.measuredAt != null)) {
    sessionHistory.sort(
      (a, b) => b.measuredAt! - a.measuredAt! || b.sessionId - a.sessionId
    )
  }
  return {
    sessionHistory,
    historyUnverified,
    historyComplete:
      Array.isArray(rows) &&
      !historyUnverified &&
      (complete === true ||
        (complete === undefined && list.length < HISTORY_LIMIT)),
  }
}

export type ComparisonIssue =
  | "first"
  | "history"
  | "unverified"
  | "date"
  | "subject"
  | "source"
  | "conditions"
  | "task"
  | "protocol"
  | "definition"
  | "version"
  | "quality"
  | "qualityUnknown"
  | "metrics"
  | "future"
  | "noMatch"

// These are the four source identifiers the current upload endpoints accept.
// Unknown origins need a backend compatibility rule before comparing results.
const knownOrigins = new Set([
  "real_device",
  "simulated",
  "open_dataset",
  "sd_offline_import",
])
export function sourceVerified(row: SessionHistoryItem) {
  if (row.isSimulated == null || !knownOrigins.has(row.dataOrigin)) return false
  if (row.dataOrigin === "simulated" && !row.isSimulated) return false
  if (row.watermarkLabel.includes("模拟数据") && !row.isSimulated) return false
  if (
    row.watermarkLabel.includes("开源数据集") &&
    row.dataOrigin !== "open_dataset"
  )
    return false
  return true
}

function missing(row: SessionHistoryItem): ComparisonIssue | null {
  if (row.qualityPassed === false) return "quality"
  if (
    !row.taskCode ||
    !row.conditionCode ||
    (row.doseMl == null && !row.textureCode)
  )
    return "conditions"
  if (!sourceVerified(row)) return "source"
  if (!row.eventDefinition) return "definition"
  if (!row.algorithmVersion) return "version"
  if (row.qualityPassed !== true) return "qualityUnknown"
  if (!row.validEventCount || row.meanEventDurationS == null) return "metrics"
  return null
}

export function comparisonIssue(
  current: SessionHistoryItem,
  other: SessionHistoryItem
): ComparisonIssue | null {
  if (current.patientId !== other.patientId) return "subject"
  if (
    current.measuredAt == null ||
    other.measuredAt == null ||
    other.measuredAt === current.measuredAt
  )
    return "date"
  if (other.measuredAt > current.measuredAt) return "future"
  if (current.taskCode && other.taskCode && current.taskCode !== other.taskCode)
    return "task"
  const invalid = missing(current) ?? missing(other)
  if (invalid) return invalid
  if (
    current.isSimulated !== other.isSimulated ||
    current.dataOrigin !== other.dataOrigin
  )
    return "source"
  if (
    current.doseMl !== other.doseMl ||
    current.textureCode !== other.textureCode ||
    current.conditionCode !== other.conditionCode
  )
    return "protocol"
  if (current.eventDefinition !== other.eventDefinition) return "definition"
  if (current.algorithmVersion !== other.algorithmVersion) return "version"
  return null
}

export type MeasurementComparison = {
  previous: SessionHistoryItem | null
  issue: ComparisonIssue | null
  // Chronological, strictly before the selected measurement, never inferred from array position.
  prior: SessionHistoryItem[]
}

export function compareMeasurements(
  current: SessionHistoryItem,
  { sessionHistory, historyComplete, historyUnverified }: MeasurementHistory
): MeasurementComparison {
  const blocked = (issue: ComparisonIssue): MeasurementComparison => ({
    previous: null,
    issue,
    prior: [],
  })
  if (historyUnverified) return blocked("unverified")
  const now = current.measuredAt
  const others = sessionHistory.filter(
    (row) =>
      row.patientId === current.patientId && row.sessionId !== current.sessionId
  )
  if (
    now == null ||
    others.some((row) => row.measuredAt == null || row.measuredAt === now)
  )
    return blocked("date")
  const older = others.filter((row) => row.measuredAt! < now)
  if (!older.length) return blocked(historyComplete ? "first" : "history")
  const invalid = missing(current)
  if (invalid) return blocked(invalid)
  const reasons = new Set<ComparisonIssue>()
  const prior = older
    .filter((row) => {
      const issue = comparisonIssue(current, row)
      if (issue) reasons.add(issue)
      return !issue
    })
    .sort((a, b) => a.measuredAt! - b.measuredAt!)
  const previous = prior.at(-1)
  if (!previous)
    return blocked(reasons.size === 1 ? [...reasons][0] : "noMatch")
  if (
    prior.some((row, i) => i > 0 && row.measuredAt === prior[i - 1].measuredAt)
  )
    return blocked("date")
  return { previous, prior, issue: null }
}

export function hasMeasurement(row: SessionHistoryItem) {
  return [
    row.totalSwallows,
    row.validEventCount,
    row.meanEventDurationS,
    row.suspectedCount,
    row.smoothRatePct,
    row.latencyMs,
    row.wetVoiceHfr,
  ].some((value) => value != null)
}

export function recordCode(row: SessionHistoryItem) {
  return row.sessionCode || `#${row.sessionId}`
}

// A scoped profile establishes the owner of its nested rows. Sibling endpoints
// must independently identify the patient and the requested measurement.
export type MeasurementIdentity = Pick<
  SessionHistoryItem,
  | "patientId"
  | "sessionId"
  | "sessionCode"
  | "dataOrigin"
  | "isSimulated"
  | "algorithmVersion"
> & { patientCode: string }

export class MeasurementMismatch extends Error {}

export function verifyMeasurement(
  payload: Record<string, unknown>,
  expected: MeasurementIdentity
) {
  const disagrees = (record: Record<string, unknown>) =>
    ("session_id" in record && record.session_id !== expected.sessionId) ||
    ("session_code" in record &&
      !!expected.sessionCode &&
      record.session_code !== expected.sessionCode) ||
    ("patient_id" in record && record.patient_id !== expected.patientId) ||
    ("patient_code" in record &&
      record.patient_code !== expected.patientCode) ||
    ("is_simulated" in record &&
      expected.isSimulated != null &&
      record.is_simulated !== expected.isSimulated) ||
    ("data_origin" in record &&
      !!expected.dataOrigin &&
      record.data_origin !== expected.dataOrigin) ||
    ("workstation_algo_version" in record &&
      !!record.workstation_algo_version &&
      !!expected.algorithmVersion &&
      record.workstation_algo_version !== expected.algorithmVersion) ||
    ("algorithm_version" in record &&
      !!expected.algorithmVersion &&
      record.algorithm_version !== expected.algorithmVersion)
  if (
    payload.session_id !== expected.sessionId ||
    !expected.patientCode ||
    (expected.isSimulated != null &&
      payload.is_simulated !== expected.isSimulated) ||
    (expected.dataOrigin && payload.data_origin !== expected.dataOrigin) ||
    payload.patient_code !== expected.patientCode ||
    (expected.sessionCode && payload.session_code !== expected.sessionCode) ||
    disagrees(payload)
  )
    throw new MeasurementMismatch()
  const final = payload.final_report
  if (
    final != null &&
    (!isRecord(final) ||
      final.session_id !== expected.sessionId ||
      final.recompute_version !== payload.recompute_version ||
      disagrees(final))
  )
    throw new MeasurementMismatch()
  if (!Array.isArray(payload.clips)) return
  const ids = new Set<number>()
  const codes = new Set<string>()
  const indices = new Set<number>()
  for (const clip of payload.clips) {
    if (!isRecord(clip) || disagrees(clip)) throw new MeasurementMismatch()
    const id = measurementCount(clip.clip_id),
      code = field(clip.clip_code)
    if (!id || !code || ids.has(id) || codes.has(code))
      throw new MeasurementMismatch()
    const index = measurementCount(clip.clip_index)
    if (index == null || indices.has(index)) throw new MeasurementMismatch()
    indices.add(index)
    ids.add(id)
    codes.add(code)
  }
}
