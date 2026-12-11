import assert from "node:assert/strict"
import test from "node:test"

import {
  buildClinicalLocations,
  canReviewWaveform,
  classifyTriageBucket,
  clinicalQueueCounts,
  fetchPatientAssessment,
  fetchSessionWaveforms,
  filterPatientsByLocation,
  filterTicketsByLocation,
  filterTriagePatients,
  isProfessionalReviewer,
  paginateItems,
  readRecentPatientIds,
  recordRecentPatient,
  searchClinicalPatients,
  waveformSamples,
  type MdtTicketItem,
  type TriagePatient,
  type WaveformClipItem,
} from "./clinical-data.ts"
import { AuthExpiredError } from "./live-data.ts"

function makePatient(overrides: Partial<TriagePatient> = {}): TriagePatient {
  return {
    patientId: 1,
    patientCode: "#1001",
    maskedName: "张*国",
    surnameBadge: "张",
    gender: "男",
    age: 68,
    diagnosis: "脑卒中恢复期",
    hospitalName: "华南康复随访中心 · 吞咽康复科",
    mdtGroup: "李哲康诊疗组",
    currentGrade: "II",
    currentFois: 6,
    deviceSn: "NS-1001",
    workstationId: "PC-WS-REHAB-01",
    deviceOnline: "online",
    pendingTickets: 0,
    latestSessionId: 11,
    latestSmoothPct: 91.5,
    latestSyncStatus: "synced",
    latestAbnormalShutdown: false,
    latestIsSimulated: true,
    latestDataOrigin: "simulated",
    latestWatermarkLabel: "[模拟数据 · 仅供联调演示]",
    maxImpedanceKohm: 12.1,
    electrodeDetached: false,
    pendingSyncCount: 0,
    latestIsOfflineCapture: false,
    latestTotalSwallows: 14,
    latestSuspectedCount: 0,
    alertLevel: "normal",
    latestAlgorithmPlugin: "ws_dsp_v1.2.0",
    ...overrides,
  }
}

test("triage queue bucket classification and keyword filtering", () => {
  const pRed = makePatient({ patientId: 1, patientCode: "#1001", alertLevel: "red", currentGrade: "IV", pendingTickets: 1 })
  const pYellow = makePatient({
    patientId: 2,
    patientCode: "#1002",
    maskedName: "林*远",
    currentGrade: "III",
    alertLevel: "yellow",
    electrodeDetached: true,
    latestAbnormalShutdown: true,
    latestSyncStatus: "unsynced",
  })
  const pStable = makePatient({ patientId: 5, patientCode: "#1005", maskedName: "陈*芳", currentGrade: "I", alertLevel: "normal" })

  assert.equal(classifyTriageBucket(pRed), "high_risk")
  assert.equal(classifyTriageBucket(pYellow), "attention")
  assert.equal(classifyTriageBucket(pStable), "stable")

  const list = [pRed, pYellow, pStable]
  assert.deepEqual(clinicalQueueCounts(list), {
    all: 3,
    high_risk: 1,
    attention: 1,
    stable: 1,
  })
  assert.deepEqual(
    filterTriagePatients(list, "attention", "林").map((item) => item.patientCode),
    ["#1002"]
  )
  assert.deepEqual(
    filterTriagePatients(list, "all", "ns-1001").map((item) => item.patientId),
    [1, 2, 5]
  )
})

test("role permission guards align with hospital endpoints", () => {
  assert.equal(isProfessionalReviewer("doctor"), true)
  assert.equal(isProfessionalReviewer("slp"), true)
  assert.equal(isProfessionalReviewer("nurse"), false)
  assert.equal(isProfessionalReviewer("admin"), false)

  assert.equal(canReviewWaveform("doctor"), true)
  assert.equal(canReviewWaveform("slp"), true)
  assert.equal(canReviewWaveform("admin"), true)
  assert.equal(canReviewWaveform("nurse"), false)
})

