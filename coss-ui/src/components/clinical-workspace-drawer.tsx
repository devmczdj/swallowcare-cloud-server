import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
} from "react"
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Maximize2,
  Minimize2,
  Pill,
  Search,
  Ticket,
  X,
} from "lucide-react"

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
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useMediaQuery } from "@/hooks/use-media-query"
import {
  classifyTriageBucket,
  defaultFollowupDateTime,
  formatMdtStage,
  issuePrescription,
  paginateItems,
  replyMdtTicket,
  searchClinicalPatients,
  submitVvstFois,
  submitWstScale,
  type MdtTicketItem,
  type PrescriptionIssueResult,
  type TriagePatient,
  type VvstFoisSubmitResult,
  type WstSubmitResult,
} from "@/lib/clinical-data"
import { AuthExpiredError } from "@/lib/live-data"
import { cn } from "@/lib/utils"
import { translate } from "@/i18n"

export type WorkspaceMode = "wst" | "vvst" | "prescription" | "ticket" | "queue"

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
  locationPatients?: TriagePatient[]
  activeLocationLabel?: string
  onSelectPatient?: (patientId: number) => void
  instanceKey?: number
  onDirtyChange?: (dirty: boolean, title?: string) => void
  onModeChange: (mode: WorkspaceMode, prefill?: PrescriptionPrefill) => void
  onHide?: () => void
  onClose: () => void
  onSaved: (message: string) => void
  onAuthExpired: (message: string) => void
}

const CHOKING_ITEMS = [
  { value: "none", label: translate("无呛咳（1次或2次稳妥咽下）") },
  { value: "mild", label: translate("轻度呛咳 / 需分次（>=2次咽下）") },
  { value: "frequent_incomplete", label: translate("频发呛咳 / 无法全部咽下") },
] as const

const IDDSI_LIQUID_ITEMS = [
  { value: "0", label: translate("IDDSI 0 · 稀流质") },
  { value: "1", label: translate("IDDSI 1 · 微稠流质") },
  { value: "2", label: translate("IDDSI 2 · 轻度增稠") },
  { value: "3", label: translate("IDDSI 3 · 中度增稠") },
  { value: "4", label: translate("IDDSI 4 · 极稠流质") },
] as const

const IDDSI_FOOD_ITEMS = [
  { value: "3", label: translate("IDDSI 3 · 浓稠流食") },
  { value: "4", label: translate("IDDSI 4 · 细腻糊状食") },
  { value: "5", label: translate("IDDSI 5 · 细碎湿软食") },
  { value: "6", label: translate("IDDSI 6 · 软质一口食") },
  { value: "7", label: translate("IDDSI 7 · 常规软食") },
] as const

const VOICE_PACK_ITEMS = [
  { value: "cantonese", label: translate("粤语温和嘱咐语音") },
  { value: "mandarin", label: translate("普通话清晰嘱咐语音") },
] as const

const MATRIX_VOLUMES = ["5ml", "10ml", "20ml"] as const
const MATRIX_VISCOSITIES = ["iddsi0", "iddsi2", "iddsi4"] as const
const MATRIX_LABELS: Record<(typeof MATRIX_VISCOSITIES)[number], string> = {
  iddsi0: translate("0级稀液"),
  iddsi2: translate("2级微稠"),
  iddsi4: translate("4级浓稠"),
}
const CELL_STATES = ["safe", "cough", "voice_change"] as const
const CELL_LABELS: Record<(typeof CELL_STATES)[number], string> = {
  safe: translate("安全"),
  cough: translate("呛咳"),
  voice_change: translate("湿音"),
}

const MODE_META: Record<WorkspaceMode, { title: string; subtitle: string }> = {
  wst: {
    title: translate("床旁量表录入"),
    subtitle: translate("对照患者评估面板录入量表，提交后实时计分回写病历。"),
  },
  vvst: {
    title: translate("V-VST 与 FOIS 评估"),
    subtitle: translate("记录 3×3 容积黏度安全边界，支持一键带入 IDDSI 处方。"),
  },
  prescription: {
    title: translate("签发 IDDSI 康复处方"),
    subtitle: translate("同步生成长辈端通俗食谱与家属 200mL 增稠冲调配比。"),
  },
  ticket: {
    title: translate("MDT 预警工单回访"),
    subtitle: translate("护师或医师回复将直接同步至家属端留言板并推进闭环。"),
  },
  queue: {
    title: translate("查房患者队列"),
    subtitle: translate(
      "在病历工作区内直接点选下一位患者，无需反复退回分诊页。"
    ),
  },
}

