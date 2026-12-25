import { useEffect, useMemo, useState } from "react"

import {
  fetchPatientAssessment,
  fetchReviewAudit,
  fetchSessionWaveforms,
  isProfessionalReviewer,
  waveformSamples,
  type PatientAssessment,
  type ReviewAuditItem,
  type WaveformPayload,
} from "@/lib/clinical-data"
import { AuthExpiredError } from "@/lib/live-data"
import {
  MeasurementMismatch,
  type SessionHistoryItem,
} from "@/lib/measurement-report"

type DetailStatus = "ready" | "missing" | "error" | "unverified"
type AssessmentResult = {
  status: DetailStatus
  value: PatientAssessment | null
}
type WaveformResult = {
  status: DetailStatus | "incomplete"
  value: WaveformPayload | null
  audit: ReviewAuditItem[]
}

// Never pass an empty or partial four-channel trace to a plotting component.
// Keep the complete set of clips together for the existing review workflow.
function hasSignals(waves: WaveformPayload) {
  return (
    waves.clips.length > 0 &&
    waves.clips.every((clip) =>
      [
        "emg1_uv",
        "emg2_uv",
        clip.channels.vib_v?.length ? "vib_v" : "pressure_kpa",
        "audio_db",
      ].every((key) => {
        const samples = waveformSamples(clip, key)
        return (
          samples.length >= 2 &&
          samples.length === clip.channels[key]?.length &&
          samples.every(
            (sample, index) =>
              index === 0 || sample.time > samples[index - 1].time
          )
        )
      })
    )
  )
}

export function useMeasurementDetails({
  token,
  role,
  patientCode,
  measurement,
  latest,
  reloadSeq,
  onAuthExpired,
}: {
  token: string
  role: string
  patientCode: string
  measurement: SessionHistoryItem | null
  latest: boolean
  reloadSeq: number
  onAuthExpired: (message: string) => void
}) {
  const {
    patientId,
    sessionId,
    sessionCode,
    algorithmVersion,
    dataOrigin,
    isSimulated,
    waveformAvailable,
  } = measurement ?? {}
  // Scope changes synchronously invalidate every prior response, including the
  // render before effect cleanup. Refreshing today's check-in preserves the scope.
  const scope = useMemo(
    () => ({
      identity:
        patientId && sessionId
          ? {
              patientId,
              patientCode,
              sessionId,
              sessionCode: sessionCode ?? "",
              algorithmVersion: algorithmVersion ?? "",
              dataOrigin: dataOrigin ?? "",
              isSimulated: isSimulated ?? null,
            }
          : null,
      token,
      role,
      latest,
      waveformAvailable,
      reloadSeq,
    }),
    [
      patientId,
      patientCode,
      sessionId,
      sessionCode,
      algorithmVersion,
      dataOrigin,
      isSimulated,
      token,
      role,
      latest,
      waveformAvailable,
      reloadSeq,
    ]
  )
  const [assessment, setAssessment] = useState<
    (AssessmentResult & { scope: typeof scope }) | null
  >(null)
  const [waves, setWaves] = useState<
    (WaveformResult & { scope: typeof scope }) | null
  >(null)

  useEffect(() => {
    const { identity, token, role, latest, waveformAvailable } = scope
    if (!identity) return
    const professional = isProfessionalReviewer(role)
    let active = true
    function failure(reason: unknown) {
      if (active && reason instanceof AuthExpiredError)
        onAuthExpired(reason.message)
      return reason instanceof MeasurementMismatch ? "unverified" : "error"
    }
    // The unscoped assessment endpoint only represents the latest measurement.
    // A nurse selecting older history must never inherit that assessment.
    if (professional || latest) {
      void fetchPatientAssessment(
        token,
        identity.patientId,
        professional ? identity.sessionId : null,
        identity
      )
        .then((value) => {
          if (active)
            setAssessment({ scope, value, status: value ? "ready" : "missing" })
        })
        .catch((reason) => {
          if (active)
            setAssessment({ scope, value: null, status: failure(reason) })
        })
    }

    if (waveformAvailable !== false) {
      void fetchSessionWaveforms(
        token,
        identity.sessionId,
        professional,
        identity
      )
        .then(async (value) => {
          if (!active) return
          if (!value || !hasSignals(value)) {
            setWaves({
              scope,
              status: value?.clips.length ? "incomplete" : "missing",
              value: null,
              audit: [],
            })
            return
          }
          const codes = new Set(value.clips.map((clip) => clip.clipCode))
          const audit = await fetchReviewAudit(
            token,
            identity.sessionId,
            professional
          ).catch((reason) => {
            if (reason instanceof AuthExpiredError) throw reason
            return []
          })
          if (active)
            setWaves({
              scope,
              status: "ready",
              value,
              audit: audit.filter((entry) => codes.has(entry.clipCode)),
            })
        })
        .catch((reason) => {
          if (active)
            setWaves({ scope, status: failure(reason), value: null, audit: [] })
        })
    }
    return () => {
      active = false
    }
  }, [scope, onAuthExpired])

  const current = assessment?.scope === scope ? assessment : null
  const signal = waves?.scope === scope ? waves : null
  const skipAssessment =
    !measurement || (!latest && !isProfessionalReviewer(role))
  const skipWaves = !measurement || waveformAvailable === false
  const versionConflict =
    current?.value &&
    signal?.value &&
    current.value.recomputeVersion !== signal.value.recomputeVersion
  return {
    assessment: versionConflict ? null : (current?.value ?? null),
    assessmentStatus: versionConflict
      ? "unverified"
      : (current?.status ?? (skipAssessment ? "missing" : "loading")),
    waveforms: versionConflict ? null : (signal?.value ?? null),
    waveformStatus: versionConflict
      ? "unverified"
      : (signal?.status ?? (skipWaves ? "missing" : "loading")),
    reviewAudit: versionConflict ? [] : (signal?.audit ?? []),
  }
}
