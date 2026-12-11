import { useState } from "react"
import { ChevronLeft, ChevronRight, LineChart, Table2, TrendingDown, TrendingUp } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardPanel } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { paginateItems, type SessionHistoryItem } from "@/lib/clinical-data"
import { cn } from "@/lib/utils"

type ClinicalSessionHistoryCardProps = {
  sessions: SessionHistoryItem[]
  activeSessionId?: number | null
  onSelectSession?: (sessionId: number) => void
}

const PAGE_SIZE = 5

function gradeVariant(grade: string): "error" | "warning" | "info" | "success" | "outline" {
  if (grade === "IV") return "error"
  if (grade === "III") return "warning"
  if (grade === "II") return "info"
  if (grade === "I") return "success"
  return "outline"
}

function buildPolylinePoints(
  items: SessionHistoryItem[],
  valueOf: (item: SessionHistoryItem) => number | null,
  xAt: (index: number) => number,
  yAt: (val: number) => number
): string {
  return items
    .map((item, index) => {
      const value = valueOf(item)
      if (value == null || !Number.isFinite(value)) return null
      return `${xAt(index).toFixed(1)},${yAt(value).toFixed(1)}`
    })
    .filter((point): point is string => Boolean(point))
    .join(" ")
}

export function ClinicalSessionHistoryCard({
  sessions,
  activeSessionId,
  onSelectSession,
}: ClinicalSessionHistoryCardProps) {
  const [viewMode, setViewMode] = useState<"table" | "chart">("table")
  const [page, setPage] = useState(1)

  if (!sessions.length) {
    return (
      <Card>
        <CardPanel className="py-6 text-center text-xs text-muted-foreground">
          暂无纵向历史监测会话记录。
        </CardPanel>
      </Card>
    )
  }

  const paged = paginateItems(sessions, page, PAGE_SIZE)
  const chronological = [...sessions].reverse()

  const chartWidth = 640
  const chartHeight = 200
  const padLeft = 36
  const padRight = 24
  const padTop = 18
  const padBottom = 34
  const plotW = chartWidth - padLeft - padRight
  const plotH = chartHeight - padTop - padBottom

  const xAt = (index: number) =>
    chronological.length <= 1
      ? padLeft + plotW / 2
      : padLeft + (index / (chronological.length - 1)) * plotW
  const yAt = (value: number) => {
    const clamped = Math.min(100, Math.max(0, value))
    return padTop + ((100 - clamped) / 100) * plotH
  }

  const smoothLine = buildPolylinePoints(
    chronological,
    (item) => item.smoothRatePct,
    xAt,
    yAt
  )
  const scoreLine = buildPolylinePoints(
    chronological,
    (item) => item.safetyScore,
    xAt,
    yAt
  )

  const smoothValues = chronological
    .map((item) => item.smoothRatePct)
    .filter((val): val is number => val != null)
  const smoothDelta =
    smoothValues.length >= 2
      ? Number((smoothValues[smoothValues.length - 1] - smoothValues[0]).toFixed(1))
      : null

  return (
    <Card>
      <CardPanel className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">纵向监测趋势与历史会话</h3>
            <Badge size="sm" variant="secondary">
              {sessions.length} 次
            </Badge>
            {smoothDelta != null && (
              <Badge
                size="sm"
                variant={smoothDelta >= 0 ? "success" : "warning"}
              >
                {smoothDelta >= 0 ? <TrendingUp /> : <TrendingDown />}
                顺畅率 {smoothValues[0]}% → {smoothValues[smoothValues.length - 1]}%
              </Badge>
            )}
          </div>

          <div
            aria-label="历史会话视图切换"
            className="inline-flex rounded-lg border bg-muted/40 p-0.5"
            role="group"
          >
            <Button
              aria-label="表格视图"
              aria-pressed={viewMode === "table"}
              onClick={() => setViewMode("table")}
              size="xs"
              variant={viewMode === "table" ? "default" : "ghost"}
            >
              <Table2 />
              表格
            </Button>
            <Button
              aria-label="趋势图视图"
              aria-pressed={viewMode === "chart"}
              onClick={() => setViewMode("chart")}
              size="xs"
              variant={viewMode === "chart" ? "default" : "ghost"}
            >
              <LineChart />
              趋势图
            </Button>
          </div>
        </div>

        {viewMode === "table" ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>时间与餐次</TableHead>
                  <TableHead>分级 / 评分</TableHead>
                  <TableHead>顺畅率</TableHead>
                  <TableHead>疑似 / 总吞咽</TableHead>
                  <TableHead>潜伏期 / 湿音比</TableHead>
                  <TableHead>来源</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paged.pageItems.map((row) => {
                  const highLatency = row.latencyMs != null && row.latencyMs >= 380
                  const highHfr = row.wetVoiceHfr != null && row.wetVoiceHfr >= 0.45
                  const isActive = activeSessionId === row.sessionId
                  return (
                    <TableRow
                      key={row.sessionId}
                      className={cn(
                        onSelectSession && "cursor-pointer",
                        isActive && "bg-primary/6 ring-1 ring-primary/20 ring-inset"
                      )}
                      onClick={() => onSelectSession?.(row.sessionId)}
                    >
                      <TableCell className="whitespace-normal">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onSelectSession ? (
                            <button
                              className="text-left text-xs font-medium text-foreground underline-offset-2 hover:underline"
                              onClick={(event) => {
                                event.stopPropagation()
                                onSelectSession(row.sessionId)
                              }}
                              type="button"
                            >
                              {row.mealLabel}
                            </button>
                          ) : (
                            <span className="text-xs font-medium text-foreground">
                              {row.mealLabel}
                            </span>
                          )}
                          {isActive && (
                            <Badge size="sm" variant="info">
                              当前查阅
                            </Badge>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {row.startedAt} · {row.sessionCode}
                        </p>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Badge size="sm" variant={gradeVariant(row.swallowGrade)}>
                            {row.swallowGrade} 级
                          </Badge>
                          <span className="font-mono text-xs tabular-nums">
                            {row.safetyScore == null ? "—" : `${row.safetyScore} 分`}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {row.smoothRatePct == null ? "—" : `${row.smoothRatePct}%`}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        <span
                          className={cn(
                            row.suspectedCount >= 2 &&
                              "font-semibold text-destructive-foreground"
                          )}
                        >
                          {row.suspectedCount}
                        </span>
                        <span className="text-muted-foreground"> / {row.totalSwallows}</span>
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        <span
                          className={cn(
                            highLatency && "font-medium text-warning-foreground"
                          )}
                        >
                          {row.latencyMs == null
                            ? "—"
                            : `${Math.round(row.latencyMs)}ms${highLatency ? "↑" : ""}`}
                        </span>
                        <span className="mx-1 text-muted-foreground">/</span>
                        <span
                          className={cn(
                            highHfr && "font-medium text-destructive-foreground"
                          )}
                        >
                          {row.wetVoiceHfr == null
                            ? "—"
                            : `${row.wetVoiceHfr.toFixed(2)}${highHfr ? "↑" : ""}`}
                        </span>
                      </TableCell>
                      <TableCell>
                        {row.watermarkLabel ? (
                          <Badge size="sm" variant="outline">
                            {row.watermarkLabel}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">实测采集</span>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs text-muted-foreground">
              <span>
                显示第 <span className="font-mono">{paged.start}–{paged.end}</span> 条，共{" "}
                <span className="font-mono">{paged.total}</span> 次评估
              </span>
              {paged.totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <Button
                    aria-label="上一页历史会话"
                    disabled={paged.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    size="xs"
                    variant="outline"
                  >
                    <ChevronLeft />
                    上一页
                  </Button>
                  <span className="font-mono">
                    {paged.page} / {paged.totalPages}
                  </span>
                  <Button
                    aria-label="下一页历史会话"
                    disabled={paged.page >= paged.totalPages}
                    onClick={() =>
                      setPage((p) => Math.min(paged.totalPages, p + 1))
                    }
                    size="xs"
                    variant="outline"
                  >
                    下一页
                    <ChevronRight />
                  </Button>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="space-y-3 rounded-xl border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <span className="size-2.5 rounded-full bg-[#2e535e]" />
                顺畅率 (%)
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <span className="size-2.5 rounded-full bg-[#b9791f]" />
                探索安全分 (0–100)
              </span>
              <span className="text-[11px] text-muted-foreground">
                虚线：80% 临床参考基线（时间从左向右）
              </span>
            </div>

            <svg
              aria-label="吞咽顺畅率与安全分纵向趋势图"
              className="block h-auto w-full"
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            >
              {[0, 25, 50, 75, 100].map((tick) => {
                const y = yAt(tick)
                return (
                  <g key={tick}>
                    <line
                      stroke="#e2ddd3"
                      strokeWidth="1"
                      x1={padLeft}
                      x2={chartWidth - padRight}
                      y1={y}
                      y2={y}
                    />
                    <text
                      fill="#767069"
                      fontSize="10"
                      textAnchor="end"
                      x={padLeft - 6}
                      y={y + 3}
                    >
                      {tick}
                    </text>
                  </g>
                )
              })}

              <line
                stroke="#2f6f62"
                strokeDasharray="4 3"
                strokeOpacity="0.6"
                strokeWidth="1.2"
                x1={padLeft}
                x2={chartWidth - padRight}
                y1={yAt(80)}
                y2={yAt(80)}
              />

              {smoothLine && (
                <polyline
                  fill="none"
                  stroke="#2e535e"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2.2"
                  points={smoothLine}
                />
              )}
              {scoreLine && (
                <polyline
                  fill="none"
                  stroke="#b9791f"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  points={scoreLine}
                />
              )}

              {chronological.map((item, index) => {
                const x = xAt(index)
                const labelText = item.startedAt.slice(5, 10) || item.sessionCode
                const isActive = activeSessionId === item.sessionId
                const clickHint = onSelectSession ? " · 点击切换到该会话" : ""
                return (
                  <g
                    key={item.sessionId}
                    className={onSelectSession ? "cursor-pointer" : undefined}
                    onClick={() => onSelectSession?.(item.sessionId)}
                  >
                    {item.smoothRatePct != null && (
                      <circle
                        cx={x}
                        cy={yAt(item.smoothRatePct)}
                        fill="#2e535e"
                        r={isActive ? "5.2" : "3.8"}
                        stroke={isActive ? "#b9791f" : "#ffffff"}
                        strokeWidth={isActive ? "2" : "1.5"}
                      >
                        <title>{`${item.startedAt} ${item.mealLabel} · 顺畅率 ${item.smoothRatePct}%${clickHint}`}</title>
                      </circle>
                    )}
                    {item.safetyScore != null && (
                      <circle
                        cx={x}
                        cy={yAt(item.safetyScore)}
                        fill="#b9791f"
                        r={isActive ? "4.8" : "3.5"}
                        stroke="#ffffff"
                        strokeWidth="1.5"
                      >
                        <title>{`${item.startedAt} ${item.mealLabel} · 安全分 ${item.safetyScore}${clickHint}`}</title>
                      </circle>
                    )}
                    <text
                      fill={isActive ? "#1e293b" : "#767069"}
                      fontSize="10"
                      fontWeight={isActive ? "600" : "400"}
                      textAnchor="middle"
                      x={x}
                      y={chartHeight - 10}
                    >
                      {labelText}
                    </text>
                  </g>
                )
              })}
            </svg>
          </div>
        )}
      </CardPanel>
    </Card>
  )
}
