import {
  DEFAULT_ROLE_BOUNDARIES,
  type DashboardData,
  type Department,
  type Device,
  type Member,
  type RawFile,
  type Report,
  type ReportStatus,
  type RoleBoundary,
  formatBeijingDateTime,
  trendFromReports,
} from "./dashboard-data.ts"

export type AuthUser = {
  username: string
  displayName: string
  role: string
}

export type AuthSession = {
  token: string
  user: AuthUser
}

export class AuthExpiredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AuthExpiredError"
  }
}

type UnknownRecord = Record<string, unknown>

const AUTH_KEY = "swallowcare.cossUi.auth"

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function text(value: unknown, fallback = ""): string {
  if (typeof value === "string" && value.trim()) return value.trim()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return fallback
}

function number(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function boolean(value: unknown): boolean {
  return value === true || value === 1 || value === "1"
}

function nestedRoot(payload: unknown): UnknownRecord {
  if (!isRecord(payload)) return {}
  return isRecord(payload.data) ? payload.data : payload
}

function normalizeDepartment(item: UnknownRecord): Department | null {
  const id = text(item.id ?? item.orgCode)
  if (!id) return null
  const name = text(item.name, "未命名协作机构")
  return {
    id,
    name,
    shortName: text(item.shortName, name),
    reportCount: number(item.reportCount),
    attentionCount: number(item.attentionCount),
    deviceTotal: number(item.deviceTotal),
    deviceActive: number(item.deviceActive),
    memberCount: number(item.memberCount),
    location: text(item.location, "未登记地点"),
  }
}

function normalizeReport(item: UnknownRecord): Report | null {
  const id = text(item.reportId ?? item.id)
  if (!id) return null
  const rawStatus = text(item.status).toLowerCase()
  const status: ReportStatus =
    rawStatus === "attention"
      ? "attention"
      : rawStatus === "normal"
        ? "normal"
        : "unknown"
  const collectedAt = formatBeijingDateTime(
    text(item.collectedAt ?? item.collected_at, "—")
  )
  return {
    id,
    subjectName: text(item.subjectName ?? item.subject_name, "未登记"),
    gender: text(item.gender, "—"),
    age: numberOrNull(item.age) === null ? null : Math.round(number(item.age)),
    collectedAt,
    uploadedAt: formatBeijingDateTime(
      text(
        item.uploadedAt ?? item.uploaded_at,
        collectedAt === "—" ? "" : collectedAt
      )
    ),
    deptId: text(item.deptId ?? item.dept_id),
    deptName: text(item.deptName ?? item.dept_name, "未归属科室"),
    deviceId: text(item.deviceId ?? item.device_id, "—"),
    rawFileId: text(item.rawId ?? item.raw_file_id) || undefined,
    rawFileAvailable: boolean(
      item.rawFileAvailable ?? item.raw_file_available
    ),
    swallowCount: Math.round(
      number(item.swallowCount ?? item.swallow_count, 0)
    ),
    avgDurationSec: numberOrNull(item.avgDurationSec ?? item.avg_duration_s),
    maxDurationSec: numberOrNull(item.maxDurationSec ?? item.max_duration_s),
    muscleResponseSec: numberOrNull(
      item.muscleResponseSec ?? item.muscle_response_s
    ),
    residueSound: numberOrNull(item.residueSound ?? item.residue_sound),
    status,
    syncStatus: text(item.syncStatus ?? item.sync_status),
    powerCutMark: boolean(item.hasPowerCutMark ?? item.has_power_cut_mark),
    rawSizeMB: numberOrNull(item.rawSizeMB ?? item.raw_size_mb),
    checksumTail: text(item.checksumTail)
      ? text(item.checksumTail)
      : text(item.checksum).slice(-4).toUpperCase(),
    note: text(item.summaryNote ?? item.summary_note),
    isSimulated: boolean(item.isSimulated ?? item.is_simulated),
    dataOrigin: text(item.dataOrigin ?? item.data_origin),
    watermarkLabel: text(item.watermarkLabel ?? item.watermark_label),
  }
}

function normalizeDevice(item: UnknownRecord): Device | null {
  const id = text(item.id ?? item.deviceSn ?? item.device_sn)
  if (!id) return null
  const rawStatus = text(item.status).toLowerCase()
  const status: Device["status"] =
    rawStatus === "disabled"
      ? "disabled"
      : rawStatus === "idle"
        ? "idle"
        : "active"
  return {
    id,
    deptId: text(item.deptId ?? item.dept_id),
    deptName: text(item.deptName ?? item.dept_name, "未归属科室"),
    station: text(item.station ?? item.lastWorkstationId, "未登记工位"),
    status,
    pendingSyncCount: Math.round(
      number(item.pendingSyncCount ?? item.pending_sync_count)
    ),
    lastHeartbeatAt: formatBeijingDateTime(
      text(item.lastHeartbeatAt ?? item.last_heartbeat_at, "—")
    ),
    firmware: text(item.firmware ?? item.firmwareVersion, "—"),
  }
}

function normalizeRawFile(item: UnknownRecord): RawFile | null {
  const id = text(item.fileCode ?? item.rawId ?? item.fileId ?? item.id)
  if (!id) return null
  const syncStatus = text(
    item.syncStatus ?? item.sync_status ?? item.status
  ).toLowerCase()
  const integrityVerified = boolean(
    item.integrityVerified ?? item.integrity_verified
  )
  const hasDiskBytes = boolean(item.hasDiskBytes ?? item.has_disk_bytes)
  const status: RawFile["status"] =
    syncStatus !== "synced"
      ? "reupload_pending"
      : !integrityVerified || !hasDiskBytes
        ? "verification_failed"
        : "archived"
  return {
    id,
    fileName: text(item.fileName ?? item.file_name, id),
    subjectName: text(item.subjectName ?? item.subject_name, "未关联受试者"),
    deptId: text(item.deptId ?? item.dept_id),
    deptName: text(item.deptName ?? item.dept_name, "未归属科室"),
    sizeMB: number(item.sizeMB ?? item.size_mb ?? item.rawSizeMB),
    checksumTail: text(item.checksumTail)
      ? text(item.checksumTail)
      : text(item.checksum).slice(-4).toUpperCase(),
    status,
    collectedAt: formatBeijingDateTime(
      text(item.uploadedAt ?? item.collectedAt, "—")
    ),
    isSimulated: boolean(item.isSimulated ?? item.is_simulated),
    dataOrigin: text(item.dataOrigin ?? item.data_origin),
    watermarkLabel: text(item.watermarkLabel ?? item.watermark_label),
  }
}

function normalizeRole(item: UnknownRecord): RoleBoundary | null {
  const role = text(item.role)
  if (!role) return null
  const tags = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string")
      : []
  return {
    role,
    scope: tags(item.allowedTags),
    boundary: tags(item.boundaryTags),
  }
}

function normalizeTrend(reports: Report[]) {
  return trendFromReports(reports)
}

function roleLabel(role: string): string {
  const labels: Record<string, string> = {
    admin: "平台管理员",
    doctor: "医生",
    slp: "言语治疗师",
    nurse: "护士",
    researcher: "科研人员",
    patient: "患者",
    family: "家属",
  }
  return labels[role] ?? role
}

function normalizeMember(item: UnknownRecord): Member | null {
  const id = text(item.id ?? item.userId)
  const username = text(item.username)
  if (!id || !username) return null
  const role = text(item.role, "unknown")
  return {
    id,
    username,
    displayName: text(item.displayName ?? item.display_name, username),
    role,
    roleLabel: roleLabel(role),
    deptId: text(item.deptId ?? item.dept_id),
    deptName: text(item.deptName ?? item.dept_name, "未归属科室"),
    phoneMasked: text(item.phoneMasked ?? item.phone_masked, "—"),
    badgeNo: text(item.badgeNo ?? item.badge_no, "—"),
    badgeVerified: boolean(item.badgeVerified ?? item.badge_verified),
  }
}

export function normalizeLiveDashboard(payload: unknown): DashboardData | null {
  const root = nestedRoot(payload)
  const hasDashboardShape = [
    "departments",
    "reports",
    "recent_reports",
    "devices",
    "raw_files",
    "members",
    "operationLogs",
    "operation_logs",
    "uploadTrend14d",
  ].some((key) => Array.isArray(root[key]))
  if (!hasDashboardShape) return null

  const departments = Array.isArray(root.departments)
    ? root.departments
        .filter(isRecord)
        .map(normalizeDepartment)
        .filter((item): item is Department => Boolean(item))
    : []
  const rawReports = Array.isArray(root.reports)
    ? root.reports
    : Array.isArray(root.recent_reports)
      ? root.recent_reports
      : []
  const reports = rawReports
    .filter(isRecord)
    .map(normalizeReport)
    .filter((item): item is Report => Boolean(item))
  const devices = Array.isArray(root.devices)
    ? root.devices
        .filter(isRecord)
        .map(normalizeDevice)
        .filter((item): item is Device => Boolean(item))
    : []
  const rawFiles = Array.isArray(root.raw_files)
    ? root.raw_files
        .filter(isRecord)
        .map(normalizeRawFile)
        .filter((item): item is RawFile => Boolean(item))
    : []
  const members = Array.isArray(root.members)
    ? root.members
        .filter(isRecord)
        .map(normalizeMember)
        .filter((item): item is Member => Boolean(item))
    : []
  const roles = Array.isArray(root.roleBoundaries)
    ? root.roleBoundaries
        .filter(isRecord)
        .map(normalizeRole)
        .filter((item): item is RoleBoundary => Boolean(item))
    : []
  const rawAudit = Array.isArray(root.operationLogs)
    ? root.operationLogs
    : Array.isArray(root.operation_logs)
      ? root.operation_logs
      : []
  const auditEntries = rawAudit.filter(isRecord).map((entry, index) => {
    const id = text(entry.id ?? entry.logId, `live-audit-${index}`)
    return {
      id,
      deptId: text(entry.deptId ?? entry.dept_id),
      time: formatBeijingDateTime(text(entry.time ?? entry.createdAt, "—")),
      actor: text(entry.actor ?? entry.operator, "系统"),
      role: text(entry.role, "云端记录"),
      action: text(
        entry.actionType ?? entry.action_type ?? entry.action,
        "操作记录"
      ),
      detail: text(entry.detail ?? entry.note, "—"),
    }
  })

  return {
    isLive: true,
    departments,
    reports,
    devices,
    rawFiles,
    auditEntries,
    roles: roles.length ? roles : DEFAULT_ROLE_BOUNDARIES,
    members,
    trend: normalizeTrend(reports),
  }
}

function apiErrorMessage(
  status: number,
  body: unknown,
  rawText: string
): string {
  if (isRecord(body)) {
    const detail = body.detail
    if (typeof detail === "string" && detail.trim()) return detail
    if (Array.isArray(detail)) {
      const first = detail.find(isRecord)
      if (first) {
        const message = text(first.msg ?? first.message)
        if (message) return message
      }
    }
  }
  if (status === 401) return "账号或密码不正确。"
  if (status === 403) return "当前账号没有数据中心访问权限。"
  const trimmed = rawText.trim()
  if (trimmed && !trimmed.startsWith("<")) return trimmed.slice(0, 180)
  if (status >= 500) return `服务暂时不可用（HTTP ${status}），请稍后重试。`
  return `请求失败（HTTP ${status}）`
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10_000
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("请求超时，请检查后端服务连接。", { cause: error })
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export async function loginAdmin(
  username: string,
  password: string
): Promise<AuthSession> {
  const response = await fetchWithTimeout("/api/v1/auth/login", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      username: username.trim(),
      password,
      accept_consent: true,
    }),
  })
  const rawText = await response.text()
  let body: unknown
  try {
    body = rawText ? JSON.parse(rawText) : {}
  } catch {
    body = null
  }
  if (!response.ok) {
    throw new Error(apiErrorMessage(response.status, body, rawText))
  }
  if (!isRecord(body) || !isRecord(body.user)) {
    throw new Error("登录响应格式不正确。")
  }
  const user = body.user
  if (text(user.role) !== "admin") {
    throw new Error("数据中心仅限平台系统管理员访问。")
  }
  return {
    token: text(body.access_token),
    user: {
      username: text(user.username),
      displayName: text(user.display_name ?? user.displayName, "平台管理员"),
      role: text(user.role),
    },
  }
}

