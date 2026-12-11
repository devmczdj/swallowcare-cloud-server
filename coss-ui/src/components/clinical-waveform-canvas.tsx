import { useEffect, useRef, useState } from "react"
import { Activity, CheckCircle2, FileWarning, ShieldAlert } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardPanel } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  submitWaveformReview,
  waveformSamples,
  type WaveformClipItem,
  type WaveformPayload,
} from "@/lib/clinical-data"
import { cn } from "@/lib/utils"

type ClinicalWaveformCanvasProps = {
  token: string
  waveforms: WaveformPayload
  canReview: boolean
  finalized: boolean
  onReviewed: (message: string) => void
  onAuthExpired: (message: string) => void
  onError: (message: string) => void
}

const LANE_COLORS = ["#0f766e", "#13739a", "#4b5b72", "#82613e"] as const
const LANE_HEIGHT = 76
const CANVAS_WIDTH = 900
const PLOT_HEIGHT = 4 * LANE_HEIGHT

function channelsForClip(clip: WaveformClipItem) {
  const hasVib = (clip.channels.vib_v?.length ?? 0) > 0
  return [
    ["emg1_uv", "SEMG-1 舌骨上肌群", "μV"],
    ["emg2_uv", "SEMG-2 舌骨下肌群", "μV"],
    [
      hasVib ? "vib_v" : "pressure_kpa",
      "Vib. / PVDF 颈部机械振动",
      hasVib ? "V" : "kPa",
    ],
    ["audio_db", "Sound 吞咽声学包络", "dB"],
  ] as const
}

function drawFourChannels(canvas: HTMLCanvasElement, clip: WaveformClipItem) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const scale = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = CANVAS_WIDTH * scale
  canvas.height = PLOT_HEIGHT * scale
  ctx.setTransform(scale, 0, 0, scale, 0, 0)

  const windowSec = clip.windowSec > 0 ? clip.windowSec : 5
  const x = (time: number) => (CANVAS_WIDTH * time) / windowSec

  ctx.fillStyle = "#fffdfb"
  ctx.fillRect(0, 0, CANVAS_WIDTH, PLOT_HEIGHT)

  const cursor = Number.isFinite(clip.cursorSec) ? clip.cursorSec : 2.5
  const bandStart = x(Math.max(0, cursor - 2))
  const bandEnd = x(Math.min(windowSec, cursor + 2))
  ctx.fillStyle = "#e9f5f2"
  ctx.fillRect(bandStart, 0, Math.max(0, bandEnd - bandStart), PLOT_HEIGHT)

  for (let tick = 0; tick <= Math.round(windowSec * 10); tick += 1) {
    ctx.beginPath()
    ctx.strokeStyle = tick % 10 === 0 ? "#c8dbdc" : "#e7eeee"
    const gx = x(tick / 10)
    ctx.moveTo(gx, 0)
    ctx.lineTo(gx, PLOT_HEIGHT)
    ctx.stroke()
  }

  const metrics = clip.eventMetrics
  for (const [row, [key]] of channelsForClip(clip).entries()) {
    const y0 = row * LANE_HEIGHT
    for (const offset of [0, 19, 38, 57]) {
      ctx.beginPath()
      ctx.strokeStyle = offset ? "#e7eeee" : "#c8dbdc"
      ctx.moveTo(0, y0 + offset)
      ctx.lineTo(CANVAS_WIDTH, y0 + offset)
      ctx.stroke()
    }

    const points = waveformSamples(clip, key)
    if (!points.length) {
      ctx.fillStyle = "#50636b"
      ctx.font = "12px system-ui"
      ctx.fillText("无已上传样点", 14, y0 + 43)
      continue
    }

    let min = Infinity
    let max = -Infinity
    for (const { value } of points) {
      if (value < min) min = value
      if (value > max) max = value
    }
    const y = (value: number) =>
      y0 + 64 - (max === min ? 24 : ((value - min) / (max - min)) * 48)

    ctx.beginPath()
    ctx.strokeStyle = LANE_COLORS[row]
    ctx.lineWidth = 1.35
    points.forEach(({ time, value }, index) => {
      if (index === 0) ctx.moveTo(x(time), y(value))
      else ctx.lineTo(x(time), y(value))
    })
    ctx.stroke()
    ctx.lineWidth = 1

    if (
      row === 3 &&
      metrics.wetVoiceSec != null &&
      metrics.wetVoiceSec >= 0 &&
      metrics.wetVoiceSec <= windowSec
    ) {
      const target = metrics.wetVoiceSec
      const nearest = points.reduce((best, pt) =>
        Math.abs(pt.time - target) < Math.abs(best.time - target) ? pt : best
      )
      ctx.strokeStyle = "#b42335"
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(
        x(nearest.time),
        Math.max(y0 + 13, Math.min(y0 + 63, y(nearest.value))),
        11,
        0,
        2 * Math.PI
      )
      ctx.stroke()
      ctx.lineWidth = 1
    }
  }

  const anchors: Array<[number | null, string, number, number, string]> = [
    [metrics.onsetSec, "#0f766e", 0, 2, "sEMG 起动"],
    [metrics.pvdfPeakSec, "#425674", 2, 3, "PVDF 峰值"],
  ]
  for (const [time, color, firstLane, endLane, label] of anchors) {
    if (time == null || !Number.isFinite(time) || time < 0 || time > windowSec) {
      continue
    }
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.setLineDash([4, 3])
    ctx.beginPath()
    ctx.moveTo(x(time), firstLane * LANE_HEIGHT)
    ctx.lineTo(x(time), endLane * LANE_HEIGHT)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.font = "12px system-ui"
    ctx.fillText(label, Math.min(CANVAS_WIDTH - 84, x(time) + 5), firstLane * LANE_HEIGHT + 14)
  }
}

