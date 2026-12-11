import { useState, type FormEvent } from "react"
import { ArrowRight, CheckCircle2, ClipboardCheck, Pill, Ticket, X } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useMediaQuery } from "@/hooks/use-media-query"
import {
  defaultFollowupDateTime,
  issuePrescription,
  replyMdtTicket,
  submitVvstFois,
  submitWstScale,
  type MdtTicketItem,
  type PrescriptionIssueResult,
  type VvstFoisSubmitResult,
  type WstSubmitResult,
} from "@/lib/clinical-data"
import { AuthExpiredError } from "@/lib/live-data"

export type WorkspaceMode = "wst" | "vvst" | "prescription" | "ticket"

export type PrescriptionPrefill = {
  iddsiLiquidLevel?: number
  bolusLimitMl?: number
}

type ClinicalWorkspaceDrawerProps = {
  open: boolean
  mode: WorkspaceMode
  token: string
  patientId: number
  patientLabel: string
  ticket: MdtTicketItem | null
  prescriptionPrefill: PrescriptionPrefill | null
  onModeChange: (mode: WorkspaceMode, prefill?: PrescriptionPrefill) => void
  onClose: () => void
  onSaved: (message: string) => void
  onAuthExpired: (message: string) => void
}

const CHOKING_ITEMS = [
  { value: "none", label: "无呛咳（1次或2次稳妥咽下）" },
  { value: "mild", label: "轻度呛咳 / 需分次（>=2次咽下）" },
  { value: "frequent_incomplete", label: "频发呛咳 / 无法全部咽下" },
] as const

const IDDSI_LIQUID_ITEMS = [
  { value: "0", label: "IDDSI 0 · 稀流质" },
  { value: "1", label: "IDDSI 1 · 微稠流质" },
  { value: "2", label: "IDDSI 2 · 轻度增稠" },
  { value: "3", label: "IDDSI 3 · 中度增稠" },
  { value: "4", label: "IDDSI 4 · 极稠流质" },
] as const

const IDDSI_FOOD_ITEMS = [
  { value: "3", label: "IDDSI 3 · 浓稠流食" },
  { value: "4", label: "IDDSI 4 · 细腻糊状食" },
  { value: "5", label: "IDDSI 5 · 细碎湿软食" },
  { value: "6", label: "IDDSI 6 · 软质一口食" },
  { value: "7", label: "IDDSI 7 · 常规软食" },
] as const

const VOICE_PACK_ITEMS = [
  { value: "cantonese", label: "粤语温和嘱咐语音" },
  { value: "mandarin", label: "普通话清晰嘱咐语音" },
] as const

const MATRIX_VOLUMES = ["5ml", "10ml", "20ml"] as const
const MATRIX_VISCOSITIES = ["iddsi0", "iddsi2", "iddsi4"] as const
const MATRIX_LABELS: Record<(typeof MATRIX_VISCOSITIES)[number], string> = {
  iddsi0: "0级稀液",
  iddsi2: "2级微稠",
  iddsi4: "4级浓稠",
}
const CELL_STATES = ["safe", "cough", "voice_change"] as const
const CELL_LABELS: Record<(typeof CELL_STATES)[number], string> = {
  safe: "安全",
  cough: "呛咳",
  voice_change: "湿音",
}

const MODE_META: Record<WorkspaceMode, { title: string; subtitle: string }> = {
  wst: {
    title: "床旁量表录入",
    subtitle: "对照患者评估面板录入量表，提交后实时计分回写病历。",
  },
  vvst: {
    title: "V-VST 与 FOIS 评估",
    subtitle: "记录 3×3 容积黏度安全边界，支持一键带入 IDDSI 处方。",
  },
  prescription: {
    title: "签发 IDDSI 康复处方",
    subtitle: "同步生成长辈端通俗食谱与家属 200mL 增稠冲调配比。",
  },
  ticket: {
    title: "MDT 预警工单回访",
    subtitle: "护师或医师回复将直接同步至家属端留言板并推进闭环。",
  },
}

