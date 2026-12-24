import { translate } from "../i18n.ts"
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
  rawFileAvailable: boolean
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
  isSimulated?: boolean
  dataOrigin?: string
  watermarkLabel?: string
}

export type Device = {
  id: string
  deptId: string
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
  deptId: string
  deptName: string
  sizeMB: number
  checksumTail: string
  status: "archived" | "reupload_pending" | "verification_failed"
  collectedAt: string
  isSimulated?: boolean
  dataOrigin?: string
  watermarkLabel?: string
}

export type AuditEntry = {
  id: string
  deptId: string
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
  deptId: string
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
  return age == null
    ? translate("未登记（待本人补录）")
    : translate("约 {{v}} 岁", { v: Math.round(age) })
}

export const DEFAULT_ROLE_BOUNDARIES: RoleBoundary[] = [
  {
    role: translate("平台系统管理员"),
    scope: [
      translate("科室名录"),
      translate("设备绑定"),
      translate("成员账号"),
      translate("操作记录"),
    ],
    boundary: [translate("不改指标"), translate("不重算信号")],
  },
  {
    role: translate("临床医生 / 言语治疗师"),
    scope: [
      translate("导出报告"),
      translate("复核波形"),
      translate("签发处方"),
    ],
    boundary: [translate("跨院隔离"), translate("原始字节只读")],
  },
  {
    role: translate("临床护士"),
    scope: [
      translate("电极阻抗"),
      translate("离线导入"),
      translate("床旁回访"),
    ],
    boundary: [translate("不签发诊断"), translate("不改波形分段")],
  },
  {
    role: translate("受试者与家属"),
    scope: [translate("本人报告"), translate("历史趋势")],
    boundary: [translate("纯只读"), translate("不下载原始波形")],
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

export function scopedDevices(data: DashboardData, deptId: string): Device[] {
  if (deptId === "all") return data.devices
  return data.devices.filter((device) => device.deptId === deptId)
}

export function scopedRawFiles(data: DashboardData, deptId: string): RawFile[] {
  if (deptId === "all") return data.rawFiles
  return data.rawFiles.filter((file) => file.deptId === deptId)
}

export function scopedMembers(data: DashboardData, deptId: string): Member[] {
  if (deptId === "all") return data.members
  return data.members.filter((member) => member.deptId === deptId)
}

export function scopedAuditEntries(
  data: DashboardData,
  deptId: string
): AuditEntry[] {
  if (deptId === "all") return data.auditEntries
  return data.auditEntries.filter((entry) => entry.deptId === deptId)
}

export function latestDeviceHeartbeat(devices: Device[]): string {
  let latest = ""
  for (const device of devices) {
    const value = device.lastHeartbeatAt.trim()
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value)) continue
    if (value > latest) latest = value
  }
  return latest ? latest.slice(5, 16) : "—"
}

export function escapeCsvCell(value: string): string {
  const text = String(value ?? "")
  const safe = /^[\uFEFF\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

export function sanitizeDownloadFilename(value: string): string {
  const withoutControls = Array.from(value, (ch) =>
    ch.charCodeAt(0) < 32 ? "_" : ch
  ).join("")
  const cleaned = withoutControls
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_\s.]+|[_\s.]+$/g, "")
  return cleaned || "report.csv"
}

export function buildReportCsv(report: Report): string {
  const rows = [
    [translate("报告编号"), report.id],
    [translate("受试者"), report.subjectName],
    [translate("性别"), report.gender],
    [translate("年龄"), formatAge(report.age)],
    [translate("采集时间"), report.collectedAt],
    [translate("协作科室"), report.deptName],
    [translate("设备编号"), report.deviceId],
    [translate("吞咽次数"), String(report.swallowCount)],
    [translate("平均用时（秒）"), report.avgDurationSec?.toFixed(2) ?? "—"],
    [translate("最慢单次（秒）"), report.maxDurationSec?.toFixed(2) ?? "—"],
    [translate("肌肉响应（秒）"), report.muscleResponseSec?.toFixed(2) ?? "—"],
    [translate("最高咽后残留水声"), report.residueSound?.toFixed(2) ?? "—"],
    [translate("校验尾号"), report.checksumTail || "—"],
    [translate("数据来源"), formatDataSourceLabel(report)],
  ]
  return `\ufeff${rows
    .map((row) => row.map((cell) => escapeCsvCell(cell)).join(","))
    .join("\r\n")}`
}

export function dataWatermark(item: {
  isSimulated?: boolean
  dataOrigin?: string
  watermarkLabel?: string
}): string {
  const explicit = item.watermarkLabel?.trim()
  if (explicit) return explicit
  if (item.dataOrigin === "open_dataset")
    return translate("[开源数据集 · 仅作开发验证]")
  if (item.isSimulated || item.dataOrigin === "simulated") {
    return translate("[模拟数据 · 仅供联调演示]")
  }
  if (item.dataOrigin === "sd_offline_import")
    return translate("[离线 SD 卡导入]")
  return ""
}

export function formatDataSourceLabel(item: {
  isSimulated?: boolean
  dataOrigin?: string
  watermarkLabel?: string
}): string {
  return dataWatermark(item) || translate("实测设备数据")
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
  const endUtc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3])
  )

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
  if (status === "attention") return translate("需关注")
  if (status === "normal") return translate("未见异常")
  return translate("未标注")
}

export function deviceStatusLabel(status: Device["status"]): string {
  if (status === "active") return translate("运行中")
  if (status === "idle") return translate("空闲")
  return translate("已停用")
}
