import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowRight,
  CloudUpload,
  Database,
  FileText,
  HardDrive,
  Monitor,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardFrame,
  CardFrameAction,
  CardFrameDescription,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  dataWatermark,
  deviceStatusLabel,
  formatAge,
  latestDeviceHeartbeat,
  latestTrendValue,
  scopedAuditEntries,
  scopedDepartments,
  scopedDevices,
  scopedMembers,
  scopedRawFiles,
  scopedReports,
  statusLabel,
  trendFromReports,
  type DashboardData,
  type Report,
  type ReportStatus,
} from "@/lib/dashboard-data"
import { cn } from "@/lib/utils"
import type { ViewId } from "@/components/navigation-list"
import { translate } from "@/i18n"

type PageProps = {
  data: DashboardData
  scopeId: string
  onSelectReport: (report: Report) => void
  onNavigate: (view: ViewId) => void
  onSelectScope?: (scopeId: string) => void
}

export function OverviewPage({
  data,
  scopeId,
  onSelectReport,
  onNavigate,
  onSelectScope,
}: PageProps) {
  const departments = scopedDepartments(data, scopeId)
  const reports = scopedReports(data, scopeId)
  const devices = scopedDevices(data, scopeId)
  const reportTotal = reports.length
  const globalReportTotal = data.reports.length
  const attentionTotal = reports.filter(
    (report) => report.status === "attention"
  ).length
  const trend =
    data.isLive && scopeId !== "all" ? trendFromReports(reports) : data.trend
  const activeDevices = devices.filter(
    (device) => device.status === "active"
  ).length
  const allDevices = devices.length
  const maxTrend = Math.max(...trend.map((point) => point.value), 1)

  return (
    <div className="space-y-6">
      <PageIntro
        description={translate(
          "各协作科室上位机单向加密上传后的只读账本，云端不重算信号。"
        )}
      />

      <section
        aria-label={translate("关键指标")}
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <KpiCard
          hint={translate("{{length}} 个协作科室", {
            length: departments.length,
          })}
          icon={Database}
          label={translate("累计存档")}
          value={reportTotal}
        />
        <KpiCard
          hint={translate("最近一次有成功入账的记录")}
          icon={CloudUpload}
          label={translate("最近一日")}
          unit={translate("份")}
          value={latestTrendValue(trend)}
        />
        <KpiCard
          hint={translate("空闲或停用设备不计入")}
          icon={Monitor}
          label={translate("使用中设备")}
          value={`${activeDevices} / ${allDevices}`}
        />
        <KpiCard
          hint={translate("上位机标记，待临床复核")}
          icon={AlertTriangle}
          label={translate("需关注")}
          tone="warning"
          unit={translate("份")}
          value={attentionTotal}
        />
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)]">
        <Card className="min-w-0">
          <CardPanel className="p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold">
                  {translate("近 14 天上传量")}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {translate("按每日成功入账的评估报告统计")}
                </p>
              </div>
              <Badge variant="secondary">{translate("单位：份")}</Badge>
            </div>
            {trend.length ? (
              <div
                aria-label={translate("近 14 天上传量：{{items}}", {
                  items: trend
                    .map((point) =>
                      translate("{{date}} {{value}} 份", {
                        date: point.date,
                        value: point.value,
                      })
                    )
                    .join(", "),
                })}
                className="mt-6 grid h-52 items-end gap-1.5 sm:gap-2"
                role="img"
                style={{
                  gridTemplateColumns: `repeat(${trend.length}, minmax(0, 1fr))`,
                }}
              >
                {trend.map((point, index) => {
                  const height = point.value
                    ? Math.max(8, (point.value / maxTrend) * 100)
                    : 0
                  const latest = index === trend.length - 1
                  return (
                    <div
                      className="flex h-full min-w-0 flex-col items-center justify-end gap-2"
                      key={point.date}
                    >
                      <div className="relative flex w-full flex-1 items-end justify-center">
                        <div
                          aria-hidden="true"
                          className={cn(
                            "w-full max-w-7 rounded-t-md bg-primary/25 transition-colors hover:bg-primary/40",
                            latest && "bg-primary hover:bg-primary"
                          )}
                          style={{ height: `${height}%` }}
                          title={translate("{{date}} · {{value}} 份", {
                            date: point.date,
                            value: point.value,
                          })}
                        />
                      </div>
                      <span
                        className={cn(
                          "text-[10px] text-muted-foreground tabular-nums",
                          index % 2 === 1 && "hidden sm:inline"
                        )}
                      >
                        {point.date}
                      </span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="mt-6 grid h-52 place-items-center rounded-lg border border-dashed text-center">
                <div>
                  <CloudUpload className="mx-auto size-6 text-muted-foreground/60" />
                  <p className="mt-2 text-xs text-muted-foreground">
                    {translate("暂无上传记录")}
                  </p>
                </div>
              </div>
            )}
            <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">
              {translate("最近一次同步：")}
              <span className="ms-1 font-medium text-foreground">
                {data.isLive ? translate("实时账本") : translate("尚未同步")}
              </span>
            </p>
          </CardPanel>
        </Card>

        <Card>
          <CardPanel className="p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold">
                  {translate("协作科室存档")}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {translate("按全平台报告数计算，只读统计")}
                </p>
              </div>
              <Badge variant="outline">{translate("只读")}</Badge>
            </div>
            {data.departments.length ? (
              <ul className="mt-4 space-y-2">
                {data.departments.map((department) => {
                  const percent = globalReportTotal
                    ? Math.round(
                        (department.reportCount / globalReportTotal) * 100
                      )
                    : 0
                  const active = department.id === scopeId
                  const inner = (
                    <>
                      <span className="flex items-center justify-between gap-3 text-[13px]">
                        <span className="truncate font-medium">
                          {department.shortName}
                        </span>
                        <span className="shrink-0 text-muted-foreground tabular-nums">
                          {translate("{{reportCount}}份 · {{percent}}%", {
                            reportCount: department.reportCount,
                            percent: percent,
                          })}
                        </span>
                      </span>
                      <span
                        aria-label={translate("{{shortName}}占 {{percent}}%", {
                          shortName: department.shortName,
                          percent: percent,
                        })}
                        aria-valuemax={100}
                        aria-valuemin={0}
                        aria-valuenow={percent}
                        className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted"
                        role="progressbar"
                      >
                        <span
                          className={cn(
                            "block h-full rounded-full bg-primary/35",
                            active && "bg-primary"
                          )}
                          style={{ width: `${Math.max(percent, 2)}%` }}
                        />
                      </span>
                    </>
                  )
                  return (
                    <li key={department.id}>
                      {onSelectScope ? (
                        <button
                          className={cn(
                            "w-full cursor-pointer rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-accent/70",
                            active &&
                              "bg-accent text-accent-foreground ring-1 ring-primary/25"
                          )}
                          onClick={() => onSelectScope(department.id)}
                          title={translate("点击筛选或取消筛选该协作科室")}
                          type="button"
                        >
                          {inner}
                        </button>
                      ) : (
                        <div
                          className={cn(
                            "w-full rounded-lg px-2.5 py-2",
                            active && "bg-accent text-accent-foreground"
                          )}
                        >
                          {inner}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="mt-4 rounded-lg border border-dashed px-4 py-10 text-center">
                <Database className="mx-auto size-6 text-muted-foreground/60" />
                <p className="mt-2 text-xs text-muted-foreground">
                  {translate("当前实时账本暂无协作科室")}
                </p>
              </div>
            )}
          </CardPanel>
        </Card>
      </section>

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{translate("最近上传登记簿")}</CardFrameTitle>
          <CardFrameDescription>
            {translate("点击受试者可查看指标、校验码与原始文件摘要")}
          </CardFrameDescription>
          <CardFrameAction>
            <Button
              onClick={() => onNavigate("reports")}
              size="sm"
              variant="outline"
            >
              {translate("全部报告")}
              <ArrowRight />
            </Button>
          </CardFrameAction>
        </CardFrameHeader>
        <ReportTable reports={reports.slice(0, 6)} onSelect={onSelectReport} />
      </CardFrame>
    </div>
  )
}

const PAGE_SIZE = 12

export function ReportsPage({
  data,
  scopeId,
  onSelectReport,
}: Pick<PageProps, "data" | "scopeId" | "onSelectReport">) {
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState<ReportStatus | "all">("all")
  const filterKey = `${scopeId}:${status}:${query}`
  const [pageState, setPageState] = useState<{
    key: string
    page: number
  } | null>(null)
  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    return scopedReports(data, scopeId).filter((report) => {
      const matchesStatus = status === "all" || report.status === status
      const matchesQuery =
        !normalizedQuery ||
        [
          report.subjectName,
          report.deptName,
          report.deviceId,
          report.id,
          report.collectedAt,
        ].some((value) => value.toLowerCase().includes(normalizedQuery))
      return matchesStatus && matchesQuery
    })
  }, [data, query, scopeId, status])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(
    pageState?.key === filterKey ? pageState.page : 1,
    totalPages
  )
  const pageReports = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  )

  return (
    <div className="space-y-6">
      <PageIntro
        description={translate(
          "评估指标由临床工作站生成，云端只负责归档、校验与权限隔离。"
        )}
      />
      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{translate("报告台账")}</CardFrameTitle>
          <CardFrameDescription>
            {translate("共 {{length}}条符合当前筛选的存档", {
              length: filtered.length,
            })}
          </CardFrameDescription>
          <CardFrameAction>
            <Badge variant="outline">
              <ShieldCheck />
              {translate("只读")}
            </Badge>
          </CardFrameAction>
        </CardFrameHeader>
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
          <div className="relative min-w-56 flex-1 sm:max-w-80">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={translate("搜索评估报告")}
              className="ps-9"
              onChange={(event) => {
                setQuery(event.target.value)
                setPageState(null)
              }}
              placeholder={translate("搜索受试者、科室、设备或日期")}
              value={query}
            />
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
            {(
              [
                ["all", translate("全部")],
                ["attention", translate("需关注")],
                ["normal", translate("未见异常")],
              ] as const
            ).map(([value, label]) => (
              <Button
                aria-pressed={status === value}
                className={cn(
                  "h-7 px-2.5 text-xs",
                  status === value &&
                    "bg-background text-foreground shadow-xs hover:bg-background"
                )}
                key={value}
                onClick={() => {
                  setStatus(value)
                  setPageState(null)
                }}
                size="xs"
                variant="ghost"
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
        {filtered.length ? (
          <>
            <ReportTable reports={pageReports} onSelect={onSelectReport} />
            <PaginationBar
              currentPage={currentPage}
              noun={translate("份报告")}
              onPageChange={(page) => setPageState({ key: filterKey, page })}
              totalItems={filtered.length}
              totalPages={totalPages}
            />
          </>
        ) : (
          <div className="border-t px-6 py-16 text-center">
            <FileText className="mx-auto size-7 text-muted-foreground/60" />
            <p className="mt-3 text-sm font-medium">
              {translate("没有匹配的报告")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {translate("调整搜索词或筛选条件后重试。")}
            </p>
          </div>
        )}
      </CardFrame>
    </div>
  )
}

export function DevicesPage({
  data,
  scopeId,
}: Pick<PageProps, "data" | "scopeId">) {
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "idle" | "disabled"
  >("all")
  const allDevices = scopedDevices(data, scopeId)
  const active = allDevices.filter(
    (device) => device.status === "active"
  ).length
  const normalizedQuery = query.trim().toLowerCase()
  const devices = allDevices.filter((device) => {
    const matchesStatus =
      statusFilter === "all" || device.status === statusFilter
    const matchesQuery =
      !normalizedQuery ||
      [device.id, device.deptName, device.station, device.firmware].some(
        (field) => field.toLowerCase().includes(normalizedQuery)
      )
    return matchesStatus && matchesQuery
  })

  return (
    <div className="space-y-6">
      <PageIntro
        description={translate(
          "设备归属、工位与同步状态。设备密钥和原始字节不在浏览器端保存。"
        )}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <MiniStat
          label={translate("当前列出")}
          value={translate("{{length}} / {{length1}} 台", {
            length: devices.length,
            length1: allDevices.length,
          })}
        />
        <MiniStat
          label={translate("运行中")}
          value={translate("{{active}} 台", { active: active })}
        />
        <MiniStat
          label={translate("最近心跳")}
          value={latestDeviceHeartbeat(allDevices)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-80">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={translate("搜索采集设备")}
            className="ps-9"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={translate("搜索设备编号、所在工位或科室")}
            size="sm"
            value={query}
          />
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
          {(
            [
              ["all", translate("全部")],
              ["active", translate("运行中")],
              ["idle", translate("空闲")],
              ["disabled", translate("已停用")],
            ] as const
          ).map(([value, label]) => (
            <Button
              aria-pressed={statusFilter === value}
              className={cn(
                "h-7 px-2.5 text-xs",
                statusFilter === value &&
                  "bg-background text-foreground shadow-xs hover:bg-background"
              )}
              key={value}
              onClick={() => setStatusFilter(value)}
              size="xs"
              variant="ghost"
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {devices.length ? (
          devices.map((device) => (
            <Card key={device.id}>
              <CardPanel className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-sm font-semibold tracking-tight">
                      {device.id}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {device.deptName}
                    </p>
                  </div>
                  <Badge
                    variant={
                      device.status === "active"
                        ? "success"
                        : device.status === "idle"
                          ? "warning"
                          : "secondary"
                    }
                  >
                    {deviceStatusLabel(device.status)}
                  </Badge>
                </div>
                <dl className="mt-5 grid grid-cols-2 gap-3 border-t pt-4 text-xs">
                  <div className="col-span-2">
                    <dt className="text-muted-foreground">
                      {translate("所在工位")}
                    </dt>
                    <dd className="mt-1 text-[13px]">{device.station}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {translate("待同步")}
                    </dt>
                    <dd className="mt-1 tabular-nums">
                      {translate("{{pendingSyncCount}}项", {
                        pendingSyncCount: device.pendingSyncCount,
                      })}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {translate("固件")}
                    </dt>
                    <dd className="mt-1 font-mono">{device.firmware}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-muted-foreground">
                      {translate("最近心跳")}
                    </dt>
                    <dd className="mt-1 tabular-nums">
                      {device.lastHeartbeatAt}
                    </dd>
                  </div>
                </dl>
              </CardPanel>
            </Card>
          ))
        ) : (
          <Card className="md:col-span-2 xl:col-span-3">
            <CardPanel className="grid min-h-40 place-items-center text-center">
              <div>
                <Monitor className="mx-auto size-7 text-muted-foreground/60" />
                <p className="mt-3 text-sm font-medium">
                  {translate("没有匹配的设备")}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {query || statusFilter !== "all"
                    ? translate("调整搜索词或设备状态后再试。")
                    : translate("切换协作科室范围后再试。")}
                </p>
                {(query || statusFilter !== "all") && (
                  <Button
                    className="mt-3"
                    onClick={() => {
                      setQuery("")
                      setStatusFilter("all")
                    }}
                    size="xs"
                    variant="outline"
                  >
                    {translate("清空设备筛选")}
                  </Button>
                )}
              </div>
            </CardPanel>
          </Card>
        )}
      </div>
    </div>
  )
}

export function RawFilesPage({
  data,
  focusRawId,
  scopeId,
}: Pick<PageProps, "data" | "scopeId"> & { focusRawId?: string | null }) {
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<
    "all" | "archived" | "reupload_pending" | "verification_failed"
  >("all")
  const allFiles = scopedRawFiles(data, scopeId)
  const normalizedQuery = query.trim().toLowerCase()
  const files = allFiles.filter((file) => {
    const matchesStatus = statusFilter === "all" || file.status === statusFilter
    const matchesQuery =
      !normalizedQuery ||
      [
        file.fileName,
        file.subjectName,
        file.deptName,
        file.checksumTail,
        file.collectedAt,
      ].some((field) => field.toLowerCase().includes(normalizedQuery))
    return matchesStatus && matchesQuery
  })
  const pending = files.filter((file) => file.status !== "archived").length
  const focusKey = `${scopeId}:${focusRawId ?? ""}:${statusFilter}:${query}`
  const [pageState, setPageState] = useState<{
    key: string
    page: number
  } | null>(null)
  const focusIndex = focusRawId
    ? files.findIndex((file) => file.id === focusRawId)
    : -1
  const defaultFocusPage =
    focusIndex >= 0 ? Math.floor(focusIndex / PAGE_SIZE) + 1 : 1
  const totalPages = Math.max(1, Math.ceil(files.length / PAGE_SIZE))
  const currentPage = Math.min(
    pageState?.key === focusKey ? pageState.page : defaultFocusPage,
    totalPages
  )
  const pageFiles = files.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  )

  useEffect(() => {
    if (!focusRawId) return
    document
      .getElementById(`raw-file-${focusRawId}`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [focusRawId, currentPage])

  return (
    <div className="space-y-6">
      <PageIntro
        description={translate(
          "原始波形按文件独立归档，浏览器端只显示校验尾号与归档状态。"
        )}
      />
      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{translate("原始文件台账")}</CardFrameTitle>
          <CardFrameDescription>
            {translate("{{length}}个文件 · {{pending}}个待处理", {
              length: files.length,
              pending: pending,
            })}
          </CardFrameDescription>
          <CardFrameAction>
            <Badge
              variant={
                pending ? "warning" : files.length ? "success" : "outline"
              }
            >
              {pending
                ? translate("有待处理")
                : files.length
                  ? translate("全部已归档")
                  : translate("暂无文件")}
            </Badge>
          </CardFrameAction>
        </CardFrameHeader>
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
          <div className="relative min-w-56 flex-1 sm:max-w-80">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={translate("搜索原始文件")}
              className="ps-9"
              onChange={(event) => {
                setQuery(event.target.value)
                setPageState(null)
              }}
              placeholder={translate("搜索文件名、受试者、科室或校验尾号")}
              value={query}
            />
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
            {(
              [
                ["all", translate("全部")],
                ["archived", translate("已归档")],
                ["reupload_pending", translate("待重传")],
                ["verification_failed", translate("校验失败")],
              ] as const
            ).map(([value, label]) => (
              <Button
                aria-pressed={statusFilter === value}
                className={cn(
                  "h-7 px-2.5 text-xs",
                  statusFilter === value &&
                    "bg-background text-foreground shadow-xs hover:bg-background"
                )}
                key={value}
                onClick={() => {
                  setStatusFilter(value)
                  setPageState(null)
                }}
                size="xs"
                variant="ghost"
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
        {files.length ? (
          <>
            <Table variant="card">
              <TableHeader>
                <TableRow>
                  <TableHead className="ps-4">{translate("文件")}</TableHead>
                  <TableHead>{translate("受试者")}</TableHead>
                  <TableHead>{translate("协作科室")}</TableHead>
                  <TableHead>{translate("体积")}</TableHead>
                  <TableHead>{translate("校验尾号")}</TableHead>
                  <TableHead>{translate("归档状态")}</TableHead>
                  <TableHead className="pe-4">
                    {translate("采集时间")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageFiles.map((file) => (
                  <TableRow
                    className={cn(
                      "scroll-mt-24",
                      focusRawId === file.id &&
                        "bg-primary/6 ring-1 ring-primary/20 ring-inset"
                    )}
                    id={`raw-file-${file.id}`}
                    key={file.id}
                  >
                    <TableCell className="max-w-80 ps-4">
                      <span className="flex min-w-0 items-center gap-2">
                        <HardDrive className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate font-mono text-[12px]">
                          {file.fileName}
                        </span>
                      </span>
                      {dataWatermark(file) && (
                        <div className="mt-1">
                          <Badge variant="outline">{dataWatermark(file)}</Badge>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>{file.subjectName}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {file.deptName}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {file.sizeMB.toFixed(1)} MB
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {file.checksumTail || "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          file.status === "reupload_pending"
                            ? "warning"
                            : file.status === "verification_failed"
                              ? "error"
                              : "success"
                        }
                      >
                        {file.status === "reupload_pending"
                          ? translate("待重传")
                          : file.status === "verification_failed"
                            ? translate("校验未通过")
                            : translate("已归档")}
                      </Badge>
                    </TableCell>
                    <TableCell className="pe-4 text-muted-foreground tabular-nums">
                      {file.collectedAt}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <PaginationBar
              currentPage={currentPage}
              noun={translate("个文件")}
              onPageChange={(page) => setPageState({ key: focusKey, page })}
              totalItems={files.length}
              totalPages={totalPages}
            />
          </>
        ) : (
          <EmptyTable label={translate("当前范围暂无原始文件")} />
        )}
      </CardFrame>
    </div>
  )
}

export function MembersPage({
  data,
  scopeId,
}: Pick<PageProps, "data" | "scopeId">) {
  const [memberQuery, setMemberQuery] = useState("")
  const [auditQuery, setAuditQuery] = useState("")
  const normMemberQuery = memberQuery.trim().toLowerCase()
  const normAuditQuery = auditQuery.trim().toLowerCase()
  const members = scopedMembers(data, scopeId).filter(
    (member) =>
      !normMemberQuery ||
      [
        member.displayName,
        member.username,
        member.roleLabel,
        member.deptName,
        member.badgeNo,
      ].some((field) => field.toLowerCase().includes(normMemberQuery))
  )
  const auditEntries = scopedAuditEntries(data, scopeId).filter(
    (entry) =>
      !normAuditQuery ||
      [entry.actor, entry.role, entry.action, entry.detail, entry.time].some(
        (field) => field.toLowerCase().includes(normAuditQuery)
      )
  )
  const memberKey = `${scopeId}:${memberQuery}`
  const auditKey = `${scopeId}:${auditQuery}`
  const [memberPageState, setMemberPageState] = useState<{
    scope: string
    page: number
  } | null>(null)
  const [auditPageState, setAuditPageState] = useState<{
    scope: string
    page: number
  } | null>(null)
  const memberTotalPages = Math.max(1, Math.ceil(members.length / PAGE_SIZE))
  const memberPage = Math.min(
    memberPageState?.scope === memberKey ? memberPageState.page : 1,
    memberTotalPages
  )
  const pageMembers = members.slice(
    (memberPage - 1) * PAGE_SIZE,
    memberPage * PAGE_SIZE
  )
  const auditTotalPages = Math.max(
    1,
    Math.ceil(auditEntries.length / PAGE_SIZE)
  )
  const auditPage = Math.min(
    auditPageState?.scope === auditKey ? auditPageState.page : 1,
    auditTotalPages
  )
  const pageAuditEntries = auditEntries.slice(
    (auditPage - 1) * PAGE_SIZE,
    auditPage * PAGE_SIZE
  )

  return (
    <div className="space-y-6">
      <PageIntro
        description={translate(
          "角色权限按最小必要原则拆分，所有导出与签发动作均写入操作记录。"
        )}
      />
      <div className="grid gap-3 md:grid-cols-2">
        {data.roles.map((role, roleIndex) => {
          const Icon =
            roleIndex === 0 || roleIndex === 1
              ? ShieldCheck
              : roleIndex === 2
                ? Users
                : FileText
          return (
            <Card key={role.role}>
              <CardPanel className="p-5">
                <div className="flex items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground">
                    <Icon className="size-4.5" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold">
                      {translate(role.role)}
                    </h3>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {role.scope.map((tag) => (
                        <Badge
                          key={translate(tag)}
                          size="sm"
                          variant="secondary"
                        >
                          {translate(tag)}
                        </Badge>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {role.boundary.map((tag) => (
                        <Badge key={translate(tag)} size="sm" variant="outline">
                          {translate(tag)}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
              </CardPanel>
            </Card>
          )
        })}
      </div>
      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{translate("协作成员")}</CardFrameTitle>
          <CardFrameDescription>
            {translate("成员归属、角色与执业工牌核验状态。")}
          </CardFrameDescription>
          <CardFrameAction>
            <Badge variant="outline">
              {translate("{{length}}人", { length: members.length })}
            </Badge>
          </CardFrameAction>
        </CardFrameHeader>
        <div className="border-t px-4 py-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={translate("搜索协作成员")}
              className="ps-9"
              onChange={(event) => {
                setMemberQuery(event.target.value)
                setMemberPageState(null)
              }}
              placeholder={translate("搜索成员姓名、账号、角色或工牌")}
              value={memberQuery}
            />
          </div>
        </div>
        {members.length ? (
          <>
            <Table variant="card">
              <TableHeader>
                <TableRow>
                  <TableHead className="ps-4">{translate("成员")}</TableHead>
                  <TableHead>{translate("角色")}</TableHead>
                  <TableHead>{translate("协作科室")}</TableHead>
                  <TableHead>{translate("工牌")}</TableHead>
                  <TableHead className="pe-4">
                    {translate("联系方式")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageMembers.map((member) => (
                  <TableRow key={member.id}>
                    <TableCell className="ps-4">
                      <span className="block text-[13px] font-medium">
                        {member.displayName}
                      </span>
                      <span className="mt-1 block text-[11px] text-muted-foreground">
                        {member.username}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{member.roleLabel}</Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {member.deptName}
                    </TableCell>
                    <TableCell>
                      {![
                        "admin",
                        "doctor",
                        "slp",
                        "nurse",
                        "researcher",
                      ].includes(member.role) ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : member.badgeVerified ? (
                        <Badge variant="success">{member.badgeNo}</Badge>
                      ) : (
                        <Badge variant="warning">{translate("待核验")}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="pe-4 font-mono text-xs text-muted-foreground">
                      {member.phoneMasked}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <PaginationBar
              currentPage={memberPage}
              noun={translate("位成员")}
              onPageChange={(page) =>
                setMemberPageState({ scope: memberKey, page })
              }
              totalItems={members.length}
              totalPages={memberTotalPages}
            />
          </>
        ) : (
          <EmptyTable label={translate("当前范围暂无协作成员")} />
        )}
      </CardFrame>
      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{translate("最近操作记录")}</CardFrameTitle>
          <CardFrameDescription>
            {translate("内部状态码统一显示为可读动作，备注默认收起。")}
          </CardFrameDescription>
          <CardFrameAction>
            <Badge variant="outline">
              {translate("审计只读 · {{length}}条", {
                length: auditEntries.length,
              })}
            </Badge>
          </CardFrameAction>
        </CardFrameHeader>
        <div className="border-t px-4 py-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={translate("搜索操作记录")}
              className="ps-9"
              onChange={(event) => {
                setAuditQuery(event.target.value)
                setAuditPageState(null)
              }}
              placeholder={translate("搜索操作人、动作或对象详情")}
              value={auditQuery}
            />
          </div>
        </div>
        {auditEntries.length ? (
          <>
            <Table variant="card">
              <TableHeader>
                <TableRow>
                  <TableHead className="ps-4">{translate("时间")}</TableHead>
                  <TableHead>{translate("操作人")}</TableHead>
                  <TableHead>{translate("动作")}</TableHead>
                  <TableHead className="pe-4">{translate("对象")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageAuditEntries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="ps-4 text-muted-foreground tabular-nums">
                      {entry.time}
                    </TableCell>
                    <TableCell>
                      <span className="block text-[13px]">{entry.actor}</span>
                      <span className="mt-1 block text-[11px] text-muted-foreground">
                        {entry.role}
                      </span>
                    </TableCell>
                    <TableCell>{entry.action}</TableCell>
                    <TableCell className="max-w-md pe-4 text-muted-foreground">
                      <AuditDetail text={entry.detail} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <PaginationBar
              currentPage={auditPage}
              noun={translate("条记录")}
              onPageChange={(page) =>
                setAuditPageState({ scope: auditKey, page })
              }
              totalItems={auditEntries.length}
              totalPages={auditTotalPages}
            />
          </>
        ) : (
          <EmptyTable
            hint={translate("当前实时账本没有可显示的操作记录。")}
            label={translate("暂无操作记录")}
          />
        )}
      </CardFrame>
    </div>
  )
}

function PaginationBar({
  currentPage,
  totalPages,
  totalItems,
  noun,
  onPageChange,
}: {
  currentPage: number
  totalPages: number
  totalItems: number
  noun: string
  onPageChange: (page: number) => void
}) {
  if (totalPages <= 1) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground">
      <span>
        {translate(
          "共 {{totalItems}}{{noun}}· 第 {{currentPage}}/ {{totalPages}}页",
          {
            totalItems: totalItems,
            noun: noun,
            currentPage: currentPage,
            totalPages: totalPages,
          }
        )}
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          disabled={currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
          size="xs"
          variant="outline"
        >
          {translate("上一页")}
        </Button>
        <Button
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(currentPage + 1)}
          size="xs"
          variant="outline"
        >
          {translate("下一页")}
        </Button>
      </div>
    </div>
  )
}

function PageIntro({ description }: { description: string }) {
  return (
    <p className="max-w-2xl text-[13px] leading-6 text-muted-foreground">
      {description}
    </p>
  )
}

function AuditDetail({ text }: { text: string }) {
  if (text.length <= 42) return <span title={text}>{text}</span>
  return (
    <details className="group max-w-md">
      <summary
        className="cursor-pointer list-none truncate outline-none marker:hidden focus-visible:ring-2 focus-visible:ring-ring"
        title={text}
      >
        {text}
      </summary>
      <p className="mt-1.5 rounded-md bg-muted/45 px-2 py-1.5 text-[11px] leading-5 whitespace-normal">
        {text}
      </p>
    </details>
  )
}

function KpiCard({
  label,
  value,
  unit,
  hint,
  icon: Icon,
  tone = "default",
}: {
  label: string
  value: string | number
  unit?: string
  hint: string
  icon: typeof Database
  tone?: "default" | "warning"
}) {
  return (
    <Card>
      <CardPanel className="p-5">
        <div className="flex items-start justify-between gap-3">
          <span className="text-xs font-medium text-muted-foreground">
            {label}
          </span>
          <span
            className={cn(
              "grid size-8 place-items-center rounded-lg bg-muted text-muted-foreground",
              tone === "warning" && "bg-warning/8 text-warning-foreground"
            )}
          >
            <Icon className="size-4" />
          </span>
        </div>
        <div className="mt-4 flex items-baseline gap-1.5">
          <span
            className={cn(
              "text-[30px] leading-none font-semibold tracking-[-0.04em] tabular-nums",
              tone === "warning" && "text-warning-foreground"
            )}
          >
            {value}
          </span>
          {unit && (
            <span className="text-xs text-muted-foreground">{unit}</span>
          )}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">{hint}</p>
      </CardPanel>
    </Card>
  )
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardPanel className="flex items-center justify-between p-4">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="text-sm font-semibold tabular-nums">{value}</span>
      </CardPanel>
    </Card>
  )
}

function ReportTable({
  reports,
  onSelect,
}: {
  reports: Report[]
  onSelect: (report: Report) => void
}) {
  if (!reports.length) {
    return <EmptyTable label={translate("当前范围暂无评估报告")} />
  }
  return (
    <Table variant="card">
      <TableHeader>
        <TableRow>
          <TableHead className="ps-4">{translate("受试者")}</TableHead>
          <TableHead>{translate("采集时间")}</TableHead>
          <TableHead>{translate("协作科室")}</TableHead>
          <TableHead>{translate("设备编号")}</TableHead>
          <TableHead>{translate("吞咽次数")}</TableHead>
          <TableHead>{translate("平均用时")}</TableHead>
          <TableHead className="pe-4">{translate("状态")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {reports.map((report) => (
          <TableRow className="group" key={report.id}>
            <TableCell className="ps-4">
              <Button
                aria-label={translate("查看 {{subjectName}} 的评估报告", {
                  subjectName: report.subjectName,
                })}
                className="h-auto justify-start p-0 text-[13px] font-medium text-foreground hover:no-underline"
                onClick={() => onSelect(report)}
                variant="link"
              >
                <span>
                  {report.subjectName}
                  <span className="ms-1.5 font-normal text-muted-foreground">
                    {translate(report.gender)} {formatAge(report.age)}
                  </span>
                </span>
              </Button>
              {dataWatermark(report) && (
                <div className="mt-1">
                  <Badge variant="outline">{dataWatermark(report)}</Badge>
                </div>
              )}
            </TableCell>
            <TableCell className="text-muted-foreground tabular-nums">
              {report.collectedAt}
            </TableCell>
            <TableCell className="text-muted-foreground">
              {report.deptName}
            </TableCell>
            <TableCell className="font-mono text-xs">
              {report.deviceId}
            </TableCell>
            <TableCell className="tabular-nums">
              {translate("{{swallowCount}}次", {
                swallowCount: report.swallowCount,
              })}
            </TableCell>
            <TableCell className="tabular-nums">
              {report.avgDurationSec == null
                ? "—"
                : translate("{{v}} 秒", {
                    v: report.avgDurationSec.toFixed(2),
                  })}
            </TableCell>
            <TableCell className="pe-4">
              <div className="flex flex-wrap gap-1">
                <ReportStatusBadge status={report.status} />
                {report.powerCutMark && (
                  <Badge
                    title={translate("采集中断标记；上位机结果状态保持不变")}
                    variant="outline"
                  >
                    {translate("采集中断")}
                  </Badge>
                )}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function EmptyTable({
  hint = translate("调整筛选条件后再试。"),
  label,
}: {
  hint?: string
  label: string
}) {
  return (
    <div className="grid min-h-36 place-items-center border-t px-6 py-10 text-center">
      <div>
        <FileText className="mx-auto size-6 text-muted-foreground/60" />
        <p className="mt-2 text-sm font-medium">{label}</p>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </div>
    </div>
  )
}

export function ReportStatusBadge({ status }: { status: ReportStatus }) {
  if (status === "unknown") {
    return (
      <Badge variant="outline">
        <span
          aria-hidden="true"
          className="size-1.5 rounded-full bg-muted-foreground"
        />
        {translate("未标注")}
      </Badge>
    )
  }
  return (
    <Badge variant={status === "attention" ? "warning" : "success"}>
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full bg-current",
          status === "normal" && "bg-success-foreground"
        )}
      />
      {statusLabel(status)}
    </Badge>
  )
}
