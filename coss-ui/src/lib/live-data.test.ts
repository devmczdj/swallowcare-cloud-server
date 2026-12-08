import assert from "node:assert/strict"
import test from "node:test"

import {
  formatAge,
  latestTrendValue,
  trendFromReports,
  type Report,
} from "./dashboard-data.ts"
import { normalizeLiveDashboard } from "./live-data.ts"

test("formatAge distinguishes unregistered birth years", () => {
  assert.equal(formatAge(null), "未登记（待本人补录）")
  assert.equal(formatAge(70), "约 70 岁")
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
