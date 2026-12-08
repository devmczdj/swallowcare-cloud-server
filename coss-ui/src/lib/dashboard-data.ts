export type ReportStatus = "normal" | "attention" | "unknown"

export type Department = {
  id: string
  name: string
  shortName: string
  reportCount: number
  attentionCount: number
  deviceTotal: number
  deviceActive: number
  memberCount: number
  location: string
}

export type Report = {
  id: string
  subjectName: string
  gender: string
  age: number | null
  collectedAt: string
  uploadedAt: string
  deptId: string
  deptName: string
  deviceId: string
  rawFileId?: string
  swallowCount: number
  avgDurationSec: number | null
  maxDurationSec: number | null
  muscleResponseSec: number | null
  residueSound: number | null
  status: ReportStatus
  syncStatus: string
  powerCutMark: boolean
  rawSizeMB: number | null
  checksumTail: string
  note?: string
}

export type Device = {
  id: string
  deptName: string
  station: string
  status: "active" | "idle" | "disabled"
  pendingSyncCount: number
  lastHeartbeatAt: string
  firmware: string
}

export type RawFile = {
  id: string
  fileName: string
  subjectName: string
  deptName: string
  sizeMB: number
  checksumTail: string
  status: "archived" | "reupload_pending" | "verification_failed"
  collectedAt: string
}

export type AuditEntry = {
  id: string
  time: string
  actor: string
  role: string
  action: string
  detail: string
}

export type RoleBoundary = {
  role: string
  scope: string[]
  boundary: string[]
}

export type Member = {
  id: string
  username: string
  displayName: string
  role: string
  roleLabel: string
  deptName: string
  phoneMasked: string
  badgeNo: string
  badgeVerified: boolean
}

export type TrendPoint = {
  date: string
  value: number
}

export type DashboardData = {
  departments: Department[]
  reports: Report[]
  devices: Device[]
  rawFiles: RawFile[]
  auditEntries: AuditEntry[]
  roles: RoleBoundary[]
  members: Member[]
  trend: TrendPoint[]
  isLive: boolean
}

export const EMPTY_DASHBOARD: DashboardData = {
  departments: [],
  reports: [],
  devices: [],
  rawFiles: [],
  auditEntries: [],
  roles: [],
  members: [],
  trend: [],
  isLive: false,
}

export function formatAge(age: number | null): string {
  return age == null ? "未登记（待本人补录）" : `约 ${Math.round(age)} 岁`
}

export const DEFAULT_ROLE_BOUNDARIES: RoleBoundary[] = [
  {
    role: "平台系统管理员",
    scope: ["科室名录", "设备绑定", "成员账号", "操作记录"],
    boundary: ["不改指标", "不重算信号"],
  },
  {
    role: "临床医生 / 言语治疗师",
    scope: ["导出报告", "复核波形", "签发处方"],
    boundary: ["跨院隔离", "原始字节只读"],
  },
  {
    role: "临床护士",
    scope: ["电极阻抗", "离线导入", "床旁回访"],
    boundary: ["不签发诊断", "不改波形分段"],
  },
  {
    role: "受试者与家属",
    scope: ["本人报告", "历史趋势"],
    boundary: ["纯只读", "不下载原始波形"],
  },
]

export function scopedDepartments(
  data: DashboardData,
  deptId: string
): Department[] {
  if (deptId === "all") return data.departments
  return data.departments.filter((department) => department.id === deptId)
}

export function scopedReports(data: DashboardData, deptId: string): Report[] {
  if (deptId === "all") return data.reports
  return data.reports.filter((report) => report.deptId === deptId)
}

export function totalReports(departments: Department[]): number {
  return departments.reduce(
    (total, department) => total + department.reportCount,
    0
  )
}

export function totalAttention(departments: Department[]): number {
  return departments.reduce(
    (total, department) => total + department.attentionCount,
    0
  )
}

export function latestTrendValue(trend: TrendPoint[]): number {
  for (let index = trend.length - 1; index >= 0; index -= 1) {
    if (trend[index].value > 0) return trend[index].value
  }
  return 0
}

const BEIJING_TIME_ZONE = "Asia/Shanghai"

function dateParts(value: string | Date): Record<string, string> {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return {}
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BEIJING_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date)
  return Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  )
}

export function beijingDateKey(value: string | Date): string {
  if (value instanceof Date) {
    const parts = dateParts(value)
    return parts.year && parts.month && parts.day
      ? `${parts.year}-${parts.month}-${parts.day}`
      : ""
  }
  const text = value.trim()
  if (!/(Z|[+-]\d\d:\d\d)$/i.test(text)) {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(text)
    return match?.[1] ?? ""
  }
  const parts = dateParts(text)
  return parts.year && parts.month && parts.day
    ? `${parts.year}-${parts.month}-${parts.day}`
    : ""
}

export function formatBeijingDateTime(value: string): string {
  const text = value.trim()
  if (!text || text === "—") return "—"
  if (!/(Z|[+-]\d\d:\d\d)$/i.test(text)) {
    const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(text)
    return match ? `${match[1]} ${match[2]}` : text
  }
  const parts = dateParts(text)
  return parts.year && parts.month && parts.day && parts.hour && parts.minute
    ? `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
    : text
}

export function trendFromReports(
  reports: Report[],
  endDate: Date | string = new Date()
): TrendPoint[] {
  const counts = new Map<string, number>()
  for (const report of reports) {
    if (report.syncStatus !== "synced") continue
    const day = beijingDateKey(report.uploadedAt)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
    counts.set(day, (counts.get(day) ?? 0) + 1)
  }

  const endKey = typeof endDate === "string" ? endDate : beijingDateKey(endDate)
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endKey)
  if (!match) return []
  const endUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))

  return Array.from({ length: 14 }, (_, index) => {
    const date = new Date(endUtc - (13 - index) * 86_400_000)
    const fullDate = date.toISOString().slice(0, 10)
    return {
      date: fullDate.slice(5),
      value: counts.get(fullDate) ?? 0,
    }
  })
}

export function statusLabel(status: ReportStatus): string {
  if (status === "attention") return "需关注"
  if (status === "normal") return "未见异常"
  return "未标注"
}

export function deviceStatusLabel(status: Device["status"]): string {
  if (status === "active") return "运行中"
  if (status === "idle") return "空闲"
  return "已停用"
}
