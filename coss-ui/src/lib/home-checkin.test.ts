import assert from "node:assert/strict"
import test from "node:test"
import {
  fetchPatientProfile,
  formatLocalizedCtarSummary,
} from "./clinical-data.ts"
import {
  readHomeAdherence,
  readHomeCheckin,
  readHomeWeek,
} from "./home-checkin.ts"

const day = "2028-03-01"
const entry = {
  effort: 0,
  signs: [2],
  helper: 0,
  recorded_at_iso: "2028-02-29T16:03:10Z",
  recorded_by_user_id: 123,
}
const checkin = {
  patient_id: 5,
  checkin_date: day,
  checkin_timezone: "Asia/Shanghai",
  has_record: true,
  breakfast_done: true,
  lunch_done: true,
  dinner_done: false,
  snack_done: false,
  updated_at_iso: entry.recorded_at_iso,
  thickened_cups: 0,
  thickened_cups_goal: 6,
  sit_upright_30m: false,
  oral_hygiene_done: true,
  ctar_sets_completed: 1,
  meal_entries: { breakfast: entry, dinner: entry },
  revision: "local-test",
}

test("check-ins preserve observed zero, incomplete data and Beijing dates", () => {
  const parsed = readHomeCheckin(checkin, 5)!
  assert.equal(parsed.updated, "00:03")
  assert.equal(parsed.cups, 0)
  assert.equal(parsed.upright, false)
  assert.deepEqual(parsed.meals[0].entry, {
    effort: 0,
    signs: [2],
    assisted: false,
    time: "00:03",
  })
  assert.equal(parsed.meals[1].done, true)
  assert.equal(parsed.meals[1].entry, null)
  assert.equal(parsed.meals[2].entry, null)
  assert(!("revision" in parsed))
  const absent = readHomeCheckin({ ...checkin, has_record: false }, 5)!
  assert.equal(absent.cups, null)
  assert.equal(absent.updated, null)
  assert(absent.meals.every((m) => m.done === null && !m.entry))
  assert.equal(readHomeCheckin(checkin, 3), null)
  assert.equal(
    readHomeCheckin({ ...checkin, checkin_timezone: "UTC" }, 5),
    null
  )
  assert.equal(
    readHomeCheckin({ ...checkin, checkin_date: "2028-02-30" }, 5),
    null
  )
  assert.equal(
    readHomeCheckin({ ...checkin, updated_at_iso: "2028-02-29T15:59:59Z" }, 5)
      ?.updated,
    null
  )
})

test("malformed answers never imply an absence of symptoms", () => {
  for (const change of [
    { signs: [0, 2] },
    { signs: [1, 1] },
    { helper: "1" },
    { signs: [] },
    { signs: [3] },
    { effort: true },
    { helper: 2, effort: 0 },
    { helper: 1, effort: null },
  ]) {
    const parsed = readHomeCheckin(
      { ...checkin, meal_entries: { breakfast: { ...entry, ...change } } },
      5
    )!
    assert.equal(parsed.meals[0].entry, null)
    assert.equal(parsed.meals[0].invalid, true)
  }
  const legacy = readHomeCheckin(
    {
      ...checkin,
      meal_entries: undefined,
      thickened_cups: "0",
      snack_done: "false",
    },
    5
  )!
  assert.equal(legacy.meals[0].entry, null)
  assert.equal(legacy.meals[0].invalid, false)
  assert.equal(legacy.meals[3].done, null)
  assert.equal(legacy.cups, null)
})

test("family observations never contain a subjective score or inherit a follow-up", () => {
  const observed = {
    ...entry,
    effort: null,
    helper: 2,
    family_followup: { alert_id: 7, status: "CLAIMED" },
  }
  const parsed = readHomeCheckin(
    {
      ...checkin,
      snack_done: true,
      meal_entries: { breakfast: observed, snack: observed },
    },
    5
  )!
  assert.deepEqual(parsed.meals[0].entry, {
    effort: null,
    observed: true,
    assisted: false,
    signs: [2],
    time: "00:03",
  })
  assert.equal(parsed.meals[3].invalid, true)
})

test("only the confirmed follow-up status reaches a meal card", () => {
  const parse = (status: unknown, alert_id = 42) =>
    readHomeCheckin(
      {
        ...checkin,
        meal_entries: {
          breakfast: {
            ...entry,
            family_followup: {
              alert_id,
              status,
              claimed_by_name: "redacted",
              resolution_note: "private",
            },
          },
        },
      },
      5
    )!.meals[0].entry!
  for (const state of ["PENDING", "CLAIMED", "RESOLVED"]) {
    assert.deepEqual(parse(state), {
      effort: 0,
      signs: [2],
      assisted: false,
      time: "00:03",
      followup: state,
    })
  }
  assert.equal(parse("CLOSED").followup, undefined)
  assert.equal(parse("RESOLVED", 0).followup, undefined)
})

test("a seven-day window rejects stale, duplicate and foreign records and keeps gaps", () => {
  const week = {
    patient_id: 5,
    checkin_timezone: "Asia/Shanghai",
    start_date: "2028-02-24",
    end_date: day,
    records: [checkin],
  }
  const days = readHomeWeek(week, 5, day)!
  assert.equal(days.length, 7)
  assert.deepEqual(days[5], { day: "2028-02-29", checkin: null })
  assert.equal(days[6].checkin?.cups, 0)
  assert.equal(
    readHomeWeek({ ...week, records: [checkin, checkin] }, 5, day),
    null
  )
  assert.equal(
    readHomeWeek({ ...week, records: [{ ...checkin, patient_id: 3 }] }, 5, day),
    null
  )
  assert.equal(readHomeWeek(week, 5, "2028-03-02"), null)
  assert.equal(
    readHomeWeek({ ...week, start_date: "2028-02-23" }, 5, day),
    null
  )
})

test("adherence uses a current target only when known and keeps legacy rates", () => {
  const data = {
    days_tracked: 2,
    ctar_adherence_pct: 0,
    oral_hygiene_rate_pct: 50,
  }
  assert.equal(
    readHomeAdherence({ ...data, ctar_sets_target: null }).ctarAdherencePct,
    null
  )
  assert.equal(
    readHomeAdherence({ ...data, ctar_sets_target: 3 }).ctarAdherencePct,
    0
  )
  assert.equal(
    readHomeAdherence({ ...data, days_tracked: 0 }).oralHygieneRatePct,
    null
  )
  assert.equal(readHomeAdherence(data).ctarAdherencePct, 0)
  assert.equal(
    formatLocalizedCtarSummary("3组×5次(5s)"),
    "每日 3 组 × 5 次（保持 5s）"
  )
})

test("a chart never substitutes a requested ID for a different patient", async () => {
  const saved = globalThis.fetch
  try {
    globalThis.fetch = async () =>
      Response.json({ patient: { patient_id: 9 }, today_checkin: checkin })
    await assert.rejects(fetchPatientProfile("test", 5), /编号不一致/)
    globalThis.fetch = async () =>
      Response.json({
        patient: { patient_id: 5 },
        today_checkin: { ...checkin, patient_id: 9 },
      })
    assert.equal((await fetchPatientProfile("test", 5)).todayCheckin, null)
    globalThis.fetch = async () => Response.json({ patient: { patient_id: 5 } })
    assert.equal((await fetchPatientProfile("test", 5)).todayCheckin, null)
  } finally {
    globalThis.fetch = saved
  }
})
