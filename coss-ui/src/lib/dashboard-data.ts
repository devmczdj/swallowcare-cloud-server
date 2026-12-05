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
  rawSizeMB: number | null
  checksumTail: string
  note?: string
}

export type Device = {
  id: string
  deptName: string
  station: string
  status: "active" | "idle" | "disabled"
  uploadCount: number
  lastSyncAt: string
  firmware: string
}

export type RawFile = {
  id: string
  fileName: string
  subjectName: string
  deptName: string
  sizeMB: number
  checksumTail: string
  status: "archived" | "reupload_pending"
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

export const SAMPLE_DASHBOARD: DashboardData = {
  isLive: false,
  departments: [
    {
      id: "dept-scut",
      name: "华南理工康复实验室",
      shortName: "华南理工",
      reportCount: 112,
      attentionCount: 6,
      deviceTotal: 6,
      deviceActive: 4,
      memberCount: 8,
      location: "五山校区康复工程楼三层",
    },
    {
      id: "dept-sysu3",
      name: "中山三院康复医学科",
      shortName: "中山三院",
      reportCount: 84,
      attentionCount: 6,
      deviceTotal: 5,
      deviceActive: 5,
      memberCount: 6,
      location: "天河院区住院部七楼吞咽评估室",
    },
    {
      id: "dept-gy2",
      name: "广医二院神经内科",
      shortName: "广医二院",
      reportCount: 50,
      attentionCount: 4,
      deviceTotal: 4,
      deviceActive: 3,
      memberCount: 5,
      location: "昌岗院区神经功能检查室",
    },
    {
      id: "dept-gdph",
      name: "省人民医院老年医学科",
      shortName: "省人民医院",
      reportCount: 38,
      attentionCount: 3,
      deviceTotal: 3,
      deviceActive: 3,
      memberCount: 4,
      location: "东川院区老年综合评估中心",
    },
  ],
  reports: [
    {
      id: "RPT-20261204-0108",
      subjectName: "陈*芳",
      gender: "女",
      age: 70,
      collectedAt: "2026-12-04 15:57",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      deviceId: "NS-0203",
      swallowCount: 5,
      avgDurationSec: 0.89,
      maxDurationSec: 1.08,
      muscleResponseSec: 0.38,
      residueSound: 0.72,
      status: "attention",
      rawSizeMB: 18.6,
      checksumTail: "A91F",
      note: "上位机标记疑似湿音，建议结合 VFSS / FEES 复核。",
    },
    {
      id: "RPT-20261204-0107",
      subjectName: "李*明",
      gender: "男",
      age: 65,
      collectedAt: "2026-12-04 14:26",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      deviceId: "NS-0108",
      swallowCount: 6,
      avgDurationSec: 0.82,
      maxDurationSec: 1.01,
      muscleResponseSec: 0.34,
      residueSound: 0.51,
      status: "normal",
      rawSizeMB: 22.4,
      checksumTail: "C4E2",
      note: "四通道同步完整，未见上位机异常标记。",
    },
    {
      id: "RPT-20261204-0106",
      subjectName: "黄*华",
      gender: "男",
      age: 72,
      collectedAt: "2026-12-04 11:18",
      deptId: "dept-gdph",
      deptName: "省人民医院老年医学科",
      deviceId: "NS-0302",
      swallowCount: 4,
      avgDurationSec: 0.95,
      maxDurationSec: 1.19,
      muscleResponseSec: 0.41,
      residueSound: 0.83,
      status: "attention",
      rawSizeMB: 16.2,
      checksumTail: "6D08",
      note: "上位机标记残留水声偏高，建议复核。",
    },
    {
      id: "RPT-20261204-0105",
      subjectName: "周*仪",
      gender: "女",
      age: 58,
      collectedAt: "2026-12-04 10:42",
      deptId: "dept-gy2",
      deptName: "广医二院神经内科",
      deviceId: "NS-0221",
      swallowCount: 7,
      avgDurationSec: 0.76,
      maxDurationSec: 0.94,
      muscleResponseSec: 0.31,
      residueSound: 0.44,
      status: "normal",
      rawSizeMB: 24.8,
      checksumTail: "2B7A",
      note: "四通道同步完整，未见上位机异常标记。",
    },
    {
      id: "RPT-20261204-0104",
      subjectName: "梁*德",
      gender: "男",
      age: 68,
      collectedAt: "2026-12-04 09:35",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      deviceId: "NS-0201",
      swallowCount: 5,
      avgDurationSec: 0.84,
      maxDurationSec: 1.03,
      muscleResponseSec: 0.36,
      residueSound: 0.62,
      status: "normal",
      rawSizeMB: 19.3,
      checksumTail: "F10C",
      note: "四通道同步完整，未见上位机异常标记。",
    },
    {
      id: "RPT-20261203-0103",
      subjectName: "吴*珍",
      gender: "女",
      age: 74,
      collectedAt: "2026-12-03 16:22",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      deviceId: "NS-0103",
      swallowCount: 4,
      avgDurationSec: 1.02,
      maxDurationSec: 1.31,
      muscleResponseSec: 0.46,
      residueSound: 0.91,
      status: "attention",
      rawSizeMB: 15.7,
      checksumTail: "8E31",
      note: "上位机标记单次时长偏慢，建议结合临床观察复核。",
    },
    {
      id: "RPT-20261203-0102",
      subjectName: "张*国",
      gender: "男",
      age: 61,
      collectedAt: "2026-12-03 14:08",
      deptId: "dept-gdph",
      deptName: "省人民医院老年医学科",
      deviceId: "NS-0301",
      swallowCount: 6,
      avgDurationSec: 0.79,
      maxDurationSec: 0.97,
      muscleResponseSec: 0.33,
      residueSound: 0.48,
      status: "normal",
      rawSizeMB: 21.1,
      checksumTail: "7A5D",
      note: "四通道同步完整，未见上位机异常标记。",
    },
    {
      id: "RPT-20261203-0101",
      subjectName: "许*安",
      gender: "女",
      age: 66,
      collectedAt: "2026-12-03 11:54",
      deptId: "dept-gy2",
      deptName: "广医二院神经内科",
      deviceId: "NS-0223",
      swallowCount: 5,
      avgDurationSec: 0.87,
      maxDurationSec: 1.12,
      muscleResponseSec: 0.39,
      residueSound: 0.75,
      status: "attention",
      rawSizeMB: 18.9,
      checksumTail: "D263",
      note: "上位机标记疑似延迟，建议复核波形切片。",
    },
  ],
  devices: [
    {
      id: "NS-0108",
      deptName: "华南理工康复实验室",
      station: "吞咽生物力学二室 01 号上位机",
      status: "active",
      uploadCount: 34,
      lastSyncAt: "2026-12-04 15:57",
      firmware: "V1.0.4",
    },
    {
      id: "NS-0203",
      deptName: "中山三院康复医学科",
      station: "住院部七楼评估室 02 号上位机",
      status: "active",
      uploadCount: 29,
      lastSyncAt: "2026-12-04 15:57",
      firmware: "V1.0.4",
    },
    {
      id: "NS-0221",
      deptName: "广医二院神经内科",
      station: "神经功能检查室 01 号上位机",
      status: "active",
      uploadCount: 19,
      lastSyncAt: "2026-12-04 10:42",
      firmware: "V1.0.4",
    },
    {
      id: "NS-0302",
      deptName: "省人民医院老年医学科",
      station: "老年综合评估中心 02 号上位机",
      status: "active",
      uploadCount: 21,
      lastSyncAt: "2026-12-04 11:18",
      firmware: "V1.0.4",
    },
    {
      id: "NS-0110",
      deptName: "华南理工康复实验室",
      station: "备用采集工位 01 号上位机",
      status: "idle",
      uploadCount: 12,
      lastSyncAt: "2026-11-29 09:10",
      firmware: "V1.0.3",
    },
    {
      id: "NS-0217",
      deptName: "广医二院神经内科",
      station: "旧病区采集工位 02 号上位机",
      status: "disabled",
      uploadCount: 8,
      lastSyncAt: "2026-10-18 16:43",
      firmware: "V1.0.2",
    },
  ],
  rawFiles: [
    {
      id: "RAW-0108-A",
      fileName: "NS-0108_20261204_1521.raw.csv",
      subjectName: "陈*芳",
      deptName: "中山三院康复医学科",
      sizeMB: 18.6,
      checksumTail: "A91F",
      status: "archived",
      collectedAt: "2026-12-04 15:57",
    },
    {
      id: "RAW-0107-B",
      fileName: "NS-0108_20261204_1402.raw.csv",
      subjectName: "李*明",
      deptName: "华南理工康复实验室",
      sizeMB: 22.4,
      checksumTail: "C4E2",
      status: "archived",
      collectedAt: "2026-12-04 14:26",
    },
    {
      id: "RAW-0106-C",
      fileName: "NS-0302_20261204_1101.raw.csv",
      subjectName: "黄*华",
      deptName: "省人民医院老年医学科",
      sizeMB: 16.2,
      checksumTail: "6D08",
      status: "archived",
      collectedAt: "2026-12-04 11:18",
    },
    {
      id: "RAW-0105-D",
      fileName: "NS-0221_20261204_1020.raw.csv",
      subjectName: "周*仪",
      deptName: "广医二院神经内科",
      sizeMB: 24.8,
      checksumTail: "2B7A",
      status: "archived",
      collectedAt: "2026-12-04 10:42",
    },
    {
      id: "RAW-0104-E",
      fileName: "NS-0201_20261203_sd.raw.csv",
      subjectName: "梁*德",
      deptName: "中山三院康复医学科",
      sizeMB: 19.3,
      checksumTail: "F10C",
      status: "reupload_pending",
      collectedAt: "2026-12-03 09:35",
    },
  ],
  auditEntries: [
    {
      id: "AUD-001",
      time: "2026-12-04 16:02",
      actor: "梁慧敏",
      role: "平台系统管理员",
      action: "查看评估报告",
      detail: "中山三院 · 陈*芳 · RPT-20261204-0108",
    },
    {
      id: "AUD-002",
      time: "2026-12-04 15:58",
      actor: "系统",
      role: "云端校验",
      action: "校验码核对一致",
      detail: "NS-0203 · 64 位 SHA-256 · 未发现字节偏差",
    },
    {
      id: "AUD-003",
      time: "2026-12-04 11:24",
      actor: "周明远",
      role: "平台系统管理员",
      action: "导出报告表格",
      detail: "华南理工 · 最近 30 天 · 12 条记录",
    },
    {
      id: "AUD-004",
      time: "2026-12-04 10:43",
      actor: "系统",
      role: "设备同步",
      action: "完成实时账本同步",
      detail: "全部 4 个协作科室 · 仅写入，不触发云端信号计算",
    },
  ],
  roles: [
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
  ],
  members: [
    {
      id: "member-admin",
      username: "admin",
      displayName: "中心信息管理员",
      role: "admin",
      roleLabel: "平台管理员",
      deptName: "云端数据中心",
      phoneMasked: "138****0001",
      badgeNo: "ADM-001",
      badgeVerified: true,
    },
    {
      id: "member-dr-li",
      username: "dr_li",
      displayName: "李哲康主任医师",
      role: "doctor",
      roleLabel: "医生",
      deptName: "华南理工康复实验室",
      phoneMasked: "139****1208",
      badgeNo: "DOC-108",
      badgeVerified: true,
    },
    {
      id: "member-slp-chen",
      username: "slp_chen",
      displayName: "陈思涵 言语治疗师",
      role: "slp",
      roleLabel: "言语治疗师",
      deptName: "华南理工康复实验室",
      phoneMasked: "136****6621",
      badgeNo: "SLP-026",
      badgeVerified: true,
    },
    {
      id: "member-rn-lin",
      username: "rn_lin",
      displayName: "林清婉 延续护师",
      role: "nurse",
      roleLabel: "护士",
      deptName: "中山三院康复医学科",
      phoneMasked: "137****3180",
      badgeNo: "NUR-214",
      badgeVerified: true,
    },
    {
      id: "member-dr-zhou",
      username: "dr_zhou",
      displayName: "周明远副主任医师",
      role: "doctor",
      roleLabel: "医生",
      deptName: "广医二院神经内科",
      phoneMasked: "135****9072",
      badgeNo: "DOC-221",
      badgeVerified: true,
    },
  ],
  trend: [
    { date: "11-22", value: 12 },
    { date: "11-23", value: 18 },
    { date: "11-24", value: 9 },
    { date: "11-25", value: 21 },
    { date: "11-26", value: 15 },
    { date: "11-27", value: 17 },
    { date: "11-28", value: 11 },
    { date: "11-29", value: 8 },
    { date: "11-30", value: 14 },
    { date: "12-01", value: 20 },
    { date: "12-02", value: 16 },
    { date: "12-03", value: 22 },
    { date: "12-04", value: 19 },
    { date: "12-05", value: 24 },
  ],
}

export function scopedDepartments(
  data: DashboardData,
  deptId: string,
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
    0,
  )
}

export function totalAttention(departments: Department[]): number {
  return departments.reduce(
    (total, department) => total + department.attentionCount,
    0,
  )
}

export function latestTrendValue(trend: TrendPoint[]): number {
  return trend.at(-1)?.value ?? 0
}

export function trendFromReports(reports: Report[]): TrendPoint[] {
  const counts = new Map<string, number>()
  for (const report of reports) {
    const day = report.collectedAt.slice(5, 10)
    if (!/^\d{2}-\d{2}$/.test(day)) continue
    counts.set(day, (counts.get(day) ?? 0) + 1)
  }
  return [...counts.entries()]
    .slice(0, 14)
    .reverse()
    .map(([date, value]) => ({ date, value }))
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
