import { useEffect, useRef, useState } from "react"
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Copy,
  History,
  Pill,
  Printer,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Ticket,
  Users,
} from "lucide-react"

import { ClinicalHomeCheckin } from "@/components/clinical-home-checkin"
import { ClinicalSessionHistoryCard } from "@/components/clinical-session-history-card"
import { ClinicalWaveformCanvas } from "@/components/clinical-waveform-canvas"
import {
  PATIENT_CHART_SECTIONS,
  type ChartSection,
} from "@/components/navigation-list"
import {
  ClinicalWorkspaceDrawer,
  type PrescriptionPrefill,
  type WorkspaceMode,
} from "@/components/clinical-workspace-drawer"
import {
  LimitedTicketHistory,
  useTicketPage,
} from "@/components/clinical-ticket-page"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardPanel } from "@/components/ui/card"
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip"
import {
  canReviewWaveform,
  fetchPatientAssessment,
  fetchPatientProfile,
  fetchReviewAudit,
  fetchSessionWaveforms,
  formatLocalizedCtarSummary,
  canReplyToTicket,
  ticketStage,
  isProfessionalReviewer,
  paginateItems,
  type MdtTicketItem,
  type TicketPagination,
  type PatientAssessment,
  type PatientProfile,
  type ReviewAuditItem,
  type TriagePatient,
  type WaveformPayload,
} from "@/lib/clinical-data"
import { formatAge } from "@/lib/dashboard-data"
import { AuthExpiredError } from "@/lib/live-data"
import { cn } from "@/lib/utils"
import { translate } from "@/i18n"

export type ClinicalPatientInitialView = {
  section?: ChartSection
  drawerMode?: WorkspaceMode
}

export type CompactPatientBar = {
  maskedName: string
  patientCode: string
  currentGrade: string
  gradeVariant: "error" | "warning" | "info" | "success" | "outline"
  highRisk: boolean
}

type ClinicalPatientChartProps = {
  hasSidebar: boolean
  token: string
  role: string
  patientId: number
  printedBy: string
  locationPatients: TriagePatient[]
  patientTickets: MdtTicketItem[] | null
  ticketPagination: TicketPagination | null
  limitedTicketHistory: boolean
  activeLocationLabel: string
  isOutOfLocation: boolean
  initialView?: ClinicalPatientInitialView | null
  section: ChartSection
  onSectionChange: (
    section: ChartSection,
    options?: { replace?: boolean }
  ) => void
  onWaveformCountChange?: (count: number | null) => void
  onBannerCompactChange?: (compact: CompactPatientBar | null) => void
  patientSummary: TriagePatient | null
  backLabel: string
  onBack: () => void
  onSwitchPatient: (patientId: number) => void
  onReturnToLocationQueue: () => void
  onDirtyChange: (dirty: boolean, title?: string) => void
  requestSafeAction: (action: () => void) => void
  onAuthExpired: (message: string) => void
  onNotice: (message: string, tone?: "default" | "error") => void
}

const SCALE_PAGE_SIZE = 5
const ORDER_PAGE_SIZE = 5

function gradeBadgeVariant(
  grade: string
): "error" | "warning" | "info" | "success" | "outline" {
  if (grade === "IV") return "error"
  if (grade === "III") return "warning"
  if (grade === "II") return "info"
  if (grade === "I") return "success"
  return "outline"
}

