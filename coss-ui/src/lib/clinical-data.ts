import { formatBeijingDateTime } from "./dashboard-data.ts"
import {
  boolean,
  isRecord,
  number,
  numberOrNull,
  requestJson,
  text,
} from "./live-data.ts"

export type AlertLevel = "red" | "yellow" | "normal"
export type TriageQueueTab = "high_risk" | "attention" | "stable" | "all"
export type MdtStageFilter = "ALL" | "WAIT_SLP" | "WAIT_DOCTOR" | "WAIT_NURSE" | "CLOSED"

export type TriagePatient = {
  patientId: number
  patientCode: string
  maskedName: string
  surnameBadge: string
  gender: string
  age: number | null
  diagnosis: string
  hospitalName: string
  mdtGroup: string
  currentGrade: string
  currentFois: number | null
  deviceSn: string
  workstationId: string
  deviceOnline: string
  pendingTickets: number
  latestSessionId: number | null
  latestSmoothPct: number | null
  latestSyncStatus: string
  latestAbnormalShutdown: boolean
  latestIsSimulated: boolean
  latestDataOrigin: string
  latestWatermarkLabel: string
  maxImpedanceKohm: number | null
  electrodeDetached: boolean
  pendingSyncCount: number
  latestIsOfflineCapture: boolean
  latestTotalSwallows: number | null
  latestSuspectedCount: number | null
  alertLevel: AlertLevel
  latestAlgorithmPlugin: string
}

export type TriageKpi = {
  highRiskPending: number
  onlineDevices: number
  pendingReviewTotal: number
}

export type TriageClinician = {
  displayName: string
  role: string
  hospitalName: string
  mdtGroup: string
}

export type TriagePayload = {
  clinician: TriageClinician
  piiDesensitizationEnabled: boolean
  kpi: TriageKpi
  patients: TriagePatient[]
  monitoringDate: string
}

export type BiomarkerItem = {
  key: string
  label: string
  value: number | null
  unit: string
  normalRule: string
  abnormal: boolean | null
}

export type QualityGate = {
  maxImpedanceKohm: number | null
  electrodeDetached: boolean
  abnormalShutdown: boolean
  isOfflineCapture: boolean
  unsynced: boolean
  missingMarker: boolean
}

export type FinalReportInfo = {
  auditId: number
  sessionId: number
  recomputeVersion: number
  signedAt: string
  signedBy: string
  signedByRole: string
  opinion: string
  archiveStatus: string
  filename: string
}

export type PatientAssessment = {
  sessionId: number
  sessionCode: string
  patientCode: string
  maskedName: string
  diagnosis: string
  swallowGrade: string
  safetyScore: number | null
  silentAspirationFlag: boolean
  syncStatus: string
  isOfflineCapture: boolean
  abnormalShutdown: boolean
  recomputeVersion: number
  algorithmPlugin: string
  isSimulated: boolean
  dataOrigin: string
  watermarkLabel: string
  serverReceivedAt: string
  aiReviewBadge: string
  conclusionHeadline: string
  biomarkers: BiomarkerItem[]
  totalSwallows: number
  validCount: number
  rawSuspectedCount: number
  suspectedCount: number
  smoothRatePct: number | null
  qualityGate: QualityGate
  pdfArchive: { filename: string; status: string; description: string } | null
  finalReport: FinalReportInfo | null
  waveformClipCount: number
  hasActivePrescription: boolean
  recommendedPrescriptionPreview: {
    iddsiLiquid: string
    bolusLimitMl: number
    ctarSummary: string
  } | null
  nonDiagnosticDisclaimer: string
}

export type WaveformChannelSpec = {
  key: string
  label: string
  calibration: string
  color: string
}

export type WaveformEventMetrics = {
  emdMs: number | null
  wetVoiceHfr: number | null
  onsetSec: number | null
  pvdfPeakSec: number | null
  wetVoiceSec: number | null
}

export type WaveformClipItem = {
  clipId: number
  clipCode: string
  clipIndex: number
  triggerTimeLabel: string
  cursorSec: number
  windowSec: number
  sampleRateHz: number
  peakPressureKpa: number | null
  aiCategory: string
  aiSummary: string
  reviewStatus: string
  reviewedBySlp: string
  reviewedByDoctor: string
  isSimulated: boolean
  dataOrigin: string
  watermarkLabel: string
  eventMetrics: WaveformEventMetrics
  channels: Record<string, number[]>
}

export type WaveformPayload = {
  sessionId: number
  sessionCode: string
  maskedName: string
  patientCode: string
  paperSpeedLabel: string
  syncStatus: string
  isOfflineCapture: boolean
  abnormalShutdown: boolean
  recomputeVersion: number
  algorithmPlugin: string
  isSimulated: boolean
  dataOrigin: string
  watermarkLabel: string
  channelSpecs: WaveformChannelSpec[]
  clips: WaveformClipItem[]
  nonDiagnosticDisclaimer: string
}