function ClinicalNumberInput({
  min,
  max,
  onBlur,
  onFocus,
  ...props
}: ComponentProps<typeof Input>) {
  const ref = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)
  const [touched, setTouched] = useState(false)
  const numericValue = Number(props.value)
  const minValue = min == null ? null : Number(min)
  const maxValue = max == null ? null : Number(max)
  const invalid =
    touched &&
    !focused &&
    String(props.value ?? "").trim() !== "" &&
    (!Number.isFinite(numericValue) ||
      (minValue != null && numericValue < minValue) ||
      (maxValue != null && numericValue > maxValue))

  useEffect(() => {
    const input = ref.current
    if (!input) return
    function handleWheel(event: WheelEvent) {
      if (document.activeElement !== input) return
      event.preventDefault()
      input?.blur()
    }
    input.addEventListener("wheel", handleWheel, { passive: false })
    return () => input.removeEventListener("wheel", handleWheel)
  }, [])

  return (
    <Input
      {...props}
      aria-invalid={invalid || undefined}
      max={max}
      min={min}
      onBlur={(event) => {
        setFocused(false)
        setTouched(true)
        onBlur?.(event)
      }}
      onFocus={(event) => {
        setFocused(true)
        onFocus?.(event)
      }}
      ref={ref}
      type="number"
    />
  )
}

