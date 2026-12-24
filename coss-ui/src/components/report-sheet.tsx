import {
  Activity,
  Download,
  FileCheck2,
  FolderOpen,
  ShieldCheck,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet"
import { ReportStatusBadge } from "@/components/dashboard-pages"
import {
  buildReportCsv,
  dataWatermark,
  formatAge,
  sanitizeDownloadFilename,
  type Report,
} from "@/lib/dashboard-data"
import { cn } from "@/lib/utils"
import { translate } from "@/i18n"

type ReportSheetProps = {
  report: Report | null
  onClose: () => void
  onViewRaw: (report: Report) => void
}

export function ReportSheet({ report, onClose, onViewRaw }: ReportSheetProps) {
  const hasRawFile = Boolean(report?.rawFileId)
  const rawVerified = Boolean(
    hasRawFile && report?.rawFileAvailable && report?.checksumTail
  )
  const rawBadgeVariant = rawVerified
    ? "success"
    : hasRawFile
      ? "error"
      : "warning"
  const rawBadgeLabel = rawVerified
    ? translate("一致")
    : hasRawFile
      ? translate("校验未通过")
      : translate("未登记")

  return (
    <Sheet
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      open={Boolean(report)}
    >
      {report && (
        <SheetPopup className="sm:max-w-[480px]" side="right">
          <SheetHeader>
            <div className="flex items-start justify-between gap-4 pe-8">
              <div>
                <SheetTitle>{report.subjectName}</SheetTitle>
                <SheetDescription className="mt-2">
                  {report.gender} · {formatAge(report.age)} ·{" "}
                  {report.collectedAt}
                </SheetDescription>
              </div>
              <div className="flex flex-wrap justify-end gap-1">
                <ReportStatusBadge status={report.status} />
                {report.powerCutMark && (
                  <Badge
                    title={translate("采集中断标记；上位机结果状态保持不变")}
                    variant="outline"
                  >
                    {translate("采集中断")}
                  </Badge>
                )}
                {dataWatermark(report) && (
                  <Badge variant="outline">{dataWatermark(report)}</Badge>
                )}
              </div>
            </div>
          </SheetHeader>
          <SheetPanel>
            <div className="space-y-6">
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="outline">{report.deptName}</Badge>
                <Badge variant="outline">{report.deviceId}</Badge>
                <Badge variant="outline">{report.id}</Badge>
              </div>

              <section aria-labelledby="metric-heading">
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold" id="metric-heading">
                    {translate("本次评估指标")}
                  </h3>
                  <span className="text-[11px] text-muted-foreground">
                    {translate("上位机结果只读")}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Metric
                    label={translate("吞咽次数")}
                    value={translate("{{swallowCount}} 次", {
                      swallowCount: report.swallowCount,
                    })}
                  />
                  <Metric
                    label={translate("平均用时")}
                    value={formatMetric(report.avgDurationSec, translate("秒"))}
                  />
                  <Metric
                    label={translate("最慢单次")}
                    value={formatMetric(report.maxDurationSec, translate("秒"))}
                  />
                  <Metric
                    label={translate("肌肉响应")}
                    value={formatMetric(
                      report.muscleResponseSec,
                      translate("秒")
                    )}
                  />
                  <Metric
                    className="col-span-2"
                    label={translate("最高咽后残留水声")}
                    value={
                      report.residueSound == null
                        ? "—"
                        : report.residueSound.toFixed(2)
                    }
                  />
                </div>
              </section>

              <section aria-labelledby="checksum-heading">
                <h3 className="text-[13px] font-semibold" id="checksum-heading">
                  {translate("校验与归档")}
                </h3>
                <div className="mt-3 rounded-xl border bg-muted/35 p-4">
                  <div className="flex items-start gap-3">
                    <span
                      className={cn(
                        "grid size-8 shrink-0 place-items-center rounded-lg",
                        rawVerified
                          ? "bg-success/8 text-success-foreground"
                          : hasRawFile
                            ? "bg-destructive/10 text-destructive"
                            : "bg-warning/10 text-warning-foreground"
                      )}
                    >
                      <FileCheck2 className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-medium">
                          {translate("上位机校验码")}
                        </span>
                        <Badge variant={rawBadgeVariant}>{rawBadgeLabel}</Badge>
                      </div>
                      <p className="mt-1 font-mono text-xs text-muted-foreground">
                        SHA-256 ·•••• {report.checksumTail || "—"}
                      </p>
                      <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                        {translate("原始文件{{v}}", { v: " " })}
                        {report.rawSizeMB == null
                          ? translate("未登记")
                          : `${report.rawSizeMB.toFixed(1)} MB`}
                        <span className="mx-1.5 text-border">|</span>
                        {rawVerified
                          ? translate("采集、上传与落盘校验已完成")
                          : hasRawFile
                            ? translate("磁盘原件缺失或未通过完整性校验")
                            : translate("当前会话未关联原始波形文件")}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              <section aria-labelledby="channels-heading">
                <div className="flex items-center gap-2">
                  <Activity className="size-4 text-primary" />
                  <h3
                    className="text-[13px] font-semibold"
                    id="channels-heading"
                  >
                    {translate("原始通道")}
                  </h3>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Badge variant="secondary">
                    {translate("喉部起伏 200Hz")}
                  </Badge>
                  <Badge variant="secondary">
                    {translate("吞咽声音 8kHz")}
                  </Badge>
                  <Badge variant="secondary">
                    {translate("双路肌电 1kHz")}
                  </Badge>
                  <Badge variant="outline">{translate("微秒单时钟轴")}</Badge>
                </div>
                {report.note && (
                  <p className="mt-3 text-xs leading-5 text-muted-foreground">
                    {report.note}
                  </p>
                )}
              </section>

              <div className="flex items-start gap-2 rounded-lg border border-primary/15 bg-primary/5 p-3 text-[11px] leading-5 text-muted-foreground">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" />
                {translate(
                  "云端只保存上位机生成的结果与原始字节，不提供信号重算入口。"
                )}
              </div>
            </div>
          </SheetPanel>
          <SheetFooter>
            <Button
              disabled={!hasRawFile}
              onClick={() => onViewRaw(report)}
              variant="outline"
            >
              <FolderOpen />
              {hasRawFile
                ? translate("查看原始文件")
                : translate("无关联原始文件")}
            </Button>
            <Button onClick={() => exportReport(report)}>
              <Download />
              {translate("导出摘要")}
            </Button>
          </SheetFooter>
        </SheetPopup>
      )}
    </Sheet>
  )
}

function Metric({
  label,
  value,
  className,
}: {
  label: string
  value: string
  className?: string
}) {
  return (
    <div className={`rounded-lg border bg-card p-3 ${className ?? ""}`}>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-1.5 text-base font-semibold tabular-nums">{value}</p>
    </div>
  )
}

function formatMetric(value: number | null, unit: string): string {
  return value == null ? "—" : `${value.toFixed(2)} ${unit}`
}

function exportReport(report: Report): void {
  const csv = buildReportCsv(report)
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" })
  )
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = sanitizeDownloadFilename(
    `${report.id}-${report.subjectName}.csv`
  )
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
