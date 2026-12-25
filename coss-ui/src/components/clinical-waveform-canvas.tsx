import { useEffect, useRef, useState } from "react"
import {
  Activity,
  CheckCircle2,
  FileCheck2,
  FileWarning,
  History,
  ShieldAlert,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardPanel } from "@/components/ui/card"
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  RULE_AI_CATEGORIES,
  submitSessionFinalSignoff,
  submitWaveformReview,
  waveformSamples,
  type FinalReportInfo,
  type ReviewAuditItem,
  type WaveformClipItem,
  type WaveformPayload,
} from "@/lib/clinical-data"
import { cn } from "@/lib/utils"
import { translate } from "@/i18n"

type ClinicalWaveformCanvasProps = {
  token: string
  waveforms: WaveformPayload
  canReview: boolean
  canFinalize?: boolean
  finalized: boolean
  finalReport?: FinalReportInfo | null
  auditEntries?: ReviewAuditItem[]
  onReviewed: (message: string) => void
  onAuthExpired: (message: string) => void
  onError: (message: string) => void
}

const LANE_COLORS = ["#0f766e", "#13739a", "#4b5b72", "#82613e"] as const
const LANE_VARS = [
  "--waveform-lane-1",
  "--waveform-lane-2",
  "--waveform-lane-3",
  "--waveform-lane-4",
] as const
const LANE_HEIGHT = 76
const CANVAS_WIDTH = 900
const PLOT_HEIGHT = 4 * LANE_HEIGHT

function channelsForClip(clip: WaveformClipItem) {
  const hasVib = (clip.channels.vib_v?.length ?? 0) > 0
  return [
    ["emg1_uv", translate("SEMG-1 舌骨上肌群"), "μV"],
    ["emg2_uv", translate("SEMG-2 舌骨下肌群"), "μV"],
    [
      hasVib ? "vib_v" : "pressure_kpa",
      translate("Vib. / PVDF 颈部机械振动"),
      hasVib ? "V" : "kPa",
    ],
    ["audio_db", translate("Sound 吞咽声学包络"), "dB"],
  ] as const
}

function drawFourChannels(canvas: HTMLCanvasElement, clip: WaveformClipItem) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const css = getComputedStyle(canvas)
  const pick = (name: string, fallback: string) =>
    css.getPropertyValue(name).trim() || fallback
  const scale = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = CANVAS_WIDTH * scale
  canvas.height = PLOT_HEIGHT * scale
  ctx.setTransform(scale, 0, 0, scale, 0, 0)

  const windowSec = clip.windowSec > 0 ? clip.windowSec : 5
  const x = (time: number) => (CANVAS_WIDTH * time) / windowSec

  ctx.fillStyle = pick("--waveform-bg", "#fffdfb")
  ctx.fillRect(0, 0, CANVAS_WIDTH, PLOT_HEIGHT)

  const cursor = Number.isFinite(clip.cursorSec) ? clip.cursorSec : 2.5
  const bandStart = x(Math.max(0, cursor - 2))
  const bandEnd = x(Math.min(windowSec, cursor + 2))
  ctx.fillStyle = pick("--waveform-band", "#e9f5f2")
  ctx.fillRect(bandStart, 0, Math.max(0, bandEnd - bandStart), PLOT_HEIGHT)

  for (let tick = 0; tick <= Math.round(windowSec * 10); tick += 1) {
    ctx.beginPath()
    ctx.strokeStyle =
      tick % 10 === 0
        ? pick("--waveform-grid-major", "#c8dbdc")
        : pick("--waveform-grid-minor", "#e7eeee")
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
      ctx.strokeStyle = offset
        ? pick("--waveform-grid-minor", "#e7eeee")
        : pick("--waveform-grid-major", "#c8dbdc")
      ctx.moveTo(0, y0 + offset)
      ctx.lineTo(CANVAS_WIDTH, y0 + offset)
      ctx.stroke()
    }

    const points = waveformSamples(clip, key)
    if (!points.length) {
      ctx.fillStyle = pick("--waveform-axis", "#50636b")
      ctx.font = "12px system-ui"
      ctx.fillText(translate("无已上传样点"), 14, y0 + 43)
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
    ctx.strokeStyle = pick(LANE_VARS[row], LANE_COLORS[row])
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
      ctx.strokeStyle = pick("--waveform-alert", "#b42335")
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
    [
      metrics.onsetSec,
      pick("--waveform-anchor-1", "#0f766e"),
      0,
      2,
      translate("sEMG 起动"),
    ],
    [
      metrics.pvdfPeakSec,
      pick("--waveform-anchor-2", "#425674"),
      2,
      3,
      translate("PVDF 峰值"),
    ],
  ]
  for (const [time, color, firstLane, endLane, label] of anchors) {
    if (
      time == null ||
      !Number.isFinite(time) ||
      time < 0 ||
      time > windowSec
    ) {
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
    ctx.fillText(
      label,
      Math.min(CANVAS_WIDTH - 84, x(time) + 5),
      firstLane * LANE_HEIGHT + 14
    )
  }
}

