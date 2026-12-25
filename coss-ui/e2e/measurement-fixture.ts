// Test fixture for the throwaway clinical seed. Never imported by application code.
import type { Page } from "@playwright/test"

export function measurements() {
  const single = {
    task_code: "water.single",
    task_label: "单次饮水",
    dose_ml: 5 as number | null,
    condition_code: "seated",
    condition_label: "坐位",
    quality_passed: true,
    event_definition: "DEMO-START-END-01",
    algorithm_version: "ws_dsp_v1.2.0",
    is_simulated: true,
    data_origin: "simulated",
    watermark_label: "[模拟数据 · 仅供联调演示]",
    review_status: "pending",
    waveform_available: false,
  }
  function row(
    id: number,
    day: number,
    valid: number | null,
    mean: number | null
  ) {
    return {
      ...single,
      session_id: id,
      session_code: `A01-12${day}`,
      started_at: `2026-12-${day}T02:30:00Z`,
      valid_event_count: valid,
      mean_event_duration_s: mean,
    }
  }
  // IDs 3–6 belong to the same seeded subject. Only 6 owns waveform clips.
  return [
    { ...row(6, 25, 4, 1.1), waveform_available: true },
    { ...row(5, 23, null, null), quality_passed: false },
    {
      ...row(4, 21, 8, 0.95),
      task_code: "water.sequential",
      task_label: "连续饮水",
      dose_ml: null,
    },
    row(3, 18, 5, 1.2),
  ]
}

export async function installMeasurements(page: Page, lang = "zh") {
  const records = measurements()
  const identity = {
    patient_code: "A01",
    masked_name: lang === "en" ? "Participant" : "受试者",
    surname_badge: "A",
    diagnosis: "",
    current_grade: null,
    current_fois: null,
  }
  await page.route("**/api/v1/hospital/**", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      !["http://127.0.0.1:18768", "http://127.0.0.1:4173"].includes(url.origin)
    ) {
      return route.abort()
    }
    if (request.method() !== "GET")
      return route.fulfill({
        status: 403,
        json: { detail: "Read-only fixture" },
      })
    const { pathname } = url
    if (!/\/(profile|assessment|triage|waveforms)$/.test(pathname))
      return route.fallback()
    const response = await route.fetch({ maxRedirects: 0 })
    if (!response.ok()) return route.fulfill({ response })
    const data = await response.json()
    if (pathname.endsWith("/triage")) {
      const person = data.patients.find(
        (p: { patient_code: string }) => p.patient_code === "#1001"
      )
      if (person?.latest_is_simulated === true) Object.assign(person, identity)
    } else if (
      pathname.endsWith("/profile") &&
      data.patient.patient_code === "#1001"
    ) {
      if (
        !records.every((row) =>
          data.session_history.some(
            (s: { session_id: number; is_simulated: boolean }) =>
              s.session_id === row.session_id && s.is_simulated === true
          )
        )
      )
        throw new Error("Expected the isolated clinical seed.")
      Object.assign(data.patient, identity)
      data.session_history = records
      data.session_history_complete = true
    } else if (data.patient_code === "#1001" && data.is_simulated === true) {
      if (pathname.endsWith("/assessment")) {
        // Don't re-label older assessment values or export an unrelated opinion.
        return route.fulfill({ status: 404, json: {} })
      }
      const row = records.find(
        (measurement) => measurement.session_id === data.session_id
      )
      if (!row) throw new Error("Unexpected measurement")
      Object.assign(data, identity, { session_code: row.session_code })
      if (pathname.endsWith("/waveforms")) {
        if (!row.waveform_available)
          throw new Error("No waveform for this fixture row")
        // Keep the actual seeded four channels and event metrics on their owner.
        for (const clip of data.clips) {
          clip.trigger_time_label = `10:30:${String(clip.clip_index * 9).padStart(2, "0")}`
          clip.clip_code = `${row.session_code}-C${clip.clip_index}`
        }
      }
    }
    await route.fulfill({ response, json: data })
  })
  return records
}