export type ClinicalScaleItem = {
  id: number
  score: number | null
  label: string
  pdtKpa: number | null
  recordedBy: string
  recordedByName: string
  onBehalf: boolean
  relationLabel: string
  date: string
}

export type PrescriptionHistoryItem = {
  versionId: number
  iddsiLiquid: string
  iddsiFood: string
  bolusLimitMl: number
  ctar: string
  signedBy: string
  isActive: boolean
  createdAt: string
}

export type SessionHistoryItem = {
  sessionId: number
  sessionCode: string
  mealLabel: string
  startedAt: string
  swallowGrade: string
  safetyScore: number | null
  smoothRatePct: number | null
  totalSwallows: number
  suspectedCount: number
  latencyMs: number | null
  wetVoiceHfr: number | null
  isSimulated: boolean
  dataOrigin: string
  watermarkLabel: string
}

export type ClinicalLocationOption = {
  id: string
  label: string
  subtitle: string
  count: number
}

export type PaginationSlice<T> = {
  pageItems: T[]
  page: number
  totalPages: number
  start: number
  end: number
  total: number
}

export type PatientProfile = {
  patient: {
    patientId: number
    patientCode: string
    maskedName: string
    gender: string
    age: number | null
    diagnosis: string
    deviceSn: string
    currentGrade: string
    currentFois: number | null
  }
  fiveScales: {
    WST: ClinicalScaleItem[]
    V_VST: ClinicalScaleItem[]
    FOIS: ClinicalScaleItem[]
    EAT_10: ClinicalScaleItem[]
    COMFORT_7PT: ClinicalScaleItem[]
  }
  homeAdherence: {
    daysTracked: number
    ctarAdherencePct: number
    oralHygieneRatePct: number
  }
  prescriptionHistory: PrescriptionHistoryItem[]
  sessionHistory: SessionHistoryItem[]
}

export type MdtTicketItem = {
  alertId: number
  alertCode: string
  patientId: number
  patientCode: string
  maskedName: string
  deviceSn: string
  alertType: string
  severity: string
  reviewAlertLevel: string
  titleDoctor: string
  detailText: string
  status: string
  workflowStage: string
  sessionId: number | null
  clipId: number | null
  claimedByName: string
  resolutionNote: string
  watermarkLabel: string
  createdAt: string
}

export type MdtTicketsPayload = {
  total: number
  pendingTotal: number
  pendingHighRisk: number
  tickets: MdtTicketItem[]
}

export type WstSubmitPayload = {
  patient_id: number
  elapsed_sec: number
  swallow_count: number
  choking_level: "none" | "mild" | "frequent_incomplete"
}

export type WstSubmitResult = {
  saved: boolean
  scaleId: number
  wstGrade: number
  gradeLabel: string
  isAbnormal: boolean
}

export type VvstFoisSubmitPayload = {
  patient_id: number
  matrix_results: Record<string, Record<string, string>>
  recommended_iddsi_liquid: number
  recommended_bolus_ml: number
  fois_level: number
}

export type VvstFoisSubmitResult = {
  saved: boolean
  foisLevel: number
  prescriptionDraft: {
    patientId: number
    iddsiLiquidLevel: number
    bolusLimitMl: number
    recommendedLabel: string
  } | null
}

export type PrescriptionIssuePayload = {
  patient_id: number
  iddsi_liquid_level: number
  iddsi_food_level: number
  bolus_limit_ml: number
  ctar_sets_per_day: number
  ctar_reps_per_set: number
  ctar_hold_sec: number
  voice_pack: "cantonese" | "mandarin"
  followup_date: string
  doctor_note: string
}

export type PrescriptionIssueResult = {
  issued: boolean
  prescriptionId: number
  versionId: number
  signedBy: string
  elderlyHeadline: string
  familyScoops: string
}

export type WaveformReviewPayload = {
  decision?: "confirmed_high_risk" | "artifact_dismissed"
  reviewer_note?: string
  grade_code?: "normal" | "delay" | "wet_voice" | "artifact"
}

export type WaveformReviewResult = {
  clipId: number
  reviewStatus: string
  reviewedBy: string
  updatedTicketStatus: string
}

export type TicketReplyPayload = {
  reply_text: string
  close_ticket: boolean
}

export type TicketReplyResult = {
  replied: boolean
  ticketStatus: string
  workflowStage: string
}

export function isClinicianRole(role: string): boolean {
  return role === "doctor" || role === "slp" || role === "nurse" || role === "admin"
}

export function isProfessionalReviewer(role: string): boolean {
  return role === "doctor" || role === "slp"
}

export function canReviewWaveform(role: string): boolean {
  return role === "doctor" || role === "slp" || role === "admin"
}

export function formatClinicalRole(role: string): string {
  const map: Record<string, string> = {
    admin: "平台管理员",
    doctor: "康复医师",
    slp: "言语治疗师",
    nurse: "延续护师",
    researcher: "科研人员",
    patient: "患者",
    family: "家属",
  }
  return map[role] ?? role
}

