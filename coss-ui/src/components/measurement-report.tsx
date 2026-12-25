import { useState } from "react"
import { createPortal } from "react-dom"
import {
  Activity,
  ArrowLeft,
  CircleHelp,
  ListOrdered,
  FileText,
  Printer,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { ClipReadout } from "@/components/clip-readout"
import { Card } from "@/components/ui/card"
import { ClinicalSessionHistoryCard } from "@/components/clinical-session-history-card"
import { translate as t } from "@/i18n"
import type { PatientProfile, WaveformClipItem } from "@/lib/clinical-data"
import {
  hasMeasurement,
  recordCode,
  type SessionHistoryItem,
} from "@/lib/measurement-report"
import {
  dateText,
  duration,
  type MeasurementReport,
} from "@/lib/measurement-text"

type Props = {
  profile: PatientProfile
  report: MeasurementReport | null
  onSelect: (id: number) => void
  onProfessional: () => void
}

function signed(value: number | null, format: (n: number) => string = String) {
  if (value == null) return "—"
  return (value > 0 ? "+" : value < 0 ? "−" : "") + format(Math.abs(value))
}

function Comparison({ report }: { report: MeasurementReport }) {
  const { row, previous, issue, delta, countDelta } = report
  const metrics = [
    [
      t("平均事件时长"),
      t("秒"),
      row.meanEventDurationS == null ? "—" : duration(row.meanEventDurationS),
      previous?.meanEventDurationS == null
        ? "—"
        : duration(previous.meanEventDurationS),
      signed(delta, duration),
    ],
    [
      t("有效次数"),
      t("次"),
      row.validEventCount ?? "—",
      previous?.validEventCount ?? "—",
      signed(countDelta),
    ],
  ]
  if (!previous) {
    const available = [
      [t("总吞咽"), t("次"), row.totalSwallows],
      [t("疑似事件"), t("次"), row.suspectedCount],
      [t("咽期启动潜伏期"), "ms", row.latencyMs],
      [t("顺畅率"), "%", row.smoothRatePct],
      [t("湿音比"), "HFR", row.wetVoiceHfr],
    ].filter(([, , value]) => value != null)
    const current =
      row.validEventCount == null && row.meanEventDurationS == null
        ? [...available, ...metrics]
        : metrics
    return (
      <div data-comparison="" className="space-y-3">
        <p className="rounded-lg bg-muted px-3 py-2 text-[13px] leading-5 font-medium">
          {issue}
        </p>
        {hasMeasurement(row) && (
          <dl className="measure-single grid grid-cols-1 gap-x-5">
            {current.map(([label, unit, value]) => (
              <div
                key={label}
                className="flex flex-wrap items-center justify-between gap-2 border-b py-2"
              >
                <dt className="text-[13px] text-muted-foreground">{label}</dt>
                <dd className="text-sm font-semibold tabular-nums">
                  {value}
                  {value !== "—" && (
                    <span className="ms-1 text-xs font-normal text-muted-foreground">
                      {unit}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    )
  }
  return (
    <div data-comparison="">
      <table className="measure-table w-full table-fixed text-sm tabular-nums">
        <caption className="sr-only">{t("同条件测量对照")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("测量指标")}</th>
            <th scope="col">
              {t("本次")}
              <span>{dateText(row, true)}</span>
            </th>
            <th scope="col">
              {t("上次可比")}
              <span>{previous ? dateText(previous, true) : "—"}</span>
            </th>
            <th scope="col">
              {t("变化量")}
              <span>{t("本次减上次")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {metrics.map(([label, unit, value, last, diff]) => (
            <tr key={label}>
              <th scope="row">
                {label}{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  ({unit})
                </span>
              </th>
              <td>{value}</td>
              <td>{last}</td>
              <td>{diff}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {previous && (
        <p className="mt-2.5 text-xs leading-5 text-muted-foreground">
          {t("上次可比记录")}{" "}
          <span className="tabular-nums">{previous.startedAt}</span>{" "}
          <span className="font-mono">{recordCode(previous)}</span>
        </p>
      )}
    </div>
  )
}

function Trend({
  report,
  sessions,
}: {
  report: MeasurementReport
  sessions: SessionHistoryItem[]
}) {
  if (report.prior.length < 2) return null
  const series = [...report.prior, report.row]
  const values = series.map((item) => item.meanEventDurationS!)
  const min = Math.min(...values),
    max = Math.max(...values)
  const points = series.map((item, i) => ({
    x: 26 + (i * 448) / (series.length - 1),
    y: min === max ? 48 : 76 - (54 * (values[i] - min)) / (max - min),
    item,
    label: `${dateText(item)} · ${duration(values[i])} ${t("秒")}`,
    // An excluded intervening session breaks the line.
    connected:
      i > 0 && sessions.indexOf(series[i - 1]) === sessions.indexOf(item) + 1,
  }))
  return (
    <figure className="mt-4 border-t pt-3" data-measurement-trend="">
      <figcaption className="flex flex-wrap items-center justify-between gap-1 text-xs font-medium">
        {t("同条件下的平均事件时长（秒）")}
        <span className="font-normal text-muted-foreground">
          {t("按测量顺序排列")}
        </span>
      </figcaption>
      <svg
        viewBox="0 0 500 100"
        role="img"
        aria-label={points.map((p) => p.label).join(" / ")}
        className="mt-2 w-full text-primary"
      >
        {points.map(({ item, x, y, label, connected }, i) => (
          <g key={item.sessionId}>
            <title>{label}</title>
            {connected && (
              <line
                x1={points[i - 1].x}
                y1={points[i - 1].y}
                x2={x}
                y2={y}
                stroke="currentColor"
                strokeWidth={1.5}
              />
            )}
            <circle
              cx={x}
              cy={y}
              r={item === report.row ? 5 : 3.5}
              fill="currentColor"
            />
            {(points.length <= 7 || i === 0 || i === points.length - 1) && (
              <text
                x={x}
                y={y - 10}
                fontSize="12"
                textAnchor="middle"
                fill="currentColor"
              >
                {duration(values[i])}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{dateText(series[0])}</span>
        <span>{dateText(report.row)}</span>
      </div>
    </figure>
  )
}

function ReportBody({
  report,
  sessions,
}: {
  report: MeasurementReport
  sessions: SessionHistoryItem[]
}) {
  const { row, condition, summary, limitation, task, source, review } = report
  return (
    <div
      data-current-measurement={row.sessionId}
      aria-live="polite"
      className="min-w-0 space-y-4 [overflow-wrap:anywhere]"
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          <span className="font-medium text-primary">
            {report.watermark || source}
          </span>
          {report.watermark && source === t("来源待核对") && (
            <span>{source}</span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-current" />
            {t("复核状态")} {review}
          </span>
        </div>
        <h3 className="text-[22px] leading-tight font-semibold tracking-tight">
          {task === "—" ? dateText(row) : task}
          {condition !== "—" && (
            <span className="ms-2 text-sm font-normal tracking-normal text-muted-foreground">
              {condition}
            </span>
          )}
        </h3>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
          <span className="tabular-nums">
            {task === "—" && row.measuredAt !== null
              ? row.startedAt.slice(11)
              : row.startedAt}{" "}
            {row.measuredAt != null && t("北京时间")}
          </span>
          <span>
            {t("记录编号")}{" "}
            <span className="font-mono text-foreground">{recordCode(row)}</span>
          </span>
          {task === "—" && <span>{t("测量任务")} —</span>}
          {condition === "—" && <span>{t("测量条件")} —</span>}
          {row.mealLabel && (
            <span>
              {t("餐次")} · {t(row.mealLabel)}
            </span>
          )}
        </div>
      </div>
      <div
        className="space-y-1.5 border-s-[3px] border-primary ps-3.5"
        data-measurement-summary=""
      >
        {summary && (
          <p className="text-[16px] leading-[1.75] font-medium text-pretty tabular-nums">
            {summary}
          </p>
        )}
        <p className="text-sm leading-relaxed text-muted-foreground">
          {limitation}
        </p>
      </div>
      <Comparison report={report} />
      <Trend report={report} sessions={sessions} />
      {row.reportNote && (
        <div className="text-sm leading-relaxed">
          <h4 className="font-medium">{t("本次备注")}</h4>
          <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
            {row.reportNote}
          </p>
        </div>
      )}
      <details className="text-xs leading-5 text-muted-foreground">
        <summary className="w-fit cursor-pointer font-medium text-primary">
          {t("如何选择对比记录")}
        </summary>
        <p className="mt-2">
          {t(
            "只从更早的记录中选择最近一次合格测量。受试者、来源、任务、剂量或质地、测量条件、事件起止定义和算法版本都要一致。模拟与实测数据分开比较。"
          )}
        </p>
        <p className="mt-1">
          {t("事件起止定义")} {row.eventDefinition || "—"} {t("算法版本")}{" "}
          {row.algorithmVersion || "—"}
        </p>
      </details>
    </div>
  )
}

export function MeasurementPanel({
  profile,
  report,
  onSelect,
  onProfessional,
}: Props) {
  const { sessionHistory, historyUnverified } = profile
  return (
    <Card className="overflow-hidden">
      <div className="grid min-w-0 @3xl:grid-cols-[minmax(0,1fr)_clamp(210px,26%,300px)]">
        <section
          aria-label={t("吞咽测量报告")}
          className="min-w-0 space-y-5 p-4 @xl:p-5"
          data-measurement-report=""
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <FileText className="size-[18px] text-primary" />
              {t("吞咽测量报告")}
            </h2>
            {sessionHistory.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                className="text-primary @3xl:hidden"
                onClick={() => {
                  const list = document.getElementById("measurement-history")
                  list?.focus({ preventScroll: true })
                  list?.scrollIntoView({ block: "start" })
                }}
              >
                {t("切换记录")}
              </Button>
            )}
            {report && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="max-sm:h-9"
                  onClick={() => window.print()}
                  disabled={!hasMeasurement(report.row)}
                >
                  <Printer />
                  {t("打印文字报告")}
                </Button>
                <Button
                  size="sm"
                  className="max-sm:h-9"
                  onClick={onProfessional}
                >
                  <Activity />
                  {t("专业阅览")}
                </Button>
              </div>
            )}
          </div>
          {historyUnverified && (
            <p role="status" className="text-sm text-warning-foreground">
              {t("部分记录归属不明，已隐藏。请核对受试者和记录编号。")}
            </p>
          )}
          {report ? (
            <ReportBody report={report} sessions={sessionHistory} />
          ) : (
            <p
              className="flex gap-2 py-5 text-sm leading-6 text-muted-foreground"
              role="status"
            >
              <CircleHelp className="mt-0.5 size-4 shrink-0" />
              {sessionHistory.length || historyUnverified
                ? t("无法确认所选记录，请从测量记录中重新选择。")
                : t("暂无测量数据，不能生成报告。")}
            </p>
          )}
        </section>
        <ClinicalSessionHistoryCard
          sessions={sessionHistory}
          report={report}
          onSelectSession={onSelect}
        />
      </div>
    </Card>
  )
}

export function ProfessionalHeading({
  report,
  patientCode,
  clips,
  onReturn,
}: {
  report: MeasurementReport | null
  patientCode: string
  clips: WaveformClipItem[]
  onReturn: () => void
}) {
  const [showIndex, setShowIndex] = useState(false)
  return (
    <>
      <div
        className="flex flex-wrap items-center justify-between gap-3"
        data-professional-heading=""
      >
        <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
          <h2 className="text-base font-semibold">
            {t("专业阅览")} {report?.task !== "—" && report?.task}
          </h2>
          {report && (
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
              <span>{patientCode}</span>
              <span>{report.row.startedAt}</span>
              <span>
                {t("记录编号")}{" "}
                <span className="font-mono">{recordCode(report.row)}</span>
              </span>
              <span>{report.watermark || report.source}</span>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {clips.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="max-sm:h-9"
              aria-expanded={showIndex}
              aria-controls="measurement-clip-index"
              onClick={() => setShowIndex(!showIndex)}
            >
              <ListOrdered />
              {t("切片编号")}
            </Button>
          )}
          <Button
            size="sm"
            className="max-sm:h-9"
            variant="outline"
            onClick={onReturn}
          >
            <ArrowLeft />
            {t("返回文字报告")}
          </Button>
        </div>
      </div>
      {clips.length > 0 && (
        <ol
          id="measurement-clip-index"
          aria-label={t("本次测量的切片")}
          hidden={!showIndex}
          className="max-h-64 divide-y overflow-auto rounded-lg border bg-card px-4 text-sm"
        >
          {clips.map((clip) => (
            <li
              key={clip.clipId}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 [overflow-wrap:anywhere] tabular-nums"
            >
              <span className="w-8 text-primary">#{clip.clipIndex}</span>
              <span className="text-muted-foreground">
                {clip.triggerTimeLabel}
              </span>
              <span className="font-mono text-xs">{clip.clipCode}</span>
              {report && (
                <ClipReadout
                  clip={clip}
                  patientCode={patientCode}
                  sessionCode={recordCode(report.row)}
                  source={report.watermark || report.source}
                />
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  )
}

// A sibling of the app root keeps all navigation, charts and clinical drawers
// outside the print surface, including when the browser shortcut is used.
export function MeasurementPrint({
  patientCode,
  report,
}: {
  patientCode: string
  report: MeasurementReport | null
}) {
  const row = report?.row
  return createPortal(
    <article data-measurement-print="">
      {row && report && hasMeasurement(row) ? (
        <>
          <header>
            <div>
              <strong>咽安护 SwallowCare</strong>
              <span>{report.watermark}</span>
            </div>
            <h1>{t("吞咽测量报告")}</h1>
          </header>
          <dl className="measure-info">
            <div>
              <dt>{t("受试者编号")}</dt>
              <dd>{patientCode}</dd>
            </div>
            <div>
              <dt>{t("记录编号")}</dt>
              <dd>{recordCode(row)}</dd>
            </div>
            <div>
              <dt>{t("测量时间")}</dt>
              <dd>
                {row.startedAt} {row.measuredAt != null && t("北京时间")}
              </dd>
            </div>
            <div>
              <dt>{t("复核状态")}</dt>
              <dd>{report.review}</dd>
            </div>
            <div>
              <dt>{t("测量任务")}</dt>
              <dd>{report.task}</dd>
            </div>
            <div>
              <dt>{t("测量条件")}</dt>
              <dd>{report.condition}</dd>
            </div>
            <div>
              <dt>{t("数据来源")}</dt>
              <dd>{report.source}</dd>
            </div>
            {row.mealLabel && (
              <div>
                <dt>{t("餐次")}</dt>
                <dd>{t(row.mealLabel)}</dd>
              </div>
            )}
          </dl>
          <h2>{t("测量结果")}</h2>
          <p>{report.summary}</p>
          <p>{report.limitation}</p>
          <h2>{t("同条件测量对照")}</h2>
          <Comparison report={report} />
          {row.reportNote && (
            <>
              <h2>{t("本次备注")}</h2>
              <p className="whitespace-pre-wrap">{row.reportNote}</p>
            </>
          )}
          <footer>
            <p>{t("本页仅供测量复核参考，不作为诊断或签发凭证。")}</p>
            <p>
              {t("事件起止定义")} {row.eventDefinition || "—"} {t("算法版本")}{" "}
              {row.algorithmVersion || "—"}
            </p>
          </footer>
        </>
      ) : (
        <p>{t("暂无可打印的已核对记录。")}</p>
      )}
    </article>,
    document.body
  )
}
