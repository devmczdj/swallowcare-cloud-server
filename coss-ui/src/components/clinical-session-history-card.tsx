import { useState } from "react"
import { ChevronLeft, ChevronRight, History } from "lucide-react"

import { Button } from "@/components/ui/button"
import { translate as t } from "@/i18n"
import { paginateItems, type SessionHistoryItem } from "@/lib/clinical-data"
import {
  comparisonIssue,
  recordCode,
  type ComparisonIssue,
} from "@/lib/measurement-report"
import {
  dateText,
  taskText,
  type MeasurementReport,
} from "@/lib/measurement-text"
import { cn } from "@/lib/utils"

type ClinicalSessionHistoryCardProps = {
  sessions: SessionHistoryItem[]
  report: MeasurementReport | null
  onSelectSession: (sessionId: number) => void
}

const PAGE_SIZE = 5

function historyHint(
  item: SessionHistoryItem,
  report: MeasurementReport | null
) {
  if (!report) return ""
  if (report.row.sessionId === item.sessionId) return t("本次测量")
  if (report.previous?.sessionId === item.sessionId) return t("上次可比")
  if (item.qualityPassed === false) return t("质量不足")
  const issue = comparisonIssue(report.row, item)
  if (!issue) return report.prior.includes(item) ? t("同条件") : ""
  const hints: Partial<Record<ComparisonIssue, string>> = {
    task: "任务不同",
    protocol: "条件不同",
    definition: "定义不同",
    version: "版本不同或缺失",
    source: "来源待核对",
    date: "时间待核对",
    metrics: "指标不足",
    qualityUnknown: "质量待核对",
  }
  const hint = hints[issue]
  return hint ? t(hint) : ""
}

export function ClinicalSessionHistoryCard({
  sessions,
  report,
  onSelectSession,
}: ClinicalSessionHistoryCardProps) {
  const active = sessions.findIndex(
    (row) => row.sessionId === report?.row.sessionId
  )
  const [page, setPage] = useState(() =>
    Math.max(1, Math.floor(active / PAGE_SIZE) + 1)
  )
  const paged = paginateItems(sessions, page, PAGE_SIZE)
  return (
    <section
      aria-label={t("测量记录")}
      data-measurement-history=""
      tabIndex={-1}
      id="measurement-history"
      className="min-w-0 scroll-mt-20 border-t bg-muted/20 px-4 py-4 @3xl:border-s @3xl:border-t-0"
    >
      <div className="flex items-center justify-between gap-3 pb-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <History className="size-4 text-primary" />
          {t("测量记录")}
        </h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {t("共 {{n}} 条", { n: sessions.length })}
        </span>
      </div>
      {!sessions.length && (
        <p className="py-4 text-sm text-muted-foreground">
          {t("暂无测量记录")}
        </p>
      )}
      <ol className="grid gap-1.5">
        {paged.pageItems.map((row) => {
          const selected = row.sessionId === report?.row.sessionId
          const hint = historyHint(row, report)
          const task = taskText(row)
          return (
            <li key={row.sessionId} className="min-w-0">
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                data-session={row.sessionId}
                className={cn(
                  "grid w-full cursor-pointer gap-1 rounded-lg border px-3 py-2.5 text-left [overflow-wrap:anywhere] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected
                    ? "border-primary/35 bg-primary/8 shadow-[inset_3px_0_var(--primary)]"
                    : "border-transparent hover:border-border hover:bg-card"
                )}
                onClick={() => onSelectSession(row.sessionId)}
              >
                <span className="flex flex-wrap items-baseline justify-between gap-1">
                  <span
                    className={cn(
                      "text-sm font-semibold tabular-nums",
                      selected && "text-primary"
                    )}
                  >
                    {dateText(row, true)} {row.startedAt.slice(11)}
                  </span>
                  {hint && (
                    <span
                      className={cn(
                        "text-[11px] font-medium",
                        selected || report?.previous === row
                          ? "text-primary"
                          : "text-muted-foreground"
                      )}
                    >
                      {hint}
                    </span>
                  )}
                </span>
                <span className="text-xs leading-5">
                  {task === "—"
                    ? row.mealLabel
                      ? t("餐次") + " · " + t(row.mealLabel)
                      : t("任务未提供")
                    : task}
                </span>
                <span className="flex flex-wrap gap-x-1.5 font-mono text-[11px] text-muted-foreground">
                  <span>
                    {row.measuredAt != null && row.startedAt.slice(0, 4) + " ·"}
                  </span>
                  <span>{recordCode(row)}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
      {paged.totalPages > 1 && (
        <div className="mt-1 flex items-center justify-between border-t pt-2">
          <Button
            aria-label={t("上一页")}
            size="icon-sm"
            variant="ghost"
            disabled={paged.page === 1}
            onClick={() => setPage(paged.page - 1)}
          >
            <ChevronLeft />
          </Button>
          <span className="text-xs tabular-nums">
            {paged.page} / {paged.totalPages}
          </span>
          <Button
            aria-label={t("下一页")}
            size="icon-sm"
            variant="ghost"
            disabled={paged.page === paged.totalPages}
            onClick={() => setPage(paged.page + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      )}
    </section>
  )
}