export function defaultFollowupDateTime(daysAhead = 7): string {
  const target = new Date(Date.now() + daysAhead * 86_400_000)
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(target)
  const map = Object.fromEntries(
    parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value])
  )
  return `${map.year ?? "2026"}-${map.month ?? "12"}-${map.day ?? "18"} 09:00`
}

export function classifyTriageBucket(
  patient: TriagePatient
): Exclude<TriageQueueTab, "all"> {
  if (
    patient.alertLevel === "red" ||
    patient.currentGrade === "IV" ||
    patient.pendingTickets > 0
  ) {
    return "high_risk"
  }
  if (
    patient.alertLevel === "yellow" ||
    patient.electrodeDetached ||
    patient.latestAbnormalShutdown ||
    patient.latestSyncStatus === "unsynced" ||
    patient.pendingSyncCount > 0
  ) {
    return "attention"
  }
  return "stable"
}

export function clinicalQueueCounts(patients: TriagePatient[]) {
  const counts = { all: patients.length, high_risk: 0, attention: 0, stable: 0 }
  for (const patient of patients) {
    counts[classifyTriageBucket(patient)] += 1
  }
  return counts
}

const LOCATION_STORAGE_KEY = "swallowcare.cossUi.location"
const RECENT_PATIENTS_KEY = "swallowcare.cossUi.recentPatients"

