import type { TriagePatient } from "./clinical-data.ts"

export type FollowupPlan = {
  date: string | null
  time: string | null
  source: "prescription" | "profile"
  version: number | null
}

export type FollowupRange = "upcoming" | "past" | "verify" | "unscheduled"
export type FollowupView = {
  range: FollowupRange
  day: string
  query: string
  page: number
}

export const initialFollowupView: FollowupView = {
  range: "upcoming",
  day: "",
  query: "",
  page: 1,
}

// Treat dates as civil days in the server's calendar. Browser time zones and
// daylight saving must never move a plan into another day.
export function validDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false
  const date = new Date(value + "T00:00:00Z")
  return (
    !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
  )
}

export function normalizeFollowup(value: unknown): FollowupPlan | null {
  if (!value || typeof value !== "object") return null
  const plan = value as Record<string, unknown>
  if (plan.source !== "prescription" && plan.source !== "profile") return null
  const date = validDay(plan.date) ? plan.date : null
  const time =
    date &&
    typeof plan.time === "string" &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time)
      ? plan.time
      : null
  return {
    date,
    time,
    source: plan.source,
    version:
      typeof plan.version === "number" &&
      Number.isSafeInteger(plan.version) &&
      plan.version > 0
        ? plan.version
        : null,
  }
}

export function followupRange(
  plan: FollowupPlan | null,
  today: string
): FollowupRange {
  if (!plan) return "unscheduled"
  if (!plan.date) return "verify"
  return plan.date < today ? "past" : "upcoming"
}

export function followupAgenda(
  patients: TriagePatient[],
  today: string,
  view: FollowupView
) {
  const counts: Record<FollowupRange, number> = {
    upcoming: 0,
    past: 0,
    verify: 0,
    unscheduled: 0,
  }
  const booked = new Map<string, number>()
  const matches = patients.filter(({ followup }) => {
    const range = followupRange(followup, today)
    counts[range] += 1
    if (followup?.date)
      booked.set(followup.date, (booked.get(followup.date) ?? 0) + 1)
    return view.day ? followup?.date === view.day : range === view.range
  })
  matches.sort((a, b) => {
    const left = a.followup
    const right = b.followup
    if (left?.date && right?.date) {
      const order = left.date.localeCompare(right.date)
      if (order) return view.range === "past" ? -order : order
      const byTime = (left.time ?? "24:00").localeCompare(right.time ?? "24:00")
      if (byTime) return byTime
    }
    return a.patientCode.localeCompare(b.patientCode, "en", { numeric: true })
  })
  const anchor = Date.parse(today + "T00:00:00Z")
  const selected = Date.parse((view.day || today) + "T00:00:00Z")
  const weekOffset = Math.floor((selected - anchor) / (7 * 86400000))
  const start = anchor + weekOffset * 7 * 86400000
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start + index * 86400000).toISOString().slice(0, 10)
    return { day, count: booked.get(day) ?? 0 }
  })
  return { counts, days, matches }
}
