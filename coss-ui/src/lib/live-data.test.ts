import assert from "node:assert/strict"
import test from "node:test"

import {
  buildReportCsv,
  dataWatermark,
  formatAge,
  formatDataSourceLabel,
  latestDeviceHeartbeat,
  latestTrendValue,
  sanitizeDownloadFilename,
  scopedAuditEntries,
  scopedDevices,
  scopedMembers,
  scopedRawFiles,
  trendFromReports,
  type Report,
} from "./dashboard-data.ts"
import { normalizeLiveDashboard } from "./live-data.ts"

test("formatAge distinguishes unregistered birth years", () => {
  assert.equal(formatAge(null), "未登记（待本人补录）")
  assert.equal(formatAge(70), "约 70 岁")
})

test("data source watermarks preserve provenance in exports", () => {
  assert.equal(
    dataWatermark({ isSimulated: true, dataOrigin: "simulated" }),
    "[模拟数据 · 仅供联调演示]"
  )
  assert.equal(
    dataWatermark({ isSimulated: false, dataOrigin: "open_dataset" }),
    "[开源数据集 · 仅作开发验证]"
  )
  assert.equal(
    dataWatermark({ isSimulated: false, dataOrigin: "sd_offline_import" }),
    "[离线 SD 卡导入]"
  )
  assert.equal(
    dataWatermark({ isSimulated: false, dataOrigin: "real_device" }),
    ""
  )
  assert.equal(
    formatDataSourceLabel({ isSimulated: false, dataOrigin: "open_dataset" }),
    "[开源数据集 · 仅作开发验证]"
  )
  assert.equal(
    formatDataSourceLabel({
      isSimulated: false,
      dataOrigin: "open_dataset",
      watermarkLabel: "[自定义来源]",
    }),
    "[自定义来源]"
  )
  assert.equal(
    formatDataSourceLabel({ isSimulated: false, dataOrigin: "real_device" }),
    "实测设备数据"
  )
})

const dashboard = normalizeLiveDashboard({
  departments: [],
  reports: [
    {
      reportId: "R-NORMAL",
      status: "normal",
      hasPowerCutMark: true,
      collectedAt: "2026-12-04 14:30",
      uploadedAt: "2026-12-06 09:15",
      syncStatus: "synced",
    },
    {
      reportId: "R-ATTENTION",
      status: "attention",
      hasPowerCutMark: true,
      collectedAt: "2026-12-03 11:00",
      uploadedAt: "2026-12-05 10:00",
      syncStatus: "synced",
    },
  ],
  devices: [
    {
      deviceSn: "NS-TEST-01",
      status: "active",
      pendingSyncCount: 4,
      lastHeartbeatAt: "2026-12-06 09:30",
    },
  ],
  raw_files: [
    {
      fileCode: "RAW-OK",
      syncStatus: "synced",
      integrityVerified: true,
      hasDiskBytes: true,
      uploadedAt: "2026-12-06 09:16",
    },
    {
      fileCode: "RAW-MISSING",
      syncStatus: "unsynced",
      integrityVerified: false,
      hasDiskBytes: false,
      uploadedAt: "2026-12-05 10:01",
    },
    {
      fileCode: "RAW-BAD",
      syncStatus: "synced",
      integrityVerified: false,
      hasDiskBytes: false,
      uploadedAt: "2026-12-04 14:31",
    },
  ],
})

assert.ok(dashboard)

test("power-cut marks do not override the workstation report status", () => {
  assert.equal(dashboard.reports[0].status, "normal")
  assert.equal(dashboard.reports[0].powerCutMark, true)
  assert.equal(dashboard.reports[1].status, "attention")
})

test("raw files are archived only after sync, integrity and disk checks", () => {
  assert.deepEqual(
    dashboard.rawFiles.map((file) => file.status),
    ["archived", "reupload_pending", "verification_failed"]
  )
})

test("device counts expose pending sync and heartbeat fields directly", () => {
  assert.equal(dashboard.devices[0].pendingSyncCount, 4)
  assert.equal(dashboard.devices[0].lastHeartbeatAt, "2026-12-06 09:30")
})

test("upload trend uses full upload dates and fills 14 calendar days", () => {
  const base = dashboard.reports[0]
  const reports: Report[] = [
    { ...base, id: "CURRENT", uploadedAt: "2026-12-06 09:15" },
    { ...base, id: "OLD-YEAR", uploadedAt: "2025-12-06 09:15" },
    {
      ...base,
      id: "NOT-SYNCED",
      syncStatus: "unsynced",
      uploadedAt: "2026-12-05 09:15",
    },
  ]
  const trend = trendFromReports(reports, "2026-12-06")

  assert.equal(trend.length, 14)
  assert.equal(trend[0].date, "11-23")
  assert.equal(trend.at(-1)?.date, "12-06")
  assert.equal(trend.at(-1)?.value, 1)
  assert.equal(trend.find((point) => point.date === "12-05")?.value, 0)
  assert.equal(latestTrendValue(trend), 1)
})

