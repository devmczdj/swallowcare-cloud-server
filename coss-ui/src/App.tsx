import { useEffect, useRef, useState } from "react"
import {
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Menu as MenuIcon,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  X,
} from "lucide-react"

import { AccountMenu } from "@/components/account-menu"
import { GuideDialog, LoginDialog } from "@/components/app-dialogs"
import {
  DevicesPage,
  LiveStatus,
  MembersPage,
  OverviewPage,
  RawFilesPage,
  ReportsPage,
} from "@/components/dashboard-pages"
import {
  NavigationList,
  type ViewId,
} from "@/components/navigation-list"
import { ReportSheet } from "@/components/report-sheet"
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
import {
  Tooltip,
  TooltipPopup,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  SAMPLE_DASHBOARD,
  type DashboardData,
  type Report,
} from "@/lib/dashboard-data"
import {
  clearStoredAuth,
  fetchLiveDashboard,
  readStoredAuth,
  storeAuth,
  type AuthSession,
} from "@/lib/live-data"
import { cn } from "@/lib/utils"

const VIEW_TITLES: Record<ViewId, string> = {
  overview: "数据总览",
  devices: "设备管理",
  reports: "评估报告",
  raw: "原始文件",
  members: "成员与记录",
}

const SIDEBAR_KEY = "swallowcare.cossUi.sidebarCollapsed"
const VIEW_IDS: ViewId[] = [
  "overview",
  "devices",
  "reports",
  "raw",
  "members",
]

type SyncState = "sample" | "syncing" | "live" | "error"
type Notice = { message: string; tone: "default" | "error" }

function initialView(): ViewId {
  const value = new URLSearchParams(window.location.search).get("view")
  return VIEW_IDS.includes(value as ViewId)
    ? (value as ViewId)
    : "overview"
}

function initialScope(): string {
  return (
    new URLSearchParams(window.location.search).get("dept") ?? "all"
  )
}