export function searchClinicalPatients(
  patients: TriagePatient[],
  query: string
): TriagePatient[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return patients
  return patients.filter((patient) => {
    const haystack = [
      patient.patientCode,
      patient.maskedName,
      patient.diagnosis,
      patient.deviceSn,
      patient.hospitalName,
      patient.mdtGroup,
      patient.workstationId,
      patient.currentGrade,
    ]
      .join(" ")
      .toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

export function filterTriagePatients(
  patients: TriagePatient[],
  tab: TriageQueueTab,
  query: string
): TriagePatient[] {
  const bucketed =
    tab === "all"
      ? patients
      : patients.filter((patient) => classifyTriageBucket(patient) === tab)
  return searchClinicalPatients(bucketed, query)
}

export function buildClinicalLocations(
  patients: TriagePatient[]
): ClinicalLocationOption[] {
  const options: ClinicalLocationOption[] = [
    {
      id: "all",
      label: "全部诊区",
      subtitle: "当前账号权限内全部随访患者",
      count: patients.length,
    },
  ]
  const hospitalCounts = new Map<string, number>()
  const wsMeta = new Map<
    string,
    { count: number; hospitalName: string; mdtGroup: string }
  >()
  for (const patient of patients) {
    if (patient.hospitalName) {
      hospitalCounts.set(
        patient.hospitalName,
        (hospitalCounts.get(patient.hospitalName) ?? 0) + 1
      )
    }
    if (patient.workstationId) {
      const existing = wsMeta.get(patient.workstationId)
      if (existing) {
        existing.count += 1
      } else {
        wsMeta.set(patient.workstationId, {
          count: 1,
          hospitalName: patient.hospitalName,
          mdtGroup: patient.mdtGroup,
        })
      }
    }
  }
  if (hospitalCounts.size > 1) {
    for (const [name, count] of hospitalCounts.entries()) {
      options.push({
        id: `hospital:${name}`,
        label: name,
        subtitle: "协作院区 / 机构",
        count,
      })
    }
  }
  for (const [wsId, meta] of [...wsMeta.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    const subtitle = meta.hospitalName
      ? meta.mdtGroup
        ? `${meta.hospitalName} · ${meta.mdtGroup}`
        : meta.hospitalName
      : meta.mdtGroup || "科室评估工作站"
    options.push({
      id: `ws:${wsId}`,
      label: hospitalCounts.size > 1 ? `诊位 · ${wsId}` : `评估诊位 · ${wsId}`,
      subtitle,
      count: meta.count,
    })
  }
  return options
}

export function filterPatientsByLocation(
  patients: TriagePatient[],
  locationId: string
): TriagePatient[] {
  if (!locationId || locationId === "all") return patients
  if (locationId.startsWith("hospital:")) {
    const target = locationId.slice("hospital:".length)
    return patients.filter((patient) => patient.hospitalName === target)
  }
  if (locationId.startsWith("ws:")) {
    const target = locationId.slice("ws:".length)
    return patients.filter((patient) => patient.workstationId === target)
  }
  return patients
}

export function filterTicketsByLocation(
  tickets: MdtTicketItem[],
  scopedPatients: TriagePatient[],
  locationId: string
): MdtTicketItem[] {
  if (!locationId || locationId === "all") return tickets
  const allowedIds = new Set(scopedPatients.map((patient) => patient.patientId))
  return tickets.filter((ticket) => allowedIds.has(ticket.patientId))
}

export function readStoredLocation(): string {
  if (typeof sessionStorage === "undefined") return "all"
  try {
    return sessionStorage.getItem(LOCATION_STORAGE_KEY) || "all"
  } catch {
    return "all"
  }
}

export function storeLocation(locationId: string): void {
  if (typeof sessionStorage === "undefined") return
  try {
    sessionStorage.setItem(LOCATION_STORAGE_KEY, locationId || "all")
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

export function readRecentPatientIds(max = 5): number[] {
  if (typeof sessionStorage === "undefined") return []
  try {
    const raw = sessionStorage.getItem(RECENT_PATIENTS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((id): id is number => Number.isInteger(id) && id > 0)
      .slice(0, max)
  } catch {
    return []
  }
}

export function recordRecentPatient(patientId: number, max = 5): number[] {
  if (!Number.isInteger(patientId) || patientId <= 0) {
    return readRecentPatientIds(max)
  }
  const next = [
    patientId,
    ...readRecentPatientIds(max).filter((id) => id !== patientId),
  ].slice(0, max)
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.setItem(RECENT_PATIENTS_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  }
  return next
}

export function paginateItems<T>(
  items: T[],
  requestedPage: number,
  pageSize: number
): PaginationSlice<T> {
  const safeSize = Math.max(1, Math.floor(pageSize))
  const total = items.length
  const totalPages = Math.max(1, Math.ceil(total / safeSize))
  const safeReq = Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 1
  const page = Math.min(Math.max(1, safeReq), totalPages)
  const offset = (page - 1) * safeSize
  const pageItems = items.slice(offset, offset + safeSize)
  return {
    pageItems,
    page,
    totalPages,
    start: total === 0 ? 0 : offset + 1,
    end: total === 0 ? 0 : offset + pageItems.length,
    total,
  }
}

export function waveformSamples(
  clip: WaveformClipItem,
  channelKey: string
): Array<{ time: number; value: number }> {
  const values = clip.channels[channelKey]
  if (!Array.isArray(values)) return []
  const times = clip.channels.times
  const rate = clip.sampleRateHz
  const windowSec = clip.windowSec > 0 ? clip.windowSec : 5
  const result: Array<{ time: number; value: number }> = []
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]
    const time = Array.isArray(times)
      ? times[index]
      : rate > 0
        ? index / rate
        : Number.NaN
    if (
      Number.isFinite(value) &&
      Number.isFinite(time) &&
      time >= 0 &&
      time <= windowSec
    ) {
      result.push({ time, value })
    }
  }
  return result
}

function normalizeAlertLevel(value: unknown): AlertLevel {
  const raw = text(value).toLowerCase()
  if (raw === "red") return "red"
  if (raw === "yellow") return "yellow"
  return "normal"
}

function normalizeTriagePatient(item: Record<string, unknown>): TriagePatient | null {
  const patientId = numberOrNull(item.patient_id ?? item.patientId)
  if (patientId === null) return null
  return {
    patientId: Math.round(patientId),
    patientCode: text(item.patient_code ?? item.patientCode, `#${patientId}`),
    maskedName: text(item.masked_name ?? item.maskedName, "未登记"),
    surnameBadge: text(item.surname_badge ?? item.surnameBadge, "患"),
    gender: text(item.gender, "—"),
    age: numberOrNull(item.age),
    diagnosis: text(item.diagnosis, "待补充诊断"),
    hospitalName: text(item.hospital_name ?? item.hospitalName),
    mdtGroup: text(item.mdt_group ?? item.mdtGroup),
    currentGrade: text(item.current_grade ?? item.currentGrade, "—"),
    currentFois: numberOrNull(item.current_fois ?? item.currentFois),
    deviceSn: text(item.device_sn ?? item.deviceSn),
    workstationId: text(item.workstation_id ?? item.workstationId),
    deviceOnline: text(item.device_online ?? item.deviceOnline, "offline"),
    pendingTickets: Math.round(number(item.pending_tickets ?? item.pendingTickets)),
    latestSessionId: numberOrNull(item.latest_session_id ?? item.latestSessionId),
    latestSmoothPct: numberOrNull(item.latest_smooth_pct ?? item.latestSmoothPct),
    latestSyncStatus: text(item.latest_sync_status ?? item.latestSyncStatus),
    latestAbnormalShutdown: boolean(
      item.latest_abnormal_shutdown ?? item.latestAbnormalShutdown
    ),
    latestIsSimulated: boolean(item.latest_is_simulated ?? item.latestIsSimulated),
    latestDataOrigin: text(item.latest_data_origin ?? item.latestDataOrigin),
    latestWatermarkLabel: text(
      item.latest_watermark_label ?? item.latestWatermarkLabel
    ),
    maxImpedanceKohm: numberOrNull(
      item.max_impedance_kohm ?? item.maxImpedanceKohm
    ),
    electrodeDetached: boolean(item.electrode_detached ?? item.electrodeDetached),
    pendingSyncCount: Math.round(
      number(item.pending_sync_count ?? item.pendingSyncCount)
    ),
    latestIsOfflineCapture: boolean(
      item.latest_is_offline_capture ?? item.latestIsOfflineCapture
    ),
    latestTotalSwallows: numberOrNull(
      item.latest_total_swallows ?? item.latestTotalSwallows
    ),
    latestSuspectedCount: numberOrNull(
      item.latest_suspected_count ?? item.latestSuspectedCount
    ),
    alertLevel: normalizeAlertLevel(item.alert_level ?? item.alertLevel),
    latestAlgorithmPlugin: text(
      item.latest_algorithm_plugin ?? item.latestAlgorithmPlugin
    ),
  }
}

export async function fetchTriage(token: string): Promise<TriagePayload> {
  const payload = await requestJson("/api/v1/hospital/triage?daily_monitoring=true", {
    token,
    cache: "no-store",
  })
  if (!isRecord(payload)) throw new Error("分诊队列返回格式不正确。")
  const clinicianRaw = isRecord(payload.clinician) ? payload.clinician : {}
  const kpiRaw = isRecord(payload.kpi) ? payload.kpi : {}
  const patientsRaw = Array.isArray(payload.patients) ? payload.patients : []
  return {
    clinician: {
      displayName: text(clinicianRaw.display_name, "医护成员"),
      role: text(clinicianRaw.role),
      hospitalName: text(clinicianRaw.hospital_name),
      mdtGroup: text(clinicianRaw.mdt_group),
    },
    piiDesensitizationEnabled: boolean(payload.pii_desensitization_enabled),
    kpi: {
      highRiskPending: Math.round(number(kpiRaw.high_risk_pending)),
      onlineDevices: Math.round(number(kpiRaw.online_4g_devices)),
      pendingReviewTotal: Math.round(number(kpiRaw.pending_review_total)),
    },
    patients: patientsRaw
      .filter(isRecord)
      .map(normalizeTriagePatient)
      .filter((item): item is TriagePatient => Boolean(item)),
    monitoringDate: text(payload.monitoring_date),
  }
}

export async function fetchPatientAssessment(
  token: string,
  patientId: number
): Promise<PatientAssessment | null> {
  const payload = await requestJson(`/api/v1/hospital/patients/${patientId}/assessment`, {
    token,
    cache: "no-store",
    allowNotFound: true,
  })
  if (payload === null) return null
  if (!isRecord(payload)) throw new Error("患者评估数据格式不正确。")
  const qualityRaw = isRecord(payload.quality_gate) ? payload.quality_gate : {}
  const pdfRaw = isRecord(payload.pdf_archive) ? payload.pdf_archive : null
  const finalRaw = isRecord(payload.final_report) ? payload.final_report : null
  const rxPreviewRaw = isRecord(payload.recommended_prescription_preview)
    ? payload.recommended_prescription_preview
    : null
  const biomarkersRaw = Array.isArray(payload.biomarkers) ? payload.biomarkers : []
  return {
    sessionId: Math.round(number(payload.session_id)),
    sessionCode: text(payload.session_code, "—"),
    patientCode: text(payload.patient_code, `#${patientId}`),
    maskedName: text(payload.masked_name, "未登记"),
    diagnosis: text(payload.diagnosis, "—"),
    swallowGrade: text(payload.swallow_grade, "—"),
    safetyScore: numberOrNull(payload.safety_score),
    silentAspirationFlag: boolean(payload.silent_aspiration_flag),
    syncStatus: text(payload.sync_status, "synced"),
    isOfflineCapture: boolean(payload.is_offline_capture),
    abnormalShutdown: boolean(payload.abnormal_shutdown),
    recomputeVersion: Math.round(number(payload.recompute_version, 1)),
    algorithmPlugin: text(payload.algorithm_plugin, "—"),
    isSimulated: boolean(payload.is_simulated),
    dataOrigin: text(payload.data_origin),
    watermarkLabel: text(payload.watermark_label),
    serverReceivedAt: formatBeijingDateTime(text(payload.server_received_at, "—")),
    aiReviewBadge: text(payload.ai_review_badge, "待复核"),
    conclusionHeadline: text(payload.conclusion_headline),
    biomarkers: biomarkersRaw.filter(isRecord).map((item) => ({
      key: text(item.key),
      label: text(item.label, "指标"),
      value: numberOrNull(item.value),
      unit: text(item.unit),
      normalRule: text(item.normal_rule),
      abnormal: typeof item.abnormal === "boolean" ? item.abnormal : null,
    })),
    totalSwallows: Math.round(number(payload.total_swallows)),
    validCount: Math.round(number(payload.valid_count)),
    rawSuspectedCount: Math.round(number(payload.raw_suspected_count)),
    suspectedCount: Math.round(number(payload.suspected_count)),
    smoothRatePct: numberOrNull(payload.smooth_rate_pct),
    qualityGate: {
      maxImpedanceKohm: numberOrNull(qualityRaw.max_impedance_kohm),
      electrodeDetached: boolean(qualityRaw.electrode_detached),
      abnormalShutdown: boolean(qualityRaw.abnormal_shutdown),
      isOfflineCapture: boolean(qualityRaw.is_offline_capture),
      unsynced: boolean(qualityRaw.unsynced),
      missingMarker: boolean(qualityRaw.missing_marker),
    },
    pdfArchive: pdfRaw
      ? {
          filename: text(pdfRaw.filename),
          status: text(pdfRaw.status),
          description: text(pdfRaw.description),
        }
      : null,
    finalReport: finalRaw
      ? {
          auditId: Math.round(number(finalRaw.audit_id)),
          sessionId: Math.round(number(finalRaw.session_id)),
          recomputeVersion: Math.round(number(finalRaw.recompute_version, 1)),
          signedAt: formatBeijingDateTime(text(finalRaw.signed_at, "—")),
          signedBy: text(finalRaw.signed_by),
          signedByRole: text(finalRaw.signed_by_role),
          opinion: text(finalRaw.opinion),
          archiveStatus: text(finalRaw.archive_status),
          filename: text(finalRaw.filename),
        }
      : null,
    waveformClipCount: Math.round(number(payload.waveform_clip_count)),
    hasActivePrescription: boolean(payload.has_active_prescription),
    recommendedPrescriptionPreview: rxPreviewRaw
      ? {
          iddsiLiquid: text(rxPreviewRaw.iddsi_liquid),
          bolusLimitMl: Math.round(number(rxPreviewRaw.bolus_limit_ml, 5)),
          ctarSummary: text(rxPreviewRaw.ctar_summary),
        }
      : null,
    nonDiagnosticDisclaimer: text(payload.non_diagnostic_disclaimer),
  }
}

function normalizeScaleList(raw: unknown): ClinicalScaleItem[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(isRecord).map((item) => ({
    id: Math.round(number(item.id)),
    score: numberOrNull(item.score),
    label: text(item.label, "—"),
    pdtKpa: numberOrNull(item.pdt_kpa),
    recordedBy: text(item.recorded_by),
    recordedByName: text(item.recorded_by_name),
    onBehalf: boolean(item.on_behalf),
    relationLabel: text(item.relation_label),
    date: text(item.date, "—"),
  }))
}

export async function fetchPatientProfile(
  token: string,
  patientId: number
): Promise<PatientProfile> {
  const payload = await requestJson(`/api/v1/hospital/patients/${patientId}/profile`, {
    token,
    cache: "no-store",
  })
  if (!isRecord(payload) || !isRecord(payload.patient)) {
    throw new Error("患者临床档案格式不正确。")
  }
  const p = payload.patient
  const scalesRaw = isRecord(payload.five_scales) ? payload.five_scales : {}
  const adherenceRaw = isRecord(payload.home_adherence) ? payload.home_adherence : {}
  const rxListRaw = Array.isArray(payload.prescription_history)
    ? payload.prescription_history
    : []
  const sessionListRaw = Array.isArray(payload.session_history)
    ? payload.session_history
    : []
  return {
    patient: {
      patientId: Math.round(number(p.patient_id, patientId)),
      patientCode: text(p.patient_code, `#${patientId}`),
      maskedName: text(p.masked_name, "未登记"),
      gender: text(p.gender, "—"),
      age: numberOrNull(p.age),
      diagnosis: text(p.diagnosis, "—"),
      deviceSn: text(p.device_sn),
      currentGrade: text(p.current_grade, "—"),
      currentFois: numberOrNull(p.current_fois),
    },
    fiveScales: {
      WST: normalizeScaleList(scalesRaw.WST),
      V_VST: normalizeScaleList(scalesRaw.V_VST),
      FOIS: normalizeScaleList(scalesRaw.FOIS),
      EAT_10: normalizeScaleList(scalesRaw.EAT_10),
      COMFORT_7PT: normalizeScaleList(scalesRaw.COMFORT_7PT),
    },
    homeAdherence: {
      daysTracked: Math.round(number(adherenceRaw.days_tracked)),
      ctarAdherencePct: number(adherenceRaw.ctar_adherence_pct),
      oralHygieneRatePct: number(adherenceRaw.oral_hygiene_rate_pct),
    },
    prescriptionHistory: rxListRaw.filter(isRecord).map((rx) => ({
      versionId: Math.round(number(rx.version_id, 1)),
      iddsiLiquid: text(rx.iddsi_liquid, "—"),
      iddsiFood: text(rx.iddsi_food, "—"),
      bolusLimitMl: Math.round(number(rx.bolus_limit_ml, 5)),
      ctar: text(rx.ctar, "—"),
      signedBy: text(rx.signed_by, "待医师签名"),
      isActive: boolean(rx.is_active),
      createdAt: formatBeijingDateTime(text(rx.created_at, "—")),
    })),
    sessionHistory: sessionListRaw.filter(isRecord).map((row) => ({
      sessionId: Math.round(number(row.session_id)),
      sessionCode: text(row.session_code, "—"),
      mealLabel: text(row.meal_label, "常规评估"),
      startedAt: formatBeijingDateTime(text(row.started_at, "—")),
      swallowGrade: text(row.swallow_grade, "—"),
      safetyScore: numberOrNull(row.safety_score),
      smoothRatePct: numberOrNull(row.smooth_rate_pct),
      totalSwallows: Math.round(number(row.total_swallows)),
      suspectedCount: Math.round(number(row.suspected_count)),
      latencyMs: numberOrNull(row.latency_ms),
      wetVoiceHfr: numberOrNull(row.wet_voice_hfr),
      isSimulated: boolean(row.is_simulated),
      dataOrigin: text(row.data_origin),
      watermarkLabel: text(row.watermark_label),
    })),
  }
}

function normalizeNumericChannels(raw: unknown): Record<string, number[]> {
  if (!isRecord(raw)) return {}
  const out: Record<string, number[]> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) continue
    out[key] = value.map((entry) => (typeof entry === "number" ? entry : Number(entry)))
  }
  return out
}

export async function fetchSessionWaveforms(
  token: string,
  sessionId: number,
  professional = false
): Promise<WaveformPayload> {
  const payload = await requestJson(
    `/api/v1/hospital/sessions/${sessionId}/waveforms?professional=${professional ? "true" : "false"}`,
    { token, cache: "no-store" }
  )
  if (!isRecord(payload)) throw new Error("波形数据格式不正确。")
  const specsRaw = Array.isArray(payload.channel_specs) ? payload.channel_specs : []
  const clipsRaw = Array.isArray(payload.clips) ? payload.clips : []
  return {
    sessionId: Math.round(number(payload.session_id, sessionId)),
    sessionCode: text(payload.session_code, "—"),
    maskedName: text(payload.masked_name, "—"),
    patientCode: text(payload.patient_code),
    paperSpeedLabel: text(payload.paper_speed_label, "25mm/s"),
    syncStatus: text(payload.sync_status, "synced"),
    isOfflineCapture: boolean(payload.is_offline_capture),
    abnormalShutdown: boolean(payload.abnormal_shutdown),
    recomputeVersion: Math.round(number(payload.recompute_version, 1)),
    algorithmPlugin: text(payload.algorithm_plugin, "—"),
    isSimulated: boolean(payload.is_simulated),
    dataOrigin: text(payload.data_origin),
    watermarkLabel: text(payload.watermark_label),
    channelSpecs: specsRaw.filter(isRecord).map((spec) => ({
      key: text(spec.key),
      label: text(spec.label),
      calibration: text(spec.calibration),
      color: text(spec.color, "#2e535e"),
    })),
    clips: clipsRaw.filter(isRecord).map((clip) => {
      const em = isRecord(clip.event_metrics) ? clip.event_metrics : {}
      return {
        clipId: Math.round(number(clip.clip_id)),
        clipCode: text(clip.clip_code),
        clipIndex: Math.round(number(clip.clip_index)),
        triggerTimeLabel: text(clip.trigger_time_label, "—"),
        cursorSec: number(clip.cursor_sec, 2.5),
        windowSec: number(clip.window_sec, 5),
        sampleRateHz: number(clip.sample_rate_hz, 50),
        peakPressureKpa: numberOrNull(clip.peak_pressure_kpa),
        aiCategory: text(clip.ai_category, "normal"),
        aiSummary: text(clip.ai_summary),
        reviewStatus: text(clip.review_status, "pending"),
        reviewedBySlp: text(clip.reviewed_by_slp),
        reviewedByDoctor: text(clip.reviewed_by_doctor),
        isSimulated: boolean(clip.is_simulated),
        dataOrigin: text(clip.data_origin),
        watermarkLabel: text(clip.watermark_label),
        eventMetrics: {
          emdMs: numberOrNull(em.emd_ms),
          wetVoiceHfr: numberOrNull(em.wet_voice_hfr),
          onsetSec: numberOrNull(em.onset_sec),
          pvdfPeakSec: numberOrNull(em.pvdf_peak_sec),
          wetVoiceSec: numberOrNull(em.wet_voice_sec),
        },
        channels: normalizeNumericChannels(clip.channels),
      }
    }),
    nonDiagnosticDisclaimer: text(payload.non_diagnostic_disclaimer),
  }
}

export async function submitWaveformReview(
  token: string,
  clipId: number,
  body: WaveformReviewPayload
): Promise<WaveformReviewResult> {
  const payload = await requestJson(`/api/v1/hospital/waveforms/${clipId}/review`, {
    method: "POST",
    token,
    body: JSON.stringify(body),
  })
  if (!isRecord(payload)) throw new Error("复核提交返回格式不正确。")
  return {
    clipId: Math.round(number(payload.clip_id, clipId)),
    reviewStatus: text(payload.review_status),
    reviewedBy: text(payload.reviewed_by),
    updatedTicketStatus: text(payload.updated_ticket_status),
  }
}

export async function submitWstScale(
  token: string,
  body: WstSubmitPayload
): Promise<WstSubmitResult> {
  const payload = await requestJson("/api/v1/hospital/scales/wst", {
    method: "POST",
    token,
    body: JSON.stringify(body),
  })
  if (!isRecord(payload)) throw new Error("洼田饮水试验提交返回格式不正确。")
  return {
    saved: boolean(payload.saved),
    scaleId: Math.round(number(payload.scale_id)),
    wstGrade: Math.round(number(payload.wst_grade)),
    gradeLabel: text(payload.grade_label),
    isAbnormal: boolean(payload.is_abnormal),
  }
}

export async function submitVvstFois(
  token: string,
  body: VvstFoisSubmitPayload
): Promise<VvstFoisSubmitResult> {
  const payload = await requestJson("/api/v1/hospital/scales/vvst-fois", {
    method: "POST",
    token,
    body: JSON.stringify(body),
  })
  if (!isRecord(payload)) throw new Error("V-VST 与 FOIS 提交返回格式不正确。")
  const draftRaw = isRecord(payload.prescription_draft)
    ? payload.prescription_draft
    : null
  return {
    saved: boolean(payload.saved),
    foisLevel: Math.round(number(payload.fois_level)),
    prescriptionDraft: draftRaw
      ? {
          patientId: Math.round(number(draftRaw.patient_id, body.patient_id)),
          iddsiLiquidLevel: Math.round(number(draftRaw.iddsi_liquid_level)),
          bolusLimitMl: Math.round(number(draftRaw.bolus_limit_ml, 5)),
          recommendedLabel: text(draftRaw.recommended_label),
        }
      : null,
  }
}

export async function issuePrescription(
  token: string,
  body: PrescriptionIssuePayload
): Promise<PrescriptionIssueResult> {
  const payload = await requestJson("/api/v1/hospital/prescriptions", {
    method: "POST",
    token,
    body: JSON.stringify(body),
  })
  if (!isRecord(payload)) throw new Error("处方签发返回格式不正确。")
  const previewRaw = isRecord(payload.multi_terminal_preview)
    ? payload.multi_terminal_preview
    : {}
  return {
    issued: boolean(payload.issued),
    prescriptionId: Math.round(number(payload.prescription_id)),
    versionId: Math.round(number(payload.version_id, 1)),
    signedBy: text(payload.signed_by),
    elderlyHeadline: text(previewRaw.elderly_04_headline),
    familyScoops: text(previewRaw.family_27_200ml_scoops),
  }
}

export async function fetchMdtTickets(
  token: string,
  stage?: Exclude<MdtStageFilter, "ALL">
): Promise<MdtTicketsPayload> {
  const url = stage
    ? `/api/v1/hospital/mdt-tickets?stage=${encodeURIComponent(stage)}`
    : "/api/v1/hospital/mdt-tickets"
  const payload = await requestJson(url, { token, cache: "no-store" })
  if (!isRecord(payload)) throw new Error("MDT 工单列表格式不正确。")
  const rows = Array.isArray(payload.tickets) ? payload.tickets : []
  return {
    total: Math.round(number(payload.total)),
    pendingTotal: Math.round(number(payload.pending_total)),
    pendingHighRisk: Math.round(number(payload.pending_high_risk)),
    tickets: rows.filter(isRecord).map((row) => ({
      alertId: Math.round(number(row.alert_id)),
      alertCode: text(row.alert_code),
      patientId: Math.round(number(row.patient_id)),
      patientCode: text(row.patient_code),
      maskedName: text(row.masked_name, "—"),
      deviceSn: text(row.device_sn),
      alertType: text(row.alert_type),
      severity: text(row.severity),
      reviewAlertLevel: text(row.review_alert_level),
      titleDoctor: text(row.title_doctor, "临床工单"),
      detailText: text(row.detail_text),
      status: text(row.status),
      workflowStage: text(row.workflow_stage),
      sessionId: numberOrNull(row.session_id),
      clipId: numberOrNull(row.clip_id),
      claimedByName: text(row.claimed_by_name),
      resolutionNote: text(row.resolution_note),
      watermarkLabel: text(row.watermark_label),
      createdAt: formatBeijingDateTime(text(row.created_at, "—")),
    })),
  }
}

export async function replyMdtTicket(
  token: string,
  alertId: number,
  body: TicketReplyPayload
): Promise<TicketReplyResult> {
  const payload = await requestJson(`/api/v1/hospital/mdt-tickets/${alertId}/reply`, {
    method: "POST",
    token,
    body: JSON.stringify(body),
  })
  if (!isRecord(payload)) throw new Error("工单回复返回格式不正确。")
  return {
    replied: boolean(payload.replied),
    ticketStatus: text(payload.ticket_status),
    workflowStage: text(payload.workflow_stage),
  }
}