function DrawerBody({
  mode,
  token,
  patientId,
  ticket,
  prescriptionPrefill,
  locationPatients,
  activeLocationLabel,
  onSelectPatient,
  onDirtyChange,
  onModeChange,
  onSaved,
  onAuthExpired,
}: Omit<ClinicalWorkspaceDrawerProps, "open" | "onClose" | "patientLabel">) {
  const dirtyRef = useRef(false)

  function markDirty() {
    if (!dirtyRef.current) {
      dirtyRef.current = true
      onDirtyChange?.(true, MODE_META[mode].title)
    }
  }

  function clearDirty() {
    if (dirtyRef.current) {
      dirtyRef.current = false
      onDirtyChange?.(false)
    }
  }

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
  const [vvstResult, setVvstResult] = useState<VvstFoisSubmitResult | null>(
    null
  )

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
  const [voicePack, setVoicePack] = useState<"cantonese" | "mandarin">(
    "cantonese"
  )
  const [followupDate, setFollowupDate] = useState(() =>
    defaultFollowupDateTime(7)
  )
  const [doctorNote, setDoctorNote] = useState("")
  const [rxResult, setRxResult] = useState<PrescriptionIssueResult | null>(null)

  const [replyText, setReplyText] = useState(
    ticket?.resolutionNote ||
      translate("已电话联系照护者，请按最新增稠配比慢口喂食并观察呼吸声音。")
  )
  const [closeTicket, setCloseTicket] = useState(false)

  const [queueQuery, setQueueQuery] = useState("")
  const [queuePage, setQueuePage] = useState(1)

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
      clearDirty()
      setWstResult(result)
      onSaved(
        translate("已保存洼田饮水试验：{{wstGrade}} 级（{{gradeLabel}}）。", {
          wstGrade: result.wstGrade,
          gradeLabel: result.gradeLabel,
        })
      )
    } catch (reason) {
      handleRequestError(reason, translate("洼田饮水试验提交失败。"))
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
      clearDirty()
      setVvstResult(result)
      onSaved(
        translate("已更新 V-VST 与 FOIS {{foisLevel}} 级评估。", {
          foisLevel: result.foisLevel,
        })
      )
    } catch (reason) {
      handleRequestError(reason, translate("V-VST 提交失败。"))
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
        followup_date: followupDate.replace("T", " "),
        doctor_note: doctorNote.trim(),
      })
      clearDirty()
      setRxResult(result)
      onSaved(
        translate("已签发新处方 v{{versionId}}。", {
          versionId: result.versionId,
        })
      )
    } catch (reason) {
      handleRequestError(reason, translate("处方签发失败。"))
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
      clearDirty()
      onSaved(
        translate("工单 {{code}} 已回复（{{status}}）。", {
          code: ticket.alertCode,
          status:
            result.workflowStage === "CLOSED"
              ? translate("已闭环")
              : translate("跟进中"),
        })
      )
    } catch (reason) {
      handleRequestError(reason, translate("工单回复失败。"))
    } finally {
      setSubmitting(false)
    }
  }

  if (mode === "queue") {
    const filteredQueue = searchClinicalPatients(
      locationPatients ?? [],
      queueQuery
    )
    const pagedQueue = paginateItems(filteredQueue, queuePage, 6)

    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            {translate("当前诊区：")}
            {activeLocationLabel || translate("全部诊区")}
          </span>
          <Badge size="sm" variant="secondary">
            {translate("{{length}}位患者", { length: filteredQueue.length })}
          </Badge>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={translate("筛选查房队列")}
            className="ps-8"
            onChange={(event) => {
              setQueueQuery(event.target.value)
              setQueuePage(1)
            }}
            placeholder={translate("输入编号、脱敏姓名或诊断")}
            size="sm"
            type="search"
            value={queueQuery}
          />
        </div>

        {pagedQueue.pageItems.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted-foreground">
            {translate("当前诊区下无匹配患者。")}
          </p>
        ) : (
          <div className="space-y-1.5">
            {pagedQueue.pageItems.map((item) => {
              const current = item.patientId === patientId
              const highRisk = classifyTriageBucket(item) === "high_risk"
              return (
                <button
                  key={item.patientId}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors hover:bg-accent/65",
                    current && "border-primary/40 bg-accent"
                  )}
                  onClick={() => onSelectPatient?.(item.patientId)}
                  type="button"
                >
                  <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-xs font-semibold text-primary">
                    {item.surnameBadge}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-xs font-semibold text-foreground">
                        {item.maskedName}
                      </span>
                      <Badge className="font-mono" size="sm" variant="outline">
                        {item.patientCode}
                      </Badge>
                      <Badge
                        size="sm"
                        variant={highRisk ? "error" : "secondary"}
                      >
                        {translate("{{currentGrade}}级", {
                          currentGrade: item.currentGrade,
                        })}
                      </Badge>
                      {current && (
                        <Badge size="sm" variant="info">
                          {translate("当前")}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {translate(item.diagnosis)} ·{" "}
                      {item.deviceSn || translate("未绑")}
                      {item.pendingTickets > 0
                        ? translate(" · 待办 {{pendingTickets}}", {
                            pendingTickets: item.pendingTickets,
                          })
                        : ""}
                    </p>
                  </div>
                </button>
              )
            })}
          </div>
        )}

        {pagedQueue.totalPages > 1 && (
          <div className="flex items-center justify-between border-t pt-2.5 text-xs text-muted-foreground">
            <span>
              {translate("第 {{start}}–{{end}}/ {{total}}位", {
                start: pagedQueue.start,
                end: pagedQueue.end,
                total: pagedQueue.total,
              })}
            </span>
            <div className="flex items-center gap-1">
              <Button
                aria-label={translate("上一页查房患者")}
                disabled={pagedQueue.page <= 1}
                onClick={() => setQueuePage((p) => Math.max(1, p - 1))}
                size="xs"
                variant="outline"
              >
                <ChevronLeft />
              </Button>
              <span className="font-mono">
                {pagedQueue.page}/{pagedQueue.totalPages}
              </span>
              <Button
                aria-label={translate("下一页查房患者")}
                disabled={pagedQueue.page >= pagedQueue.totalPages}
                onClick={() =>
                  setQueuePage((p) => Math.min(pagedQueue.totalPages, p + 1))
                }
                size="xs"
                variant="outline"
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="md:hidden">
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
              {translate("IDDSI 处方")}
            </TabsTab>
            {ticket && (
              <TabsTab value="ticket">
                <Ticket />
                {translate("工单")}
              </TabsTab>
            )}
          </TabsList>
        </Tabs>
      </div>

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
            <Label htmlFor="wst-elapsed">
              {translate("30mL 饮水耗时（秒）")}
            </Label>
            <p className="text-[11px] text-muted-foreground">
              {translate("范围 0.1–120 秒")}
            </p>
            <ClinicalNumberInput
              id="wst-elapsed"
              max={120}
              min={0.1}
              onChange={(event) => {
                markDirty()
                setElapsedSec(event.target.value)
              }}
              required
              step="0.1"
              value={elapsedSec}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wst-count">{translate("吞咽次数")}</Label>
            <p className="text-[11px] text-muted-foreground">
              {translate("1–10 次整数")}
            </p>
            <ClinicalNumberInput
              id="wst-count"
              max={10}
              min={1}
              onChange={(event) => {
                markDirty()
                setSwallowCount(event.target.value)
              }}
              required
              step="1"
              value={swallowCount}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{translate("呛咳表现")}</Label>
            <Select
              items={[...CHOKING_ITEMS]}
              onValueChange={(value) => {
                if (
                  value === "none" ||
                  value === "mild" ||
                  value === "frequent_incomplete"
                ) {
                  markDirty()
                  setChokingLevel(value)
                }
              }}
              value={chokingLevel}
            >
              <SelectTrigger aria-label={translate("呛咳表现")}>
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
            {translate("提交 WST 并自动计级")}
          </Button>
          {wstResult && (
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs leading-5">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="size-4 text-primary" />
                <span>
                  {translate("洼田 {{wstGrade}}级", {
                    wstGrade: wstResult.wstGrade,
                  })}
                </span>
                <Badge variant={wstResult.isAbnormal ? "warning" : "success"}>
                  {wstResult.isAbnormal
                    ? translate("建议关注")
                    : translate("未见异常")}
                </Badge>
              </div>
              <p className="mt-1 text-muted-foreground">
                {wstResult.gradeLabel}
              </p>
            </div>
          )}
        </form>
      )}

      {mode === "vvst" && (
        <form className="clinical-form space-y-4" onSubmit={handleVvstSubmit}>
          <div className="space-y-2">
            <Label>
              {translate(
                "3×3 容积黏度试饮矩阵（点击单元格切换安全/呛咳/湿音）"
              )}
            </Label>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-xs">
                <thead className="border-b bg-muted/40">
                  <tr>
                    <th className="px-2 py-1.5 text-left font-medium text-muted-foreground">
                      {translate("单口量")}
                    </th>
                    {MATRIX_VISCOSITIES.map((vis) => (
                      <th
                        key={vis}
                        className="px-2 py-1.5 text-center font-medium"
                      >
                        {MATRIX_LABELS[vis]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {MATRIX_VOLUMES.map((vol) => (
                    <tr key={vol}>
                      <td className="px-2 py-1.5 font-mono font-medium">
                        {vol}
                      </td>
                      {MATRIX_VISCOSITIES.map((vis) => {
                        const state = matrix[vol]?.[vis] ?? "safe"
                        return (
                          <td key={vis} className="p-1 text-center">
                            <button
                              className="w-full rounded px-1.5 py-1 text-[11px] font-medium transition-colors hover:bg-muted"
                              onClick={() => {
                                markDirty()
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
              <Label>{translate("推荐液体稠度")}</Label>
              <Select
                items={[...IDDSI_LIQUID_ITEMS]}
                onValueChange={(value) => {
                  if (typeof value === "string") {
                    markDirty()
                    setVvstLiquid(value)
                  }
                }}
                value={vvstLiquid}
              >
                <SelectTrigger aria-label={translate("推荐液体稠度")}>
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
              <Label htmlFor="vvst-bolus">{translate("单口上限 (mL)")}</Label>
              <ClinicalNumberInput
                id="vvst-bolus"
                max={20}
                min={3}
                onChange={(event) => {
                  markDirty()
                  setVvstBolus(event.target.value)
                }}
                required
                value={vvstBolus}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="vvst-fois">
              {translate("FOIS 摄食分级（1–7 级）")}
            </Label>
            <ClinicalNumberInput
              id="vvst-fois"
              max={7}
              min={1}
              onChange={(event) => {
                markDirty()
                setFoisLevel(event.target.value)
              }}
              required
              value={foisLevel}
            />
          </div>

          <Button className="w-full" loading={submitting} type="submit">
            {translate("保存 V-VST 与 FOIS")}
          </Button>

          {vvstResult?.prescriptionDraft && (
            <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs">
              <p className="font-medium text-foreground">
                {translate("已生成处方建议：{{recommendedLabel}}", {
                  recommendedLabel:
                    vvstResult.prescriptionDraft.recommendedLabel,
                })}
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
                {translate("一键带入 IDDSI 处方")}
                <ArrowRight />
              </Button>
            </div>
          )}
        </form>
      )}

      {mode === "prescription" && (
        <form
          className="clinical-form space-y-3.5"
          onSubmit={handlePrescriptionSubmit}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{translate("液体 IDDSI 等级")}</Label>
              <Select
                items={[...IDDSI_LIQUID_ITEMS]}
                onValueChange={(value) => {
                  if (typeof value === "string") {
                    markDirty()
                    setRxLiquid(value)
                  }
                }}
                value={rxLiquid}
              >
                <SelectTrigger aria-label={translate("液体 IDDSI 等级")}>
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
              <Label>{translate("食物质地 IDDSI 等级")}</Label>
              <Select
                items={[...IDDSI_FOOD_ITEMS]}
                onValueChange={(value) => {
                  if (typeof value === "string") {
                    markDirty()
                    setRxFood(value)
                  }
                }}
                value={rxFood}
              >
                <SelectTrigger aria-label={translate("食物质地 IDDSI 等级")}>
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
              <Label htmlFor="rx-bolus">{translate("单口上限 (mL)")}</Label>
              <ClinicalNumberInput
                id="rx-bolus"
                max={20}
                min={3}
                onChange={(event) => {
                  markDirty()
                  setRxBolus(event.target.value)
                }}
                required
                value={rxBolus}
              />
            </div>
            <div className="space-y-1.5">
              <Label>{translate("语音提示音包")}</Label>
              <Select
                items={[...VOICE_PACK_ITEMS]}
                onValueChange={(value) => {
                  if (value === "cantonese" || value === "mandarin") {
                    markDirty()
                    setVoicePack(value)
                  }
                }}
                value={voicePack}
              >
                <SelectTrigger aria-label={translate("语音提示音包")}>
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
              <Label htmlFor="rx-sets">{translate("CTAR 组/日")}</Label>
              <ClinicalNumberInput
                id="rx-sets"
                max={6}
                min={1}
                onChange={(event) => {
                  markDirty()
                  setCtarSets(event.target.value)
                }}
                required
                value={ctarSets}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rx-reps">{translate("次/组")}</Label>
              <ClinicalNumberInput
                id="rx-reps"
                max={15}
                min={3}
                onChange={(event) => {
                  markDirty()
                  setCtarReps(event.target.value)
                }}
                required
                value={ctarReps}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rx-hold">{translate("保持(s)")}</Label>
              <ClinicalNumberInput
                id="rx-hold"
                max={15}
                min={3}
                onChange={(event) => {
                  markDirty()
                  setCtarHold(event.target.value)
                }}
                required
                value={ctarHold}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rx-followup">
              {translate("计划复诊时间（北京时间）")}
            </Label>
            <Input
              id="rx-followup"
              onChange={(event) => {
                markDirty()
                setFollowupDate(event.target.value)
              }}
              required
              type="datetime-local"
              value={followupDate.replace(" ", "T")}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rx-note">{translate("临床医嘱说明")}</Label>
            <Textarea
              id="rx-note"
              onChange={(event) => {
                markDirty()
                setDoctorNote(event.target.value)
              }}
              placeholder={translate(
                "如：餐后保持直立坐位 30 分钟，配合口腔清洁"
              )}
              rows={2}
              value={doctorNote}
            />
          </div>

          <Button className="w-full" loading={submitting} type="submit">
            {translate("签发新版本处方并同步四域")}
          </Button>

          {rxResult && (
            <div className="space-y-1 rounded-lg border border-success/25 bg-success/8 p-3 text-xs leading-5">
              <p className="font-semibold text-success-foreground">
                {translate("处方 v{{versionId}}已签发（{{signedBy}}）", {
                  versionId: rxResult.versionId,
                  signedBy: rxResult.signedBy,
                })}
              </p>
              {rxResult.elderlyHeadline && (
                <p>
                  {translate("长辈端提示：{{elderlyHeadline}}", {
                    elderlyHeadline: rxResult.elderlyHeadline,
                  })}
                </p>
              )}
              {rxResult.familyScoops && (
                <p className="text-muted-foreground">
                  {translate("家属 200mL 冲调：{{familyScoops}}", {
                    familyScoops: rxResult.familyScoops,
                  })}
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
              <Badge variant="outline">
                {formatMdtStage(ticket.workflowStage).label}
              </Badge>
            </div>
            <p className="mt-1 font-medium text-foreground">
              {ticket.titleDoctor}
            </p>
            <p className="mt-1 text-muted-foreground">{ticket.detailText}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ticket-reply">
              {translate("护师 / 医师回访回复")}
            </Label>
            <Textarea
              id="ticket-reply"
              minLength={1}
              onChange={(event) => {
                markDirty()
                setReplyText(event.target.value)
              }}
              required
              rows={4}
              value={replyText}
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input
              checked={closeTicket}
              className="size-4 accent-primary"
              onChange={(event) => {
                markDirty()
                setCloseTicket(event.target.checked)
              }}
              type="checkbox"
            />
            <span>{translate("回复后直接将本工单标记为已闭环")}</span>
          </label>
          <Button className="w-full" loading={submitting} type="submit">
            {translate("发送回访留言")}
          </Button>
        </form>
      )}
    </div>
  )
}

export function ClinicalWorkspaceDrawer(props: ClinicalWorkspaceDrawerProps) {
  const isWide = useMediaQuery("xl")
  const [expanded, setExpanded] = useState(false)
  const meta = MODE_META[props.mode]
  const formKey = `${props.patientId}-${props.mode}-${props.ticket?.alertId ?? "none"}-${props.prescriptionPrefill?.iddsiLiquidLevel ?? "d"}-${props.prescriptionPrefill?.bolusLimitMl ?? "d"}-${props.instanceKey ?? 0}`
  const { onClose, onHide, open } = props
  const hideOrClose = onHide ?? onClose

  useEffect(() => {
    if (!open) return
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return
      const activeEl = document.activeElement
      const nestedModal =
        activeEl instanceof HTMLElement
          ? activeEl.closest(
              '[role="dialog"], [role="alertdialog"], [role="listbox"]'
            )
          : null
      const drawer =
        activeEl instanceof HTMLElement
          ? activeEl.closest("[data-clinical-drawer]")
          : null
      if (
        nestedModal instanceof HTMLElement &&
        nestedModal !== drawer &&
        nestedModal.getClientRects().length > 0
      ) {
        return
      }
      event.preventDefault()
      hideOrClose()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [hideOrClose, open])

  useEffect(() => {
    if (!open || isWide) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [isWide, open])

  const bodyProps = {
    activeLocationLabel: props.activeLocationLabel,
    locationPatients: props.locationPatients,
    mode: props.mode,
    onAuthExpired: props.onAuthExpired,
    onDirtyChange: props.onDirtyChange,
    onModeChange: props.onModeChange,
    onSaved: props.onSaved,
    onSelectPatient: props.onSelectPatient,
    patientId: props.patientId,
    prescriptionPrefill: props.prescriptionPrefill,
    ticket: props.ticket,
    token: props.token,
  }

  return (
    <>
      {open && !isWide && (
        <button
          aria-label={translate("收起临床工作区")}
          className="fixed inset-0 z-40 bg-foreground/20 backdrop-blur-[1px]"
          onClick={hideOrClose}
          type="button"
        />
      )}
      <aside
        aria-label={meta.title}
        aria-modal={isWide ? undefined : true}
        data-clinical-drawer
        role={isWide ? undefined : "dialog"}
        className={cn(
          "z-50 overflow-y-auto bg-card p-4",
          isWide
            ? "sticky top-20 max-h-[calc(100svh-6rem)] w-[360px] shrink-0 rounded-xl border shadow-xs transition-[width] duration-200 2xl:w-[390px]"
            : "fixed inset-y-0 end-0 w-[min(92vw,440px)] border-s shadow-xl",
          expanded && isWide && "w-[540px] 2xl:w-[620px]",
          !open && "hidden"
        )}
      >
        <div className="flex items-start justify-between gap-2 border-b pb-3">
          <div>
            <p className="text-[11px] font-medium text-muted-foreground">
              {translate("{{patientLabel}}· 临床工作区", {
                patientLabel: props.patientLabel,
              })}
            </p>
            <h2 className="mt-0.5 text-sm font-semibold">{meta.title}</h2>
            <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
              {meta.subtitle}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {props.onHide && (
              <Button
                aria-label={translate("暂存并收起工作区")}
                onClick={props.onHide}
                size="icon-xs"
                title={translate("暂存收起（保留草稿）")}
                variant="ghost"
              >
                <ArrowRight />
              </Button>
            )}
            <Button
              aria-label={
                expanded
                  ? translate("恢复标准宽度")
                  : translate("展开宽屏工作区")
              }
              onClick={() => setExpanded((prev) => !prev)}
              size="icon-xs"
              title={
                expanded
                  ? translate("恢复标准宽度")
                  : translate("展开宽屏工作区")
              }
              variant="ghost"
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </Button>
            <Button
              aria-label={translate("关闭临床工作区")}
              onClick={onClose}
              size="icon-xs"
              title={translate("关闭并丢弃草稿")}
              variant="ghost"
            >
              <X />
            </Button>
          </div>
        </div>
        <div className="pt-4">
          <DrawerBody key={formKey} {...bodyProps} />
        </div>
      </aside>
    </>
  )
}
