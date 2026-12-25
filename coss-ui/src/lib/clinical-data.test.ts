import assert from "node:assert/strict"
import test from "node:test"

import {
  applyTriageQuickFilters,
  buildClinicalLocations,
  canReviewWaveform,
  classifyTriageBucket,
  clearRecentPatientIds,
  clearSessionClinicalState,
  clinicalQueueCounts,
  fetchPatientAssessment,
  fetchResearchExport,
  fetchReviewAudit,
  fetchSessionWaveforms,
  fetchTriage,
  filterLocationsByQuery,
  filterPatientsByLocation,
  filterTicketsByLocation,
  filterTriagePatients,
  formatMdtStage,
  isLocationRemembered,
  isProfessionalReviewer,
  paginateItems,
  patientSearchResults,
  readRecentPatientIds,
  readStoredLocation,
  readTriageViewState,
  recordRecentPatient,
  searchClinicalPatients,
  sortTriagePatients,
  storeLocation,
  storeTriageViewState,
  submitSessionFinalSignoff,
  waveformSamples,
  type MdtTicketItem,
  type TriagePatient,
  type TriageViewState,
  type WaveformClipItem,
} from "./clinical-data.ts"
import { followupAgenda, initialFollowupView, normalizeFollowup, validDay } from "./followups.ts"
import { AuthExpiredError } from "./live-data.ts"

function makePatient(overrides: Partial<TriagePatient> = {}): TriagePatient {
  return {
    followup: null,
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

  sessionStorage.setItem("other", "unchanged")
  clearRecentPatientIds()
  assert.deepEqual(readRecentPatientIds(), [])
  assert.equal(sessionStorage.getItem("other"), "unchanged")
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

function mockStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
    removeItem: (k: string) => {
      map.delete(k)
    },
  }
}

test("remembered location preference, mdt fallback, and query filtering", () => {
  Object.defineProperty(globalThis, "sessionStorage", {
    value: mockStorage(),
    configurable: true,
  })
  Object.defineProperty(globalThis, "localStorage", {
    value: mockStorage(),
    configurable: true,
  })

  assert.equal(readStoredLocation(), "all")
  assert.equal(isLocationRemembered(), false)

  storeLocation("ws:PC-WS-REHAB-01", true)
  assert.equal(isLocationRemembered(), true)
  assert.equal(readStoredLocation(), "ws:PC-WS-REHAB-01")

  // New tab clears sessionStorage but keeps localStorage preference.
  sessionStorage.clear()
  assert.equal(readStoredLocation(), "ws:PC-WS-REHAB-01")

  storeLocation("all", false)
  assert.equal(isLocationRemembered(), false)
  sessionStorage.clear()
  assert.equal(readStoredLocation(), "all")

  const pNoWsA = makePatient({
    patientId: 11,
    workstationId: "",
    hospitalName: "华南康复随访中心",
    mdtGroup: "吞咽一组",
  })
  const pNoWsB = makePatient({
    patientId: 12,
    workstationId: "",
    hospitalName: "华南康复随访中心",
    mdtGroup: "吞咽二组",
  })
  const mdtLocs = buildClinicalLocations([pNoWsA, pNoWsB])
  assert.deepEqual(
    mdtLocs.map((l) => l.id),
    ["all", "mdt:吞咽一组", "mdt:吞咽二组"]
  )
  assert.deepEqual(
    filterPatientsByLocation([pNoWsA, pNoWsB], "mdt:吞咽二组").map((p) => p.patientId),
    [12]
  )
  assert.deepEqual(
    filterLocationsByQuery(mdtLocs, "二组").map((l) => l.id),
    ["mdt:吞咽二组"]
  )
})

test("triage view state survives remounts through session storage", () => {
  Object.defineProperty(globalThis, "sessionStorage", {
    value: mockStorage(),
    configurable: true,
  })
  const state: TriageViewState = {
    queueTab: "high_risk",
    query: "放疗",
    quickFilters: ["electrode", "offline"],
    sortKey: "smoothRate",
    sortDir: "asc",
    pageSize: 20,
    page: 2,
  }
  assert.deepEqual(readTriageViewState(), {})
  storeTriageViewState(state)
  assert.deepEqual(readTriageViewState(), state)
  sessionStorage.clear()
  assert.deepEqual(readTriageViewState(), {})
})