export async function fetchLiveDashboard(
  token: string
): Promise<DashboardData> {
  const response = await fetchWithTimeout("/api/v1/cloud-hub/live", {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  })
  if (response.status === 401) {
    throw new AuthExpiredError("登录已失效，请重新登录。")
  }
  if (response.status === 403) {
    throw new AuthExpiredError("当前账号无管理员权限，已退出登录。")
  }
  if (!response.ok) {
    throw new Error(`实时账本同步失败（HTTP ${response.status}）。`)
  }
  const normalized = normalizeLiveDashboard(await response.json())
  if (!normalized) throw new Error("实时账本没有返回可显示的数据。")
  return normalized
}

export function readStoredAuth(): AuthSession | null {
  let raw: string | null
  try {
    raw = sessionStorage.getItem(AUTH_KEY)
  } catch {
    return null
  }
  try {
    localStorage.removeItem(AUTH_KEY)
  } catch {
    // Ignore legacy cleanup failures; this tab still uses sessionStorage.
  }
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || !isRecord(parsed.user)) return null
    const token = text(parsed.token)
    const username = text(parsed.user.username)
    const role = text(parsed.user.role)
    if (!token || !username || role !== "admin") return null
    return {
      token,
      user: {
        username,
        displayName: text(parsed.user.displayName, "平台管理员"),
        role,
      },
    }
  } catch {
    return null
  }
}

export function storeAuth(session: AuthSession): void {
  try {
    sessionStorage.setItem(AUTH_KEY, JSON.stringify(session))
  } catch {
    // Storage can be blocked in private contexts; keep the session in memory.
  }
  try {
    localStorage.removeItem(AUTH_KEY)
  } catch {
    // Ignore legacy cleanup failures; the credential is already tab-scoped.
  }
}

export function clearStoredAuth(): void {
  try {
    sessionStorage.removeItem(AUTH_KEY)
  } catch {
    // Clearing is best-effort when storage is unavailable.
  }
  try {
    localStorage.removeItem(AUTH_KEY)
  } catch {
    // Clearing is best-effort when storage is unavailable.
  }
}
