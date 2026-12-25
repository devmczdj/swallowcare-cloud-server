import { normalizeFollowup, validDay, type FollowupPlan } from "./followups.ts"
import {
  readHomeAdherence,
  readHomeCheckin,
  type HomeCheckin,
} from "./home-checkin.ts"
import { formatBeijingDateTime } from "./dashboard-data.ts"
import {
  AuthExpiredError,
  apiErrorMessage,
  boolean,
  fetchWithTimeout,
  isRecord,
  number,
  numberOrNull,
  requestJson,
  text,
} from "./live-data.ts"
import { demoLabel, restoreDemoLocation, translate } from "../i18n.ts"

export type AlertLevel = "red" | "yellow" | "normal"
export type TriageQueueTab = "high_risk" | "attention" | "stable" | "all"
export type MdtStageFilter =
  "ALL" | "WAIT_SLP" | "WAIT_DOCTOR" | "WAIT_NURSE" | "CLOSED"

export type TriagePatient = {
  followup: FollowupPlan | null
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
  hasFollowups: boolean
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
  todayCheckin: HomeCheckin | null
  homeAdherence: ReturnType<typeof readHomeAdherence>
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

export type TicketPagination = {
  page: number
  pageSize: number
  matchingTotal: number
  snapshotId: number
  byPatient: Array<{
    patientId: number
    pendingTotal: number
    pendingHighRisk: number
  }>
}

export type MdtTicketsPayload = {
  pagination: TicketPagination | null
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
  patient_id: number
  client_message_id: string
  reply_text: string
  close_ticket: boolean
}

export type TicketReplyResult = {
  replied: boolean
  ticketStatus: string
  workflowStage: string
}

type TicketState = Pick<MdtTicketItem, "status" | "workflowStage">

export type TicketMessage = {
  id: number
  isReply: boolean
  role: string
  content: string
  createdAt: string
}

export type TicketConversation = TicketState & {
  messages: TicketMessage[]
  before: number | null
}

export function canReplyToTicket(ticket: TicketState) {
  return (
    ticket.workflowStage !== "CLOSED" &&
    ["PENDING", "CLAIMED"].includes(ticket.status)
  )
}

export function ticketStage(
  ticket: TicketState
): ReturnType<typeof formatMdtStage> {
  if (ticket.workflowStage === "CLOSED" || canReplyToTicket(ticket))
    return formatMdtStage(ticket.workflowStage)
  return {
    label:
      ticket.status === "RESOLVED"
        ? translate("已处理")
        : translate("仅供查阅"),
    tone: "outline",
  }
}

export type TriageSortKey =
  "default" | "grade" | "smoothRate" | "suspected" | "tickets"
export type SortDirection = "asc" | "desc"
export type TriageQuickFilter = "electrode" | "shutdown" | "offline" | "tickets"

export type TriageViewState = {
  queueTab: TriageQueueTab
  query: string
  quickFilters: TriageQuickFilter[]
  sortKey: TriageSortKey
  sortDir: SortDirection
  pageSize: number
  page: number
}

export type ReviewAuditItem = {
  id: number
  reviewerName: string
  createdAt: string
  clipCode: string
  fromStatus: string
  toStatus: string
  reviewerNote: string
  recomputedPttS: number | null
}

export type SessionFinalSignoffPayload = {
  opinion: string
  resolutions: Array<{ clip_id: number; decision: "accept" | "reject" }>
}

export type SessionFinalSignoffResult = {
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

export type ResearchExportResult = {
  content: string
  contentType: string
  filename: string
  recordCount: number
}

export const RULE_AI_CATEGORIES = new Set([
  "delay",
  "wet_voice",
  "wet_cough",
  "artifact",
])

export function isClinicianRole(role: string): boolean {
  return (
    role === "doctor" || role === "slp" || role === "nurse" || role === "admin"
  )
}

export function isProfessionalReviewer(role: string): boolean {
  return role === "doctor" || role === "slp"
}

export function canReviewWaveform(role: string): boolean {
  return role === "doctor" || role === "slp" || role === "admin"
}

export function formatClinicalRole(role: string): string {
  const map: Record<string, string> = {
    admin: translate("平台管理员"),
    doctor: translate("康复医师"),
    slp: translate("言语治疗师"),
    nurse: translate("延续护师"),
    researcher: translate("科研人员"),
    patient: translate("患者"),
    family: translate("家属"),
  }
  return map[role] ?? role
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
const LOCATION_REMEMBER_KEY = "swallowcare.cossUi.locationRemember"
const LOCATION_OWNER_KEY = "swallowcare.cossUi.locationOwner"
const RECENT_PATIENTS_KEY = "swallowcare.cossUi.recentPatients"
const TRIAGE_VIEW_KEY = "swallowcare.cossUi.triageView"
const TRIAGE_QUEUE_TABS: TriageQueueTab[] = [
  "all",
  "high_risk",
  "attention",
  "stable",
]
const TRIAGE_SORT_KEYS: TriageSortKey[] = [
  "default",
  "grade",
  "smoothRate",
  "suspected",
  "tickets",
]
const TRIAGE_QUICK_FILTERS: TriageQuickFilter[] = [
  "electrode",
  "shutdown",
  "offline",
  "tickets",
]

const GRADE_RANK: Record<string, number> = {
  IV: 4,
  III: 3,
  II: 2,
  I: 1,
}

export function applyTriageQuickFilters(
  patients: TriagePatient[],
  filters: ReadonlySet<TriageQuickFilter>
): TriagePatient[] {
  if (!filters.size) return patients
  return patients.filter((patient) => {
    for (const key of filters) {
      if (key === "electrode" && !patient.electrodeDetached) return false
      if (key === "shutdown" && !patient.latestAbnormalShutdown) return false
      if (
        key === "offline" &&
        patient.deviceOnline === "online" &&
        patient.pendingSyncCount <= 0 &&
        !patient.latestIsOfflineCapture &&
        patient.latestSyncStatus !== "unsynced"
      ) {
        return false
      }
      if (key === "tickets" && patient.pendingTickets <= 0) return false
    }
    return true
  })
}

function compareNullableNumbers(
  left: number | null,
  right: number | null,
  dir: SortDirection
): number {
  if (left === null && right === null) return 0
  if (left === null) return 1
  if (right === null) return -1
  return dir === "asc" ? left - right : right - left
}

export function sortTriagePatients(
  patients: TriagePatient[],
  sortKey: TriageSortKey,
  dir: SortDirection
): TriagePatient[] {
  if (sortKey === "default") return [...patients]
  return [...patients].sort((a, b) => {
    if (sortKey === "grade") {
      const rankA = GRADE_RANK[a.currentGrade] ?? 0
      const rankB = GRADE_RANK[b.currentGrade] ?? 0
      return dir === "asc" ? rankA - rankB : rankB - rankA
    }
    if (sortKey === "smoothRate") {
      return compareNullableNumbers(a.latestSmoothPct, b.latestSmoothPct, dir)
    }
    if (sortKey === "suspected") {
      return compareNullableNumbers(
        a.latestSuspectedCount,
        b.latestSuspectedCount,
        dir
      )
    }
    if (sortKey === "tickets") {
      return dir === "asc"
        ? a.pendingTickets - b.pendingTickets
        : b.pendingTickets - a.pendingTickets
    }
    return 0
  })
}

function searchKey(text: string): string {
  return text.normalize("NFKC").toLowerCase().trim()
}

export function searchClinicalPatients(
  patients: TriagePatient[],
  query: string
): TriagePatient[] {
  const tokens = searchKey(query)
    .replace(/(^|\s)(i{1,3}|iv)\s+级(?=\s|$)/g, "$1$2级")
    .split(/\s+/)
    .filter(Boolean)
  if (!tokens.length) return patients
  const grades: string[] = []
  const codes: string[] = []
  const terms: string[] = []
  for (const token of tokens) {
    const grade = /^(i{1,3}|iv)级?$/.exec(token)
    if (grade) grades.push(grade[1])
    else if (token.startsWith("#")) codes.push(token)
    else terms.push(token)
  }
  return patients.filter((patient) => {
    if (grades.some((g) => g !== patient.currentGrade.toLowerCase()))
      return false
    if (codes.some((c) => !searchKey(patient.patientCode).includes(c)))
      return false
    if (!terms.length) return true
    // Only match fields visible to the current user, including the translated diagnosis.
    const haystack = searchKey(
      [
        patient.patientCode,
        patient.maskedName,
        patient.diagnosis,
        translate(patient.diagnosis),
        patient.deviceSn,
        demoLabel(patient.hospitalName),
        demoLabel(patient.mdtGroup),
        patient.workstationId,
      ].join(" ")
    )
    return terms.every((term) => haystack.includes(term))
  })
}

export type PatientSearchFilter = {
  grade: string
  pendingOnly: boolean
}

export function patientSearchResults(
  pool: TriagePatient[],
  query: string,
  recentIds: number[],
  filters: PatientSearchFilter
) {
  const matches = searchClinicalPatients(pool, query).filter(
    (patient) =>
      (!filters.grade || patient.currentGrade === filters.grade) &&
      (!filters.pendingOnly || patient.pendingTickets > 0)
  )
  const key = searchKey(query).replace(/^#/, "")
  if (key) {
    // An exact patient ID precedes a partial ID or a coincidental device match.
    const exact = matches.findIndex(
      (p) => searchKey(p.patientCode).replace(/^#/, "") === key
    )
    if (exact > 0) matches.unshift(...matches.splice(exact, 1))
    return matches
  }
  const recentSet = new Set(recentIds)
  const recent = [...recentSet]
    .map((id) => matches.find((p) => p.patientId === id))
    .filter((p): p is TriagePatient => Boolean(p))
  return [...recent, ...matches.filter((p) => !recentSet.has(p.patientId))]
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
      label: translate("全部诊区"),
      subtitle: translate("当前账号权限内全部随访患者"),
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
          hospitalName: demoLabel(patient.hospitalName),
          mdtGroup: demoLabel(patient.mdtGroup),
        })
      }
    }
  }
  if (hospitalCounts.size > 1) {
    for (const [name, count] of hospitalCounts.entries()) {
      options.push({
        id: `hospital:${name}`,
        label: demoLabel(name),
        subtitle: translate("协作院区 / 机构"),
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
      : meta.mdtGroup || translate("科室评估工作站")
    options.push({
      id: `ws:${wsId}`,
      label:
        hospitalCounts.size > 1
          ? translate("诊位 · {{wsId}}", { wsId: wsId })
          : translate("评估诊位 · {{wsId}}", { wsId: wsId }),
      subtitle,
      count: meta.count,
    })
  }
  if (wsMeta.size === 0 && hospitalCounts.size <= 1) {
    const mdtCounts = new Map<string, { count: number; hospitalName: string }>()
    for (const patient of patients) {
      if (!patient.mdtGroup) continue
      const existing = mdtCounts.get(patient.mdtGroup)
      if (existing) {
        existing.count += 1
      } else {
        mdtCounts.set(patient.mdtGroup, {
          count: 1,
          hospitalName: demoLabel(patient.hospitalName),
        })
      }
    }
    for (const [group, meta] of mdtCounts.entries()) {
      options.push({
        id: `mdt:${group}`,
        label: demoLabel(group),
        subtitle: meta.hospitalName || translate("MDT 诊疗组"),
        count: meta.count,
      })
    }
  }
  return options
}

export function filterLocationsByQuery(
  options: ClinicalLocationOption[],
  query: string
): ClinicalLocationOption[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return options
  return options.filter((option) => {
    const haystack =
      `${option.label} ${option.subtitle} ${option.id}`.toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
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
  if (locationId.startsWith("mdt:")) {
    const target = locationId.slice("mdt:".length)
    return patients.filter((patient) => patient.mdtGroup === target)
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

export function formatMdtStage(stage: string): {
  label: string
  tone: "error" | "warning" | "info" | "success" | "outline"
} {
  if (stage === "WAIT_DOCTOR")
    return { label: translate("待医师处置"), tone: "error" }
  if (stage === "WAIT_SLP")
    return { label: translate("待 SLP 复核"), tone: "warning" }
  if (stage === "WAIT_NURSE")
    return { label: translate("待护师回访"), tone: "info" }
  if (stage === "CLOSED") return { label: translate("已闭环"), tone: "success" }
  return { label: stage || translate("未知阶段"), tone: "outline" }
}

export function isLocationRemembered(username?: string): boolean {
  if (typeof localStorage === "undefined") return false
  try {
    if (username && localStorage.getItem(LOCATION_OWNER_KEY) !== username) {
      return false
    }
    return localStorage.getItem(LOCATION_REMEMBER_KEY) === "1"
  } catch {
    return false
  }
}

export function readStoredLocation(username?: string): string {
  if (typeof sessionStorage !== "undefined") {
    try {
      const sessionLoc = sessionStorage.getItem(LOCATION_STORAGE_KEY)
      if (sessionLoc) return restoreDemoLocation(sessionLoc)
    } catch {
      // Ignore storage errors and check remembered preference below.
    }
  }
  if (typeof localStorage !== "undefined" && isLocationRemembered(username)) {
    try {
      return restoreDemoLocation(
        localStorage.getItem(LOCATION_STORAGE_KEY) || "all"
      )
    } catch {
      return "all"
    }
  }
  return "all"
}

export function storeLocation(
  locationId: string,
  remember?: boolean,
  username?: string
): void {
  const normalized = locationId || "all"
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.setItem(LOCATION_STORAGE_KEY, normalized)
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  }
  if (typeof localStorage !== "undefined" && remember !== undefined) {
    try {
      if (remember) {
        localStorage.setItem(LOCATION_STORAGE_KEY, normalized)
        localStorage.setItem(LOCATION_REMEMBER_KEY, "1")
        localStorage.setItem(LOCATION_OWNER_KEY, username ?? "")
      } else if (
        !username ||
        localStorage.getItem(LOCATION_OWNER_KEY) === username
      ) {
        localStorage.removeItem(LOCATION_STORAGE_KEY)
        localStorage.removeItem(LOCATION_REMEMBER_KEY)
        localStorage.removeItem(LOCATION_OWNER_KEY)
      }
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  }
}

export function clearSessionClinicalState(): void {
  if (typeof sessionStorage === "undefined") return
  try {
    sessionStorage.removeItem(TRIAGE_VIEW_KEY)
    sessionStorage.removeItem(RECENT_PATIENTS_KEY)
    sessionStorage.removeItem(LOCATION_STORAGE_KEY)
  } catch {
    // Ignore private-browsing or quota errors.
  }
}

export function clearRecentPatientIds(): void {
  try {
    sessionStorage.removeItem(RECENT_PATIENTS_KEY)
  } catch {
    // The caller still clears the in-memory history when storage is disabled.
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

export function readTriageViewState(): Partial<TriageViewState> {
  if (typeof sessionStorage === "undefined") return {}
  try {
    const raw = sessionStorage.getItem(TRIAGE_VIEW_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return {}
    const next: Partial<TriageViewState> = {}
    if (TRIAGE_QUEUE_TABS.includes(parsed.queueTab as TriageQueueTab)) {
      next.queueTab = parsed.queueTab as TriageQueueTab
    }
    if (typeof parsed.query === "string") next.query = parsed.query
    if (Array.isArray(parsed.quickFilters)) {
      next.quickFilters = parsed.quickFilters.filter(
        (item): item is TriageQuickFilter =>
          TRIAGE_QUICK_FILTERS.includes(item as TriageQuickFilter)
      )
    }
    if (TRIAGE_SORT_KEYS.includes(parsed.sortKey as TriageSortKey)) {
      next.sortKey = parsed.sortKey as TriageSortKey
    }
    if (parsed.sortDir === "asc" || parsed.sortDir === "desc") {
      next.sortDir = parsed.sortDir
    }
    if (
      typeof parsed.pageSize === "number" &&
      [8, 20, 50].includes(parsed.pageSize)
    ) {
      next.pageSize = parsed.pageSize
    }
    if (Number.isInteger(parsed.page) && (parsed.page as number) > 0) {
      next.page = parsed.page as number
    }
    return next
  } catch {
    return {}
  }
}

export function storeTriageViewState(state: TriageViewState): void {
  if (typeof sessionStorage === "undefined") return
  try {
    sessionStorage.setItem(TRIAGE_VIEW_KEY, JSON.stringify(state))
  } catch {
    // Ignore private-browsing or quota errors; the in-memory view still works.
  }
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

function normalizeTriagePatient(
  item: Record<string, unknown>
): TriagePatient | null {
  const patientId = numberOrNull(item.patient_id ?? item.patientId)
  if (patientId === null) return null
  const sourceName = text(
    item.masked_name ?? item.maskedName,
    translate("未登记")
  )
  const maskedName = demoLabel(sourceName)
  return {
    followup: normalizeFollowup(item.followup),
    patientId: Math.round(patientId),
    patientCode: text(item.patient_code ?? item.patientCode, `#${patientId}`),
    maskedName,
    surnameBadge:
      maskedName !== sourceName
        ? maskedName[0]
        : text(item.surname_badge ?? item.surnameBadge, translate("患")),
    gender: text(item.gender, "—"),
    age: numberOrNull(item.age),
    diagnosis: text(item.diagnosis, translate("待补充诊断")),
    // These values also identify the saved location across language changes.
    hospitalName: text(item.hospital_name ?? item.hospitalName),
    mdtGroup: text(item.mdt_group ?? item.mdtGroup),
    currentGrade: text(item.current_grade ?? item.currentGrade, "—"),
    currentFois: numberOrNull(item.current_fois ?? item.currentFois),
    deviceSn: text(item.device_sn ?? item.deviceSn),
    workstationId: text(item.workstation_id ?? item.workstationId),
    deviceOnline: text(item.device_online ?? item.deviceOnline, "offline"),
    pendingTickets: Math.round(
      number(item.pending_tickets ?? item.pendingTickets)
    ),
    latestSessionId: numberOrNull(
      item.latest_session_id ?? item.latestSessionId
    ),
    latestSmoothPct: numberOrNull(
      item.latest_smooth_pct ?? item.latestSmoothPct
    ),
    latestSyncStatus: text(item.latest_sync_status ?? item.latestSyncStatus),
    latestAbnormalShutdown: boolean(
      item.latest_abnormal_shutdown ?? item.latestAbnormalShutdown
    ),
    latestIsSimulated: boolean(
      item.latest_is_simulated ?? item.latestIsSimulated
    ),
    latestDataOrigin: text(item.latest_data_origin ?? item.latestDataOrigin),
    latestWatermarkLabel: text(
      item.latest_watermark_label ?? item.latestWatermarkLabel
    ),
    maxImpedanceKohm: numberOrNull(
      item.max_impedance_kohm ?? item.maxImpedanceKohm
    ),
    electrodeDetached: boolean(
      item.electrode_detached ?? item.electrodeDetached
    ),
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
  const payload = await requestJson(
    "/api/v1/hospital/triage?daily_monitoring=true&include_followups=true",
    {
      token,
      expiredOnForbidden: translate(
        "当前账号无临床工作台访问权限，已退出登录。"
      ),
      cache: "no-store",
    }
  )
  if (!isRecord(payload)) throw new Error(translate("分诊队列返回格式不正确。"))
  const clinicianRaw = isRecord(payload.clinician) ? payload.clinician : {}
  const kpiRaw = isRecord(payload.kpi) ? payload.kpi : {}
  const patientsRaw = Array.isArray(payload.patients) ? payload.patients : []
  return {
    clinician: {
      displayName: demoLabel(
        text(clinicianRaw.display_name, translate("医护成员"))
      ),
      role: text(clinicianRaw.role),
      hospitalName: demoLabel(text(clinicianRaw.hospital_name)),
      mdtGroup: demoLabel(text(clinicianRaw.mdt_group)),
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
    hasFollowups:
      payload.followup_timezone === "Asia/Shanghai" &&
      validDay(payload.monitoring_date),
    monitoringDate: text(payload.monitoring_date),
  }
}

export async function fetchPatientAssessment(
  token: string,
  patientId: number,
  sessionId?: number | null
): Promise<PatientAssessment | null> {
  const url =
    sessionId != null
      ? `/api/v1/hospital/patients/${patientId}/assessment?session_id=${encodeURIComponent(String(sessionId))}`
      : `/api/v1/hospital/patients/${patientId}/assessment`
  const payload = await requestJson(url, {
    token,
    cache: "no-store",
    allowNotFound: true,
  })
  if (payload === null) return null
  if (!isRecord(payload)) throw new Error(translate("患者评估数据格式不正确。"))
  const qualityRaw = isRecord(payload.quality_gate) ? payload.quality_gate : {}
  const pdfRaw = isRecord(payload.pdf_archive) ? payload.pdf_archive : null
  const finalRaw = isRecord(payload.final_report) ? payload.final_report : null
  const rxPreviewRaw = isRecord(payload.recommended_prescription_preview)
    ? payload.recommended_prescription_preview
    : null
  const biomarkersRaw = Array.isArray(payload.biomarkers)
    ? payload.biomarkers
    : []
  return {
    sessionId: Math.round(number(payload.session_id)),
    sessionCode: text(payload.session_code, "—"),
    patientCode: text(payload.patient_code, `#${patientId}`),
    maskedName: demoLabel(text(payload.masked_name, translate("未登记"))),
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
    serverReceivedAt: formatBeijingDateTime(
      text(payload.server_received_at, "—")
    ),
    aiReviewBadge: text(payload.ai_review_badge, translate("待复核")),
    conclusionHeadline: text(payload.conclusion_headline),
    biomarkers: biomarkersRaw.filter(isRecord).map((item) => ({
      key: text(item.key),
      label: text(item.label, translate("指标")),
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
          signedBy: demoLabel(text(finalRaw.signed_by)),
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
  const payload = await requestJson(
    `/api/v1/hospital/patients/${patientId}/profile`,
    {
      token,
      cache: "no-store",
    }
  )
  if (!isRecord(payload) || !isRecord(payload.patient)) {
    throw new Error(translate("患者临床档案格式不正确。"))
  }
  const p = payload.patient
  if (p.patient_id !== patientId) {
    throw new Error(translate("患者档案编号不一致，请重新打开病历。"))
  }
  const scalesRaw = isRecord(payload.five_scales) ? payload.five_scales : {}
  const rxListRaw = Array.isArray(payload.prescription_history)
    ? payload.prescription_history
    : []
  const sessionListRaw = Array.isArray(payload.session_history)
    ? payload.session_history
    : []
  return {
    patient: {
      patientId,
      patientCode: text(p.patient_code, `#${patientId}`),
      maskedName: demoLabel(text(p.masked_name, translate("未登记"))),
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
    todayCheckin: readHomeCheckin(payload.today_checkin, patientId),
    homeAdherence: readHomeAdherence(payload.home_adherence),
    prescriptionHistory: rxListRaw.filter(isRecord).map((rx) => ({
      versionId: Math.round(number(rx.version_id, 1)),
      iddsiLiquid: text(rx.iddsi_liquid, "—"),
      iddsiFood: text(rx.iddsi_food, "—"),
      bolusLimitMl: Math.round(number(rx.bolus_limit_ml, 5)),
      ctar: text(rx.ctar, "—"),
      signedBy: demoLabel(text(rx.signed_by, translate("待医师签名"))),
      isActive: boolean(rx.is_active),
      createdAt: formatBeijingDateTime(text(rx.created_at, "—")),
    })),
    sessionHistory: sessionListRaw.filter(isRecord).map((row) => ({
      sessionId: Math.round(number(row.session_id)),
      sessionCode: text(row.session_code, "—"),
      mealLabel: text(row.meal_label, translate("常规评估")),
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
    out[key] = value.map((entry) =>
      typeof entry === "number" ? entry : Number(entry)
    )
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
  if (!isRecord(payload)) throw new Error(translate("波形数据格式不正确。"))
  const specsRaw = Array.isArray(payload.channel_specs)
    ? payload.channel_specs
    : []
  const clipsRaw = Array.isArray(payload.clips) ? payload.clips : []
  return {
    sessionId: Math.round(number(payload.session_id, sessionId)),
    sessionCode: text(payload.session_code, "—"),
    maskedName: demoLabel(text(payload.masked_name, "—")),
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
        reviewedBySlp: demoLabel(text(clip.reviewed_by_slp)),
        reviewedByDoctor: demoLabel(text(clip.reviewed_by_doctor)),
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
  const payload = await requestJson(
    `/api/v1/hospital/waveforms/${clipId}/review`,
    {
      method: "POST",
      token,
      body: JSON.stringify(body),
    }
  )
  if (!isRecord(payload)) throw new Error(translate("复核提交返回格式不正确。"))
  return {
    clipId: Math.round(number(payload.clip_id, clipId)),
    reviewStatus: text(payload.review_status),
    reviewedBy: text(payload.reviewed_by),
    updatedTicketStatus: text(payload.updated_ticket_status),
  }
}

export async function fetchReviewAudit(
  token: string,
  sessionId: number,
  professional = false
): Promise<ReviewAuditItem[]> {
  const payload = await requestJson(
    `/api/v1/hospital/sessions/${sessionId}/review-audit?professional=${professional ? "true" : "false"}`,
    { token, cache: "no-store" }
  )
  if (!Array.isArray(payload)) return []
  return payload.filter(isRecord).map((row) => ({
    id: Math.round(number(row.id)),
    reviewerName: text(row.reviewer_name, translate("医护人员")),
    createdAt: formatBeijingDateTime(text(row.created_at, "—")),
    clipCode: text(row.clip_code, "—"),
    fromStatus: text(row.from_status, "—"),
    toStatus: text(row.to_status, "—"),
    reviewerNote: text(row.reviewer_note),
    recomputedPttS: numberOrNull(row.recomputed_ptt_s),
  }))
}

export async function submitSessionFinalSignoff(
  token: string,
  sessionId: number,
  body: SessionFinalSignoffPayload
): Promise<SessionFinalSignoffResult> {
  const payload = await requestJson(
    `/api/v1/hospital/sessions/${sessionId}/final`,
    {
      method: "POST",
      token,
      body: JSON.stringify(body),
    }
  )
  if (!isRecord(payload)) throw new Error(translate("定稿签发返回格式不正确。"))
  return {
    auditId: Math.round(number(payload.audit_id)),
    sessionId: Math.round(number(payload.session_id, sessionId)),
    recomputeVersion: Math.round(number(payload.recompute_version, 1)),
    signedAt: formatBeijingDateTime(text(payload.signed_at, "—")),
    signedBy: demoLabel(text(payload.signed_by)),
    signedByRole: text(payload.signed_by_role),
    opinion: text(payload.opinion),
    archiveStatus: text(payload.archive_status),
    filename: text(payload.filename),
  }
}

export async function fetchResearchExport(
  token: string,
  options: {
    fmt: "csv" | "json"
    excludeSimulated: boolean
    professional: boolean
  }
): Promise<ResearchExportResult> {
  const params = new URLSearchParams({
    fmt: options.fmt,
    exclude_simulated: options.excludeSimulated ? "true" : "false",
    professional: options.professional ? "true" : "false",
  })
  const response = await fetchWithTimeout(
    `/api/v1/hospital/research/export?${params.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept:
          options.fmt === "csv"
            ? "text/csv, application/json"
            : "application/json",
      },
      cache: "no-store",
    }
  )
  if (response.status === 401) {
    throw new AuthExpiredError(translate("登录已失效，请重新登录。"))
  }
  const rawText = await response.text()
  let parsed: unknown
  try {
    parsed = rawText ? JSON.parse(rawText) : null
  } catch {
    parsed = null
  }
  if (!response.ok) {
    throw new Error(apiErrorMessage(response.status, parsed, rawText))
  }
  const suffix = options.excludeSimulated ? "real" : "all"
  if (options.fmt === "csv") {
    const lines = rawText.trim() ? rawText.trim().split(/\r?\n/) : []
    return {
      content: rawText,
      contentType: "text/csv;charset=utf-8",
      filename: `swallowcare-research-${suffix}.csv`,
      recordCount: Math.max(0, lines.length - 1),
    }
  }
  const recordCount = isRecord(parsed)
    ? Math.round(number(parsed.record_count))
    : 0
  return {
    content: JSON.stringify(parsed ?? {}, null, 2),
    contentType: "application/json;charset=utf-8",
    filename: `swallowcare-research-${suffix}.json`,
    recordCount,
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
  if (!isRecord(payload))
    throw new Error(translate("洼田饮水试验提交返回格式不正确。"))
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
  if (!isRecord(payload))
    throw new Error(translate("V-VST 与 FOIS 提交返回格式不正确。"))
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
  if (!isRecord(payload)) throw new Error(translate("处方签发返回格式不正确。"))
  const previewRaw = isRecord(payload.multi_terminal_preview)
    ? payload.multi_terminal_preview
    : {}
  return {
    issued: boolean(payload.issued),
    prescriptionId: Math.round(number(payload.prescription_id)),
    versionId: Math.round(number(payload.version_id, 1)),
    signedBy: demoLabel(text(payload.signed_by)),
    elderlyHeadline: text(previewRaw.elderly_04_headline),
    familyScoops: text(previewRaw.family_27_200ml_scoops),
  }
}

export function scopedTicketQueue(
  payload: MdtTicketsPayload,
  patients: TriagePatient[],
  locationId: string
) {
  if (locationId === "all") return payload
  const tickets = filterTicketsByLocation(payload.tickets, patients, locationId)
  const allowed = new Set(patients.map((p) => p.patientId))
  const counts = payload.pagination?.byPatient.filter((row) =>
    allowed.has(row.patientId)
  )
  const pending = tickets.filter(canReplyToTicket)
  return {
    ...payload,
    tickets,
    pendingTotal: counts
      ? counts.reduce((sum, row) => sum + row.pendingTotal, 0)
      : pending.length,
    pendingHighRisk: counts
      ? counts.reduce((sum, row) => sum + row.pendingHighRisk, 0)
      : pending.filter(
          (t) =>
            t.alertType === "wet_voice_aspiration" &&
            (t.reviewAlertLevel === "red" || t.severity === "high")
        ).length,
  }
}

export async function fetchMdtTickets(
  token: string,
  stage?: Exclude<MdtStageFilter, "ALL">
): Promise<MdtTicketsPayload> {
  const params = new URLSearchParams({ include_pagination: "true" })
  if (stage) params.set("stage", stage)
  return readTickets(token, "/api/v1/hospital/mdt-tickets?" + params.toString())
}

export async function queryTicketPage(
  token: string,
  body: string
): Promise<PaginationSlice<MdtTicketItem>> {
  const payload = await readTickets(
    token,
    "/api/v1/hospital/mdt-tickets/query",
    body
  )
  if (!payload.pagination)
    throw new Error(translate("MDT 工单列表格式不正确。"))
  const { page, pageSize, matchingTotal: total } = payload.pagination
  const offset = (page - 1) * pageSize
  return {
    page,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    start: total ? offset + 1 : 0,
    end: offset + payload.tickets.length,
    pageItems: payload.tickets,
  }
}

async function readTickets(
  token: string,
  url: string,
  body?: string
): Promise<MdtTicketsPayload> {
  const payload = await requestJson(url, {
    token,
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        }
      : {}),
    expiredOnForbidden: translate("当前账号无临床工作台访问权限，已退出登录。"),
  })
  if (!isRecord(payload) || !Array.isArray(payload.tickets))
    throw new Error(translate("MDT 工单列表格式不正确。"))
  const rows = payload.tickets
  const meta = payload.pagination
  let pagination: TicketPagination | null = null
  if (isRecord(meta)) {
    const page = number(meta.page),
      pageSize = number(meta.page_size),
      matchingTotal = number(meta.matching_total, -1),
      snapshotId = number(meta.snapshot_id, -1)
    if (
      ![page, pageSize, matchingTotal, snapshotId].every(
        Number.isSafeInteger
      ) ||
      page < 1 ||
      pageSize < 1 ||
      matchingTotal < 0 ||
      snapshotId < 0 ||
      rows.length > pageSize
    ) {
      throw new Error(translate("MDT 工单列表格式不正确。"))
    }
    pagination = {
      page,
      pageSize,
      matchingTotal,
      snapshotId,
      byPatient: Array.isArray(meta.by_patient)
        ? meta.by_patient.filter(isRecord).map((row) => ({
            patientId: number(row.patient_id),
            pendingTotal: number(row.pending_total),
            pendingHighRisk: number(row.pending_high_risk),
          }))
        : [],
    }
  }
  return {
    pagination,
    total: Math.round(number(payload.total)),
    pendingTotal: Math.round(number(payload.pending_total)),
    pendingHighRisk: Math.round(number(payload.pending_high_risk)),
    tickets: rows.filter(isRecord).map((row) => ({
      alertId: Math.round(number(row.alert_id)),
      alertCode: text(row.alert_code),
      patientId: Math.round(number(row.patient_id)),
      patientCode: text(row.patient_code),
      maskedName: demoLabel(text(row.masked_name, "—")),
      deviceSn: text(row.device_sn),
      alertType: text(row.alert_type),
      severity: text(row.severity),
      reviewAlertLevel: text(row.review_alert_level),
      titleDoctor: text(row.title_doctor, translate("临床工单")),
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

export async function fetchTicketMessages(
  token: string,
  patientId: number,
  alertId: number,
  before?: number
): Promise<TicketConversation | null> {
  const suffix = before ? "?before_message_id=" + before : ""
  const payload = await requestJson(
    `/api/v1/hospital/mdt-tickets/${alertId}/messages` + suffix,
    { token, cache: "no-store", allowNotFound: before === undefined }
  )
  if (payload === null) return null
  const invalid = () =>
    new Error(translate("回访记录与当前工单不一致，请刷新。"))
  if (
    !isRecord(payload) ||
    payload.alert_id !== alertId ||
    payload.patient_id !== patientId ||
    !Array.isArray(payload.messages) ||
    typeof payload.ticket_status !== "string" ||
    typeof payload.workflow_stage !== "string"
  )
    throw invalid()
  const ids = new Set<number>()
  const messages = payload.messages.map((raw): TicketMessage => {
    if (
      !isRecord(raw) ||
      typeof raw.message_id !== "number" ||
      !Number.isSafeInteger(raw.message_id) ||
      raw.message_id <= 0 ||
      ids.has(raw.message_id) ||
      raw.message_id === before ||
      typeof raw.is_reply !== "boolean" ||
      typeof raw.content_text !== "string"
    )
      throw invalid()
    ids.add(raw.message_id)
    return {
      id: raw.message_id,
      isReply: raw.is_reply,
      role: text(raw.sender_role),
      content: raw.content_text,
      createdAt: formatBeijingDateTime(text(raw.created_at_iso, "—")),
    }
  })
  const cursor = payload.next_before_message_id
  if (
    cursor !== null &&
    (typeof cursor !== "number" || cursor !== messages[0]?.id)
  )
    throw invalid()
  return {
    messages,
    before: cursor,
    status: payload.ticket_status,
    workflowStage: payload.workflow_stage,
  }
}

export async function replyMdtTicket(
  token: string,
  alertId: number,
  body: TicketReplyPayload
): Promise<TicketReplyResult> {
  const payload = await requestJson(
    `/api/v1/hospital/mdt-tickets/${alertId}/reply`,
    {
      method: "POST",
      token,
      body: JSON.stringify(body),
    }
  )
  if (
    !isRecord(payload) ||
    payload.replied !== true ||
    payload.synced_to_family_28 !== true ||
    payload.patient_id !== body.patient_id ||
    payload.alert_id !== alertId ||
    typeof payload.message_id !== "number" ||
    !Number.isSafeInteger(payload.message_id) ||
    payload.message_id <= 0 ||
    typeof payload.replayed !== "boolean" ||
    typeof payload.ticket_status !== "string" ||
    typeof payload.workflow_stage !== "string" ||
    (body.close_ticket && payload.workflow_stage !== "CLOSED")
  ) {
    throw new Error(translate("未能确认发送结果，请核对回访记录。"))
  }
  return {
    replied: boolean(payload.replied),
    ticketStatus: text(payload.ticket_status),
    workflowStage: text(payload.workflow_stage),
  }
}

export function formatLocalizedCtarSummary(summary: string): string {
  const match = summary.match(
    /^(?:每日\s*)?(\d+)\s*组\s*×\s*(\d+)\s*次[（(](?:保持\s*)?(\d+)s[）)]$/
  )
  if (!match) return summary
  return translate("每日 {{sets}} 组 × {{reps}} 次（保持 {{sec}}s）", {
    sets: match[1],
    reps: match[2],
    sec: match[3],
  })
}