test("logout clears clinical session state and location memory is account scoped", () => {
  Object.defineProperty(globalThis, "sessionStorage", {
    value: mockStorage(),
    configurable: true,
  })
  Object.defineProperty(globalThis, "localStorage", {
    value: mockStorage(),
    configurable: true,
  })

  storeLocation("ws:PC-WS-REHAB-01", true, "dr_li")
  storeTriageViewState({
    queueTab: "high_risk",
    query: "张",
    quickFilters: [],
    sortKey: "default",
    sortDir: "desc",
    pageSize: 8,
    page: 1,
  })
  recordRecentPatient(3)

  assert.equal(readStoredLocation("dr_li"), "ws:PC-WS-REHAB-01")
  clearSessionClinicalState()
  assert.equal(readStoredLocation("rn_lin"), "all")
  assert.equal(isLocationRemembered("dr_li"), true)
  assert.equal(isLocationRemembered("rn_lin"), false)
  storeLocation("all", false, "rn_lin")
  clearSessionClinicalState()
  assert.equal(readStoredLocation("dr_li"), "ws:PC-WS-REHAB-01")

  clearSessionClinicalState()
  assert.deepEqual(readTriageViewState(), {})
  assert.deepEqual(readRecentPatientIds(), [])
  assert.equal(sessionStorage.getItem("swallowcare.cossUi.location"), null)
  assert.equal(readStoredLocation("dr_li"), "ws:PC-WS-REHAB-01")

  assert.deepEqual(formatMdtStage("WAIT_DOCTOR"), {
    label: "待医师处置",
    tone: "error",
  })
  assert.deepEqual(formatMdtStage("WAIT_NURSE"), {
    label: "待护师回访",
    tone: "info",
  })
  assert.deepEqual(formatMdtStage("CLOSED"), {
    label: "已闭环",
    tone: "success",
  })
})

test("triage sorting and clinical quick filters handle nulls and status flags", () => {
  const p1 = makePatient({
    patientId: 1,
    currentGrade: "II",
    latestSmoothPct: 91.5,
    latestSuspectedCount: 1,
    pendingTickets: 0,
    electrodeDetached: false,
    latestAbnormalShutdown: false,
    deviceOnline: "online",
  })
  const p2 = makePatient({
    patientId: 2,
    currentGrade: "IV",
    latestSmoothPct: 62.0,
    latestSuspectedCount: 4,
    pendingTickets: 2,
    electrodeDetached: true,
    latestAbnormalShutdown: true,
    deviceOnline: "offline",
  })
  const p3 = makePatient({
    patientId: 3,
    currentGrade: "I",
    latestSmoothPct: null,
    latestSuspectedCount: null,
    pendingTickets: 1,
    electrodeDetached: false,
    latestAbnormalShutdown: false,
    pendingSyncCount: 2,
  })

  assert.deepEqual(
    applyTriageQuickFilters([p1, p2, p3], new Set(["electrode", "shutdown"])).map((p) => p.patientId),
    [2]
  )
  assert.deepEqual(
    applyTriageQuickFilters([p1, p2, p3], new Set(["offline"])).map((p) => p.patientId),
    [2, 3]
  )
  assert.deepEqual(
    applyTriageQuickFilters([p1, p2, p3], new Set(["tickets"])).map((p) => p.patientId),
    [2, 3]
  )

  assert.deepEqual(
    sortTriagePatients([p1, p2, p3], "grade", "desc").map((p) => p.patientId),
    [2, 1, 3]
  )
  assert.deepEqual(
    sortTriagePatients([p1, p2, p3], "smoothRate", "asc").map((p) => p.patientId),
    [2, 1, 3]
  )
  assert.deepEqual(
    sortTriagePatients([p1, p2, p3], "suspected", "desc").map((p) => p.patientId),
    [2, 1, 3]
  )
  assert.deepEqual(
    sortTriagePatients([p1, p2, p3], "tickets", "desc").map((p) => p.patientId),
    [2, 3, 1]
  )
})

