import { useCallback, useEffect, useRef, useState } from "react"
import {
  CircleHelp,
  Menu as MenuIcon,
  PanelLeft,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  X,
} from "lucide-react"

import { GlobalPatientSearchDialog } from "@/components/clinical-patient-search"
import { ClinicalFollowups } from "@/components/clinical-followups"
import { initialFollowupView } from "@/lib/followups"
import { AccountMenu } from "@/components/account-menu"
import { LoginPage } from "@/components/login-page"
import { SiteRegistration } from "@/components/site-registration"
import { GuideDialog } from "@/components/app-dialogs"
import {
  AppSwitcherMenu,
  LocationPickerDialog,
  LocationTriggerButton,
  ResearchExportDialog,
} from "@/components/clinical-command-bar"
import {
  ClinicalPatientChart,
  type ClinicalPatientInitialView,
  type CompactPatientBar,
} from "@/components/clinical-patient-chart"
import {
  ClinicalTriagePage,
  MdtTicketsPage,
} from "@/components/clinical-triage"
import {
  DashboardErrorGate,
  DashboardLoadingGate,
} from "@/components/dashboard-gate"
import {
  DevicesPage,
  MembersPage,
  OverviewPage,
  RawFilesPage,
  ReportsPage,
} from "@/components/dashboard-pages"
import {
  NavigationList,
  PATIENT_CHART_SECTIONS,
  PatientChartNav,
  type ChartSection,
  type ViewId,
} from "@/components/navigation-list"
import { ReportSheet } from "@/components/report-sheet"
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import { ThemeToggleButton } from "@/components/theme-toggle"
import {
  Tooltip,
  TooltipPopup,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  buildClinicalLocations,
  clearRecentPatientIds,
  clearSessionClinicalState,
  fetchMdtTickets,
  fetchTriage,
  filterPatientsByLocation,
  filterTicketsByLocation,
  isLocationRemembered,
  readRecentPatientIds,
  readStoredLocation,
  recordRecentPatient,
  storeLocation,
  type MdtTicketsPayload,
  type TriagePayload,
} from "@/lib/clinical-data"
import {
  EMPTY_DASHBOARD,
  type DashboardData,
  type Report,
} from "@/lib/dashboard-data"
import { startActivityRefresh } from "@/lib/activity-refresh"
import { translate, normalizeLocale } from "@/i18n"
import {
  AuthExpiredError,
  clearStoredAuth,
  fetchLiveDashboard,
  readStoredAuth,
  storeAuth,
  type AuthSession,
} from "@/lib/live-data"
import { cn } from "@/lib/utils"

const VIEW_TITLES: Record<ViewId, string> = {
  triage: translate("临床分诊"),
  tickets: translate("MDT 工单"),
  followups: translate("复诊日程"),
  overview: translate("数据总览"),
  devices: translate("设备管理"),
  reports: translate("评估报告"),
  raw: translate("原始文件"),
  members: translate("成员与记录"),
}

const SIDEBAR_KEY = "swallowcare.cossUi.sidebarCollapsed"
const VIEW_IDS: ViewId[] = [
  "triage",
  "tickets",
  "followups",
  "overview",
  "devices",
  "reports",
  "raw",
  "members",
]
const CLINICAL_VIEWS = new Set<ViewId>(["triage", "tickets", "followups"])

type SyncState = "signed-out" | "syncing" | "live" | "error"
type Notice = { message: string; tone: "default" | "error" }

function requestedViewFromUrl(
  params = new URLSearchParams(window.location.search)
): ViewId | null {
  const value = params.get("view")
  return VIEW_IDS.includes(value as ViewId) ? (value as ViewId) : null
}

function resolveViewForRole(
  role: string | null,
  preferred: ViewId | null
): ViewId {
  if (!role) return preferred ?? "overview"
  if (role === "admin") return preferred ?? "overview"
  if (preferred && CLINICAL_VIEWS.has(preferred)) return preferred
  return "triage"
}

function initialScope(
  params = new URLSearchParams(window.location.search)
): string {
  return params.get("dept") ?? "all"
}

function initialReportId(
  params = new URLSearchParams(window.location.search)
): string | null {
  return params.get("report")
}