test("fetchPatientAssessment handles 404 gracefully and 401 expires auth", async () => {
  const originalFetch = globalThis.fetch
  const requestedUrls: string[] = []
  try {
    globalThis.fetch = async (input) => {
      requestedUrls.push(String(input))
      return new Response(JSON.stringify({ detail: "该患者暂无客观监测记录" }), { status: 404 })
    }
    const empty = await fetchPatientAssessment("tok", 99)
    assert.equal(empty, null)

    globalThis.fetch = async (input) => {
      requestedUrls.push(String(input))
      return new Response("", { status: 401 })
    }
    await assert.rejects(
      () => fetchPatientAssessment("tok", 1),
      (error) => error instanceof AuthExpiredError
    )

    globalThis.fetch = async (input) => {
      requestedUrls.push(String(input))
      return new Response(
        JSON.stringify({ session_id: 7, channel_specs: [], clips: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    }
    await fetchSessionWaveforms("tok", 7, false)
    await fetchSessionWaveforms("tok", 7, true)
    assert.equal(
      requestedUrls.at(-2),
      "/api/v1/hospital/sessions/7/waveforms?professional=false"
    )
    assert.equal(
      requestedUrls.at(-1),
      "/api/v1/hospital/sessions/7/waveforms?professional=true"
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("waveformSamples validates window bounds and non-finite entries", () => {
  const clip: WaveformClipItem = {
    clipId: 1,
    clipCode: "C-1",
    clipIndex: 1,
    triggerTimeLabel: "12:00",
    cursorSec: 2.5,
    windowSec: 5,
    sampleRateHz: 2,
    peakPressureKpa: 18,
    aiCategory: "delay",
    aiSummary: "",
    reviewStatus: "pending",
    reviewedBySlp: "",
    reviewedByDoctor: "",
    isSimulated: false,
    dataOrigin: "real_device",
    watermarkLabel: "",
    eventMetrics: {
      emdMs: null,
      wetVoiceHfr: null,
      onsetSec: null,
      pvdfPeakSec: null,
      wetVoiceSec: null,
    },
    channels: {
      emg1_uv: [10, Number.NaN, 30, 40],
      times: [0, 1, 2, 6.2],
      emg2_uv: [5, 8],
    },
  }
  assert.deepEqual(waveformSamples(clip, "emg1_uv"), [
    { time: 0, value: 10 },
    { time: 2, value: 30 },
  ])
  assert.deepEqual(
    waveformSamples({ ...clip, channels: { emg2_uv: [5, 8] } }, "emg2_uv"),
    [
      { time: 0, value: 5 },
      { time: 0.5, value: 8 },
    ]
  )
})

test("location picker, multi-token search, recent patients, and pagination helpers", () => {
  const p1 = makePatient({
    patientId: 1,
    patientCode: "#1001",
    maskedName: "张*国",
    hospitalName: "华南康复随访中心",
    workstationId: "PC-WS-REHAB-01",
    currentGrade: "IV",
  })
  const p2 = makePatient({
    patientId: 2,
    patientCode: "#1002",
    maskedName: "林*远",
    hospitalName: "华南康复随访中心",
    workstationId: "PC-WS-REHAB-02",
    diagnosis: "鼻咽癌放疗后",
    currentGrade: "III",
  })
  const p7 = makePatient({
    patientId: 7,
    patientCode: "#2001",
    maskedName: "赵*华",
    hospitalName: "华南理工康复实验室",
    workstationId: "PC-WS-LAB-01",
    currentGrade: "II",
  })

  const singleHospitalLocs = buildClinicalLocations([p1, p2])
  assert.deepEqual(
    singleHospitalLocs.map((loc) => [loc.id, loc.count]),
    [
      ["all", 2],
      ["ws:PC-WS-REHAB-01", 1],
      ["ws:PC-WS-REHAB-02", 1],
    ]
  )

  const multiHospitalLocs = buildClinicalLocations([p1, p2, p7])
  assert.equal(multiHospitalLocs[1].id, "hospital:华南康复随访中心")
  assert.equal(multiHospitalLocs[2].id, "hospital:华南理工康复实验室")
  assert.equal(
    filterPatientsByLocation([p1, p2, p7], "ws:PC-WS-REHAB-02").map((p) => p.patientId).join(","),
    "2"
  )

  const tickets: MdtTicketItem[] = [
    { alertId: 10, patientId: 1 } as MdtTicketItem,
    { alertId: 20, patientId: 2 } as MdtTicketItem,
  ]
  assert.deepEqual(
    filterTicketsByLocation(tickets, [p2], "ws:PC-WS-REHAB-02").map((t) => t.alertId),
    [20]
  )
  assert.deepEqual(
    filterTicketsByLocation(tickets, [p2], "all").map((t) => t.alertId),
    [10, 20]
  )

  assert.deepEqual(
    searchClinicalPatients([p1, p2, p7], "放疗 III").map((p) => p.patientCode),
    ["#1002"]
  )

  const store = new Map<string, string>()
  Object.defineProperty(globalThis, "sessionStorage", {
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
    },
    configurable: true,
  })
  for (const id of [1, 2, 3, 4, 5, 2, 6]) {
    recordRecentPatient(id, 5)
  }
  assert.deepEqual(readRecentPatientIds(5), [6, 2, 5, 4, 3])

  const emptySlice = paginateItems([], 3, 5)
  assert.deepEqual(emptySlice, {
    pageItems: [],
    page: 1,
    totalPages: 1,
    start: 0,
    end: 0,
    total: 0,
  })
  const clamped = paginateItems([1, 2, 3, 4, 5, 6, 7], 9, 5)
  assert.deepEqual(clamped, {
    pageItems: [6, 7],
    page: 2,
    totalPages: 2,
    start: 6,
    end: 7,
    total: 7,
  })
})