export function ClinicalPatientChart({
  hasSidebar,
  token,
  role,
  patientId,
  printedBy,
  locationPatients,
  patientTickets,
  ticketPagination,
  limitedTicketHistory,
  activeLocationLabel,
  isOutOfLocation,
  initialView,
  section,
  onSectionChange,
  onWaveformCountChange,
  onBannerCompactChange,
  patientSummary,
  backLabel,
  onBack,
  onSwitchPatient,
  onReturnToLocationQueue,
  onDirtyChange,
  requestSafeAction,
  onAuthExpired,
  onNotice,
}: ClinicalPatientChartProps) {
  const [reloadSeq, setReloadSeq] = useState(0)
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(
    null
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [profile, setProfile] = useState<PatientProfile | null>(null)
  const [assessmentStatus, setAssessmentStatus] = useState<
    "loading" | "error" | "ready"
  >("loading")
  const [assessment, setAssessment] = useState<PatientAssessment | null>(null)
  const [waveforms, setWaveforms] = useState<WaveformPayload | null>(null)
  const [reviewAudit, setReviewAudit] = useState<ReviewAuditItem[]>([])
  const [copiedField, setCopiedField] = useState<"code" | "device" | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const bannerRef = useRef<HTMLElement | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [bannerOffscreen, setBannerOffscreen] = useState(false)

  const [scalePages, setScalePages] = useState<Record<string, number>>({})
  const [rxPage, setRxPage] = useState(1)
  const [ticketPage, setTicketPage] = useState(1)
  const {
    slice: pagedTickets,
    items: tickets,
    feedback: ticketFeedback,
  } = useTicketPage({
    token,
    source: ticketPagination,
    items: patientTickets ?? [],
    patientIds: [patientId],
    page: ticketPage,
    pageSize: ORDER_PAGE_SIZE,
    onAuthExpired,
  })
  const [printTime, setPrintTime] = useState("")

  const [drawerOpen, setDrawerOpen] = useState(Boolean(initialView?.drawerMode))
  const [drawerMode, setDrawerMode] = useState<WorkspaceMode>(
    initialView?.drawerMode ?? "wst"
  )
  const [rxPrefill, setRxPrefill] = useState<PrescriptionPrefill | null>(null)
  const [activeTicket, setActiveTicket] = useState<MdtTicketItem | null>(null)
  const [drawerDirty, setDrawerDirty] = useState(false)
  const [drawerInstance, setDrawerInstance] = useState(0)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const handleBeforePrint = () =>
      onSectionChange("summary", { replace: true })
    window.addEventListener("beforeprint", handleBeforePrint)
    return () => window.removeEventListener("beforeprint", handleBeforePrint)
  }, [onSectionChange])

  useEffect(() => {
    onWaveformCountChange?.(assessment?.waveformClipCount ?? null)
  }, [assessment?.waveformClipCount, onWaveformCountChange])

  useEffect(() => {
    return () => onWaveformCountChange?.(null)
  }, [onWaveformCountChange])

  useEffect(() => {
    const node = bannerRef.current
    if (!node || typeof IntersectionObserver === "undefined") {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setBannerOffscreen(!entry.isIntersecting)
      },
      { rootMargin: "-64px 0px 0px 0px", threshold: 0 }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [profile?.patient.patientId])

  useEffect(() => {
    if (!bannerOffscreen || !profile) {
      onBannerCompactChange?.(null)
      return
    }
    onBannerCompactChange?.({
      maskedName: profile.patient.maskedName,
      patientCode: profile.patient.patientCode,
      currentGrade: profile.patient.currentGrade,
      gradeVariant: gradeBadgeVariant(profile.patient.currentGrade),
      highRisk: Boolean(assessment?.silentAspirationFlag),
    })
  }, [
    assessment?.silentAspirationFlag,
    bannerOffscreen,
    onBannerCompactChange,
    profile,
  ])

  useEffect(() => {
    return () => onBannerCompactChange?.(null)
  }, [onBannerCompactChange])

  // Refresh the home record when the queue syncs, independently of large waveform requests.
  useEffect(() => {
    let cancelled = false
    void fetchPatientProfile(token, patientId)
      .then((next) => {
        if (cancelled) return
        setProfile(next)
        setError(null)
      })
      .catch((reason) => {
        if (cancelled) return
        if (reason instanceof AuthExpiredError) {
          onAuthExpired(reason.message)
          return
        }
        setProfile(null)
        setError(
          reason instanceof Error
            ? reason.message
            : translate("患者病历加载失败。")
        )
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [onAuthExpired, patientId, patientSummary, reloadSeq, token])

  useEffect(() => {
    let cancelled = false
    const professional = isProfessionalReviewer(role)
    void (async () => {
      try {
        const nextAssessment = await fetchPatientAssessment(
          token,
          patientId,
          professional ? selectedSessionId : null
        )
        if (cancelled) return
        const targetSessionId =
          selectedSessionId ?? nextAssessment?.sessionId ?? null
        let nextWaveforms: WaveformPayload | null = null
        let nextAudit: ReviewAuditItem[] = []
        if (targetSessionId) {
          const [wf, auditList] = await Promise.all([
            fetchSessionWaveforms(token, targetSessionId, professional),
            fetchReviewAudit(token, targetSessionId, professional).catch(
              (reason) => {
                if (reason instanceof AuthExpiredError) throw reason
                return [] as ReviewAuditItem[]
              }
            ),
          ])
          if (cancelled) return
          nextWaveforms = wf
          nextAudit = auditList
        }
        setAssessment(nextAssessment)
        setWaveforms(nextWaveforms)
        setReviewAudit(nextAudit)
        setAssessmentStatus("ready")
      } catch (reason) {
        if (cancelled) return
        if (reason instanceof AuthExpiredError) {
          onAuthExpired(reason.message)
          return
        }
        setAssessment(null)
        setReviewAudit([])
        setWaveforms(null)
        setAssessmentStatus("error")
      }
    })()
    return () => {
      cancelled = true
    }
  }, [onAuthExpired, patientId, reloadSeq, role, selectedSessionId, token])

  function copyValue(field: "code" | "device", value: string) {
    if (!value) return
    void navigator.clipboard?.writeText(value).catch(() => {})
    setCopiedField(field)
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopiedField(null), 1500)
  }

  const openTicket = tickets.find(canReplyToTicket) ?? null

  function toggleWorkspace(
    targetMode: WorkspaceMode,
    options: {
      prefill?: PrescriptionPrefill
      ticket?: MdtTicketItem | null
    } = {}
  ) {
    if (
      drawerOpen &&
      drawerMode === targetMode &&
      options.ticket === undefined
    ) {
      setDrawerOpen(false)
      return
    }
    if (
      !drawerOpen &&
      drawerMode === targetMode &&
      options.ticket === undefined
    ) {
      setDrawerOpen(true)
      return
    }
    const openNext = () => {
      setDrawerMode(targetMode)
      setRxPrefill(options.prefill ?? null)
      if (options.ticket !== undefined) {
        setActiveTicket(options.ticket)
      } else if (targetMode === "ticket") {
        setActiveTicket(openTicket ?? tickets[0] ?? null)
      }
      setDrawerOpen(true)
    }
    if (drawerOpen || drawerDirty) {
      requestSafeAction(() => {
        onDirtyChange(false)
        setDrawerDirty(false)
        openNext()
      })
    } else {
      openNext()
    }
  }

  function handleDrawerHide() {
    setDrawerOpen(false)
  }

  function handleDrawerClose() {
    requestSafeAction(() => {
      onDirtyChange(false)
      setDrawerDirty(false)
      setDrawerOpen(false)
      setActiveTicket(null)
      setDrawerInstance((value) => value + 1)
    })
  }

  function handleSaved(message: string) {
    onDirtyChange(false)
    setDrawerDirty(false)
    onNotice(message)
    if (drawerMode === "ticket") {
      setDrawerOpen(false)
      setActiveTicket(null)
      setDrawerInstance((value) => value + 1)
    }
    setReloadSeq((seq) => seq + 1)
  }

  function handlePrint() {
    onSectionChange("summary", { replace: true })
    setPrintTime(
      new Date().toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai",
        hour12: false,
      })
    )
    window.setTimeout(() => window.print(), 50)
  }

  if (loading && !profile) {
    return (
      <Card>
        <CardPanel className="flex items-center gap-3 py-10">
          <Spinner className="size-5 text-primary" />
          <span className="text-sm text-muted-foreground">
            {translate("正在载入患者全景临床档案与评估摘要...")}
          </span>
        </CardPanel>
      </Card>
    )
  }

  if (error && !profile) {
    return (
      <Card>
        <CardPanel className="space-y-4 py-8">
          <p className="text-sm font-medium text-destructive-foreground">
            {error}
          </p>
          <div className="flex gap-2">
            <Button onClick={() => requestSafeAction(onBack)} variant="outline">
              <ArrowLeft />
              {backLabel}
            </Button>
            <Button
              onClick={() => {
                setLoading(true)
                setReloadSeq((seq) => seq + 1)
              }}
            >
              <RefreshCw />
              {translate("重试")}
            </Button>
          </div>
        </CardPanel>
      </Card>
    )
  }

  if (!profile) return null

  const p = profile.patient
  const followup = patientSummary?.followup
  const adherence = profile.homeAdherence
  const activeRx =
    profile.prescriptionHistory.find(
      (item) =>
        item.isActive &&
        (adherence.legacy || adherence.targetVersion === item.versionId)
    ) ?? null
  const qualityAlerts: string[] = []
  if (assessment?.qualityGate.electrodeDetached) {
    qualityAlerts.push(
      translate("电极接触阻抗过高（{{v}} kΩ）", {
        v: assessment.qualityGate.maxImpedanceKohm ?? "≥50",
      })
    )
  }
  if (assessment?.qualityGate.abnormalShutdown)
    qualityAlerts.push(translate("存在异常断电标记"))
  if (assessment?.qualityGate.isOfflineCapture)
    qualityAlerts.push(translate("SD 卡离线补传"))
  if (assessment?.qualityGate.unsynced)
    qualityAlerts.push(translate("存在待同步数据"))
  if (assessment?.qualityGate.missingMarker)
    qualityAlerts.push(translate("部分吞咽缺少人工标定"))

  const pagedRx = paginateItems(
    profile.prescriptionHistory,
    rxPage,
    ORDER_PAGE_SIZE
  )

  const siderailItems: Array<{
    mode: WorkspaceMode
    label: string
    icon: typeof ClipboardCheck
    badge?: number
    disabled?: boolean
  }> = [
    { mode: "wst", label: translate("床旁量表 (WST)"), icon: ClipboardCheck },
    {
      mode: "vvst",
      label: translate("V-VST 与 FOIS"),
      icon: SlidersHorizontal,
    },
    { mode: "prescription", label: translate("签发 IDDSI 处方"), icon: Pill },
    {
      mode: "ticket",
      label: !patientTickets
        ? translate("工单暂不可用")
        : openTicket
          ? translate("回访 MDT 工单")
          : translate("工单记录"),
      icon: Ticket,
      badge:
        ticketPagination?.byPatient.find((row) => row.patientId === patientId)
          ?.pendingTotal ?? tickets.filter(canReplyToTicket).length,
      disabled: tickets.length === 0,
    },
    { mode: "queue", label: translate("查房患者列表"), icon: Users },
  ]

  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start">
      <div className="min-w-0 flex-1 space-y-4">
        <div className="hidden border-b-2 border-foreground/70 pb-2 print:block">
          <h1 className="text-xl font-semibold">
            {translate("咽安护吞咽功能评估单")}
          </h1>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
            <span>
              {translate("患者编号：{{patientCode}}", {
                patientCode: p.patientCode,
              })}
            </span>
            <span>
              {translate("性别 / 年龄：{{gender}}/ {{v}}", {
                gender: translate(p.gender),
                v: formatAge(p.age),
              })}
            </span>
            <span>
              {translate("诊断：{{diagnosis}}", {
                diagnosis: translate(p.diagnosis),
              })}
            </span>
            <span>
              {translate("打印人：{{printedBy}}", { printedBy: printedBy })}
            </span>
            <span>{translate("打印时间：{{v}}", { v: printTime || "—" })}</span>
          </div>
          <p className="mt-1 text-[11px]">
            {translate(
              "本报告仅供临床复核参考，不作为诊断依据；疑似异常建议结合 VFSS / FEES 复核。"
            )}
          </p>
        </div>
        <section
          ref={bannerRef}
          aria-label={translate("患者信息条")}
          className="@container rounded-xl border bg-card px-4 py-3 shadow-xs print:hidden"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 @2xl:flex-nowrap">
            <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-start gap-2.5">
              <Button
                className={
                  hasSidebar ? "hidden" : "col-span-2 -ms-2 justify-self-start"
                }
                onClick={() => requestSafeAction(onBack)}
                size="sm"
                variant="ghost"
              >
                <ArrowLeft />
                {backLabel}
              </Button>
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                {p.maskedName.slice(0, 1) || translate("患")}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="text-base font-semibold tracking-tight">
                    {p.maskedName}
                  </h2>
                  <button
                    aria-label={translate("复制患者编号")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-sm border bg-background px-1.5 py-0.5 font-mono text-xs text-foreground transition-colors hover:bg-accent"
                    onClick={() => copyValue("code", p.patientCode)}
                    title={translate("点击复制患者编号")}
                    type="button"
                  >
                    <span>{p.patientCode}</span>
                    {copiedField === "code" ? (
                      <Check className="size-3 text-success-foreground" />
                    ) : (
                      <Copy className="size-3 text-muted-foreground" />
                    )}
                  </button>
                  <span className="text-xs text-muted-foreground">
                    {translate(p.gender)} · {formatAge(p.age)}
                  </span>
                  <Badge variant={gradeBadgeVariant(p.currentGrade)}>
                    {translate("{{currentGrade}}级", {
                      currentGrade: p.currentGrade,
                    })}
                  </Badge>
                  {p.currentFois != null && (
                    <Badge variant="secondary">
                      {translate("FOIS {{currentFois}}级", {
                        currentFois: p.currentFois,
                      })}
                    </Badge>
                  )}
                  {assessment?.silentAspirationFlag && (
                    <Badge
                      onClick={() => onSectionChange("waveforms")}
                      render={<button type="button" />}
                      title={translate("点击查看四通道波形与事件复核")}
                      variant="error"
                    >
                      {translate("误吸高危")}
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  {activeRx ? (
                    <Badge
                      className="h-auto max-w-full whitespace-normal sm:h-auto"
                      size="sm"
                      variant="info"
                    >
                      {translate("{{iddsiLiquid}}· 单口 ≤{{bolusLimitMl}}mL", {
                        iddsiLiquid: translate(activeRx.iddsiLiquid),
                        bolusLimitMl: activeRx.bolusLimitMl,
                      })}
                    </Badge>
                  ) : (
                    <Badge
                      onClick={() => toggleWorkspace("prescription")}
                      render={<button type="button" />}
                      size="sm"
                      title={translate("点击签发 IDDSI 处方")}
                      variant="warning"
                    >
                      {translate("尚无有效 IDDSI 处方")}
                    </Badge>
                  )}
                  <span className="truncate">
                    {translate("{{diagnosis}}· 设备", {
                      diagnosis: translate(p.diagnosis),
                    })}
                    {p.deviceSn || translate("未绑定")}
                  </span>
                  {followup && (
                    <span className="inline-flex flex-wrap items-center gap-1 text-primary tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="size-3.5 shrink-0" />
                        {translate("复诊计划")} ·
                      </span>
                      {followup.date ? (
                        <span>
                          {followup.date}{" "}
                          {followup.time || translate("时间未定")} (
                          {translate("北京时间")})
                        </span>
                      ) : (
                        translate("待核对")
                      )}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="grid w-full min-w-0 grid-cols-2 gap-1.5 md:ms-auto md:flex md:w-auto md:flex-wrap md:items-center max-md:[&_button]:h-auto max-md:[&_button]:min-h-9 max-md:[&_button]:min-w-0 max-md:[&_button]:py-1 max-md:[&_button]:text-xs max-md:[&_button]:whitespace-normal">
              <div className="contents md:hidden">
                <Button
                  onClick={() => toggleWorkspace("wst")}
                  size="sm"
                  variant="outline"
                >
                  <ClipboardCheck />
                  {translate("录量表")}
                </Button>
                <Button
                  onClick={() => toggleWorkspace("prescription")}
                  size="sm"
                  variant="outline"
                >
                  <Pill />
                  {translate("开处方")}
                </Button>
                <Button
                  className="md:hidden"
                  onClick={() => toggleWorkspace("queue")}
                  size="sm"
                  variant="outline"
                >
                  <Users />
                  {translate("查房队列")}
                </Button>
                {(openTicket || tickets.length > 0) && (
                  <Button
                    onClick={() =>
                      toggleWorkspace("ticket", {
                        ticket: openTicket ?? tickets[0],
                      })
                    }
                    size="sm"
                    variant={openTicket ? "default" : "outline"}
                  >
                    <Ticket />
                    {openTicket ? translate("回访工单") : translate("工单记录")}
                  </Button>
                )}
              </div>
              <Button
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((prev) => !prev)}
                size="sm"
                variant="ghost"
              >
                {detailsOpen ? translate("收起详情") : translate("显示更多")}
                {detailsOpen ? <ChevronUp /> : <ChevronDown />}
              </Button>
              <Button
                className="print:hidden"
                onClick={handlePrint}
                size="sm"
                variant="outline"
              >
                <Printer />
                {translate("打印评估单")}
              </Button>
            </div>
          </div>
          {detailsOpen && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t pt-2.5 text-[11px] text-muted-foreground">
              {p.deviceSn && (
                <button
                  aria-label={translate("复制设备编号")}
                  className="inline-flex items-center gap-1 font-mono text-foreground hover:underline"
                  onClick={() => copyValue("device", p.deviceSn)}
                  type="button"
                >
                  <span>SN {p.deviceSn}</span>
                  {copiedField === "device" ? (
                    <Check className="size-3 text-success-foreground" />
                  ) : (
                    <Copy className="size-3 text-muted-foreground" />
                  )}
                </button>
              )}
              {adherence.daysTracked !== null && (
                <span>
                  {translate("最近 {{daysTracked}} 个打卡日", {
                    daysTracked: adherence.daysTracked,
                  })}
                </span>
              )}
              {adherence.ctarAdherencePct !== null && (
                <span>
                  {translate("CTAR 依从率：{{ctarAdherencePct}}%", {
                    ctarAdherencePct: adherence.ctarAdherencePct,
                  })}
                </span>
              )}
              {assessment && (
                <>
                  <span>
                    {translate("当前会话：{{sessionCode}}", {
                      sessionCode:
                        waveforms?.sessionCode ?? assessment.sessionCode,
                    })}
                  </span>
                  <span>
                    {translate("接收时间：{{serverReceivedAt}}", {
                      serverReceivedAt: assessment.serverReceivedAt,
                    })}
                  </span>
                  <span>
                    {translate("复核状态：{{aiReviewBadge}}", {
                      aiReviewBadge: translate(assessment.aiReviewBadge),
                    })}
                  </span>
                </>
              )}
            </div>
          )}
        </section>

        {isOutOfLocation && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/8 px-3.5 py-2.5 text-xs text-warning-foreground"
            role="status"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" />
              {translate(
                "当前患者不属于顶部已切换的诊区「{{activeLocationLabel}}」，录入前请核对科室归属。",
                { activeLocationLabel: activeLocationLabel }
              )}
            </span>
            <Button
              onClick={() => requestSafeAction(onReturnToLocationQueue)}
              size="xs"
              variant="outline"
            >
              {translate("切回所选诊区队列")}
            </Button>
          </div>
        )}

        {selectedSessionId !== null && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/6 px-3.5 py-2 text-xs text-foreground"
            role="status"
          >
            <span className="flex items-center gap-2">
              <History className="size-4 shrink-0 text-primary" />
              {translate("正在查阅历史监测会话{{v}}", { v: " " })}
              <span className="font-mono font-semibold">
                {waveforms?.sessionCode ?? `#${selectedSessionId}`}
              </span>
              {!isProfessionalReviewer(role) &&
                "（当前账号显示历史四通道波形，客观摘要仍保留最新会话）"}
            </span>
            <div className="flex items-center gap-1.5">
              {section !== "waveforms" && (
                <Button
                  onClick={() => onSectionChange("waveforms")}
                  size="xs"
                  variant="outline"
                >
                  {translate("查看四通道示波")}
                </Button>
              )}
              <Button
                onClick={() => setSelectedSessionId(null)}
                size="xs"
                variant="outline"
              >
                {translate("返回最新会话")}
              </Button>
            </div>
          </div>
        )}

        <div hidden={hasSidebar}>
          <Tabs
            className="max-w-full min-w-0 overflow-x-auto pb-1"
            onValueChange={(value) => {
              if (
                value === "summary" ||
                value === "waveforms" ||
                value === "scales" ||
                value === "orders"
              ) {
                onSectionChange(value)
              }
            }}
            value={section}
          >
            <TabsList className="w-full min-w-max" variant="underline">
              {PATIENT_CHART_SECTIONS.map((item) => (
                <TabsTab key={item.id} value={item.id}>
                  {item.label}
                </TabsTab>
              ))}
            </TabsList>
          </Tabs>
        </div>

        <div className="@container min-w-0 flex-1 space-y-4">
          {section === "summary" && (
            <>
              {profile.todayCheckin && (
                <ClinicalHomeCheckin
                  key={profile.todayCheckin.day}
                  today={profile.todayCheckin}
                  patientId={patientId}
                  token={token}
                  onAuthExpired={onAuthExpired}
                />
              )}
              {assessmentStatus === "loading" ? (
                <p
                  className="flex items-center gap-2 text-sm text-muted-foreground"
                  role="status"
                >
                  <Spinner />
                  {translate("正在读取监测会话…")}
                </p>
              ) : assessmentStatus === "error" ? (
                <div
                  className="flex flex-wrap items-center gap-2 text-sm"
                  role="status"
                >
                  {translate("监测会话暂不可用。")}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setAssessmentStatus("loading")
                      setReloadSeq((seq) => seq + 1)
                    }}
                  >
                    <RefreshCw />
                    {translate("重试")}
                  </Button>
                </div>
              ) : !assessment ? (
                <Card>
                  <CardPanel className="space-y-3 py-8 text-center">
                    <p className="text-sm font-medium">
                      {translate("该患者暂无上位机客观监测会话")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {translate(
                        "可直接使用右侧工作区录入床旁 WST / V-VST 量表或签发 IDDSI 饮食处方。"
                      )}
                    </p>
                  </CardPanel>
                </Card>
              ) : (
                <>
                  <Card>
                    <CardPanel className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <ShieldAlert className="size-4 text-primary" />
                          <h3 className="text-sm font-semibold">
                            {translate("客观评估前置结论")}
                          </h3>
                          <Badge variant="outline">
                            {translate(assessment.aiReviewBadge)}
                          </Badge>
                          {assessment.finalReport && (
                            <Badge variant="success">
                              {translate("已定稿（{{signedBy}}）", {
                                signedBy: assessment.finalReport.signedBy,
                              })}
                            </Badge>
                          )}
                          {assessment.watermarkLabel && (
                            <Badge size="sm" variant="outline">
                              {translate(assessment.watermarkLabel)}
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs text-muted-foreground">
                            {assessment.sessionCode}
                          </span>
                          <Button
                            onClick={() => toggleWorkspace("wst")}
                            size="xs"
                            variant="outline"
                          >
                            <ClipboardCheck />
                            {translate("录量表")}
                          </Button>
                        </div>
                      </div>
                      <p className="text-sm font-medium text-foreground">
                        {assessment.suspectedCount > 0
                          ? translate(
                              "疑似吞咽异常 {{count}} 次，建议结合 VFSS/FEES 复核。",
                              {
                                count: assessment.suspectedCount,
                              }
                            )
                          : translate(
                              "当前无疑似事件标记，建议结合 VFSS/FEES 复核。"
                            )}
                      </p>
                      <p className="text-[11px] leading-5 text-muted-foreground">
                        {translate(
                          assessment.nonDiagnosticDisclaimer ||
                            "仅供筛查与复核参考，疑似信号建议结合 VFSS/FEES 复核。"
                        )}
                      </p>
                      {qualityAlerts.length > 0 && (
                        <div className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning/8 px-3 py-2 text-xs text-warning-foreground">
                          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                          <span>
                            {translate("采集质量提示：{{v}}。", {
                              v: qualityAlerts.join("；"),
                            })}
                          </span>
                        </div>
                      )}
                    </CardPanel>
                  </Card>

                  <div className="grid grid-cols-1 gap-3 @xs:grid-cols-2 @3xl:grid-cols-4">
                    {assessment.biomarkers.map((item) => (
                      <div
                        key={item.key}
                        className={cn(
                          "rounded-xl border bg-card p-3.5",
                          item.abnormal === true &&
                            "border-destructive/35 bg-destructive/5"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-muted-foreground">
                            {translate(item.label)}
                          </p>
                          {item.abnormal === true ? (
                            <Badge size="sm" variant="error">
                              {translate("越界 ↑")}
                            </Badge>
                          ) : (
                            item.abnormal === false && (
                              <Badge size="sm" variant="success">
                                {translate("正常")}
                              </Badge>
                            )
                          )}
                        </div>
                        <p className="mt-2 font-mono text-xl font-semibold tabular-nums">
                          {item.value == null ? "—" : item.value}
                          <span className="ms-1 text-xs font-normal text-muted-foreground">
                            {item.unit}
                          </span>
                        </p>
                        <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
                          {translate(item.normalRule)}
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
                    <Card>
                      <CardPanel className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-semibold">
                            {translate("会话统计与 PDF 归档")}
                          </h3>
                          <Button
                            onClick={() => onSectionChange("waveforms")}
                            size="sm"
                            variant="outline"
                          >
                            {translate("精读 {{waveformClipCount}}条切片", {
                              waveformClipCount: assessment.waveformClipCount,
                            })}
                          </Button>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-center">
                          <div className="rounded-lg border bg-muted/25 p-2.5">
                            <p className="text-[11px] text-muted-foreground">
                              {translate("总吞咽")}
                            </p>
                            <p className="mt-1 font-mono text-base font-semibold">
                              {assessment.totalSwallows}
                            </p>
                          </div>
                          <div className="rounded-lg border bg-muted/25 p-2.5">
                            <p className="text-[11px] text-muted-foreground">
                              {translate("疑似事件")}
                            </p>
                            <p className="mt-1 font-mono text-base font-semibold">
                              {assessment.suspectedCount}
                            </p>
                          </div>
                          <div className="rounded-lg border bg-muted/25 p-2.5">
                            <p className="text-[11px] text-muted-foreground">
                              {translate("顺畅率")}
                            </p>
                            <p className="mt-1 font-mono text-base font-semibold">
                              {assessment.smoothRatePct == null
                                ? "—"
                                : `${assessment.smoothRatePct}%`}
                            </p>
                          </div>
                        </div>
                        {assessment.pdfArchive && (
                          <p className="text-[11px] text-muted-foreground">
                            {translate("报告归档件：")}
                            <span className="font-mono">
                              {assessment.pdfArchive.filename}
                            </span>
                            （
                            {assessment.pdfArchive.status === "archived"
                              ? translate("已归档")
                              : translate("待上位机同步")}
                            ）
                          </p>
                        )}
                      </CardPanel>
                    </Card>

                    <Card>
                      <CardPanel className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold">
                            {translate("居家打卡与处方预览")}
                          </h3>
                          <div className="flex items-center gap-1.5">
                            {adherence.daysTracked !== null && (
                              <Badge variant="outline">
                                {translate("最近 {{daysTracked}} 个打卡日", {
                                  daysTracked: adherence.daysTracked,
                                })}
                              </Badge>
                            )}
                            <Button
                              onClick={() => toggleWorkspace("prescription")}
                              size="xs"
                              variant="outline"
                            >
                              <Pill />
                              {activeRx
                                ? translate("调整处方")
                                : translate("签发处方")}
                            </Button>
                          </div>
                        </div>
                        <div className="space-y-2.5">
                          <div>
                            <div className="mb-1 flex justify-between text-xs">
                              <span className="text-muted-foreground">
                                {translate("CTAR 训练依从率")}
                              </span>
                              <span className="font-mono font-medium">
                                {adherence.ctarAdherencePct === null
                                  ? "—"
                                  : adherence.ctarAdherencePct + "%"}
                              </span>
                            </div>
                            {adherence.ctarAdherencePct !== null && (
                              <Progress
                                aria-label={translate("CTAR 训练依从率")}
                                value={adherence.ctarAdherencePct}
                              >
                                <ProgressTrack>
                                  <ProgressIndicator />
                                </ProgressTrack>
                              </Progress>
                            )}
                            {adherence.setsTarget !== null &&
                              adherence.targetVersion !== null && (
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  {translate(
                                    "按当前处方 v{{version}} 的每日 {{sets}} 组目标统计",
                                    {
                                      version: adherence.targetVersion,
                                      sets: adherence.setsTarget,
                                    }
                                  )}
                                </p>
                              )}
                          </div>
                          <div>
                            <div className="mb-1 flex justify-between text-xs">
                              <span className="text-muted-foreground">
                                {translate("口腔清洁完成率")}
                              </span>
                              <span className="font-mono font-medium">
                                {adherence.oralHygieneRatePct === null
                                  ? "—"
                                  : adherence.oralHygieneRatePct + "%"}
                              </span>
                            </div>
                            {adherence.oralHygieneRatePct !== null && (
                              <Progress
                                aria-label={translate("口腔清洁完成率")}
                                value={adherence.oralHygieneRatePct}
                              >
                                <ProgressTrack>
                                  <ProgressIndicator />
                                </ProgressTrack>
                              </Progress>
                            )}
                          </div>
                        </div>
                        {activeRx ? (
                          <p className="rounded-lg border bg-muted/25 px-3 py-2 text-xs">
                            {translate(
                              "当前医嘱：{{iddsiLiquid}}，单口 ≤{{bolusLimitMl}}mL · {{ctarSummary}}",
                              {
                                iddsiLiquid: translate(activeRx.iddsiLiquid),
                                bolusLimitMl: activeRx.bolusLimitMl,
                                ctarSummary: formatLocalizedCtarSummary(
                                  activeRx.ctar
                                ),
                              }
                            )}
                          </p>
                        ) : (
                          <p className="rounded-lg border border-warning/30 bg-warning/8 px-3 py-2 text-xs text-warning-foreground">
                            {translate(
                              "尚未签发有效 IDDSI 处方，可点击右上角「签发处方」录入。"
                            )}
                          </p>
                        )}
                      </CardPanel>
                    </Card>
                  </div>
                </>
              )}

              <ClinicalSessionHistoryCard
                activeSessionId={
                  waveforms?.sessionId ?? assessment?.sessionId ?? null
                }
                onSelectSession={(nextSessionId) => {
                  const latestId = profile.sessionHistory[0]?.sessionId ?? null
                  setSelectedSessionId(
                    nextSessionId === latestId ? null : nextSessionId
                  )
                  if (!isProfessionalReviewer(role)) {
                    onSectionChange("waveforms")
                  } else {
                    window.scrollTo({ top: 0, behavior: "smooth" })
                  }
                }}
                sessions={profile.sessionHistory}
              />
            </>
          )}

          {section === "waveforms" && (
            <>
              {waveforms ? (
                <ClinicalWaveformCanvas
                  key={waveforms.sessionId}
                  auditEntries={reviewAudit}
                  canFinalize={isProfessionalReviewer(role)}
                  canReview={canReviewWaveform(role)}
                  finalReport={assessment?.finalReport ?? null}
                  finalized={Boolean(
                    assessment?.finalReport &&
                    assessment.finalReport.sessionId === waveforms.sessionId
                  )}
                  onAuthExpired={onAuthExpired}
                  onError={(msg) => onNotice(msg, "error")}
                  onReviewed={(message) => {
                    onNotice(message)
                    setReloadSeq((seq) => seq + 1)
                  }}
                  token={token}
                  waveforms={waveforms}
                />
              ) : (
                <Card>
                  <CardPanel className="py-10 text-center text-sm text-muted-foreground">
                    {translate("暂无可加载的四通道波形会话。")}
                  </CardPanel>
                </Card>
              )}
            </>
          )}

          {section === "scales" && (
            <Card>
              <CardPanel className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">
                    {translate("五大临床量表纵向轨迹")}
                  </h3>
                  <div className="flex gap-2">
                    <Button
                      onClick={() => toggleWorkspace("wst")}
                      size="sm"
                      variant="outline"
                    >
                      {translate("录入 WST")}
                    </Button>
                    <Button
                      onClick={() => toggleWorkspace("vvst")}
                      size="sm"
                      variant="outline"
                    >
                      {translate("录入 V-VST & FOIS")}
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
                  {(
                    [
                      ["WST", translate("洼田饮水试验")],
                      ["V_VST", translate("V-VST 容积黏度")],
                      ["FOIS", translate("FOIS 摄食分级")],
                      ["EAT_10", translate("EAT-10 吞咽筛查")],
                      ["COMFORT_7PT", translate("颈部舒适度评估")],
                    ] as const
                  ).map(([key, title]) => {
                    const rows = profile.fiveScales[key]
                    const paged = paginateItems(
                      rows,
                      scalePages[key] ?? 1,
                      SCALE_PAGE_SIZE
                    )
                    return (
                      <div key={key} className="rounded-lg border p-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold">{title}</span>
                          <Badge size="sm" variant="secondary">
                            {translate("{{length}}条", { length: rows.length })}
                          </Badge>
                        </div>
                        {rows.length === 0 ? (
                          <p className="mt-2 text-xs text-muted-foreground">
                            {translate("暂无记录")}
                          </p>
                        ) : (
                          <>
                            <ul className="mt-2 space-y-2 text-xs">
                              {paged.pageItems.map((item) => (
                                <li
                                  key={item.id}
                                  className="flex items-start justify-between gap-2 border-t pt-2 first:border-t-0 first:pt-0"
                                >
                                  <div className="min-w-0">
                                    <p className="font-medium text-foreground">
                                      {item.label}
                                    </p>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                      <span>{item.date}</span>
                                      <span>·</span>
                                      <span>
                                        {item.recordedByName ||
                                          item.recordedBy ||
                                          translate("系统")}
                                      </span>
                                      {item.onBehalf && (
                                        <Badge size="sm" variant="outline">
                                          {item.relationLabel ||
                                            translate("家属代填")}
                                        </Badge>
                                      )}
                                    </div>
                                  </div>
                                  {item.score != null && (
                                    <span className="shrink-0 font-mono font-semibold">
                                      {item.score}
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                            {paged.totalPages > 1 && (
                              <div className="mt-2 flex items-center justify-between border-t pt-2 text-[11px] text-muted-foreground">
                                <span>
                                  {paged.start}–{paged.end} / {paged.total}
                                </span>
                                <div className="flex items-center gap-1">
                                  <Button
                                    aria-label={translate("{{title}} 上一页", {
                                      title: title,
                                    })}
                                    disabled={paged.page <= 1}
                                    onClick={() =>
                                      setScalePages((prev) => ({
                                        ...prev,
                                        [key]: Math.max(1, paged.page - 1),
                                      }))
                                    }
                                    size="xs"
                                    variant="outline"
                                  >
                                    <ChevronLeft />
                                  </Button>
                                  <Button
                                    aria-label={translate("{{title}} 下一页", {
                                      title: title,
                                    })}
                                    disabled={paged.page >= paged.totalPages}
                                    onClick={() =>
                                      setScalePages((prev) => ({
                                        ...prev,
                                        [key]: Math.min(
                                          paged.totalPages,
                                          paged.page + 1
                                        ),
                                      }))
                                    }
                                    size="xs"
                                    variant="outline"
                                  >
                                    <ChevronRight />
                                  </Button>
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              </CardPanel>
            </Card>
          )}

          {section === "orders" && (
            <div className="space-y-4">
              <Card>
                <CardPanel className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">
                      {translate("IDDSI 饮食与康复处方历史")}
                    </h3>
                    <Button
                      onClick={() => toggleWorkspace("prescription")}
                      size="sm"
                      variant="outline"
                    >
                      {translate("新签处方")}
                    </Button>
                  </div>
                  {profile.prescriptionHistory.length === 0 ? (
                    <p className="py-4 text-center text-xs text-muted-foreground">
                      {translate("该患者尚未签发过历史处方。")}
                    </p>
                  ) : (
                    <>
                      <div className="space-y-2">
                        {pagedRx.pageItems.map((rx) => (
                          <div
                            key={rx.versionId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs"
                          >
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-semibold">
                                  v{rx.versionId}
                                </span>
                                <Badge
                                  variant={rx.isActive ? "success" : "outline"}
                                >
                                  {rx.isActive
                                    ? translate("生效中")
                                    : translate("历史版本")}
                                </Badge>
                                <span className="font-medium">
                                  {translate(rx.iddsiLiquid)} /{" "}
                                  {translate(rx.iddsiFood)}
                                </span>
                                <span className="text-muted-foreground">
                                  {translate(
                                    "· 单口 ≤{{bolusLimitMl}}mL · CTAR {{ctar}}",
                                    {
                                      bolusLimitMl: rx.bolusLimitMl,
                                      ctar: rx.ctar,
                                    }
                                  )}
                                </span>
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                {translate("签发：")}
                                {rx.signedBy || translate("待签名")} ·{" "}
                                {rx.createdAt}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                      {pagedRx.totalPages > 1 && (
                        <div className="flex items-center justify-between border-t pt-2.5 text-xs text-muted-foreground">
                          <span>
                            {translate(
                              "第 {{start}}–{{end}}条 / 共 {{total}}条",
                              {
                                start: pagedRx.start,
                                end: pagedRx.end,
                                total: pagedRx.total,
                              }
                            )}
                          </span>
                          <div className="flex items-center gap-1">
                            <Button
                              disabled={pagedRx.page <= 1}
                              onClick={() =>
                                setRxPage((p) => Math.max(1, p - 1))
                              }
                              size="xs"
                              variant="outline"
                            >
                              {translate("上一页")}
                            </Button>
                            <Button
                              disabled={pagedRx.page >= pagedRx.totalPages}
                              onClick={() =>
                                setRxPage((p) =>
                                  Math.min(pagedRx.totalPages, p + 1)
                                )
                              }
                              size="xs"
                              variant="outline"
                            >
                              {translate("下一页")}
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </CardPanel>
              </Card>

              <Card>
                <CardPanel className="space-y-3">
                  <h3 className="text-sm font-semibold">
                    {translate("关联 MDT 预警工单")}
                  </h3>
                  {limitedTicketHistory && <LimitedTicketHistory />}
                  {ticketFeedback}
                  {!ticketFeedback && tickets.length === 0 && (
                    <p className="py-4 text-center text-xs text-muted-foreground">
                      {patientTickets
                        ? translate("当前患者名下暂无异常预警工单。")
                        : translate("工单暂不可用")}
                    </p>
                  )}
                  {!ticketFeedback && tickets.length > 0 && (
                    <>
                      <div className="space-y-2">
                        {pagedTickets.pageItems.map((ticket) => (
                          <div
                            key={ticket.alertId}
                            className="flex flex-col gap-2 rounded-lg border p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-semibold">
                                  {ticket.alertCode}
                                </span>
                                <Badge
                                  variant={
                                    ticket.severity === "high"
                                      ? "error"
                                      : "warning"
                                  }
                                >
                                  {ticketStage(ticket).label}
                                </Badge>
                                {ticket.watermarkLabel && (
                                  <Badge variant="outline">
                                    {translate(ticket.watermarkLabel)}
                                  </Badge>
                                )}
                              </div>
                              <p className="font-medium">
                                {ticket.titleDoctor}
                              </p>
                              <p className="text-muted-foreground">
                                {ticket.detailText}
                              </p>
                              {ticket.resolutionNote && (
                                <p className="text-[11px] text-foreground">
                                  {translate("最近回访：{{resolutionNote}}", {
                                    resolutionNote: ticket.resolutionNote,
                                  })}
                                </p>
                              )}
                            </div>
                            <Button
                              className="shrink-0"
                              onClick={() =>
                                toggleWorkspace("ticket", { ticket })
                              }
                              size="sm"
                              variant="outline"
                            >
                              {translate(
                                canReplyToTicket(ticket)
                                  ? "回访回复"
                                  : "查看回访"
                              )}
                            </Button>
                          </div>
                        ))}
                      </div>
                      {pagedTickets.totalPages > 1 && (
                        <div className="flex items-center justify-between border-t pt-2.5 text-xs text-muted-foreground">
                          <span>
                            {translate(
                              "第 {{start}}–{{end}}条 / 共{{v}}{{total}}条",
                              {
                                start: pagedTickets.start,
                                end: pagedTickets.end,
                                v: " ",
                                total: pagedTickets.total,
                              }
                            )}
                          </span>
                          <div className="flex items-center gap-1">
                            <Button
                              disabled={pagedTickets.page <= 1}
                              onClick={() =>
                                setTicketPage(pagedTickets.page - 1)
                              }
                              size="xs"
                              variant="outline"
                            >
                              {translate("上一页")}
                            </Button>
                            <Button
                              disabled={
                                pagedTickets.page >= pagedTickets.totalPages
                              }
                              onClick={() =>
                                setTicketPage(pagedTickets.page + 1)
                              }
                              size="xs"
                              variant="outline"
                            >
                              {translate("下一页")}
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </CardPanel>
              </Card>
            </div>
          )}
        </div>
      </div>

      <ClinicalWorkspaceDrawer
        activeLocationLabel={activeLocationLabel}
        instanceKey={drawerInstance}
        locationPatients={locationPatients}
        mode={drawerMode}
        onAuthExpired={onAuthExpired}
        onClose={handleDrawerClose}
        onDirtyChange={(dirty, title) => {
          setDrawerDirty(dirty)
          onDirtyChange(dirty, title)
        }}
        onHide={handleDrawerHide}
        onModeChange={(nextMode, prefill) =>
          toggleWorkspace(nextMode, prefill ? { prefill } : {})
        }
        onSaved={handleSaved}
        onSelectPatient={(targetPatientId) => {
          if (targetPatientId !== patientId) {
            requestSafeAction(() => {
              onDirtyChange(false)
              onSwitchPatient(targetPatientId)
            })
          }
        }}
        open={drawerOpen}
        patientId={patientId}
        patientLabel={`${p.maskedName} (${p.patientCode})`}
        prescriptionPrefill={rxPrefill}
        ticket={
          activeTicket
            ? (tickets.find((item) => item.alertId === activeTicket.alertId) ??
              activeTicket)
            : drawerMode === "ticket" && drawerOpen
              ? (openTicket ?? tickets[0] ?? null)
              : null
        }
        token={token}
      />

      <aside
        aria-label={translate("临床快捷工作区工具条")}
        className="sticky top-20 hidden h-fit w-12 shrink-0 flex-col items-center gap-1.5 rounded-xl border bg-card py-2 shadow-xs md:flex"
        data-clinical-siderail
      >
        {siderailItems.map((item) => {
          const Icon = item.icon
          const active = drawerOpen && drawerMode === item.mode
          return (
            <Tooltip key={item.mode}>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={item.label}
                    aria-pressed={active}
                    className="relative"
                    disabled={item.disabled}
                    onClick={() => toggleWorkspace(item.mode)}
                    size="icon-sm"
                    variant={active ? "default" : "ghost"}
                  />
                }
              >
                <Icon />
                {item.badge != null && item.badge > 0 && (
                  <span className="absolute end-1 top-1 size-2 rounded-full bg-destructive" />
                )}
                {!drawerOpen && drawerDirty && drawerMode === item.mode && (
                  <span
                    aria-label={translate("有未保存草稿")}
                    className="absolute end-1 bottom-1 size-1.5 rounded-full bg-warning-foreground"
                    title={translate("有未保存草稿，点击恢复")}
                  />
                )}
              </TooltipTrigger>
              <TooltipPopup side="left">{item.label}</TooltipPopup>
            </Tooltip>
          )
        })}
      </aside>
    </div>
  )
}
