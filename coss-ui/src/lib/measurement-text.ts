import { currentLocale, translate as t } from "../i18n.ts"
import type { PatientAssessment } from "./clinical-data.ts"
import {
  compareMeasurements,
  hasMeasurement,
  sourceVerified,
  type ComparisonIssue,
  type MeasurementHistory,
  type SessionHistoryItem,
} from "./measurement-report.ts"

export function taskText(row: SessionHistoryItem) {
  return (
    [
      row.taskLabel ? t(row.taskLabel) : row.taskCode,
      row.doseMl == null ? "" : `${row.doseMl} mL`,
      row.textureCode ? t(row.textureCode) : "",
    ]
      .filter(Boolean)
      .join(" ") || "—"
  )
}

export function conditionText(row: SessionHistoryItem) {
  return row.conditionLabel ? t(row.conditionLabel) : row.conditionCode || "—"
}

export function sourceText(row: SessionHistoryItem) {
  const labels: Record<string, string> = {
    simulated: "模拟数据",
    real_device: "实测设备数据",
    open_dataset: "开源数据集",
    sd_offline_import: "离线 SD 卡导入",
  }
  if (row.dataOrigin && row.isSimulated != null && !sourceVerified(row))
    return t("来源待核对")
  if (row.isSimulated && row.dataOrigin !== "open_dataset") return t("模拟数据")
  if (Object.hasOwn(labels, row.dataOrigin)) return t(labels[row.dataOrigin])
  return row.dataOrigin || "—"
}

function watermark(row: SessionHistoryItem) {
  const label = row.watermarkLabel ? t(row.watermarkLabel) : ""
  if (row.isSimulated || row.dataOrigin === "simulated") {
    if (!row.watermarkLabel.includes("模拟数据"))
      return [t("模拟数据"), label].filter(Boolean).join(" · ")
  }
  return label
}

export function dateText(row: SessionHistoryItem, compact = false) {
  if (row.measuredAt == null) return "—"
  return new Intl.DateTimeFormat(currentLocale() === "zh" ? "zh-CN" : "en-US", {
    month: "short",
    day: "numeric",
    year: compact ? undefined : "numeric",
    timeZone: "Asia/Shanghai",
  }).format(row.measuredAt)
}

export function reviewText(
  row: SessionHistoryItem,
  assessment: PatientAssessment | null
) {
  const values: Record<string, string> = {
    pending: "待复核",
    reviewed: "已复核",
    in_review: "复核中",
  }
  if (assessment?.finalReport) return t("已复核定稿")
  if (row.reviewStatus && Object.hasOwn(values, row.reviewStatus))
    return t(values[row.reviewStatus])
  const badge = assessment?.aiReviewBadge
  return badge && badge !== "暂无波形切片" && badge !== "—" ? t(badge) : "—"
}

export function reasonText(reason: ComparisonIssue) {
  const reasons: Record<ComparisonIssue, string> = {
    first: "这是首次测量，暂无历史对比",
    history: "已返回的记录中没有更早的测量，历史可能不完整",
    unverified: "部分历史记录归属未确认，暂无法比较",
    date: "测量时间缺失或重叠，无法确认先后顺序",
    subject: "受试者不一致，无法比较",
    source: "数据来源不同或未确认，暂无法比较",
    conditions: "缺少任务或测量条件，暂无法比较",
    task: "历史任务不同，暂无法比较",
    protocol: "剂量、质地或测量条件不同，暂无法比较",
    definition: "事件起止定义缺失或不同，暂无法比较",
    version: "算法版本缺失或不同，暂无法比较",
    quality: "测量质量不足，未纳入比较",
    qualityUnknown: "测量质量尚未确认，暂无法比较",
    metrics: "缺少可用的有效次数或平均时长，暂无法比较",
    future: "晚于本次测量",
    noMatch: "较早的测量均不满足比较条件",
  }
  return t(reasons[reason])
}

export function duration(value: number) {
  return value.toFixed(6).replace(/(\.\d{2}\d*?)0+$/, "$1")
}

function measurementText(row: SessionHistoryItem) {
  const count = row.validEventCount
  const seconds =
    row.meanEventDurationS == null ? null : duration(row.meanEventDurationS)
  if (count != null && seconds != null)
    return t("本次有效记录 {{n}} 次，平均事件时长 {{s}} 秒。", {
      n: count,
      s: seconds,
    })
  if (count != null)
    return t("本次有效记录 {{n}} 次，未提供平均事件时长。", { n: count })
  if (seconds != null)
    return t("本次平均事件时长 {{s}} 秒，未提供有效次数。", { s: seconds })
  if (row.totalSwallows != null)
    return t("本次共记录吞咽 {{n}} 次，未提供有效次数和平均事件时长。", {
      n: row.totalSwallows,
    })
  if (row.latencyMs != null)
    return t("本次咽期启动潜伏期为 {{n}} 毫秒。", { n: row.latencyMs })
  if (row.smoothRatePct != null)
    return t("本次记录的顺畅率为 {{n}}%。", { n: row.smoothRatePct })
  if (row.suspectedCount != null)
    return t("本次记录了 {{n}} 个疑似事件。", { n: row.suspectedCount })
  if (row.wetVoiceHfr != null)
    return t("本次记录的湿音比为 {{n}}。", { n: row.wetVoiceHfr })
  return ""
}

export function measurementReport(
  row: SessionHistoryItem,
  history: MeasurementHistory,
  assessment: PatientAssessment | null
) {
  const { previous, issue, prior } = compareMeasurements(row, history)
  const delta =
    previous &&
    row.meanEventDurationS != null &&
    previous.meanEventDurationS != null
      ? Number(
          (row.meanEventDurationS - previous.meanEventDurationS).toFixed(6)
        )
      : null
  const countDelta =
    previous && row.validEventCount != null && previous.validEventCount != null
      ? row.validEventCount - previous.validEventCount
      : null
  let summary = measurementText(row)
  if (previous && delta != null) {
    const options = {
      date: dateText(
        previous,
        row.startedAt.slice(0, 4) === previous.startedAt.slice(0, 4)
      ),
      n: previous.validEventCount,
      previous: duration(previous.meanEventDurationS!),
      s: duration(Math.abs(delta)),
    }
    const change =
      delta === 0
        ? "本次平均时长不变。"
        : delta < 0
          ? "本次平均时长减少 {{s}} 秒。"
          : "本次平均时长增加 {{s}} 秒。"
    summary = [
      summary,
      t(
        "上次同条件测量（{{date}}）有 {{n}} 次有效记录，平均 {{previous}} 秒。",
        options
      ),
      t(change, options),
    ].join(currentLocale() === "en" ? " " : "")
  }
  const limitation = !hasMeasurement(row)
    ? t("本次未提供测量结果，无法判断变化。")
    : previous
      ? t("仅凭这项变化，暂时无法判断吞咽能力是否改善。")
      : t("仅凭本次记录，无法判断吞咽能力是否改善。")
  return {
    row,
    previous,
    prior,
    summary,
    limitation,
    delta,
    countDelta,
    issue: issue ? reasonText(issue) : null,
    task: taskText(row),
    condition: conditionText(row),
    source: sourceText(row),
    watermark: watermark(row),
    review: reviewText(row, assessment),
  }
}
export type MeasurementReport = ReturnType<typeof measurementReport>