function initialPatientId(
  params = new URLSearchParams(window.location.search)
): number | null {
  const raw = params.get("patient")
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

function initialChartSection(
  params = new URLSearchParams(window.location.search)
): ChartSection {
  const value = params.get("section")
  return PATIENT_CHART_SECTIONS.some((item) => item.id === value)
    ? (value as ChartSection)
    : "summary"
}

function initialSidebarState(): boolean {
  try {
    const saved = localStorage.getItem(SIDEBAR_KEY)
    if (saved === "1") return true
    if (saved === "0") return false
  } catch {
    // Storage can be unavailable in private browsing; use the viewport default.
  }
  return window.innerWidth < 1280
}

export function App() {
  const [initialAuth] = useState<AuthSession | null>(() => readStoredAuth())
  const [auth, setAuth] = useState<AuthSession | null>(initialAuth)
  const [view, setView] = useState<ViewId>(() =>
    resolveViewForRole(initialAuth?.user.role ?? null, requestedViewFromUrl())
  )
  const [scopeId, setScopeId] = useState(initialScope)
  const [followupView, setFollowupView] = useState(initialFollowupView)
  const [locationId, setLocationId] = useState(() =>
    readStoredLocation(initialAuth?.user.username)
  )
  const [locationRemembered, setLocationRemembered] = useState(() =>
    isLocationRemembered(initialAuth?.user.username)
  )
  const [locationDialogOpen, setLocationDialogOpen] = useState(false)
  const [pendingLocationPrompt, setPendingLocationPrompt] = useState(false)
  const [researchExportOpen, setResearchExportOpen] = useState(false)
  const [recentPatientIds, setRecentPatientIds] = useState<number[]>(() =>
    readRecentPatientIds(5)
  )
  const [sidebarCollapsed, setSidebarCollapsed] = useState(initialSidebarState)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [data, setData] = useState<DashboardData>(EMPTY_DASHBOARD)
  const [triage, setTriage] = useState<TriagePayload | null>(null)
  const [tickets, setTickets] = useState<MdtTicketsPayload | null>(null)
  const [syncState, setSyncState] = useState<SyncState>(
    initialAuth ? "syncing" : "signed-out"
  )
  const [syncError, setSyncError] = useState<string | null>(null)
  const [selectedReportId, setSelectedReportId] = useState<string | null>(
    initialReportId
  )
  const [selectedPatientId, setSelectedPatientId] = useState<number | null>(
    initialPatientId
  )
  const [patientSection, setPatientSection] =
    useState<ChartSection>(initialChartSection)
  const [chartWaveformCount, setChartWaveformCount] = useState<number | null>(
    null
  )
  const [compactPatient, setCompactPatient] =
    useState<CompactPatientBar | null>(null)
  const [patientInitialView, setPatientInitialView] =
    useState<ClinicalPatientInitialView | null>(null)
  const [focusRawId, setFocusRawId] = useState<string | null>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const [dirtyFormTitle, setDirtyFormTitle] = useState<string | null>(null)
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const noticeTimer = useRef<number | null>(null)
  const loadGeneration = useRef(0)
  const lastUrlRef = useRef(window.location.href)
  const navModeRef = useRef<"push" | "replace">("replace")

  const isAdmin = auth?.user.role === "admin"
  const activeView = resolveViewForRole(auth?.user.role ?? null, view)
  const isClinicalView = CLINICAL_VIEWS.has(activeView)
  const selectedReport =
    data.reports.find((report) => report.id === selectedReportId) ?? null

  const allPatients = triage?.patients ?? []
  const locationOptions = buildClinicalLocations(allPatients)
  const resolvedLocationId = locationOptions.some((o) => o.id === locationId)
    ? locationId
    : "all"
  const activeLocationOption =
    locationOptions.find((o) => o.id === resolvedLocationId) ??
    locationOptions[0]
  const locationDialogVisible =
    locationDialogOpen ||
    (pendingLocationPrompt &&
      isClinicalView &&
      Boolean(triage) &&
      locationOptions.length > 2 &&
      !locationRemembered)
  const locationPatients = filterPatientsByLocation(
    allPatients,
    resolvedLocationId
  )
  const scopedTickets = tickets
    ? (() => {
        const filtered = filterTicketsByLocation(
          tickets.tickets,
          locationPatients,
          resolvedLocationId
        )
        return {
          ...tickets,
          tickets: filtered,
          pendingTotal:
            resolvedLocationId === "all"
              ? tickets.pendingTotal
              : filtered.filter((item) => item.workflowStage !== "CLOSED")
                  .length,
          pendingHighRisk:
            resolvedLocationId === "all"
              ? tickets.pendingHighRisk
              : filtered.filter(
                  (item) =>
                    item.workflowStage !== "CLOSED" && item.severity === "high"
                ).length,
        }
      })()
    : null
  const isOutOfLocation =
    resolvedLocationId !== "all" &&
    selectedPatientId !== null &&
    !locationPatients.some((p) => p.patientId === selectedPatientId)
  const fromFollowups = activeView === "followups"
  const chartBackLabel = fromFollowups
    ? translate("返回复诊日程")
    : translate("返回分诊队列")
  const followupCount = triage?.hasFollowups
    ? locationPatients.filter(
        (p) => p.followup?.date && p.followup.date >= triage.monitoringDate
      ).length
    : undefined
  const inPatientChart = Boolean(
    auth &&
    (activeView === "triage" || fromFollowups) &&
    selectedPatientId !== null
  )
  const activePatientSummary =
    selectedPatientId !== null
      ? (allPatients.find(
          (patient) => patient.patientId === selectedPatientId
        ) ?? null)
      : null
  const patientTickets =
    selectedPatientId !== null && tickets
      ? tickets.tickets.filter(
          (ticket) => ticket.patientId === selectedPatientId
        )
      : null
  const activePatientOpenTickets =
    patientTickets?.filter((ticket) => ticket.workflowStage !== "CLOSED")
      .length ?? activePatientSummary?.pendingTickets

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed ? "1" : "0")
    } catch {
      // Ignore storage failures; the current session still keeps the state.
    }
  }, [sidebarCollapsed])

  useEffect(() => {
    if (!auth) return
    const params = new URLSearchParams()
    const currentLang = new URLSearchParams(window.location.search).get("lang")
    if (normalizeLocale(currentLang)) params.set("lang", currentLang!)
    if (activeView !== (isAdmin ? "overview" : "triage")) {
      params.set("view", activeView)
    }
    if (isAdmin && !isClinicalView && scopeId !== "all") {
      params.set("dept", scopeId)
    }
    if (isAdmin && selectedReportId) params.set("report", selectedReportId)
    if (inPatientChart && selectedPatientId !== null) {
      params.set("patient", String(selectedPatientId))
      if (patientSection !== "summary") params.set("section", patientSection)
    }
    const search = params.toString()
    const nextUrl = `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`
    if (navModeRef.current === "push") {
      window.history.pushState(null, "", nextUrl)
    } else {
      window.history.replaceState(null, "", nextUrl)
    }
    navModeRef.current = "replace"
    lastUrlRef.current = window.location.href
  }, [
    activeView,
    auth,
    isAdmin,
    isClinicalView,
    inPatientChart,
    patientSection,
    scopeId,
    selectedPatientId,
    selectedReportId,
  ])

  useEffect(() => {
    if (!dirtyFormTitle) return
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", handleBeforeUnload)
    return () => window.removeEventListener("beforeunload", handleBeforeUnload)
  }, [dirtyFormTitle])

  useEffect(() => {
    function applyUrlState(url: URL) {
      const params = url.searchParams
      navModeRef.current = "replace"
      setView(
        resolveViewForRole(
          auth?.user.role ?? null,
          requestedViewFromUrl(params)
        )
      )
      setScopeId(initialScope(params))
      setSelectedReportId(initialReportId(params))
      setSelectedPatientId(initialPatientId(params))
      setPatientSection(initialChartSection(params))
    }

    function handlePopState() {
      const targetUrl = window.location.href
      if (!dirtyFormTitle) {
        lastUrlRef.current = targetUrl
        applyUrlState(new URL(targetUrl))
        return
      }
      if (targetUrl !== lastUrlRef.current) {
        window.history.pushState(null, "", lastUrlRef.current)
      }
      setPendingAction(() => () => {
        setDirtyFormTitle(null)
        lastUrlRef.current = targetUrl
        window.history.pushState(null, "", targetUrl)
        applyUrlState(new URL(targetUrl))
      })
    }
    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [auth?.user.role, dirtyFormTitle])

  useEffect(() => {
    const label = !auth
      ? translate("工作台登录")
      : inPatientChart
        ? translate("患者临床工作区")
        : VIEW_TITLES[activeView]
    document.title = translate("{{label}} · 咽安护", { label })
  }, [activeView, auth, inPatientChart])

  const showNotice = useCallback(
    (message: string, tone: Notice["tone"] = "default") => {
      setNotice({ message, tone })
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
      noticeTimer.current =
        tone === "error" ? null : window.setTimeout(() => setNotice(null), 3600)
    },
    []
  )

  const clearSession = useCallback(() => {
    loadGeneration.current += 1
    clearSessionClinicalState()
    clearStoredAuth()
    setAuth(null)
    setData(EMPTY_DASHBOARD)
    setTriage(null)
    setTickets(null)
    setSyncState("signed-out")
    setSyncError(null)
    setScopeId("all")
    setLocationDialogOpen(false)
    setPendingLocationPrompt(false)
    setResearchExportOpen(false)
    setSelectedReportId(null)
    setSelectedPatientId(null)
    setPatientInitialView(null)
    setPatientSection("summary")
    setChartWaveformCount(null)
    setCompactPatient(null)
    setFocusRawId(null)
    setRecentPatientIds([])
    setFollowupView(initialFollowupView)
    setLocationId("all")
    setLocationRemembered(false)
    setDirtyFormTitle(null)
    setPendingAction(null)
    setGuideOpen(false)
    setMobileNavOpen(false)
    navModeRef.current = "replace"
    const lang = normalizeLocale(
      new URLSearchParams(window.location.search).get("lang")
    )
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (lang ? "?lang=" + lang : "")
    )
    window.scrollTo({ top: 0 })
  }, [])

  const handleAuthExpired = useCallback(
    (message: string) => {
      clearSession()
      showNotice(message, "error")
    },
    [clearSession, showNotice]
  )

  const requestSafeAction = useCallback(
    (action: () => void) => {
      if (!dirtyFormTitle) {
        action()
        return
      }
      setPendingAction(() => action)
    },
    [dirtyFormTitle]
  )

  const handleWorkspaceDirty = useCallback((dirty: boolean, title?: string) => {
    setDirtyFormTitle(dirty ? (title ?? translate("临床工作区")) : null)
  }, [])

  const fetchRoleData = useCallback(
    async (
      session: AuthSession,
      generation: number,
      silent: boolean,
      activeScopeId: string
    ) => {
      try {
        // A failed module may be retried independently of the data already on screen.
        // An expired session invalidates the entire workspace immediately.
        const failed: string[] = []
        async function readModule<T>(label: string, request: Promise<T>) {
          try {
            return await request
          } catch (reason) {
            if (reason instanceof AuthExpiredError) throw reason
            failed.push(label)
            return null
          }
        }
        const [nextData, nextTriage, nextTickets] = await Promise.all([
          session.user.role === "admin"
            ? readModule(
                translate("实时账本"),
                fetchLiveDashboard(session.token)
              )
            : null,
          readModule(translate("临床分诊"), fetchTriage(session.token)),
          readModule(translate("MDT 工单"), fetchMdtTickets(session.token)),
        ])
        if (generation !== loadGeneration.current) return
        if (nextData) {
          setData(nextData)
          if (
            activeScopeId !== "all" &&
            !nextData.departments.some((d) => d.id === activeScopeId)
          )
            setScopeId("all")
        }
        if (nextTriage) setTriage(nextTriage)
        if (nextTickets) setTickets(nextTickets)
        if (failed.length) {
          setSyncError(
            translate("{{modules}} 同步失败，相关内容可能缺失或已过期。", {
              modules: failed.join(" · "),
            })
          )
          setSyncState("error")
          return
        }
        setSyncState("live")
        setSyncError(null)
        if (!silent) {
          showNotice(
            session.user.role === "admin"
              ? translate("实时账本与临床队列已同步。")
              : translate("临床队列已同步。")
          )
        }
      } catch (reason) {
        if (generation !== loadGeneration.current) return
        const message =
          reason instanceof Error
            ? reason.message
            : translate("实时数据同步失败。")
        if (
          reason instanceof AuthExpiredError ||
          message.includes("登录已失效")
        ) {
          handleAuthExpired(message)
          return
        }
        setSyncError(message)
        setSyncState("error")
        if (!silent) showNotice(message, "error")
      }
    },
    [handleAuthExpired, showNotice]
  )

  const loadLive = useCallback(
    (session: AuthSession, silent = false) => {
      const generation = loadGeneration.current + 1
      loadGeneration.current = generation
      if (!silent) {
        setSyncState("syncing")
        setSyncError(null)
      }
      void fetchRoleData(session, generation, silent, scopeId)
    },
    [fetchRoleData, scopeId]
  )

  useEffect(() => {
    if (!auth || syncState === "signed-out") return
    return startActivityRefresh({
      isBlocked: () =>
        Boolean(dirtyFormTitle) ||
        syncState === "syncing" ||
        syncState === "error",
      onRefresh: () => loadLive(auth, true),
    })
  }, [auth, dirtyFormTitle, loadLive, syncState])

  useEffect(() => {
    if (initialAuth) {
      const generation = loadGeneration.current + 1
      loadGeneration.current = generation
      void fetchRoleData(initialAuth, generation, false, scopeId)
    }
    return () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    }
    // Run once on mount; stored credentials refresh once after initial paint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function navigate(nextView: ViewId, preservePatient = false) {
    const resolved = resolveViewForRole(auth?.user.role ?? null, nextView)
    navModeRef.current = "push"
    setView(resolved)
    setMobileNavOpen(false)
    if (resolved !== "raw") setFocusRawId(null)
    if (!preservePatient) {
      setPatientInitialView(null)
      setSelectedPatientId(null)
      setPatientSection("summary")
      setChartWaveformCount(null)
    }
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  function openPatientChart(
    patientId: number,
    initialView?: ClinicalPatientInitialView
  ) {
    setRecentPatientIds(recordRecentPatient(patientId, 5))
    setPatientInitialView(
      initialView ? { drawerMode: initialView.drawerMode } : null
    )
    setPatientSection(initialView?.section ?? "summary")
    setChartWaveformCount(null)
    setSelectedPatientId(patientId)
    navigate(fromFollowups ? "followups" : "triage", true)
  }

  function closePatientChart() {
    navModeRef.current = "push"
    setPatientInitialView(null)
    setPatientSection("summary")
    setChartWaveformCount(null)
    setCompactPatient(null)
    setSelectedPatientId(null)
    window.scrollTo({ top: 0 })
  }

  const selectChartSection = useCallback(
    (next: ChartSection, options?: { replace?: boolean }) => {
      if (next === patientSection) return
      navModeRef.current = options?.replace ? "replace" : "push"
      setPatientSection(next)
      if (!options?.replace) {
        window.scrollTo({ top: 0, behavior: "smooth" })
      }
    },
    [patientSection]
  )

  function handleSelectLocation(nextLocationId: string, remember?: boolean) {
    setLocationId(nextLocationId)
    setFollowupView(initialFollowupView)
    if (remember !== undefined) setLocationRemembered(remember)
    storeLocation(nextLocationId, remember, auth?.user.username)
    const option = locationOptions.find((item) => item.id === nextLocationId)
    const suffix = remember === true ? translate("（已记住为默认诊区）") : ""
    showNotice(
      translate("当前执业上下文已切换为「{{label}}」{{suffix}}。", {
        label: option?.label ?? translate("全部诊区"),
        suffix,
      })
    )
  }

  function handleLogin(session: AuthSession) {
    clearSessionClinicalState()
    navModeRef.current = "replace"
    setAuth(session)
    storeAuth(session)
    setData(EMPTY_DASHBOARD)
    setTriage(null)
    setTickets(null)
    setSyncError(null)
    setSelectedPatientId(null)
    setPatientInitialView(null)
    setPatientSection("summary")
    setChartWaveformCount(null)
    setCompactPatient(null)
    setRecentPatientIds([])
    setFollowupView(initialFollowupView)
    setLocationId(readStoredLocation(session.user.username))
    setLocationRemembered(isLocationRemembered(session.user.username))
    setPendingLocationPrompt(!isLocationRemembered(session.user.username))
    setDirtyFormTitle(null)
    setPendingAction(null)
    setView(resolveViewForRole(session.user.role, requestedViewFromUrl()))
    loadLive(session)
  }

  function handleLogout() {
    clearSession()
    showNotice(translate("已退出工作台账号。"))
  }

  function handleViewRaw(report: Report) {
    if (scopeId !== "all" && scopeId !== report.deptId) {
      const hasDept = data.departments.some(
        (department) => department.id === report.deptId
      )
      setScopeId(hasDept ? report.deptId : "all")
    }
    setSelectedReportId(null)
    setFocusRawId(report.rawFileId ?? null)
    navigate("raw")
  }

  const scopeItems = [
    {
      value: "all",
      label: translate("全部 {{length}} 个协作科室", {
        length: data.departments.length,
      }),
    },
    ...data.departments.map((department) => ({
      value: department.id,
      label: department.shortName,
    })),
  ]

  const scopeSelector = () => (
    <Select
      items={scopeItems}
      onValueChange={(value) => {
        if (typeof value === "string") setScopeId(value)
      }}
      value={scopeId}
    >
      <SelectTrigger
        aria-label={translate("协作科室范围")}
        className="h-8 max-w-72 min-w-40"
        size="sm"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {scopeItems.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  )

  const syncCopy =
    syncState === "live"
      ? translate("已连接实时接口")
      : syncState === "syncing"
        ? translate("正在同步实时数据")
        : syncState === "error"
          ? translate("实时同步失败")
          : translate("登录后读取实时数据")

  const activeDataReady = isClinicalView
    ? Boolean(triage && (activeView !== "tickets" || scopedTickets))
    : data.isLive

  if (!auth) {
    return (
      <TooltipProvider>
        <LoginPage notice={notice} onSuccess={handleLogin} />
      </TooltipProvider>
    )
  }

  return (
    <TooltipProvider>
      <div
        className="relative isolate flex min-h-svh bg-background text-foreground"
        data-app-shell
      >
        <aside
          className={cn(
            "sticky top-0 hidden h-svh shrink-0 flex-col border-e bg-sidebar transition-[width] duration-200 ease-out lg:flex",
            sidebarCollapsed ? "w-[72px]" : "w-[264px]"
          )}
          data-app-sidebar
        >
          <div
            className={cn(
              "flex h-16 shrink-0 items-center border-b",
              sidebarCollapsed ? "justify-center px-2" : "gap-2.5 px-3.5"
            )}
          >
            {!sidebarCollapsed && (
              <>
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">
                  {translate("咽")}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold tracking-tight">
                    {translate("咽安护工作台")}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {translate("临床 MDT 与数据中心")}
                  </p>
                </div>
              </>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={
                      sidebarCollapsed
                        ? translate("展开目录")
                        : translate("收起目录")
                    }
                    className={cn(
                      "text-muted-foreground",
                      !sidebarCollapsed && "ms-auto"
                    )}
                    onClick={() =>
                      setSidebarCollapsed((collapsed) => !collapsed)
                    }
                    size="icon-sm"
                    variant="ghost"
                  />
                }
              >
                <PanelLeft className="size-4" />
              </TooltipTrigger>
              <TooltipPopup side={sidebarCollapsed ? "right" : "bottom"}>
                {sidebarCollapsed
                  ? translate("展开目录")
                  : translate("收起目录")}
              </TooltipPopup>
            </Tooltip>
          </div>
          <div className="flex-1 overflow-y-auto px-2.5 py-4">
            {inPatientChart ? (
              <PatientChartNav
                activeSection={patientSection}
                collapsed={sidebarCollapsed}
                backLabel={chartBackLabel}
                onBack={() => requestSafeAction(closePatientChart)}
                onSelectSection={selectChartSection}
                openTicketCount={activePatientOpenTickets}
                patientLabel={
                  activePatientSummary
                    ? `${activePatientSummary.maskedName} · ${activePatientSummary.patientCode}`
                    : undefined
                }
                waveformCount={chartWaveformCount}
              />
            ) : (
              <NavigationList
                activeView={activeView}
                collapsed={sidebarCollapsed}
                data={data}
                onSelect={(next) => requestSafeAction(() => navigate(next))}
                role={auth.user.role}
                showCounts={Boolean(data.isLive || triage)}
                ticketPendingCount={scopedTickets?.pendingTotal}
                followupCount={followupCount}
                triageCount={triage ? locationPatients.length : undefined}
              />
            )}
          </div>
          <div className="border-t p-2.5">
            {sidebarCollapsed ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      aria-label={translate("只存不管算")}
                      className="mx-auto grid size-9 place-items-center rounded-lg text-muted-foreground"
                      role="img"
                      tabIndex={0}
                    />
                  }
                >
                  <ShieldCheck className="size-4" />
                </TooltipTrigger>
                <TooltipPopup side="right">
                  {translate("只存不管算")}
                </TooltipPopup>
              </Tooltip>
            ) : (
              <div className="rounded-lg bg-background/65 p-3">
                <div className="flex items-center gap-2 text-xs font-medium">
                  <ShieldCheck className="size-4 text-primary" />
                  {translate("只存不管算")}
                </div>
                <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">
                  {translate("云端不重算生理指标，仅做校验、归档与权限隔离。")}
                </p>
              </div>
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header
            className="sticky top-0 z-30 border-b bg-background/92 backdrop-blur-md"
            data-app-header
          >
            <div className="flex min-h-16 items-center justify-between gap-1 px-2 sm:gap-3 sm:px-4 lg:px-7">
              <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2">
                <Button
                  aria-label={translate("打开目录")}
                  className="lg:hidden"
                  onClick={() => setMobileNavOpen(true)}
                  size="icon-sm"
                  variant="ghost"
                >
                  <MenuIcon />
                </Button>
                {inPatientChart && compactPatient ? (
                  <h1 className="min-w-0">
                    <button
                      aria-label={translate(
                        "回到顶部查看 {{maskedName}} 完整信息",
                        { maskedName: compactPatient.maskedName }
                      )}
                      className="flex max-w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-accent"
                      onClick={() =>
                        window.scrollTo({ top: 0, behavior: "smooth" })
                      }
                      title={translate("点击回到顶部查看完整患者信息")}
                      type="button"
                    >
                      <span className="truncate text-sm font-semibold tracking-tight sm:text-base">
                        {compactPatient.maskedName}
                      </span>
                      <span className="shrink-0 font-mono text-xs font-normal text-muted-foreground">
                        {compactPatient.patientCode}
                      </span>
                      <Badge
                        className="hidden shrink-0 sm:inline-flex"
                        size="sm"
                        variant={compactPatient.gradeVariant}
                      >
                        {translate("{{currentGrade}}级", {
                          currentGrade: compactPatient.currentGrade,
                        })}
                      </Badge>
                      {compactPatient.highRisk && (
                        <Badge
                          className="hidden shrink-0 md:inline-flex"
                          size="sm"
                          variant="error"
                        >
                          {translate("误吸高危")}
                        </Badge>
                      )}
                    </button>
                  </h1>
                ) : (
                  <h1 className="min-w-0 text-base leading-tight font-semibold tracking-[-0.025em] max-sm:line-clamp-2 sm:truncate sm:text-lg lg:text-xl">
                    {inPatientChart
                      ? translate("患者临床工作区")
                      : VIEW_TITLES[activeView]}
                  </h1>
                )}
                {triage && isClinicalView && (
                  <>
                    <span
                      aria-hidden="true"
                      className="hidden h-4 w-px bg-border sm:inline-block"
                    />
                    <LocationTriggerButton
                      activeOption={activeLocationOption}
                      onClick={() => setLocationDialogOpen(true)}
                    />
                  </>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-0 sm:gap-1.5">
                <div className="hidden sm:block">
                  <ThemeToggleButton />
                </div>
                {triage && (
                  <GlobalPatientSearchDialog
                    activeLocationId={resolvedLocationId}
                    activeLocationLabel={
                      activeLocationOption?.label ?? translate("全部诊区")
                    }
                    activePatientId={selectedPatientId}
                    allPatients={allPatients}
                    locationPatients={locationPatients}
                    onSelectPatient={(nextPid) =>
                      requestSafeAction(() => openPatientChart(nextPid))
                    }
                    recentPatientIds={recentPatientIds}
                    onClearRecent={() => {
                      clearRecentPatientIds()
                      setRecentPatientIds([])
                    }}
                  />
                )}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        aria-label={translate("{{syncCopy}}，点击立即刷新", {
                          syncCopy: syncCopy,
                        })}
                        className="relative"
                        onClick={() => void loadLive(auth)}
                        size="icon-sm"
                        variant="ghost"
                      />
                    }
                  >
                    <RefreshCw
                      className={cn(
                        "size-4",
                        syncState === "syncing" && "animate-spin"
                      )}
                    />
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute end-1 bottom-1 size-1.5 rounded-full ring-2 ring-background",
                        syncState === "live" && "bg-success",
                        syncState === "syncing" && "bg-primary",
                        syncState === "error" && "bg-destructive",
                        syncState === "signed-out" && "bg-muted-foreground/40"
                      )}
                    />
                  </TooltipTrigger>
                  <TooltipPopup>
                    {translate("{{syncCopy}}· 点击刷新", {
                      syncCopy: syncCopy,
                    })}
                  </TooltipPopup>
                </Tooltip>
                <AppSwitcherMenu
                  activeView={activeView}
                  isAdmin={isAdmin}
                  onOpenGuide={() => setGuideOpen(true)}
                  onSelectView={(nextView) =>
                    requestSafeAction(() => navigate(nextView))
                  }
                />
                <AccountMenu
                  activeLocationLabel={
                    triage
                      ? (activeLocationOption?.label ?? translate("全部诊区"))
                      : undefined
                  }
                  auth={auth}
                  onLogout={() => requestSafeAction(handleLogout)}
                />
              </div>
            </div>
          </header>

          <main className="min-w-0 flex-1">
            <div className="mx-auto w-full max-w-[1440px] px-4 py-6 lg:px-7 lg:py-7">
              {isAdmin &&
                !isClinicalView &&
                data.isLive &&
                data.departments.length > 0 && (
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card/70 px-3.5 py-2.5">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {translate("协作科室统计范围")}
                      </span>
                      <span>
                        {translate("· 按授权组织架构过滤只读台账与设备")}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {scopeSelector()}
                      {scopeId !== "all" && (
                        <Button
                          onClick={() => setScopeId("all")}
                          size="xs"
                          variant="ghost"
                        >
                          {translate("查看全部")}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              {activeDataReady && syncState === "error" && syncError && (
                <div
                  role="alert"
                  className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm"
                >
                  <span>{syncError}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void loadLive(auth)}
                  >
                    <RefreshCw />
                    {translate("重新同步")}
                  </Button>
                </div>
              )}
              {!activeDataReady ? (
                syncState === "error" ? (
                  <DashboardErrorGate
                    message={syncError}
                    onLogout={handleLogout}
                    onRetry={() => void loadLive(auth)}
                  />
                ) : (
                  <DashboardLoadingGate />
                )
              ) : (
                <>
                  {(activeView === "triage" || fromFollowups) && triage && (
                    <>
                      {selectedPatientId !== null ? (
                        <ClinicalPatientChart
                          key={selectedPatientId}
                          activeLocationLabel={
                            activeLocationOption?.label ?? translate("全部诊区")
                          }
                          followup={activePatientSummary?.followup ?? null}
                          patientTickets={patientTickets}
                          isOutOfLocation={isOutOfLocation}
                          initialView={patientInitialView}
                          locationPatients={locationPatients}
                          onBannerCompactChange={setCompactPatient}
                          onSectionChange={selectChartSection}
                          onWaveformCountChange={setChartWaveformCount}
                          onAuthExpired={handleAuthExpired}
                          backLabel={chartBackLabel}
                          onBack={closePatientChart}
                          onDirtyChange={handleWorkspaceDirty}
                          onNotice={(message, tone) => {
                            showNotice(message, tone)
                            if (tone !== "error") void loadLive(auth, true)
                          }}
                          onReturnToLocationQueue={closePatientChart}
                          onSwitchPatient={openPatientChart}
                          patientId={selectedPatientId}
                          printedBy={auth.user.displayName}
                          requestSafeAction={requestSafeAction}
                          role={auth.user.role}
                          section={patientSection}
                          token={auth.token}
                        />
                      ) : fromFollowups ? (
                        triage.hasFollowups ? (
                          <ClinicalFollowups
                            patients={locationPatients}
                            today={triage.monitoringDate}
                            location={
                              activeLocationOption?.label ??
                              translate("全部诊区")
                            }
                            view={followupView}
                            onChange={setFollowupView}
                            onOpenPatient={openPatientChart}
                          />
                        ) : (
                          <div className="space-y-3 text-sm" role="status">
                            <p>{translate("当前服务端未提供复诊日程。")}</p>
                            <Button
                              onClick={() => navigate("triage")}
                              variant="outline"
                            >
                              {translate("返回分诊队列")}
                            </Button>
                          </div>
                        )
                      ) : (
                        <ClinicalTriagePage
                          activeLocationLabel={
                            activeLocationOption?.label ?? translate("全部诊区")
                          }
                          locationFiltered={resolvedLocationId !== "all"}
                          locationPatients={locationPatients}
                          onOpenResearchExport={() =>
                            setResearchExportOpen(true)
                          }
                          onResetLocation={() => handleSelectLocation("all")}
                          onSelectPatient={openPatientChart}
                          triage={triage}
                        />
                      )}
                    </>
                  )}
                  {activeView === "tickets" && scopedTickets && (
                    <MdtTicketsPage
                      activeLocationLabel={
                        activeLocationOption?.label ?? translate("全部诊区")
                      }
                      locationFiltered={resolvedLocationId !== "all"}
                      onAuthExpired={handleAuthExpired}
                      onDirtyChange={handleWorkspaceDirty}
                      onOpenPatient={openPatientChart}
                      onResetLocation={() =>
                        requestSafeAction(() => handleSelectLocation("all"))
                      }
                      onUpdated={(message) => {
                        showNotice(message)
                        void loadLive(auth, true)
                      }}
                      payload={scopedTickets}
                      requestSafeAction={requestSafeAction}
                      token={auth.token}
                    />
                  )}
                  {isAdmin && activeView === "overview" && (
                    <OverviewPage
                      data={data}
                      onNavigate={(next) => navigate(next)}
                      onSelectReport={(report) =>
                        setSelectedReportId(report.id)
                      }
                      onSelectScope={(nextScope) =>
                        setScopeId((prev) =>
                          prev === nextScope ? "all" : nextScope
                        )
                      }
                      scopeId={scopeId}
                    />
                  )}
                  {isAdmin && activeView === "reports" && (
                    <ReportsPage
                      data={data}
                      onSelectReport={(report) =>
                        setSelectedReportId(report.id)
                      }
                      scopeId={scopeId}
                    />
                  )}
                  {isAdmin && activeView === "devices" && (
                    <DevicesPage data={data} scopeId={scopeId} />
                  )}
                  {isAdmin && activeView === "raw" && (
                    <RawFilesPage
                      data={data}
                      focusRawId={focusRawId}
                      scopeId={scopeId}
                    />
                  )}
                  {isAdmin && activeView === "members" && (
                    <MembersPage data={data} scopeId={scopeId} />
                  )}
                </>
              )}
              <footer className="mt-10 border-t pt-4 text-[11px] leading-5 text-muted-foreground">
                <p>
                  <span className="font-medium text-foreground">
                    {translate("非诊断声明")}
                  </span>
                  <span className="mx-1.5">·</span>
                  {translate(
                    "仅供筛查与复核参考，疑似信号建议结合 VFSS / FEES 复核。"
                  )}
                </p>
                <p className="mt-1">
                  {translate(
                    "咽安护 SwallowCare · 临床 MDT 与云端安全中间层 · 只存不管算"
                  )}
                </p>
                <div className="mt-1">
                  <SiteRegistration />
                </div>
              </footer>
            </div>
          </main>
        </div>
      </div>

      <Sheet onOpenChange={setMobileNavOpen} open={mobileNavOpen}>
        <SheetPopup className="w-[19rem] max-w-[86vw]" side="left">
          <SheetHeader>
            <SheetTitle>{translate("咽安护工作台")}</SheetTitle>
            <SheetDescription>
              {translate("临床 MDT 与数据归档平台")}
            </SheetDescription>
          </SheetHeader>
          <SheetPanel>
            <NavigationList
              activeView={activeView}
              data={data}
              onSelect={(next) => requestSafeAction(() => navigate(next))}
              role={auth.user.role}
              showCounts={Boolean(data.isLive || triage)}
              ticketPendingCount={scopedTickets?.pendingTotal}
              followupCount={followupCount}
              triageCount={triage ? locationPatients.length : undefined}
            />
            <div className="mt-5 border-t pt-4">
              <div className="mb-2 flex items-center justify-between px-2.5 text-sm sm:hidden">
                {translate("外观")}
                <ThemeToggleButton />
              </div>
              <Button
                className="w-full justify-start"
                render={<a href="/console/" />}
                variant="ghost"
              >
                <Stethoscope />
                {translate("旧版控制台")}
              </Button>
              <Button
                className="mt-1 w-full justify-start"
                onClick={() => {
                  setMobileNavOpen(false)
                  setGuideOpen(true)
                }}
                variant="ghost"
              >
                <CircleHelp />
                {translate("使用引导")}
              </Button>
            </div>
          </SheetPanel>
        </SheetPopup>
      </Sheet>

      <AlertDialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingAction(null)
        }}
        open={Boolean(pendingAction)}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {translate("放弃未保存的临床录入？")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              「{dirtyFormTitle ?? translate("临床工作区")}
              {translate("」中仍有未提交内容，继续切换将丢失已填写内容。")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {translate("继续编辑")}
            </AlertDialogClose>
            <Button
              onClick={() => {
                const action = pendingAction
                setPendingAction(null)
                setDirtyFormTitle(null)
                action?.()
              }}
              variant="destructive"
            >
              {translate("放弃并切换")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      <ReportSheet
        onClose={() => setSelectedReportId(null)}
        onViewRaw={handleViewRaw}
        report={selectedReport}
      />
      <GuideDialog onOpenChange={setGuideOpen} open={guideOpen} />
      {triage && (
        <>
          <LocationPickerDialog
            activeId={resolvedLocationId}
            displayName={auth.user.displayName}
            initialRemember={locationRemembered}
            onConfirm={(nextLoc, remember) =>
              requestSafeAction(() => handleSelectLocation(nextLoc, remember))
            }
            onOpenChange={(nextOpen) => {
              setLocationDialogOpen(nextOpen)
              if (!nextOpen) setPendingLocationPrompt(false)
            }}
            open={locationDialogVisible}
            options={locationOptions}
          />
          <ResearchExportDialog
            onAuthExpired={handleAuthExpired}
            onNotice={showNotice}
            onOpenChange={setResearchExportOpen}
            open={researchExportOpen}
            role={auth.user.role}
            token={auth.token}
          />
        </>
      )}

      {notice && (
        <div
          className={cn(
            "fixed end-5 bottom-5 z-50 flex max-w-[min(24rem,calc(100vw-2.5rem))] items-start gap-2.5 rounded-xl border bg-popover px-3.5 py-3 text-xs shadow-lg",
            notice.tone === "error"
              ? "border-destructive/25 text-destructive-foreground"
              : "text-foreground"
          )}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          <RefreshCw
            className={cn(
              "mt-0.5 size-3.5 shrink-0",
              notice.tone === "error"
                ? "text-destructive"
                : "text-success-foreground",
              syncState === "syncing" && "animate-spin"
            )}
          />
          <span className="min-w-0 flex-1 leading-5">{notice.message}</span>
          <button
            aria-label={translate("关闭提示")}
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => setNotice(null)}
            type="button"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}
    </TooltipProvider>
  )
}

export default App