test("session_id assessment query, review audit, final signoff, and research export helpers", async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body?: string }> = []
  try {
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      const method = init?.method ?? "GET"
      const body = typeof init?.body === "string" ? init.body : undefined
      calls.push({ url, method, body })

      if (url.includes("/assessment")) {
        return new Response(
          JSON.stringify({ session_id: 55, session_code: "SC-55", biomarkers: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      }
      if (url.includes("/review-audit")) {
        return new Response(
          JSON.stringify([
            {
              id: 9,
              reviewer_name: "李哲康",
              created_at: "2026-12-11T10:00:00Z",
              clip_code: "CLIP-1",
              from_status: "pending",
              to_status: "confirmed_high_risk",
              reviewer_note: "湿音明显",
              recomputed_ptt_s: 0.42,
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      }
      if (url.includes("/final")) {
        return new Response(
          JSON.stringify({
            audit_id: 88,
            session_id: 55,
            recompute_version: 2,
            signed_at: "2026-12-11T11:00:00Z",
            signed_by: "李哲康",
            signed_by_role: "doctor",
            opinion: "维持IDDSI 2",
            archive_status: "archived",
            filename: "SwallowCare_1003_SC-55_v2.pdf",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      }
      if (url.includes("fmt=csv")) {
        return new Response("patient_uuid,swallow_grade\nu1,II\nu2,III\n", {
          status: 200,
          headers: { "Content-Type": "text/csv" },
        })
      }
      if (url.includes("fmt=json") && url.includes("exclude_simulated=true")) {
        return new Response(
          JSON.stringify({ record_count: 0, records: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      }
      return new Response("", { status: 401 })
    }

    await fetchPatientAssessment("tok", 3, 55)
    assert.equal(calls.at(-1)?.url, "/api/v1/hospital/patients/3/assessment?session_id=55")

    const audit = await fetchReviewAudit("tok", 55, true)
    assert.equal(calls.at(-1)?.url, "/api/v1/hospital/sessions/55/review-audit?professional=true")
    assert.equal(audit[0]?.clipCode, "CLIP-1")
    assert.equal(audit[0]?.recomputedPttS, 0.42)

    const signed = await submitSessionFinalSignoff("tok", 55, {
      opinion: "维持IDDSI 2",
      resolutions: [{ clip_id: 101, decision: "accept" }],
    })
    assert.equal(calls.at(-1)?.url, "/api/v1/hospital/sessions/55/final")
    assert.equal(calls.at(-1)?.method, "POST")
    assert.equal(signed.auditId, 88)
    assert.equal(signed.signedBy, "李哲康")

    const csvRes = await fetchResearchExport("tok", {
      fmt: "csv",
      excludeSimulated: false,
      professional: true,
    })
    assert.equal(csvRes.recordCount, 2)
    assert.equal(csvRes.filename, "swallowcare-research-all.csv")

    const emptyJson = await fetchResearchExport("tok", {
      fmt: "json",
      excludeSimulated: true,
      professional: false,
    })
    assert.equal(emptyJson.recordCount, 0)
    assert.equal(emptyJson.filename, "swallowcare-research-real.json")

    await assert.rejects(
      () =>
        fetchResearchExport("tok", {
          fmt: "json",
          excludeSimulated: false,
          professional: false,
        }),
      (err) => err instanceof AuthExpiredError
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("follow-ups use the Beijing calendar, keep missing times last and separate unknown plans", () => {
  assert.equal(validDay("2027-02-29"), false)
  assert.equal(validDay("2028-02-29"), true)
  const rows = [
    ["2027-01-01", null],
    ["2026-12-31", "23:30"],
    ["2027-01-01", "00:10"],
    ["2027-02-29", "10:10"],
    ["2027-01-11", "12:15"],
    ["2026-12-29", "22:30"],
  ].map(([date, time], i) =>
    makePatient({
      patientId: i + 1,
      patientCode: "#" + (i + 1),
      followup: normalizeFollowup({
        date,
        time,
        version: 3,
        source: "prescription",
      }),
    })
  )
  rows.push(makePatient({ patientId: 7, patientCode: "#7" }))
  const view = followupAgenda(rows, "2027-01-01", initialFollowupView)
  assert.deepEqual(view.counts, {
    upcoming: 3,
    past: 2,
    verify: 1,
    unscheduled: 1,
  })
  assert.deepEqual(view.days[0], { day: "2027-01-01", count: 2 })
  assert.deepEqual(
    view.matches.map((p) => p.patientId),
    [3, 1, 5]
  )
  assert.deepEqual(
    followupAgenda(rows, "2027-01-01", {
      ...initialFollowupView,
      range: "past",
    }).matches.map((p) => p.patientId),
    [2, 6]
  )
  assert.equal(
    followupAgenda(rows, "2027-01-01", {
      ...initialFollowupView,
      day: "2027-01-11",
    }).matches[0].patientId,
    5
  )
  assert.equal(
    followupAgenda(rows, "2026-12-31", initialFollowupView).days[1].day,
    "2027-01-01"
  )
  assert.equal(
    normalizeFollowup({
      source: "prescription",
      date: "2027-01-01",
      time: "25:00",
    })?.time,
    null
  )
  assert.equal(normalizeFollowup(null), null)
  assert.equal(rows[0].patientId, 1)
})

test("triage requests plans explicitly but hides the schedule on older servers", async () => {
  const originalFetch = globalThis.fetch
  let fields: Record<string, unknown> = {}
  try {
    globalThis.fetch = (async (path) => {
      assert.match(String(path), /include_followups=true/)
      return Response.json({
        monitoring_date: "2026-12-24",
        patients: [
          {
            patient_id: 7,
            followup: { source: "profile", date: "2027-01-02", time: "08:30" },
          },
        ],
        ...fields,
      })
    }) as typeof fetch
    assert.equal((await fetchTriage("test")).hasFollowups, false)
    fields = { followup_timezone: "Asia/Shanghai" }
    const modern = await fetchTriage("test")
    assert.equal(modern.hasFollowups, true)
    assert.deepEqual(modern.patients[0].followup, {
      date: "2027-01-02",
      time: "08:30",
      source: "profile",
      version: null,
    })
    fields.monitoring_date = "invalid"
    assert.equal((await fetchTriage("test")).hasFollowups, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("patient search matches grade tokens exactly, including full-width input", () => {
  const patients = ["IV", "III", "II", "I"].map((currentGrade, i) =>
    makePatient({
      patientId: i + 1,
      patientCode: "#" + (1001 + i),
      currentGrade,
    })
  )
  for (const [i, patient] of patients.entries()) {
    for (const grade of [
      patient.currentGrade.toLowerCase(),
      patient.currentGrade + "级",
      patient.currentGrade + " 级",
      "ⅣⅢⅡⅠ"[i],
    ]) {
      assert.deepEqual(searchClinicalPatients(patients, grade), [patient])
    }
  }
  assert.deepEqual(searchClinicalPatients(patients, "＃１００２　卒中 Ⅲ级"), [
    patients[1],
  ])
  assert.deepEqual(searchClinicalPatients(patients, "ns-1001 REHAB Ⅳ"), [
    patients[0],
  ])
  assert.deepEqual(searchClinicalPatients(patients, "张建国"), [])
  assert.deepEqual(searchClinicalPatients(patients, "#1001 II"), [])
})

test("full search respects its authorized pool and filters before ordering", () => {
  const partial = makePatient({
    patientId: 3,
    patientCode: "#10010",
    pendingTickets: 1,
  })
  const exact = makePatient({ patientId: 1, patientCode: "#1001" })
  const other = makePatient({
    patientId: 2,
    patientCode: "#1002",
    currentGrade: "III",
    pendingTickets: 2,
  })
  const pool = [partial, other, exact]
  const recent = [99, 1, 2, 2]
  const filters = { grade: "", pendingOnly: false }
  assert.deepEqual(patientSearchResults(pool, "", recent, filters), [
    exact,
    other,
    partial,
  ])
  assert.deepEqual(patientSearchResults([partial], "", recent, filters), [
    partial,
  ])
  assert.deepEqual(patientSearchResults(pool, "１００１", recent, filters), [
    exact,
    partial,
    other,
  ])
  assert.deepEqual(patientSearchResults(pool, "#1001", recent, filters), [
    exact,
    partial,
  ])
  assert.deepEqual(
    patientSearchResults(pool, "卒中", recent, {
      grade: "II",
      pendingOnly: true,
    }),
    [partial]
  )
  assert.deepEqual(
    patientSearchResults(pool, "", recent, { grade: "", pendingOnly: true }),
    [other, partial]
  )
  assert.deepEqual(pool, [partial, other, exact])
})
