import { Fragment, useEffect, useState } from "react"
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
  ShieldCheck,
  Ticket,
} from "lucide-react"

import {
  LimitedTicketHistory,
  useTicketPage,
} from "@/components/clinical-ticket-page"
import { ClinicalWorkspaceDrawer } from "@/components/clinical-workspace-drawer"
import type { ClinicalPatientInitialView } from "@/components/clinical-patient-chart"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardPanel } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import {
  applyTriageQuickFilters,
  classifyTriageBucket,
  clinicalQueueCounts,
  filterTriagePatients,
  formatMdtStage,
  ticketStage,
  canReplyToTicket,
  paginateItems,
  readTriageViewState,
  sortTriagePatients,
  storeTriageViewState,
  type MdtStageFilter,
  type MdtTicketItem,
  type MdtTicketsPayload,
  type SortDirection,
  type TriagePatient,
  type TriagePayload,
  type TriageQueueTab,
  type TriageQuickFilter,
  type TriageSortKey,
} from "@/lib/clinical-data"
import { formatAge } from "@/lib/dashboard-data"
import { cn } from "@/lib/utils"
import { translate } from "@/i18n"

type ClinicalTriagePageProps = {
  triage: TriagePayload
  locationPatients: TriagePatient[]
  locationFiltered: boolean
  activeLocationLabel: string
  onResetLocation?: () => void
  onOpenResearchExport?: () => void
  onSelectPatient: (
    patientId: number,
    initialView?: ClinicalPatientInitialView
  ) => void
}

const PAGE_SIZE_OPTIONS = [8, 20, 50] as const
const TICKETS_PAGE_SIZE = 6

const QUICK_FILTER_ITEMS: Array<{ key: TriageQuickFilter; label: string }> = [
  { key: "electrode", label: translate("电极脱落") },
  { key: "shutdown", label: translate("异常断电") },
  { key: "offline", label: translate("离线 / 待传") },
  { key: "tickets", label: translate("有待办工单") },
]

function alertLevelMeta(patient: TriagePatient): {
  label: string
  variant: "error" | "warning" | "success"
} {
  const bucket = classifyTriageBucket(patient)
  if (bucket === "high_risk")
    return { label: translate("高危预警"), variant: "error" }
  if (bucket === "attention")
    return { label: translate("关注/质控"), variant: "warning" }
  return { label: translate("稳定随访"), variant: "success" }
}

function gradeVariant(
  grade: string
): "error" | "warning" | "info" | "success" | "outline" {
  if (grade === "IV") return "error"
  if (grade === "III") return "warning"
  if (grade === "II") return "info"
  if (grade === "I") return "success"
  return "outline"
}

function formatSyncStatus(status: string): string {
  if (status === "synced") return translate("已同步")
  if (status === "unsynced") return translate("待同步")
  if (status === "pending") return translate("同步中")
  return status || "—"
}

function SortIndicator({
  active,
  dir,
}: {
  active: boolean
  dir: SortDirection
}) {
  if (!active)
    return <ArrowUpDown className="size-3 text-muted-foreground/70" />
  return dir === "asc" ? (
    <ArrowUp className="size-3 text-primary" />
  ) : (
    <ArrowDown className="size-3 text-primary" />
  )
}

