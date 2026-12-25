import { waveformSamples, type WaveformClipItem } from "./clinical-data.ts"

// The cursor can land only on an actual sample shared by all four channels.
// It has no connection to markers, review notes, or the decision endpoints.
export function clipReadout(clip: WaveformClipItem) {
  if (!Number.isFinite(clip.windowSec) || clip.windowSec <= 0) return null
  const vibration = !!clip.channels.vib_v?.length
  const channels = [
    ["emg1_uv", "SEMG-1 舌骨上肌群", "μV"],
    ["emg2_uv", "SEMG-2 舌骨下肌群", "μV"],
    vibration
      ? ["vib_v", "Vib. / PVDF 颈部机械振动", "V"]
      : ["pressure_kpa", "Vib. / PVDF 颈部机械振动", "kPa"],
    ["audio_db", "Sound 吞咽声学包络", "dB"],
  ] as const
  const rows = channels.map(([key, label, unit]) => ({
    key,
    label,
    unit,
    points: waveformSamples(clip, key),
  }))
  const times = rows[0].points.map((p) => p.time)
  if (
    times.length < 2 ||
    times.some((t, i) => i > 0 && t <= times[i - 1]) ||
    rows.some(
      ({ key, points }) =>
        points.length !== times.length ||
        points.length !== clip.channels[key]?.length ||
        points.some(({ time }, i) => time !== times[i])
    )
  )
    return null

  const position = times.map((t) => t / clip.windowSec)
  const lanes = rows.map(({ key, label, unit, points }) => {
    // Scale only the drawing. Readouts retain the original numeric samples.
    const values = points.map((p) => p.value)
    const lo = values.reduce((a, b) => Math.min(a, b))
    const hi = values.reduce((a, b) => Math.max(a, b))
    const y = values.map((n) =>
      hi === lo ? 50 : 86 - (72 * (n - lo)) / (hi - lo)
    )
    const path = y
      .map((level, i) => `${i === 0 ? "M" : "L"}${position[i] * 1000} ${level}`)
      .join(" ")
    return { key, label, unit, values, y, path }
  })
  return { times, position, lanes }
}

export function nearestSample(times: readonly number[], seconds: number) {
  let low = 0,
    high = times.length - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (times[mid] < seconds) low = mid + 1
    else high = mid
  }
  return low > 0 && seconds - times[low - 1] <= times[low] - seconds
    ? low - 1
    : low
}