function initialReportId(): string | null {
  return new URLSearchParams(window.location.search).get("report")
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
  const [view, setView] = useState<ViewId>(initialView)
  const [scopeId, setScopeId] = useState(initialScope)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(initialSidebarState)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [data, setData] = useState<DashboardData>(SAMPLE_DASHBOARD)
  const [auth, setAuth] = useState<AuthSession | null>(() => readStoredAuth())
  const [syncState, setSyncState] = useState<SyncState>("sample")
  const [selectedReportId, setSelectedReportId] = useState<string | null>(
    initialReportId,
  )
  const [focusRawId, setFocusRawId] = useState<string | null>(null)
  const [loginOpen, setLoginOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const noticeTimer = useRef<number | null>(null)
  const selectedReport =
    data.reports.find((report) => report.id === selectedReportId) ?? null

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed ? "1" : "0")
    } catch {
      // Ignore storage failures; the current session still keeps the state.
    }
  }, [sidebarCollapsed])

  useEffect(() => {
    const params = new URLSearchParams()
    if (view !== "overview") params.set("view", view)
    if (scopeId !== "all") params.set("dept", scopeId)
    if (selectedReportId) params.set("report", selectedReportId)
    const search = params.toString()
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`,
    )
  }, [scopeId, selectedReportId, view])

  useEffect(() => {
    function handlePopState() {
      setView(initialView())
      setScopeId(initialScope())
      setSelectedReportId(initialReportId())
    }
    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [])

  useEffect(() => {
    document.title = `${VIEW_TITLES[view]} · 咽安护数据中心`
  }, [view])

  useEffect(() => {
    const session = readStoredAuth()
    if (session) {
      void loadLive(session)
    }
    return () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    }
    // Run once on mount; credentials restored from storage are intentionally
    // refreshed only after the first paint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function showNotice(
    message: string,
    tone: Notice["tone"] = "default",
  ) {
    setNotice({ message, tone })
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    noticeTimer.current =
      tone === "error"
        ? null
        : window.setTimeout(() => setNotice(null), 3600)
  }

  async function loadLive(session: AuthSession) {
    setSyncState("syncing")
    try {
      const live = await fetchLiveDashboard(session.token)
      setData(live)
      if (
        scopeId !== "all" &&
        !live.departments.some((department) => department.id === scopeId)
      ) {
        setScopeId("all")
      }
      setSyncState("live")
      showNotice("实时账本已同步。")
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : "实时账本同步失败。"
      setSyncState("error")
      if (message.includes("登录已失效")) {
        clearStoredAuth()
        setAuth(null)
        setData(SAMPLE_DASHBOARD)
        setSyncState("sample")
        showNotice(message, "error")
        return
      }
      showNotice(message, "error")
    }
  }

  function navigate(nextView: ViewId) {
    setView(nextView)
    setMobileNavOpen(false)
    if (nextView !== "raw") setFocusRawId(null)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  function handleLogin(session: AuthSession) {
    setAuth(session)
    storeAuth(session)
    void loadLive(session)
  }

  function handleLogout() {
    clearStoredAuth()
    setAuth(null)
    setData(SAMPLE_DASHBOARD)
    setSyncState("sample")
    setScopeId("all")
    setSelectedReportId(null)
    setFocusRawId(null)
    showNotice("已退出管理员账号。")
  }

  function handleViewRaw(report: Report) {
    if (scopeId !== "all" && scopeId !== report.deptId) {
      setScopeId(report.deptId)
    }
    setSelectedReportId(null)
    setFocusRawId(report.rawFileId ?? null)
    navigate("raw")
  }

  const scopeItems = [
    {
      value: "all",
      label: `全部 ${data.departments.length} 个协作科室`,
    },
    ...data.departments.map((department) => ({
      value: department.id,
      label: department.shortName,
    })),
  ]

  const syncCopy =
    syncState === "live"
      ? "已连接实时账本"
      : syncState === "syncing"
        ? "正在同步实时账本"
        : syncState === "error"
          ? "实时同步失败，当前保留样张数据"
          : "当前为界面样张数据"

  return (
    <TooltipProvider>
      <div className="isolate relative flex min-h-svh bg-background text-foreground">
        <aside
          className={cn(
            "sticky top-0 hidden h-svh shrink-0 flex-col border-e bg-sidebar transition-[width] duration-200 ease-out lg:flex",
            sidebarCollapsed ? "w-[72px]" : "w-[232px]",
          )}
        >
          <div
            className={cn(
              "flex h-16 shrink-0 items-center border-b",
              sidebarCollapsed
                ? "flex-col justify-center gap-1 px-2"
                : "gap-2.5 px-3.5",
            )}
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">
              咽
            </span>
            {!sidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold tracking-tight">
                  咽安护数据中心
                </p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  云端数据管理平台
                </p>
              </div>
            )}
            <Button
              aria-label={sidebarCollapsed ? "展开目录" : "收起目录"}
              className={cn(
                "text-muted-foreground",
                !sidebarCollapsed && "ms-auto",
              )}
              onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
              size="icon-xs"
              variant="ghost"
            >
              {sidebarCollapsed ? <ChevronRight /> : <ChevronLeft />}
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto px-2.5 py-4">
            <NavigationList
              activeView={view}
              collapsed={sidebarCollapsed}
              data={data}
              onSelect={navigate}
            />
          </div>
          <div className="border-t p-2.5">
            {sidebarCollapsed ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      aria-label="只存不管算"
                      className="mx-auto grid size-9 place-items-center rounded-lg text-muted-foreground"
                      role="img"
                      tabIndex={0}
                    />
                  }
                >
                  <ShieldCheck className="size-4" />
                </TooltipTrigger>
                <TooltipPopup side="right">只存不管算</TooltipPopup>
              </Tooltip>
            ) : (
              <div className="rounded-lg bg-background/65 p-3">
                <div className="flex items-center gap-2 text-xs font-medium">
                  <ShieldCheck className="size-4 text-primary" />
                  只存不管算
                </div>
                <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">
                  云端不重算生理指标，仅做校验、归档与权限隔离。
                </p>
              </div>
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 border-b bg-background/92 backdrop-blur-md">
            <div className="flex min-h-16 items-center gap-2 px-4 lg:px-7">
              <Button
                aria-label="打开目录"
                className="lg:hidden"
                onClick={() => setMobileNavOpen(true)}
                size="icon-sm"
                variant="ghost"
              >
                <MenuIcon />
              </Button>
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <h1 className="truncate text-xl font-semibold tracking-[-0.025em]">
                  {VIEW_TITLES[view]}
                </h1>
                <div className="hidden md:block">
                  <Select
                    items={scopeItems}
                    onValueChange={(value) => {
                      if (typeof value === "string") setScopeId(value)
                    }}
                    value={scopeId}
                  >
                    <SelectTrigger
                      aria-label="协作科室范围"
                      className="h-8 min-w-40 max-w-72"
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
                </div>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        aria-label={`同步状态：${syncCopy}`}
                        size="icon-xs"
                        variant="ghost"
                      />
                    }
                  >
                    <span
                      className={cn(
                        "size-2 rounded-full",
                        syncState === "live" && "bg-success",
                        syncState === "syncing" && "animate-pulse bg-primary",
                        syncState === "error" && "bg-destructive",
                        syncState === "sample" && "bg-warning",
                      )}
                    />
                  </TooltipTrigger>
                  <TooltipPopup>{syncCopy}</TooltipPopup>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        aria-label="使用引导"
                        onClick={() => setGuideOpen(true)}
                        size="icon-xs"
                        variant="ghost"
                      />
                    }
                  >
                    <CircleHelp />
                  </TooltipTrigger>
                  <TooltipPopup>使用引导</TooltipPopup>
                </Tooltip>
                <Button
                  className="hidden xl:inline-flex"
                  render={<a href="/console/" />}
                  size="sm"
                  variant="ghost"
                >
                  <Stethoscope />
                  临床控制台
                </Button>
              </div>
              <AccountMenu
                auth={auth}
                onGuide={() => setGuideOpen(true)}
                onLogin={() => setLoginOpen(true)}
                onLogout={handleLogout}
                onRefresh={() => {
                  if (auth) void loadLive(auth)
                }}
                syncing={syncState === "syncing"}
              />
            </div>
          </header>

          <main className="min-w-0 flex-1">
            <div className="mx-auto w-full max-w-[1440px] px-4 py-6 lg:px-7 lg:py-7">
              {!data.isLive && (
                <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-primary/15 bg-primary/5 px-4 py-2.5 text-xs text-muted-foreground">
                  <LiveStatus data={data} />
                  <span className="hidden h-3 w-px bg-border sm:block" />
                  <span className="flex-1">
                    当前展示界面样张数据，登录管理员账号后自动读取实时账本。
                  </span>
                  {!auth && (
                    <Button
                      onClick={() => setLoginOpen(true)}
                      size="xs"
                      variant="outline"
                    >
                      登录同步
                    </Button>
                  )}
                </div>
              )}
              {view === "overview" && (
                <OverviewPage
                  data={data}
                  onNavigate={navigate}
                  onScopeChange={setScopeId}
                  onSelectReport={(report) =>
                    setSelectedReportId(report.id)
                  }
                  scopeId={scopeId}
                />
              )}
              {view === "reports" && (
                <ReportsPage
                  data={data}
                  onSelectReport={(report) =>
                    setSelectedReportId(report.id)
                  }
                  scopeId={scopeId}
                />
              )}
              {view === "devices" && (
                <DevicesPage data={data} scopeId={scopeId} />
              )}
              {view === "raw" && (
                <RawFilesPage
                  data={data}
                  focusRawId={focusRawId}
                  scopeId={scopeId}
                />
              )}
              {view === "members" && (
                <MembersPage data={data} scopeId={scopeId} />
              )}

              <footer className="mt-10 border-t pt-4 text-[11px] leading-5 text-muted-foreground">
                <p>
                  <span className="font-medium text-foreground">非诊断声明</span>
                  <span className="mx-1.5">·</span>
                  仅供筛查与复核参考，疑似信号建议结合 VFSS / FEES 复核。
                </p>
                <p className="mt-1">
                  咽安护 SwallowCare · 云端数据管理与安全中间层 · 只存不管算
                </p>
              </footer>
            </div>
          </main>
        </div>
      </div>

      <Sheet onOpenChange={setMobileNavOpen} open={mobileNavOpen}>
        <SheetPopup className="w-[19rem] max-w-[86vw]" side="left">
          <SheetHeader>
            <SheetTitle>咽安护数据中心</SheetTitle>
            <SheetDescription>多科室数据管理与安全归档平台</SheetDescription>
          </SheetHeader>
          <SheetPanel>
            <NavigationList
              activeView={view}
              data={data}
              onSelect={navigate}
            />
            <div className="mt-5 border-t pt-4">
              <Button
                className="w-full justify-start"
                render={<a href="/console/" />}
                variant="ghost"
              >
                <Stethoscope />
                前往临床控制台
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
                使用引导
              </Button>
            </div>
          </SheetPanel>
        </SheetPopup>
      </Sheet>

      <ReportSheet
        onClose={() => setSelectedReportId(null)}
        onViewRaw={handleViewRaw}
        report={selectedReport}
      />
      <LoginDialog
        onOpenChange={setLoginOpen}
        onSuccess={handleLogin}
        open={loginOpen}
      />
      <GuideDialog onOpenChange={setGuideOpen} open={guideOpen} />

      {notice && (
        <div
          className={cn(
            "fixed bottom-5 end-5 z-50 flex max-w-[min(24rem,calc(100vw-2.5rem))] items-start gap-2.5 rounded-xl border bg-popover px-3.5 py-3 text-xs shadow-lg",
            notice.tone === "error"
              ? "border-destructive/25 text-destructive-foreground"
              : "text-foreground",
          )}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          <RefreshCw
            className={cn(
              "mt-0.5 size-3.5 shrink-0",
              notice.tone === "error"
                ? "text-destructive"
                : "text-success-foreground",
              syncState === "syncing" && "animate-spin",
            )}
          />
          <span className="min-w-0 flex-1 leading-5">{notice.message}</span>
          <button
            aria-label="关闭提示"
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