export function ClinicalTriagePage({
  triage,
  locationPatients,
  locationFiltered,
  activeLocationLabel,
  onResetLocation,
  onOpenResearchExport,
  onSelectPatient,
}: ClinicalTriagePageProps) {
  const [initialView] = useState(readTriageViewState)
  const [queueTab, setQueueTab] = useState<TriageQueueTab>(
    initialView.queueTab ?? "all"
  )
  const [query, setQuery] = useState(initialView.query ?? "")
  const [quickFilters, setQuickFilters] = useState<Set<TriageQuickFilter>>(
    () => new Set(initialView.quickFilters ?? [])
  )
  const [sortKey, setSortKey] = useState<TriageSortKey>(
    initialView.sortKey ?? "default"
  )
  const [sortDir, setSortDir] = useState<SortDirection>(
    initialView.sortDir ?? "desc"
  )
  const [pageSize, setPageSize] = useState<number>(initialView.pageSize ?? 8)
  const [page, setPage] = useState(initialView.page ?? 1)
  const [expandedPatientId, setExpandedPatientId] = useState<number | null>(
    null
  )

  useEffect(() => {
    storeTriageViewState({
      queueTab,
      query,
      quickFilters: [...quickFilters],
      sortKey,
      sortDir,
      pageSize,
      page,
    })
  }, [page, pageSize, query, queueTab, quickFilters, sortDir, sortKey])

  const counts = clinicalQueueCounts(locationPatients)
  const quickFiltered = applyTriageQuickFilters(locationPatients, quickFilters)
  const tabAndSearched = filterTriagePatients(quickFiltered, queueTab, query)
  const visiblePatients = sortTriagePatients(tabAndSearched, sortKey, sortDir)
  const paged = paginateItems(visiblePatients, page, pageSize)

  function toggleSort(targetKey: Exclude<TriageSortKey, "default">) {
    if (sortKey !== targetKey) {
      setSortKey(targetKey)
      setSortDir(targetKey === "smoothRate" ? "asc" : "desc")
    } else if (sortDir === "desc") {
      setSortDir("asc")
    } else {
      setSortKey("default")
    }
    setPage(1)
  }

  function toggleQuickFilter(key: TriageQuickFilter) {
    setQuickFilters((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    setPage(1)
  }

  function clearFilters() {
    setQuery("")
    setQuickFilters(new Set())
    setQueueTab("all")
    setSortKey("default")
    setPage(1)
  }

  const quickCounts: Record<TriageQuickFilter, number> = {
    electrode: applyTriageQuickFilters(locationPatients, new Set(["electrode"]))
      .length,
    shutdown: applyTriageQuickFilters(locationPatients, new Set(["shutdown"]))
      .length,
    offline: applyTriageQuickFilters(locationPatients, new Set(["offline"]))
      .length,
    tickets: applyTriageQuickFilters(locationPatients, new Set(["tickets"]))
      .length,
  }
  const hasActiveControls = Boolean(
    query.trim() ||
    quickFilters.size > 0 ||
    queueTab !== "all" ||
    sortKey !== "default"
  )

  const highRiskKpi = locationFiltered
    ? counts.high_risk
    : triage.kpi.highRiskPending
  const ticketKpi = locationFiltered
    ? locationPatients.reduce((sum, item) => sum + item.pendingTickets, 0)
    : triage.kpi.pendingReviewTotal
  const onlineKpi = locationFiltered
    ? locationPatients.filter((item) => item.deviceOnline === "online").length
    : triage.kpi.onlineDevices

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">
            {triage.clinician.hospitalName || translate("协作临床机构")}
            {triage.clinician.mdtGroup ? ` · ${triage.clinician.mdtGroup}` : ""}
            {locationFiltered
              ? translate(" · 当前诊区：{{activeLocationLabel}}", {
                  activeLocationLabel: activeLocationLabel,
                })
              : ""}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">
              {translate("MDT 临床分诊队列")}
            </h2>
            {triage.piiDesensitizationEnabled && (
              <Badge variant="outline">
                <ShieldCheck />
                {translate("PII 姓名脱敏已开启")}
              </Badge>
            )}
            {locationFiltered && onResetLocation && (
              <Button onClick={onResetLocation} size="xs" variant="ghost">
                {translate("查看全部诊区")}
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {triage.monitoringDate && (
            <span className="font-mono text-xs text-muted-foreground">
              {translate("随访窗口：{{monitoringDate}}", {
                monitoringDate: triage.monitoringDate,
              })}
            </span>
          )}
          {onOpenResearchExport && (
            <Button onClick={onOpenResearchExport} size="sm" variant="outline">
              <Download />
              {translate("科研脱敏导出")}
            </Button>
          )}
        </div>
      </section>

      <section
        aria-label={translate("分诊核心统计")}
        className="grid grid-cols-2 divide-y rounded-xl border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0"
      >
        <div className="p-4">
          <p className="text-xs text-muted-foreground">
            {translate("高危待处理")}
          </p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-destructive-foreground tabular-nums">
            {highRiskKpi}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">
            {translate("待办工单")}
          </p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {ticketKpi}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">
            {translate("在线采集终端")}
          </p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {onlineKpi}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">
            {translate("在管受试者")}
          </p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {counts.all}
          </p>
        </div>
      </section>

      <Card>
        <CardPanel className="@container space-y-4">
          <div className="flex flex-col gap-3 @5xl:flex-row @5xl:items-center @5xl:justify-between">
            <div className="max-w-full min-w-0 overflow-x-auto pb-1">
              <Tabs
                onValueChange={(value) => {
                  if (
                    value === "all" ||
                    value === "high_risk" ||
                    value === "attention" ||
                    value === "stable"
                  ) {
                    setQueueTab(value)
                    setPage(1)
                  }
                }}
                value={queueTab}
              >
                <TabsList className="min-w-max" variant="underline">
                  <TabsTab className="shrink-0" value="all">
                    {translate("全部 ({{all}})", { all: counts.all })}
                  </TabsTab>
                  <TabsTab className="shrink-0" value="high_risk">
                    {translate("高危预警 ({{high_risk}})", {
                      high_risk: counts.high_risk,
                    })}
                  </TabsTab>
                  <TabsTab className="shrink-0" value="attention">
                    {translate("异常与待同步 ({{attention}})", {
                      attention: counts.attention,
                    })}
                  </TabsTab>
                  <TabsTab className="shrink-0" value="stable">
                    {translate("稳定随访 ({{stable}})", {
                      stable: counts.stable,
                    })}
                  </TabsTab>
                </TabsList>
              </Tabs>
            </div>

            <div className="relative w-full @5xl:w-96">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label={translate("筛选患者")}
                className="ps-8"
                onChange={(event) => {
                  setQuery(event.target.value)
                  setPage(1)
                }}
                placeholder={translate("搜索编号、脱敏姓名、诊断或设备号")}
                size="sm"
                type="search"
                value={query}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">
              {translate("质控与设备快筛：")}
            </span>
            {QUICK_FILTER_ITEMS.map((item) => {
              const active = quickFilters.has(item.key)
              return (
                <Button
                  key={item.key}
                  aria-pressed={active}
                  onClick={() => toggleQuickFilter(item.key)}
                  size="xs"
                  variant={active ? "default" : "outline"}
                >
                  <span>{item.label}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {quickCounts[item.key]}
                  </span>
                </Button>
              )
            })}
            {hasActiveControls && (
              <Button onClick={clearFilters} size="xs" variant="ghost">
                {translate("重置筛选")}
              </Button>
            )}
          </div>

          {paged.pageItems.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-muted-foreground">
                {translate("当前筛选条件下没有匹配的患者记录。")}
              </p>
              {hasActiveControls && (
                <Button
                  className="mt-3"
                  onClick={clearFilters}
                  size="xs"
                  variant="outline"
                >
                  {translate("重置队列筛选条件")}
                </Button>
              )}
            </div>
          ) : (
            <>
              <Table className="@max-4xl:[&_td]:px-1 @max-4xl:[&_th]:px-1 @max-4xl:[&_th]:whitespace-normal">
                <TableHeader>
                  <TableRow>
                    <TableHead>{translate("患者")}</TableHead>
                    <TableHead
                      aria-sort={
                        sortKey === "grade"
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button
                        className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                        onClick={() => toggleSort("grade")}
                        type="button"
                      >
                        <span>{translate("临床分级与诊断")}</span>
                        <SortIndicator
                          active={sortKey === "grade"}
                          dir={sortDir}
                        />
                      </button>
                    </TableHead>
                    <TableHead
                      aria-sort={
                        sortKey === "smoothRate" || sortKey === "suspected"
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                          onClick={() => toggleSort("smoothRate")}
                          type="button"
                        >
                          <span>{translate("顺畅率")}</span>
                          <SortIndicator
                            active={sortKey === "smoothRate"}
                            dir={sortDir}
                          />
                        </button>
                        <span className="text-border">/</span>
                        <button
                          className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                          onClick={() => toggleSort("suspected")}
                          type="button"
                        >
                          <span>{translate("疑似")}</span>
                          <SortIndicator
                            active={sortKey === "suspected"}
                            dir={sortDir}
                          />
                        </button>
                      </div>
                    </TableHead>
                    <TableHead>{translate("设备与同步")}</TableHead>
                    <TableHead
                      aria-sort={
                        sortKey === "tickets"
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button
                        className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                        onClick={() => toggleSort("tickets")}
                        type="button"
                      >
                        <span>{translate("工单")}</span>
                        <SortIndicator
                          active={sortKey === "tickets"}
                          dir={sortDir}
                        />
                      </button>
                    </TableHead>
                    <TableHead className="text-right">
                      {translate("操作")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paged.pageItems.map((patient) => {
                    const alertMeta = alertLevelMeta(patient)
                    const expanded = expandedPatientId === patient.patientId
                    return (
                      <Fragment key={patient.patientId}>
                        <TableRow
                          className="cursor-pointer"
                          onClick={() => onSelectPatient(patient.patientId)}
                        >
                          <TableCell className="whitespace-normal">
                            <div className="flex items-center gap-2.5">
                              <button
                                aria-expanded={expanded}
                                aria-label={
                                  expanded
                                    ? translate("收起患者速览")
                                    : translate("展开患者速览")
                                }
                                className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                                onClick={(event) => {
                                  event.stopPropagation()
                                  setExpandedPatientId(
                                    expanded ? null : patient.patientId
                                  )
                                }}
                                type="button"
                              >
                                <ChevronRight
                                  className={cn(
                                    "size-3.5 transition-transform",
                                    expanded && "rotate-90"
                                  )}
                                />
                              </button>
                              <span className="hidden size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-xs font-semibold text-primary @3xl:grid">
                                {patient.surnameBadge}
                              </span>
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5 font-medium">
                                  <span className="whitespace-nowrap">
                                    {patient.maskedName}
                                  </span>
                                  <Badge
                                    className="font-mono"
                                    size="sm"
                                    variant="outline"
                                  >
                                    {patient.patientCode}
                                  </Badge>
                                </div>
                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                  {translate(patient.gender)} ·{" "}
                                  {formatAge(patient.age)}
                                </p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge size="sm" variant={alertMeta.variant}>
                                {alertMeta.label}
                              </Badge>
                              <Badge
                                size="sm"
                                variant={gradeVariant(patient.currentGrade)}
                              >
                                {translate("{{currentGrade}}级", {
                                  currentGrade: patient.currentGrade,
                                })}
                              </Badge>
                              {patient.currentFois != null && (
                                <Badge size="sm" variant="secondary">
                                  FOIS {patient.currentFois}
                                </Badge>
                              )}
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {translate(patient.diagnosis)}
                            </p>
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            <div className="font-mono text-xs tabular-nums">
                              {patient.latestSmoothPct == null
                                ? translate("暂无监测")
                                : translate("顺畅 {{latestSmoothPct}}%", {
                                    latestSmoothPct: patient.latestSmoothPct,
                                  })}
                              {patient.latestSuspectedCount != null &&
                                translate(" · 疑似 {{count}}", {
                                  count: patient.latestSuspectedCount,
                                })}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-1">
                              {patient.electrodeDetached && (
                                <Badge size="sm" variant="warning">
                                  {translate("阻抗 {{v}}kΩ", {
                                    v: patient.maxImpedanceKohm ?? "≥50",
                                  })}
                                </Badge>
                              )}
                              {patient.latestAbnormalShutdown && (
                                <Badge size="sm" variant="warning">
                                  {translate("异常断电")}
                                </Badge>
                              )}
                              {patient.latestIsOfflineCapture && (
                                <Badge size="sm" variant="outline">
                                  {translate("SD 离线")}
                                </Badge>
                              )}
                              {patient.latestWatermarkLabel && (
                                <Badge
                                  size="sm"
                                  variant="outline"
                                  className="h-auto max-w-full whitespace-normal sm:h-auto"
                                >
                                  {translate(patient.latestWatermarkLabel)}
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            <div className="font-mono text-xs">
                              {patient.deviceSn || translate("未绑定")}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground">
                              <span
                                className={cn(
                                  "size-1.5 rounded-full",
                                  patient.deviceOnline === "online"
                                    ? "bg-success"
                                    : "bg-muted-foreground/40"
                                )}
                              />
                              <span>
                                {patient.deviceOnline === "online"
                                  ? translate("在线")
                                  : translate("离线")}
                              </span>
                              {patient.workstationId && (
                                <span>· {patient.workstationId}</span>
                              )}
                              {patient.pendingSyncCount > 0 && (
                                <span>
                                  {translate("· 待传 {{pendingSyncCount}}", {
                                    pendingSyncCount: patient.pendingSyncCount,
                                  })}
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            {patient.pendingTickets > 0 ? (
                              <Badge
                                variant="error"
                                className="h-auto whitespace-normal sm:h-auto @6xl:whitespace-nowrap"
                              >
                                {patient.pendingTickets === 1
                                  ? translate("1待办")
                                  : translate("{{pendingTickets}}待办", {
                                      pendingTickets: patient.pendingTickets,
                                    })}
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                —
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              aria-label={translate(
                                "进入 {{maskedName}} 病历工作区",
                                { maskedName: patient.maskedName }
                              )}
                              className="px-2 @5xl:px-2.5"
                              onClick={(event) => {
                                event.stopPropagation()
                                onSelectPatient(patient.patientId)
                              }}
                              size="sm"
                              variant="ghost"
                            >
                              <span className="hidden @5xl:inline">
                                {translate("病历工作区")}
                              </span>
                              <ArrowRight />
                            </Button>
                          </TableCell>
                        </TableRow>
                        {expanded && (
                          <TableRow className="bg-muted/25">
                            <TableCell
                              colSpan={6}
                              className="whitespace-normal"
                            >
                              <div className="flex flex-col gap-3 px-7 py-1 text-xs">
                                <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-muted-foreground">
                                  <span>
                                    {translate("算法插件：")}
                                    <span className="font-mono text-foreground">
                                      {patient.latestAlgorithmPlugin || "—"}
                                    </span>
                                  </span>
                                  <span>
                                    {translate("最高接触阻抗：")}
                                    <span
                                      className={cn(
                                        "font-mono",
                                        patient.electrodeDetached
                                          ? "font-semibold text-warning-foreground"
                                          : "text-foreground"
                                      )}
                                    >
                                      {patient.maxImpedanceKohm == null
                                        ? "—"
                                        : `${patient.maxImpedanceKohm.toFixed(1)} kΩ`}
                                    </span>
                                  </span>
                                  <span>
                                    {translate("断电：")}
                                    <span className="text-foreground">
                                      {patient.latestAbnormalShutdown
                                        ? translate("有标记")
                                        : translate("无")}
                                    </span>
                                  </span>
                                  <span>
                                    {translate("离线 / 待传：")}
                                    <span className="text-foreground">
                                      {patient.latestIsOfflineCapture
                                        ? translate("离线采集")
                                        : patient.pendingSyncCount > 0
                                          ? translate(
                                              "待传 {{pendingSyncCount}} 条",
                                              {
                                                pendingSyncCount:
                                                  patient.pendingSyncCount,
                                              }
                                            )
                                          : translate("无")}
                                    </span>
                                  </span>
                                  <span>
                                    {translate("最近同步：")}
                                    <span className="text-foreground">
                                      {formatSyncStatus(
                                        patient.latestSyncStatus
                                      )}
                                    </span>
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  <Button
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      onSelectPatient(patient.patientId, {
                                        section: "waveforms",
                                      })
                                    }}
                                    size="xs"
                                    variant="outline"
                                  >
                                    {translate("看四通道示波")}
                                  </Button>
                                  <Button
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      onSelectPatient(patient.patientId, {
                                        drawerMode: "prescription",
                                      })
                                    }}
                                    size="xs"
                                    variant="outline"
                                  >
                                    {translate("开 IDDSI 处方")}
                                  </Button>
                                  <Button
                                    disabled={patient.pendingTickets <= 0}
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      onSelectPatient(patient.patientId, {
                                        section: "orders",
                                        drawerMode: "ticket",
                                      })
                                    }}
                                    size="xs"
                                    variant="outline"
                                  >
                                    {translate("处理工单")}
                                  </Button>
                                </div>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    )
                  })}
                </TableBody>
              </Table>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs text-muted-foreground">
                <span>
                  {translate("显示第")}
                  <span className="font-mono">
                    {paged.start}–{paged.end}
                  </span>{" "}
                  {translate("位，共{{v}}", { v: " " })}
                  <span className="font-mono">{paged.total}</span>{" "}
                  {translate("位患者")}
                </span>
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-1">
                    <span>{translate("每页")}</span>
                    {PAGE_SIZE_OPTIONS.map((size) => (
                      <Button
                        key={size}
                        aria-pressed={pageSize === size}
                        className="px-1.5 font-mono tabular-nums"
                        onClick={() => {
                          setPageSize(size)
                          setPage(1)
                        }}
                        size="xs"
                        variant={pageSize === size ? "secondary" : "ghost"}
                      >
                        {size}
                      </Button>
                    ))}
                  </div>
                  {paged.totalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        disabled={paged.page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        size="xs"
                        variant="outline"
                      >
                        <ChevronLeft />
                        {translate("上一页")}
                      </Button>
                      <span className="font-mono">
                        {paged.page} / {paged.totalPages}
                      </span>
                      <Button
                        disabled={paged.page >= paged.totalPages}
                        onClick={() =>
                          setPage((p) => Math.min(paged.totalPages, p + 1))
                        }
                        size="xs"
                        variant="outline"
                      >
                        {translate("下一页")}
                        <ChevronRight />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </CardPanel>
      </Card>
    </div>
  )
}

type MdtTicketsPageProps = {
  patientIds: number[] | null
  token: string
  payload: MdtTicketsPayload
  locationFiltered?: boolean
  activeLocationLabel?: string
  onResetLocation?: () => void
  onOpenPatient: (patientId: number) => void
  onDirtyChange?: (dirty: boolean, title?: string) => void
  requestSafeAction?: (action: () => void) => void
  onUpdated: (message: string) => void
  onAuthExpired: (message: string) => void
}

const STAGE_TABS: Array<{ value: MdtStageFilter; label: string }> = [
  { value: "ALL", label: translate("全部工单") },
  { value: "WAIT_SLP", label: formatMdtStage("WAIT_SLP").label },
  { value: "WAIT_DOCTOR", label: formatMdtStage("WAIT_DOCTOR").label },
  { value: "WAIT_NURSE", label: formatMdtStage("WAIT_NURSE").label },
  { value: "CLOSED", label: formatMdtStage("CLOSED").label },
]

export function MdtTicketsPage({
  patientIds,
  token,
  payload,
  locationFiltered,
  activeLocationLabel,
  onResetLocation,
  onOpenPatient,
  onDirtyChange,
  requestSafeAction,
  onUpdated,
  onAuthExpired,
}: MdtTicketsPageProps) {
  const [stage, setStage] = useState<MdtStageFilter>("ALL")
  const [page, setPage] = useState(1)
  const [selectedTicket, setSelectedTicket] = useState<MdtTicketItem | null>(
    null
  )

  const guard = requestSafeAction ?? ((fn: () => void) => fn())
  const { slice: paged, feedback } = useTicketPage({
    token,
    source: payload.pagination,
    items: payload.tickets,
    patientIds,
    stage,
    page,
    pageSize: TICKETS_PAGE_SIZE,
    onAuthExpired,
  })

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">
            {translate("MDT 多学科协作流转 {{v}}", {
              v: locationFiltered ? " · " + activeLocationLabel : "",
            })}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">
              {translate("异常预警工单队列")}
            </h2>
            <Badge variant="error">
              {translate("待办 {{pendingTotal}}", {
                pendingTotal: payload.pendingTotal,
              })}
            </Badge>
            <Badge variant="warning">
              {translate("高危误吸 {{pendingHighRisk}}", {
                pendingHighRisk: payload.pendingHighRisk,
              })}
            </Badge>
            {locationFiltered && onResetLocation && (
              <Button onClick={onResetLocation} size="xs" variant="ghost">
                {translate("查看全部诊区")}
              </Button>
            )}
          </div>
        </div>
      </section>

      <div className="flex flex-col gap-5 xl:flex-row xl:items-start">
        <Card className="min-w-0 flex-1">
          <CardPanel className="space-y-4">
            <Tabs
              className="max-w-full min-w-0 overflow-x-auto pb-1"
              onValueChange={(value) => {
                if (
                  value === "ALL" ||
                  value === "WAIT_SLP" ||
                  value === "WAIT_DOCTOR" ||
                  value === "WAIT_NURSE" ||
                  value === "CLOSED"
                ) {
                  setStage(value)
                  setPage(1)
                }
              }}
              value={stage}
            >
              <TabsList className="min-w-max" variant="underline">
                {STAGE_TABS.map((item) => (
                  <TabsTab key={item.value} value={item.value}>
                    {item.label}
                  </TabsTab>
                ))}
              </TabsList>
            </Tabs>

            {!payload.pagination && payload.total >= 30 && (
              <LimitedTicketHistory />
            )}
            {feedback}
            {!feedback && paged.pageItems.length === 0 && (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {translate("当前流转阶段下暂无工单。")}
              </p>
            )}
            {!feedback && paged.pageItems.length > 0 && (
              <>
                <div className="space-y-2.5">
                  {paged.pageItems.map((ticket) => {
                    const st = ticketStage(ticket)
                    return (
                      <div
                        key={ticket.alertId}
                        data-ticket-row=""
                        className="flex flex-col gap-3 rounded-xl border p-3.5 [overflow-wrap:anywhere] sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold">
                              {ticket.alertCode}
                            </span>
                            <Badge size="sm" variant={st.tone}>
                              {st.label}
                            </Badge>
                            <Badge
                              size="sm"
                              variant={
                                ticket.severity === "high" ? "error" : "outline"
                              }
                            >
                              {ticket.maskedName} ({ticket.patientCode})
                            </Badge>
                            {ticket.watermarkLabel && (
                              <Badge size="sm" variant="outline">
                                {translate(ticket.watermarkLabel)}
                              </Badge>
                            )}
                          </div>
                          <p className="text-sm font-medium">
                            {ticket.titleDoctor}
                          </p>
                          <p className="text-xs leading-5 text-muted-foreground">
                            {ticket.detailText}
                          </p>
                          {ticket.resolutionNote && (
                            <p className="text-[11px] text-foreground">
                              {translate("回访记录：{{resolutionNote}}", {
                                resolutionNote: ticket.resolutionNote,
                              })}
                            </p>
                          )}
                          <p className="text-[11px] text-muted-foreground">
                            {translate("终端 {{v}}· {{createdAt}}", {
                              v: ticket.deviceSn || "—",
                              createdAt: ticket.createdAt,
                            })}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-wrap gap-1.5">
                          <Button
                            onClick={() =>
                              guard(() => onOpenPatient(ticket.patientId))
                            }
                            size="sm"
                            variant="outline"
                          >
                            {translate("查看病历")}
                          </Button>
                          <Button
                            onClick={() =>
                              guard(() => setSelectedTicket(ticket))
                            }
                            size="sm"
                          >
                            <Ticket />
                            {translate(
                              canReplyToTicket(ticket) ? "回访回复" : "查看回访"
                            )}
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs text-muted-foreground">
                  <span>
                    {translate("显示第")}
                    <span className="font-mono">
                      {paged.start}–{paged.end}
                    </span>{" "}
                    {translate("条，共{{v}}", { v: " " })}
                    <span className="font-mono">{paged.total}</span>{" "}
                    {translate("条工单")}
                  </span>
                  {paged.totalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        disabled={paged.page <= 1}
                        onClick={() => setPage(paged.page - 1)}
                        size="xs"
                        variant="outline"
                      >
                        <ChevronLeft />
                        {translate("上一页")}
                      </Button>
                      <span className="font-mono">
                        {paged.page} / {paged.totalPages}
                      </span>
                      <Button
                        disabled={paged.page >= paged.totalPages}
                        onClick={() => setPage(paged.page + 1)}
                        size="xs"
                        variant="outline"
                      >
                        {translate("下一页")}
                        <ChevronRight />
                      </Button>
                    </div>
                  )}
                </div>
              </>
            )}
          </CardPanel>
        </Card>

        {selectedTicket && (
          <ClinicalWorkspaceDrawer
            mode="ticket"
            onAuthExpired={onAuthExpired}
            onClose={() =>
              guard(() => {
                onDirtyChange?.(false)
                setSelectedTicket(null)
              })
            }
            onDirtyChange={onDirtyChange}
            onModeChange={() => {}}
            onSaved={(msg) => {
              onDirtyChange?.(false)
              setSelectedTicket(null)
              onUpdated(msg)
            }}
            open={Boolean(selectedTicket)}
            patientId={selectedTicket.patientId}
            patientLabel={`${selectedTicket.maskedName} (${selectedTicket.patientCode})`}
            prescriptionPrefill={null}
            ticket={selectedTicket}
            token={token}
          />
        )}
      </div>
    </div>
  )
}