function DrawerBody({
  mode,
  token,
  patientId,
  ticket,
  prescriptionPrefill,
  onModeChange,
  onSaved,
  onAuthExpired,
}: Omit<ClinicalWorkspaceDrawerProps, "open" | "onClose" | "patientLabel">) {
  const [elapsedSec, setElapsedSec] = useState("6.5")
  const [swallowCount, setSwallowCount] = useState("2")
  const [chokingLevel, setChokingLevel] = useState<
    "none" | "mild" | "frequent_incomplete"
  >("mild")
  const [wstResult, setWstResult] = useState<WstSubmitResult | null>(null)

  const [matrix, setMatrix] = useState<
    Record<string, Record<string, (typeof CELL_STATES)[number]>>
  >({
    "5ml": { iddsi0: "cough", iddsi2: "safe", iddsi4: "safe" },
    "10ml": { iddsi0: "voice_change", iddsi2: "safe", iddsi4: "safe" },
    "20ml": { iddsi0: "cough", iddsi2: "cough", iddsi4: "safe" },
  })
  const [vvstLiquid, setVvstLiquid] = useState("2")
  const [vvstBolus, setVvstBolus] = useState("5")
  const [foisLevel, setFoisLevel] = useState("5")
  const [vvstResult, setVvstResult] = useState<VvstFoisSubmitResult | null>(null)

  const [rxLiquid, setRxLiquid] = useState(
    String(prescriptionPrefill?.iddsiLiquidLevel ?? 2)
  )
  const [rxFood, setRxFood] = useState("5")
  const [rxBolus, setRxBolus] = useState(
    String(prescriptionPrefill?.bolusLimitMl ?? 5)
  )
  const [ctarSets, setCtarSets] = useState("3")
  const [ctarReps, setCtarReps] = useState("5")
  const [ctarHold, setCtarHold] = useState("5")
  const [voicePack, setVoicePack] = useState<"cantonese" | "mandarin">("cantonese")
  const [followupDate, setFollowupDate] = useState(() => defaultFollowupDateTime(7))
  const [doctorNote, setDoctorNote] = useState("")
  const [rxResult, setRxResult] = useState<PrescriptionIssueResult | null>(null)

  const [replyText, setReplyText] = useState(
    ticket?.resolutionNote || "已电话联系照护者，请按最新增稠配比慢口喂食并观察呼吸声音。"
  )
  const [closeTicket, setCloseTicket] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  function handleRequestError(reason: unknown, fallback: string) {
    const message = reason instanceof Error ? reason.message : fallback
    if (reason instanceof AuthExpiredError) {
      onAuthExpired(message)
      return
    }
    setError(message)
  }

  async function handleWstSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    setSubmitting(true)
    try {
      const result = await submitWstScale(token, {
        patient_id: patientId,
        elapsed_sec: Number(elapsedSec),
        swallow_count: Number(swallowCount),
        choking_level: chokingLevel,
      })
      setWstResult(result)
      onSaved(`已保存洼田饮水试验：${result.wstGrade} 级（${result.gradeLabel}）。`)
    } catch (reason) {
      handleRequestError(reason, "洼田饮水试验提交失败。")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleVvstSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    setSubmitting(true)
    try {
      const result = await submitVvstFois(token, {
        patient_id: patientId,
        matrix_results: matrix,
        recommended_iddsi_liquid: Number(vvstLiquid),
        recommended_bolus_ml: Number(vvstBolus),
        fois_level: Number(foisLevel),
      })
      setVvstResult(result)
      onSaved(`已更新 V-VST 与 FOIS ${result.foisLevel} 级评估。`)
    } catch (reason) {
      handleRequestError(reason, "V-VST 提交失败。")
    } finally {
      setSubmitting(false)
    }
  }

  async function handlePrescriptionSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    setSubmitting(true)
    try {
      const result = await issuePrescription(token, {
        patient_id: patientId,
        iddsi_liquid_level: Number(rxLiquid),
        iddsi_food_level: Number(rxFood),
        bolus_limit_ml: Number(rxBolus),
        ctar_sets_per_day: Number(ctarSets),
        ctar_reps_per_set: Number(ctarReps),
        ctar_hold_sec: Number(ctarHold),
        voice_pack: voicePack,
        followup_date: followupDate.trim() || defaultFollowupDateTime(7),
        doctor_note: doctorNote.trim(),
      })
      setRxResult(result)
      onSaved(`已签发新处方 v${result.versionId}。`)
    } catch (reason) {
      handleRequestError(reason, "处方签发失败。")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleTicketSubmit(event: FormEvent) {
    event.preventDefault()
    if (!ticket) return
    setError("")
    setSubmitting(true)
    try {
      const result = await replyMdtTicket(token, ticket.alertId, {
        reply_text: replyText.trim(),
        close_ticket: closeTicket,
      })
      onSaved(
        `工单 ${ticket.alertCode} 已回复（${result.workflowStage === "CLOSED" ? "已闭环" : "跟进中"}）。`
      )
    } catch (reason) {
      handleRequestError(reason, "工单回复失败。")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-4">
      <Tabs
        onValueChange={(value) => {
          if (
            value === "wst" ||
            value === "vvst" ||
            value === "prescription" ||
            value === "ticket"
          ) {
            onModeChange(value)
          }
        }}
        value={mode}
      >
        <TabsList className="w-full" size="sm">
          <TabsTab value="wst">
            <ClipboardCheck />
            WST
          </TabsTab>
          <TabsTab value="vvst">V-VST/FOIS</TabsTab>
          <TabsTab value="prescription">
            <Pill />
            IDDSI 处方
          </TabsTab>
          {ticket && (
            <TabsTab value="ticket">
              <Ticket />
              工单
            </TabsTab>
          )}
        </TabsList>
      </Tabs>

      {error && (
        <p
          className="rounded-lg border border-destructive/25 bg-destructive/6 px-3 py-2 text-xs leading-5 text-destructive-foreground"
          role="alert"
        >
          {error}
        </p>
      )}

      {mode === "wst" && (
        <form className="clinical-form space-y-4" onSubmit={handleWstSubmit}>
          <div className="space-y-1.5">
            <Label htmlFor="wst-elapsed">30mL 饮水耗时（秒）</Label>
            <p className="text-[11px] text-muted-foreground">范围 0.1–120 秒</p>
            <Input
              id="wst-elapsed"
              max={120}
              min={0.1}
              onChange={(event) => setElapsedSec(event.target.value)}
              required
              step="0.1"
              type="number"
              value={elapsedSec}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wst-count">吞咽次数</Label>
            <p className="text-[11px] text-muted-foreground">1–10 次整数</p>
            <Input
              id="wst-count"
              max={10}
              min={1}
              onChange={(event) => setSwallowCount(event.target.value)}
              required
              step="1"
              type="number"
              value={swallowCount}
            />
          </div>
          <div className="space-y-1.5">
            <Label>呛咳表现</Label>
            <Select
              items={[...CHOKING_ITEMS]}
              onValueChange={(value) => {
                if (
                  value === "none" ||
                  value === "mild" ||
                  value === "frequent_incomplete"
                ) {
                  setChokingLevel(value)
                }
              }}
              value={chokingLevel}
            >
              <SelectTrigger aria-label="呛咳表现">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {CHOKING_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <Button className="w-full" loading={submitting} type="submit">
            提交 WST 并自动计级
          </Button>
          {wstResult && (
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs leading-5">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="size-4 text-primary" />
                <span>洼田 {wstResult.wstGrade} 级</span>
                <Badge variant={wstResult.isAbnormal ? "warning" : "success"}>
                  {wstResult.isAbnormal ? "建议关注" : "未见异常"}
                </Badge>
              </div>
              <p className="mt-1 text-muted-foreground">{wstResult.gradeLabel}</p>
            </div>
          )}
        </form>
      )}

      {mode === "vvst" && (
        <form className="clinical-form space-y-4" onSubmit={handleVvstSubmit}>
          <div className="space-y-2">
            <Label>3×3 容积黏度试饮矩阵（点击单元格切换安全/呛咳/湿音）</Label>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-xs">
                <thead className="border-b bg-muted/40">
                  <tr>
                    <th className="px-2 py-1.5 text-left font-medium text-muted-foreground">
                      单口量
                    </th>
                    {MATRIX_VISCOSITIES.map((vis) => (
                      <th key={vis} className="px-2 py-1.5 text-center font-medium">
                        {MATRIX_LABELS[vis]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {MATRIX_VOLUMES.map((vol) => (
                    <tr key={vol}>
                      <td className="px-2 py-1.5 font-mono font-medium">{vol}</td>
                      {MATRIX_VISCOSITIES.map((vis) => {
                        const state = matrix[vol]?.[vis] ?? "safe"
                        return (
                          <td key={vis} className="p-1 text-center">
                            <button
                              className="w-full rounded px-1.5 py-1 text-[11px] font-medium transition-colors hover:bg-muted"
                              onClick={() => {
                                const next =
                                  CELL_STATES[
                                    (CELL_STATES.indexOf(state) + 1) %
                                      CELL_STATES.length
                                  ]
                                setMatrix((prev) => ({
                                  ...prev,
                                  [vol]: { ...prev[vol], [vis]: next },
                                }))
                              }}
                              type="button"
                            >
                              <Badge
                                variant={
                                  state === "safe"
                                    ? "success"
                                    : state === "cough"
                                      ? "warning"
                                      : "error"
                                }
                              >
                                {CELL_LABELS[state]}
                              </Badge>
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>推荐液体稠度</Label>
              <Select
                items={[...IDDSI_LIQUID_ITEMS]}
                onValueChange={(value) => {
                  if (typeof value === "string") setVvstLiquid(value)
                }}
                value={vvstLiquid}
              >
                <SelectTrigger aria-label="推荐液体稠度">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {IDDSI_LIQUID_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vvst-bolus">单口上限 (mL)</Label>
              <Input
                id="vvst-bolus"
                max={20}
                min={3}
                onChange={(event) => setVvstBolus(event.target.value)}
                required
                type="number"
                value={vvstBolus}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="vvst-fois">FOIS 摄食分级（1–7 级）</Label>
            <Input
              id="vvst-fois"
              max={7}
              min={1}
              onChange={(event) => setFoisLevel(event.target.value)}
              required
              type="number"
              value={foisLevel}
            />
          </div>

          <Button className="w-full" loading={submitting} type="submit">
            保存 V-VST 与 FOIS
          </Button>

          {vvstResult?.prescriptionDraft && (
            <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs">
              <p className="font-medium text-foreground">
                已生成处方建议：{vvstResult.prescriptionDraft.recommendedLabel}
              </p>
              <Button
                className="w-full"
                onClick={() =>
                  onModeChange("prescription", {
                    iddsiLiquidLevel:
                      vvstResult.prescriptionDraft?.iddsiLiquidLevel,
                    bolusLimitMl: vvstResult.prescriptionDraft?.bolusLimitMl,
                  })
                }
                size="sm"
                type="button"
                variant="outline"
              >
                一键带入 IDDSI 处方
                <ArrowRight />
              </Button>
            </div>
          )}
        </form>
      )}

      {mode === "prescription" && (
        <form className="clinical-form space-y-3.5" onSubmit={handlePrescriptionSubmit}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>液体 IDDSI 等级</Label>
              <Select
                items={[...IDDSI_LIQUID_ITEMS]}
                onValueChange={(value) => {
                  if (typeof value === "string") setRxLiquid(value)
                }}
                value={rxLiquid}
              >
                <SelectTrigger aria-label="液体 IDDSI 等级">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {IDDSI_LIQUID_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>食物质地 IDDSI 等级</Label>
              <Select
                items={[...IDDSI_FOOD_ITEMS]}
                onValueChange={(value) => {
                  if (typeof value === "string") setRxFood(value)
                }}
                value={rxFood}
              >
                <SelectTrigger aria-label="食物质地 IDDSI 等级">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {IDDSI_FOOD_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rx-bolus">单口上限 (mL)</Label>
              <Input
                id="rx-bolus"
                max={20}
                min={3}
                onChange={(event) => setRxBolus(event.target.value)}
                required
                type="number"
                value={rxBolus}
              />
            </div>
            <div className="space-y-1.5">
              <Label>语音提示音包</Label>
              <Select
                items={[...VOICE_PACK_ITEMS]}
                onValueChange={(value) => {
                  if (value === "cantonese" || value === "mandarin") {
                    setVoicePack(value)
                  }
                }}
                value={voicePack}
              >
                <SelectTrigger aria-label="语音提示音包">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {VOICE_PACK_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="rx-sets">CTAR 组/日</Label>
              <Input
                id="rx-sets"
                max={6}
                min={1}
                onChange={(event) => setCtarSets(event.target.value)}
                required
                type="number"
                value={ctarSets}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rx-reps">次/组</Label>
              <Input
                id="rx-reps"
                max={15}
                min={3}
                onChange={(event) => setCtarReps(event.target.value)}
                required
                type="number"
                value={ctarReps}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rx-hold">保持(s)</Label>
              <Input
                id="rx-hold"
                max={15}
                min={3}
                onChange={(event) => setCtarHold(event.target.value)}
                required
                type="number"
                value={ctarHold}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rx-followup">计划复诊时间</Label>
            <Input
              id="rx-followup"
              onChange={(event) => setFollowupDate(event.target.value)}
              required
              value={followupDate}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rx-note">临床医嘱说明</Label>
            <Textarea
              id="rx-note"
              onChange={(event) => setDoctorNote(event.target.value)}
              placeholder="如：餐后保持直立坐位 30 分钟，配合口腔清洁"
              rows={2}
              value={doctorNote}
            />
          </div>

          <Button className="w-full" loading={submitting} type="submit">
            签发新版本处方并同步四域
          </Button>

          {rxResult && (
            <div className="space-y-1 rounded-lg border border-success/25 bg-success/8 p-3 text-xs leading-5">
              <p className="font-semibold text-success-foreground">
                处方 v{rxResult.versionId} 已签发（{rxResult.signedBy}）
              </p>
              {rxResult.elderlyHeadline && (
                <p>长辈端提示：{rxResult.elderlyHeadline}</p>
              )}
              {rxResult.familyScoops && (
                <p className="text-muted-foreground">
                  家属 200mL 冲调：{rxResult.familyScoops}
                </p>
              )}
            </div>
          )}
        </form>
      )}

      {mode === "ticket" && ticket && (
        <form className="clinical-form space-y-4" onSubmit={handleTicketSubmit}>
          <div className="rounded-lg border bg-muted/35 p-3 text-xs leading-5">
            <div className="flex flex-wrap items-center gap-1.5 font-semibold">
              <span>{ticket.alertCode}</span>
              <Badge variant="outline">{ticket.workflowStage}</Badge>
            </div>
            <p className="mt-1 font-medium text-foreground">{ticket.titleDoctor}</p>
            <p className="mt-1 text-muted-foreground">{ticket.detailText}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ticket-reply">护师 / 医师回访回复</Label>
            <Textarea
              id="ticket-reply"
              minLength={1}
              onChange={(event) => setReplyText(event.target.value)}
              required
              rows={4}
              value={replyText}
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input
              checked={closeTicket}
              className="size-4 accent-primary"
              onChange={(event) => setCloseTicket(event.target.checked)}
              type="checkbox"
            />
            <span>回复后直接将本工单标记为已闭环（CLOSED）</span>
          </label>
          <Button className="w-full" loading={submitting} type="submit">
            发送回访留言
          </Button>
        </form>
      )}
    </div>
  )
}

export function ClinicalWorkspaceDrawer(props: ClinicalWorkspaceDrawerProps) {
  const isWide = useMediaQuery("xl")
  const meta = MODE_META[props.mode]
  const formKey = `${props.patientId}-${props.mode}-${props.ticket?.alertId ?? "none"}-${props.prescriptionPrefill?.iddsiLiquidLevel ?? "d"}-${props.prescriptionPrefill?.bolusLimitMl ?? "d"}`

  if (!props.open) return null

  if (isWide) {
    return (
      <aside
        aria-label={meta.title}
        className="sticky top-20 h-fit w-[380px] shrink-0 rounded-xl border bg-card p-4 shadow-xs"
      >
        <div className="flex items-start justify-between gap-2 border-b pb-3">
          <div>
            <p className="text-[11px] font-medium text-muted-foreground">
              {props.patientLabel} · 临床工作区
            </p>
            <h2 className="mt-0.5 text-sm font-semibold">{meta.title}</h2>
            <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
              {meta.subtitle}
            </p>
          </div>
          <Button
            aria-label="关闭临床工作区"
            onClick={props.onClose}
            size="icon-xs"
            variant="ghost"
          >
            <X />
          </Button>
        </div>
        <div className="pt-4">
          <DrawerBody
            key={formKey}
            mode={props.mode}
            onAuthExpired={props.onAuthExpired}
            onModeChange={props.onModeChange}
            onSaved={props.onSaved}
            patientId={props.patientId}
            prescriptionPrefill={props.prescriptionPrefill}
            ticket={props.ticket}
            token={props.token}
          />
        </div>
      </aside>
    )
  }

  return (
    <Sheet
      onOpenChange={(nextOpen) => {
        if (!nextOpen) props.onClose()
      }}
      open={props.open}
    >
      <SheetPopup className="sm:max-w-[440px]" side="right">
        <SheetHeader>
          <SheetTitle>{meta.title}</SheetTitle>
          <SheetDescription>
            {props.patientLabel} · {meta.subtitle}
          </SheetDescription>
        </SheetHeader>
        <SheetPanel>
          <DrawerBody
            key={formKey}
            mode={props.mode}
            onAuthExpired={props.onAuthExpired}
            onModeChange={props.onModeChange}
            onSaved={props.onSaved}
            patientId={props.patientId}
            prescriptionPrefill={props.prescriptionPrefill}
            ticket={props.ticket}
            token={props.token}
          />
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  )
}