function reviewStatusLabel(status: string): {
  label: string
  variant: "secondary" | "error" | "success" | "outline"
} {
  if (status === "confirmed_high_risk") {
    return { label: translate("已确认为高危误吸"), variant: "error" }
  }
  if (status === "artifact_dismissed" || status === "artifact") {
    return { label: translate("已剔除为伪影"), variant: "outline" }
  }
  if (status === "pending") {
    return { label: translate("AI 初筛待复核"), variant: "secondary" }
  }
  return { label: status, variant: "outline" }
}

function aiCategoryLabel(category: string): string {
  const map: Record<string, string> = {
    delay: translate("疑似启动延迟"),
    wet_voice: translate("吞咽后湿音"),
    wet_cough: translate("湿咳/误吸警示"),
    artifact: translate("说话/体动伪影"),
    normal: translate("平稳吞咽"),
  }
  return map[category] ?? category
}

export function ClinicalWaveformCanvas({
  token,
  waveforms,
  canReview,
  canFinalize = false,
  finalized,
  finalReport,
  auditEntries = [],
  onReviewed,
  onAuthExpired,
  onError,
}: ClinicalWaveformCanvasProps) {
  const [selectedClipId, setSelectedClipId] = useState<number | null>(null)
  const [reviewNote, setReviewNote] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [signoffOpen, setSignoffOpen] = useState(false)
  const [signoffOpinion, setSignoffOpinion] = useState("")
  const [resolutions, setResolutions] = useState<
    Record<number, "accept" | "reject">
  >({})
  const [signingOff, setSigningOff] = useState(false)
  const [themeVersion, setThemeVersion] = useState(0)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const ruleClips = waveforms.clips.filter((clip) =>
    RULE_AI_CATEGORIES.has(clip.aiCategory)
  )

  function openSignoffDialog() {
    const initial: Record<number, "accept" | "reject"> = {}
    for (const clip of ruleClips) {
      initial[clip.clipId] =
        clip.reviewStatus === "artifact_dismissed" ||
        clip.reviewStatus === "artifact"
          ? "reject"
          : "accept"
    }
    setResolutions(initial)
    setSignoffOpinion("")
    setSignoffOpen(true)
  }

  async function handleFinalSignoff() {
    if (signingOff) return
    setSigningOff(true)
    try {
      const signed = await submitSessionFinalSignoff(
        token,
        waveforms.sessionId,
        {
          opinion: signoffOpinion.trim(),
          resolutions: ruleClips.map((clip) => ({
            clip_id: clip.clipId,
            decision: resolutions[clip.clipId] ?? "accept",
          })),
        }
      )
      setSignoffOpen(false)
      onReviewed(
        translate(
          "会话 {{sessionCode}} v{{recomputeVersion}} 已签发临床定稿（{{signedBy}}）。",
          {
            sessionCode: waveforms.sessionCode,
            recomputeVersion: signed.recomputeVersion,
            signedBy: signed.signedBy,
          }
        )
      )
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : translate("临床定稿签发失败。")
      if (reason instanceof Error && reason.name === "AuthExpiredError") {
        onAuthExpired(message)
      } else {
        onError(message)
      }
    } finally {
      setSigningOff(false)
    }
  }

  const activeClip =
    waveforms.clips.find((clip) => clip.clipId === selectedClipId) ??
    waveforms.clips[0] ??
    null

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !activeClip) return
    drawFourChannels(canvas, activeClip)
  }, [activeClip, themeVersion])

  useEffect(() => {
    const observer = new MutationObserver(() => setThemeVersion((v) => v + 1))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    })
    return () => observer.disconnect()
  }, [])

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
        translate("切片 {{clipCode}} 已保存为「{{label}}」。", {
          clipCode: activeClip.clipCode,
          label: reviewStatusLabel(result.reviewStatus).label,
        })
      )
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : translate("波形复核提交失败。")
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
          {translate("当前监测会话暂无 5 秒四通道波形切片记录。")}
        </CardPanel>
      </Card>
    )
  }

  const activeStatus = activeClip
    ? reviewStatusLabel(activeClip.reviewStatus)
    : null
  const lanes = activeClip ? channelsForClip(activeClip) : []

  return (
    <Card>
      <CardPanel className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="size-4 text-primary" />
            <h3 className="text-sm font-semibold">
              {translate("四通道 5 秒生理示波")}
            </h3>
            <Badge variant="outline">{waveforms.paperSpeedLabel}</Badge>
            <Badge variant="outline">{waveforms.algorithmPlugin}</Badge>
            {waveforms.watermarkLabel && (
              <Badge variant="secondary">
                {translate(waveforms.watermarkLabel)}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-muted-foreground">
              {translate("会话 {{sessionCode}}· v{{recomputeVersion}}", {
                sessionCode: waveforms.sessionCode,
                recomputeVersion: waveforms.recomputeVersion,
              })}
            </span>
            {canFinalize && !finalized && !finalReport && (
              <Button onClick={openSignoffDialog} size="xs" variant="outline">
                <FileCheck2 />
                {translate("临床定稿签发")}
              </Button>
            )}
          </div>
        </div>

        {finalReport && (
          <div className="rounded-lg border border-success/30 bg-success/8 px-3 py-2 text-xs leading-5">
            <div className="flex flex-wrap items-center gap-2 font-medium text-success-foreground">
              <FileCheck2 className="size-4 shrink-0" />
              <span>
                {translate("已签发临床定稿 · {{signedBy}}（{{signedAt}}）", {
                  signedBy: finalReport.signedBy,
                  signedAt: finalReport.signedAt,
                })}
              </span>
              <Badge className="font-mono" size="sm" variant="outline">
                v{finalReport.recomputeVersion}
              </Badge>
            </div>
            {finalReport.opinion && (
              <p className="mt-1 text-foreground">
                {translate("定稿意见：{{opinion}}", {
                  opinion: finalReport.opinion,
                })}
              </p>
            )}
            {finalReport.filename && (
              <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                {translate("归档文件：{{filename}}", {
                  filename: finalReport.filename,
                })}
              </p>
            )}
          </div>
        )}

        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label={translate("波形切片选择")}
        >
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
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground @5xl:grid-cols-4">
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
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere] text-foreground">
                    {label}
                  </span>
                  <span className="ms-auto shrink-0 font-mono">{unit}</span>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto rounded-lg border bg-[var(--waveform-bg)] p-1">
              <canvas
                aria-label={translate("{{clipCode}} 四通道波形图", {
                  clipCode: activeClip.clipCode,
                })}
                className="block h-auto w-full min-w-[540px]"
                ref={canvasRef}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {activeStatus && (
                <Badge variant={activeStatus.variant}>
                  {activeStatus.label}
                </Badge>
              )}
              {activeClip.reviewedBySlp && (
                <Badge variant="outline">SLP：{activeClip.reviewedBySlp}</Badge>
              )}
              {activeClip.reviewedByDoctor && (
                <Badge variant="outline">
                  {translate("医师：{{reviewedByDoctor}}", {
                    reviewedByDoctor: activeClip.reviewedByDoctor,
                  })}
                </Badge>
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
                <span className="text-muted-foreground">
                  {activeClip.isSimulated
                    ? translate(activeClip.aiSummary)
                    : activeClip.aiSummary}
                </span>
              )}
            </div>

            {canReview && (
              <div
                className={cn(
                  "flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 @3xl:flex-row @3xl:items-center",
                  finalized && "opacity-75"
                )}
              >
                {finalized ? (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <FileWarning className="size-4 shrink-0 text-warning-foreground" />
                    {translate("当前会话版本已签发定稿，仅保留只读复核记录。")}
                  </p>
                ) : (
                  <>
                    <Input
                      aria-label={translate("切片复核备注")}
                      className="flex-1"
                      onChange={(event) => setReviewNote(event.target.value)}
                      placeholder={translate(
                        "可选：填写伪影说明或临床复核建议"
                      )}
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
                        {translate("确认高危误吸")}
                      </Button>
                      <Button
                        disabled={submitting}
                        onClick={() => void handleReview("artifact_dismissed")}
                        size="sm"
                        variant="outline"
                      >
                        <CheckCircle2 />
                        {translate("剔除说话伪影")}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            <details className="rounded-lg border bg-muted/20 px-3 py-2 text-xs">
              <summary className="flex cursor-pointer items-center gap-1.5 font-medium select-none">
                <History className="size-3.5 text-muted-foreground" />
                <span>
                  {translate("复核审计流水（{{length}}条）", {
                    length: auditEntries.length,
                  })}
                </span>
              </summary>
              {auditEntries.length === 0 ? (
                <p className="mt-2 text-[11px] text-muted-foreground">
                  {translate("当前会话尚无双签波形复核留痕记录。")}
                </p>
              ) : (
                <ul className="mt-2 space-y-1.5 border-t pt-2">
                  {auditEntries.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-baseline justify-between gap-2 text-[11px]"
                    >
                      <span>
                        <span className="font-medium text-foreground">
                          {entry.reviewerName}
                        </span>
                        <span className="mx-1 text-muted-foreground">·</span>
                        <span className="font-mono">{entry.clipCode}</span>
                        <span className="mx-1 text-muted-foreground">·</span>
                        <span>
                          {reviewStatusLabel(entry.fromStatus).label} →{" "}
                          {reviewStatusLabel(entry.toStatus).label}
                        </span>
                        {entry.reviewerNote && (
                          <span className="ms-1.5 text-muted-foreground">
                            （{entry.reviewerNote}）
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-muted-foreground">
                        {entry.createdAt}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </details>
          </>
        )}
      </CardPanel>

      <Dialog onOpenChange={setSignoffOpen} open={signoffOpen}>
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {translate("临床定稿签发（v{{recomputeVersion}}）", {
                recomputeVersion: waveforms.recomputeVersion,
              })}
            </DialogTitle>
            <DialogDescription>
              {translate(
                "确认全部算法提示切片的处置结果并写入不可篡改审计账本；签发后本版本不可修改切片结论。"
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4" scrollFade={false}>
            {ruleClips.length === 0 ? (
              <p className="rounded-lg border bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
                {translate(
                  "当前会话无规则预警待处置切片，可直接填写定稿意见并签发。"
                )}
              </p>
            ) : (
              <div className="space-y-2">
                <Label>
                  {translate("算法提示切片处置（共 {{length}}条规则项）", {
                    length: ruleClips.length,
                  })}
                </Label>
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {ruleClips.map((clip) => {
                    const decision = resolutions[clip.clipId] ?? "accept"
                    return (
                      <div
                        key={clip.clipId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium">
                            #{clip.clipIndex} · {clip.triggerTimeLabel} ·{" "}
                            {aiCategoryLabel(clip.aiCategory)}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {clip.clipCode} ·{" "}
                            {reviewStatusLabel(clip.reviewStatus).label}
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <Button
                            onClick={() =>
                              setResolutions((prev) => ({
                                ...prev,
                                [clip.clipId]: "accept",
                              }))
                            }
                            size="xs"
                            type="button"
                            variant={
                              decision === "accept" ? "default" : "outline"
                            }
                          >
                            {translate("接受提示")}
                          </Button>
                          <Button
                            onClick={() =>
                              setResolutions((prev) => ({
                                ...prev,
                                [clip.clipId]: "reject",
                              }))
                            }
                            size="xs"
                            type="button"
                            variant={
                              decision === "reject" ? "destructive" : "outline"
                            }
                          >
                            {translate("拒绝/伪影")}
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="final-signoff-opinion">
                {translate("临床定稿复核意见")}
              </Label>
              <Textarea
                id="final-signoff-opinion"
                onChange={(event) => setSignoffOpinion(event.target.value)}
                placeholder={translate(
                  "例如：结合床旁 V-VST 与四通道示波，建议维持 IDDSI 2 级并 1 周后复诊。"
                )}
                rows={3}
                value={signoffOpinion}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              {translate("取消")}
            </DialogClose>
            <Button
              loading={signingOff}
              onClick={() => void handleFinalSignoff()}
            >
              <FileCheck2 />
              {translate("确认签发定稿")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </Card>
  )
}