function reviewStatusLabel(status: string): {
  label: string
  variant: "secondary" | "error" | "success" | "outline"
} {
  if (status === "confirmed_high_risk") {
    return { label: "已确认为高危误吸", variant: "error" }
  }
  if (status === "artifact_dismissed" || status === "artifact") {
    return { label: "已剔除为伪影", variant: "outline" }
  }
  if (status === "pending") {
    return { label: "AI 初筛待复核", variant: "secondary" }
  }
  return { label: status, variant: "outline" }
}

function aiCategoryLabel(category: string): string {
  const map: Record<string, string> = {
    delay: "疑似启动延迟",
    wet_voice: "吞咽后湿音",
    wet_cough: "湿咳/误吸警示",
    artifact: "说话/体动伪影",
    normal: "平稳吞咽",
  }
  return map[category] ?? category
}

export function ClinicalWaveformCanvas({
  token,
  waveforms,
  canReview,
  finalized,
  onReviewed,
  onAuthExpired,
  onError,
}: ClinicalWaveformCanvasProps) {
  const [selectedClipId, setSelectedClipId] = useState<number | null>(null)
  const [reviewNote, setReviewNote] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const activeClip =
    waveforms.clips.find((clip) => clip.clipId === selectedClipId) ??
    waveforms.clips[0] ??
    null

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !activeClip) return
    drawFourChannels(canvas, activeClip)
  }, [activeClip])

  async function handleReview(
    decision: "confirmed_high_risk" | "artifact_dismissed"
  ) {
    if (!activeClip || submitting) return
    setSubmitting(true)
    try {
      const result = await submitWaveformReview(token, activeClip.clipId, {
        decision,
        reviewer_note: reviewNote.trim(),
      })
      setReviewNote("")
      onReviewed(
        `切片 ${activeClip.clipCode} 已保存为「${reviewStatusLabel(result.reviewStatus).label}」。`
      )
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : "波形复核提交失败。"
      if (reason instanceof Error && reason.name === "AuthExpiredError") {
        onAuthExpired(message)
      } else {
        onError(message)
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (!waveforms.clips.length) {
    return (
      <Card>
        <CardPanel className="py-10 text-center text-sm text-muted-foreground">
          当前监测会话暂无 5 秒四通道波形切片记录。
        </CardPanel>
      </Card>
    )
  }

  const activeStatus = activeClip ? reviewStatusLabel(activeClip.reviewStatus) : null
  const lanes = activeClip ? channelsForClip(activeClip) : []

  return (
    <Card>
      <CardPanel className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="size-4 text-primary" />
            <h3 className="text-sm font-semibold">四通道 5 秒生理示波</h3>
            <Badge variant="outline">{waveforms.paperSpeedLabel}</Badge>
            <Badge variant="outline">{waveforms.algorithmPlugin}</Badge>
            {waveforms.watermarkLabel && (
              <Badge variant="secondary">{waveforms.watermarkLabel}</Badge>
            )}
          </div>
          <span className="text-[11px] text-muted-foreground">
            会话 {waveforms.sessionCode} · v{waveforms.recomputeVersion}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="波形切片选择">
          {waveforms.clips.map((clip) => {
            const active = clip.clipId === activeClip?.clipId
            return (
              <Button
                key={clip.clipId}
                onClick={() => setSelectedClipId(clip.clipId)}
                size="sm"
                variant={active ? "default" : "outline"}
              >
                <span className="font-mono">#{clip.clipIndex}</span>
                <span>{clip.triggerTimeLabel}</span>
                <span className="text-[11px] opacity-80">
                  {aiCategoryLabel(clip.aiCategory)}
                </span>
              </Button>
            )
          })}
        </div>

        {activeClip && (
          <>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground sm:grid-cols-4">
              {lanes.map(([, label, unit], index) => (
                <div
                  key={label}
                  className="flex items-center gap-1.5 rounded-md border bg-muted/25 px-2.5 py-1.5"
                >
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: LANE_COLORS[index] }}
                  />
                  <span className="truncate font-medium text-foreground">
                    {label}
                  </span>
                  <span className="ms-auto shrink-0 font-mono">{unit}</span>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto rounded-lg border bg-[#fffdfb] p-1">
              <canvas
                aria-label={`${activeClip.clipCode} 四通道波形图`}
                className="block h-auto w-full min-w-[540px]"
                ref={canvasRef}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {activeStatus && (
                <Badge variant={activeStatus.variant}>{activeStatus.label}</Badge>
              )}
              {activeClip.reviewedBySlp && (
                <Badge variant="outline">SLP：{activeClip.reviewedBySlp}</Badge>
              )}
              {activeClip.reviewedByDoctor && (
                <Badge variant="outline">医师：{activeClip.reviewedByDoctor}</Badge>
              )}
              {activeClip.eventMetrics.emdMs != null && (
                <Badge variant="outline" className="font-mono">
                  EMD {activeClip.eventMetrics.emdMs} ms
                </Badge>
              )}
              {activeClip.eventMetrics.wetVoiceHfr != null && (
                <Badge variant="outline" className="font-mono">
                  HFR {activeClip.eventMetrics.wetVoiceHfr.toFixed(2)}
                </Badge>
              )}
              {activeClip.aiSummary && (
                <span className="text-muted-foreground">{activeClip.aiSummary}</span>
              )}
            </div>

            {canReview && (
              <div
                className={cn(
                  "flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-center",
                  finalized && "opacity-75"
                )}
              >
                {finalized ? (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <FileWarning className="size-4 shrink-0 text-warning-foreground" />
                    当前会话版本已签发定稿，仅保留只读复核记录。
                  </p>
                ) : (
                  <>
                    <Input
                      aria-label="切片复核备注"
                      className="flex-1"
                      onChange={(event) => setReviewNote(event.target.value)}
                      placeholder="可选：填写伪影说明或临床复核建议"
                      size="sm"
                      value={reviewNote}
                    />
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        disabled={submitting}
                        onClick={() => void handleReview("confirmed_high_risk")}
                        size="sm"
                        variant="destructive"
                      >
                        <ShieldAlert />
                        确认高危误吸
                      </Button>
                      <Button
                        disabled={submitting}
                        onClick={() => void handleReview("artifact_dismissed")}
                        size="sm"
                        variant="outline"
                      >
                        <CheckCircle2 />
                        剔除说话伪影
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </CardPanel>
    </Card>
  )
}