test("upload trend groups UTC timestamps by Beijing calendar day", () => {
  const base = dashboard.reports[0]
  const trend = trendFromReports(
    [
      {
        ...base,
        id: "BEIJING-NEXT-DAY",
        uploadedAt: "2026-12-06T23:30:00Z",
      },
    ],
    "2026-12-07"
  )

  assert.equal(trend.at(-1)?.date, "12-07")
  assert.equal(trend.at(-1)?.value, 1)
})

test("normalizes live operation_logs actionType, rawFileAvailable, and deptId scoping", () => {
  const realShape = normalizeLiveDashboard({
    departments: [
      { id: "ORG-A", orgCode: "ORG-A", name: "协作科室", shortName: "协作科室" },
    ],
    reports: [
      {
        reportId: "RPT-DISK-MISSING",
        subjectName: "=张*国",
        deptId: "ORG-A",
        deptName: "协作科室",
        rawId: "RAW-MISSING",
        rawFileAvailable: false,
        checksumTail: "9A1B",
        collectedAt: "2026-12-06T08:00:00Z",
        isSimulated: true,
        dataOrigin: "simulated",
      },
    ],
    devices: [
      { deviceSn: "NS-001", deptId: "ORG-A", deptName: "协作科室", lastHeartbeatAt: "2026-12-06T02:00:00Z" },
      { deviceSn: "NS-UNASSIGNED", deptId: "unassigned", deptName: "协作科室", lastHeartbeatAt: "2026-12-07T02:00:00Z" },
      { deviceSn: "NS-002", deptId: "ORG-A", deptName: "协作科室", lastHeartbeatAt: null },
    ],
    raw_files: [
      { fileCode: "RAW-A", deptId: "ORG-A", deptName: "协作科室", syncStatus: "synced", integrityVerified: true, hasDiskBytes: true, isSimulated: true, dataOrigin: "simulated" },
      { fileCode: "RAW-U", deptId: "unassigned", deptName: "协作科室", syncStatus: "synced", integrityVerified: true, hasDiskBytes: true },
    ],
    members: [
      { id: 1, username: "doc_a", role: "doctor", deptId: "ORG-A", deptName: "协作科室" },
      { id: 2, username: "doc_u", role: "doctor", deptId: "unassigned", deptName: "协作科室" },
    ],
    operation_logs: [
      { id: "LOG-1", deptId: "ORG-A", actionType: "定稿", operator: "李主任", time: "2026-12-06T08:30:00Z", detail: "已定稿" },
      { id: "LOG-2", deptId: "unassigned", actionType: "上传", operator: "工作站", time: "2026-12-06T09:00:00Z", detail: "待归属" },
    ],
  })

  assert.ok(realShape)
  assert.equal(realShape.reports[0].rawFileAvailable, false)
  assert.equal(realShape.reports[0].isSimulated, true)
  assert.equal(realShape.reports[0].dataOrigin, "simulated")
  assert.equal(realShape.rawFiles[0].isSimulated, true)
  assert.equal(realShape.rawFiles[0].dataOrigin, "simulated")
  assert.deepEqual(realShape.auditEntries.map((entry) => entry.action), ["定稿", "上传"])
  assert.deepEqual(scopedDevices(realShape, "ORG-A").map((d) => d.id), ["NS-001", "NS-002"])
  assert.deepEqual(scopedRawFiles(realShape, "ORG-A").map((f) => f.id), ["RAW-A"])
  assert.deepEqual(scopedMembers(realShape, "ORG-A").map((m) => m.username), ["doc_a"])
  assert.deepEqual(scopedAuditEntries(realShape, "ORG-A").map((a) => a.id), ["LOG-1"])

  assert.equal(latestDeviceHeartbeat(realShape.devices), "12-07 10:00")
  assert.equal(latestDeviceHeartbeat([realShape.devices[2]]), "—")

  const csv = buildReportCsv(realShape.reports[0])
  assert.match(csv, /"'=张\*国"/)
  assert.match(csv, /数据来源/)
  assert.match(csv, /模拟数据 · 仅供联调演示/)
  const openDatasetCsv = buildReportCsv({
    ...realShape.reports[0],
    isSimulated: false,
    dataOrigin: "open_dataset",
    watermarkLabel: "[开源数据集 · 仅作开发验证]",
  })
  assert.match(openDatasetCsv, /开源数据集/)
  assert.doesNotMatch(openDatasetCsv, /实测设备数据/)
  assert.equal(sanitizeDownloadFilename("RPT-1-张*国/测试\n.csv"), "RPT-1-张_国_测试_.csv")
})
