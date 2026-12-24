import { formatBeijingDateTime } from "./dashboard-data.ts"
import { validDay } from "./followups.ts"
import { isRecord } from "./live-data.ts"

const slots = ["breakfast", "lunch", "dinner", "snack"] as const
type MealSlot = (typeof slots)[number]

export type MealEntry = {
  time: string | null
  effort: 0 | 1 | 2
  signs: (0 | 1 | 2)[]
  assisted: boolean
}
export type HomeMeal = {
  slot: MealSlot
  done: boolean | null
  entry: MealEntry | null
  invalid: boolean
}
export type HomeCheckin = {
  day: string
  recorded: boolean
  updated: string | null
  meals: HomeMeal[]
  cups: number | null
  cupGoal: number | null
  oralCare: boolean | null
  upright: boolean | null
  sets: number | null
}

function timeOnDay(value: unknown, day: string): string | null {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) ||
    !validDay(value.slice(0, 10)) ||
    !Number.isFinite(Date.parse(value))
  )
    return null
  const local = formatBeijingDateTime(value)
  return local.startsWith(day + " ") ? local.slice(11, 16) : null
}

function report(value: unknown, day: string): MealEntry | null {
  if (!isRecord(value)) return null
  const { effort, signs, helper } = value
  if (
    (effort !== 0 && effort !== 1 && effort !== 2) ||
    (helper !== 0 && helper !== 1) ||
    !Array.isArray(signs) ||
    signs.length < 1 ||
    signs.length > 2 ||
    !signs.every((s) => s === 0 || s === 1 || s === 2) ||
    new Set(signs).size !== signs.length ||
    (signs.includes(2) && signs.length !== 1)
  )
    return null
  return {
    effort,
    signs: [...signs].sort(),
    assisted: helper === 1,
    time: timeOnDay(value.recorded_at_iso, day),
  }
}

function flag(value: unknown) {
  return typeof value === "boolean" ? value : null
}

function integerInRange(
  value: unknown,
  min: number,
  max = Number.MAX_SAFE_INTEGER
): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : null
}

function percent(value: unknown): number | null {
  return typeof value === "number" && value >= 0 && value <= 100 ? value : null
}

export function readHomeAdherence(value: unknown) {
  const row = isRecord(value) ? value : {}
  const daysTracked = integerInRange(row.days_tracked, 0, 14)
  const setsTarget = integerInRange(row.ctar_sets_target, 1)
  const targetVersion = integerInRange(row.target_version, 1)
  const legacy = !("ctar_sets_target" in row)
  return {
    daysTracked,
    setsTarget,
    targetVersion,
    legacy,
    ctarAdherencePct:
      daysTracked && (legacy || setsTarget)
        ? percent(row.ctar_adherence_pct)
        : null,
    oralHygieneRatePct: daysTracked ? percent(row.oral_hygiene_rate_pct) : null,
  }
}

export function readHomeCheckin(
  value: unknown,
  patientId: number
): HomeCheckin | null {
  if (
    !isRecord(value) ||
    value.patient_id !== patientId ||
    value.checkin_timezone !== "Asia/Shanghai" ||
    !validDay(value.checkin_date) ||
    typeof value.has_record !== "boolean"
  )
    return null
  const day = value.checkin_date
  const recorded = value.has_record
  const entries = isRecord(value.meal_entries) ? value.meal_entries : {}
  const meals = slots.map((slot) => {
    const done = recorded ? flag(value[slot + "_done"]) : null
    const entry = done ? report(entries[slot], day) : null
    return {
      slot,
      done,
      entry,
      invalid: done === true && slot in entries && !entry,
    }
  })
  return {
    day,
    recorded,
    meals,
    updated: recorded ? timeOnDay(value.updated_at_iso, day) : null,
    cups: recorded ? integerInRange(value.thickened_cups, 0, 20) : null,
    cupGoal: recorded ? integerInRange(value.thickened_cups_goal, 1) : null,
    oralCare: recorded ? flag(value.oral_hygiene_done) : null,
    upright: recorded ? flag(value.sit_upright_30m) : null,
    sets: recorded ? integerInRange(value.ctar_sets_completed, 0, 10) : null,
  }
}

export type CheckinDay = { day: string; checkin: HomeCheckin | null }

export function readHomeWeek(
  value: unknown,
  patientId: number,
  through: string
): CheckinDay[] | null {
  if (
    !isRecord(value) ||
    value.patient_id !== patientId ||
    value.checkin_timezone !== "Asia/Shanghai" ||
    !validDay(through) ||
    value.end_date !== through ||
    !Array.isArray(value.records) ||
    value.records.length > 7
  )
    return null
  const end = Date.parse(through + "T00:00:00Z")
  const days = Array.from({ length: 7 }, (_, index) =>
    new Date(end - (6 - index) * 86400000).toISOString().slice(0, 10)
  )
  if (value.start_date !== days[0]) return null
  const byDay = new Map<string, HomeCheckin>()
  for (const row of value.records) {
    const entry = readHomeCheckin(row, patientId)
    if (!entry?.recorded || !days.includes(entry.day) || byDay.has(entry.day))
      return null
    byDay.set(entry.day, entry)
  }
  return days.map((day) => ({ day, checkin: byDay.get(day) ?? null }))
}
