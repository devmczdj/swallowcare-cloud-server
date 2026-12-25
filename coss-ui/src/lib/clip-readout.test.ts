import test from "node:test"
import assert from "node:assert/strict"
import type { WaveformClipItem } from "./clinical-data.ts"
import { clipReadout, nearestSample } from "./clip-readout.ts"

const clip: WaveformClipItem = {
  clipId: 2,
  clipIndex: 2,
  clipCode: "A01-1225-C2",
  triggerTimeLabel: "10:30:18",
  cursorSec: 0.42,
  windowSec: 1,
  sampleRateHz: 10,
  peakPressureKpa: null,
  aiCategory: "",
  aiSummary: "",
  reviewStatus: "pending",
  reviewedBySlp: "",
  reviewedByDoctor: "",
  isSimulated: true,
  dataOrigin: "simulated",
  watermarkLabel: "模拟数据",
  eventMetrics: {
    emdMs: null,
    wetVoiceHfr: null,
    onsetSec: 0.12,
    pvdfPeakSec: 0.5,
    wetVoiceSec: null,
  },
  channels: {
    times: [0, 0.12, 0.5, 0.91],
    emg1_uv: [0, -1, 1, 2],
    emg2_uv: [2, 2, 2, 2],
    pressure_kpa: [1, 2, 3, 4],
    audio_db: [-2, 3, 0, 5],
  },
}

test("a cursor uses the closest acquired timestamp, including irregular spacing and signed or zero values", () => {
  const snapshot = structuredClone(clip)
  const result = clipReadout(clip)!
  const index = nearestSample(result.times, 0.11)
  assert.equal(index, 1)
  assert.deepEqual(
    result.lanes.map((l) => l.values[index]),
    [-1, 2, 2, 3]
  )
  assert.deepEqual(
    result.lanes.map((l) => l.unit),
    ["μV", "μV", "kPa", "dB"]
  )
  assert.equal(result.lanes[3].values[2], 0)
  assert.deepEqual(result.lanes[1].y, [50, 50, 50, 50])
  assert.deepEqual(result.position, [0, 0.12, 0.5, 0.91])
  assert.equal(nearestSample(result.times, -1), 0)
  assert.equal(nearestSample(result.times, 10), 3)
  assert.equal(nearestSample([0, 1], 0.5), 0)
  assert.deepEqual(clip, snapshot)
})

test("voltage and pressure keep their own source units and missing time is never invented", () => {
  const channels = { ...clip.channels, vib_v: [-0.07, 0, 0.01, 0.02] }
  const result = clipReadout({ ...clip, channels })!
  assert.equal(result.lanes[2].unit, "V")
  assert.equal(result.lanes[2].values[0], -0.07)
  const timed = { ...clip.channels }
  delete timed.times
  assert.deepEqual(
    clipReadout({ ...clip, channels: timed })!.times,
    [0, 0.1, 0.2, 0.3]
  )
  assert.equal(clipReadout({ ...clip, sampleRateHz: 0, channels: timed }), null)
})

test("misaligned, missing or corrupt samples disable the readout instead of interpolating", () => {
  for (const partial of [
    { audio_db: [] },
    { pressure_kpa: [1, 2, 3] },
    { emg2_uv: [1, 2, NaN, 4] },
    { times: [0, 0.2, 0.2, 0.7] },
    { times: [0.1, 0, 0.2, 0.9] },
    { times: [0, 0.1, 0.5, 1.5] },
  ]) {
    assert.equal(
      clipReadout({ ...clip, channels: { ...clip.channels, ...partial } }),
      null
    )
  }
  assert.equal(clipReadout({ ...clip, windowSec: 0 }), null)
})
