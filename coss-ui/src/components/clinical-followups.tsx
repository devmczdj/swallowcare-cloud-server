import {
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { currentLocale, translate } from "@/i18n"
import {
  paginateItems,
  searchClinicalPatients,
  type TriagePatient,
} from "@/lib/clinical-data"
import {
  followupAgenda,
  initialFollowupView,
  validDay,
  type FollowupRange,
  type FollowupView,
} from "@/lib/followups"
import { cn } from "@/lib/utils"

type Props = {
  patients: TriagePatient[]
  today: string
  location: string
  view: FollowupView
  onChange: (next: FollowupView) => void
  onOpenPatient: (id: number) => void
}

const rangeLabels: Record<FollowupRange, string> = {
  upcoming: translate("今天及以后"),
  past: translate("已过计划日"),
  verify: translate("待核对"),
  unscheduled: translate("暂无计划"),
}

function planSource(patient: TriagePatient) {
  const plan = patient.followup
  if (!plan) return translate("暂无计划")
  if (plan.source === "profile") return translate("患者档案")
  return plan.version
    ? translate("处方 v{{version}}", { version: plan.version })
    : translate("已签发处方")
}

export function ClinicalFollowups({
  patients,
  today,
  location,
  view,
  onChange,
  onOpenPatient,
}: Props) {
  const scoped = searchClinicalPatients(patients, view.query)
  const { days, counts, matches } = followupAgenda(scoped, today, view)
  const paged = paginateItems(matches, view.page, 10)
  const locale = currentLocale() === "en" ? "en-US" : "zh-CN"
  const week = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  })
  const fullDate = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
    timeZone: "UTC",
  })
  const label = (day: string) => fullDate.format(new Date(day + "T00:00:00Z"))

  function chooseDay(day: string) {
    if (day && !validDay(day)) return
    onChange({
      ...view,
      day,
      range: day && day < today ? "past" : "upcoming",
      page: 1,
    })
  }

  return (
    <div className="space-y-5" data-followup-agenda>
      <section className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <CalendarDays className="size-4 text-primary" />
            {location} · {translate("北京时间")}
          </p>
          <h2 className="mt-1.5 text-lg font-semibold tracking-tight">
            {label(view.day || today)}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            {translate("指定日期")}
            <Input
              className="w-40 text-foreground"
              max="9999-12-31"
              min="0001-01-01"
              type="date"
              size="sm"
              value={view.day}
              onChange={(event) => chooseDay(event.target.value)}
            />
          </label>
          {view.day && (
            <Button onClick={() => chooseDay("")} size="sm" variant="outline">
              <X />
              {translate("清除日期")}
            </Button>
          )}
        </div>
      </section>
      <section
        aria-label={translate("七日复诊安排")}
        className="grid grid-cols-7 divide-x rounded-xl border bg-card"
      >
        {days.map(({ day, count }) => {
          const active = view.day === day
          const isToday = today === day
          return (
            <button
              type="button"
              key={day}
              aria-pressed={active}
              aria-label={translate("{{day}}，{{count}} 人计划复诊", {
                day: label(day),
                count,
              })}
              onClick={() => chooseDay(active ? "" : day)}
              className={cn(
                "relative flex flex-col items-center gap-1 px-0.5 py-3 transition-colors first:rounded-s-xl last:rounded-e-xl hover:bg-accent focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring sm:gap-1.5 sm:py-4",
                isToday && "bg-primary/5",
                active &&
                  "bg-primary text-primary-foreground hover:bg-primary/90"
              )}
            >
              <span
                className={cn(
                  "text-[11px] font-medium sm:text-xs",
                  !active &&
                    (isToday ? "text-primary" : "text-muted-foreground")
                )}
              >
                {isToday
                  ? translate("今天")
                  : week.format(new Date(day + "T00:00:00Z"))}
              </span>
              <span className="text-xs font-semibold tabular-nums sm:text-lg">
                {day.slice(5).replace("-", "/")}
              </span>
              <span
                className={cn(
                  "flex items-center gap-1 text-xs tabular-nums",
                  !active && (count ? "text-primary" : "text-muted-foreground")
                )}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    count ? "bg-current" : "border border-current opacity-50"
                  )}
                  aria-hidden="true"
                />
                {count}
              </span>
            </button>
          )
        })}
      </section>
      <section
        aria-label={translate("复诊计划列表")}
        className="overflow-hidden rounded-xl border bg-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b p-4 md:px-5">
          <div
            className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap"
            aria-label={translate("按计划日期筛选")}
            role="group"
          >
            {(Object.keys(rangeLabels) as FollowupRange[]).map((range) => {
              const active = !view.day && view.range === range
              return (
                <button
                  key={range}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange({ ...view, range, day: "", page: 1 })}
                  className={cn(
                    "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                >
                  {rangeLabels[range]}{" "}
                  <span className="ms-1 tabular-nums">{counts[range]}</span>
                </button>
              )
            })}
          </div>
          <div className="relative w-full sm:w-72">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              size="sm"
              type="search"
              value={view.query}
              aria-label={translate("搜索复诊患者")}
              placeholder={translate("搜索编号、脱敏姓名或诊断")}
              className="ps-8"
              onChange={(event) =>
                onChange({ ...view, query: event.target.value, page: 1 })
              }
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/35 px-4 py-2.5 text-xs text-muted-foreground md:px-5">
          <span aria-live="polite" aria-atomic="true">
            {view.day ? label(view.day) : rangeLabels[view.range]} ·{" "}
            {translate("{{count}} 人", { count: paged.total })}
          </span>
          <span>{translate("计划日期仅供核对，未记录到诊状态。")}</span>
        </div>
        {paged.total === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center text-sm text-muted-foreground">
            <CalendarDays className="size-6" />
            <p>
              {view.query
                ? translate("未找到匹配的复诊患者。")
                : translate("这个范围内没有复诊记录。")}
            </p>
            {(view.query || view.day || view.range !== "upcoming") && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onChange(initialFollowupView)}
              >
                {translate("重置筛选")}
              </Button>
            )}
          </div>
        ) : (
          <ul className="divide-y">
            {paged.pageItems.map((patient) => {
              const plan = patient.followup
              return (
                <li key={patient.patientId}>
                  <button
                    type="button"
                    className="group grid w-full grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3.5 text-start text-xs transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:grid-cols-[7.5rem_minmax(11rem,1fr)_minmax(7rem,0.8fr)_auto] md:px-5"
                    onClick={() => onOpenPatient(patient.patientId)}
                  >
                    <span className="flex flex-col gap-1 tabular-nums">
                      <span className="font-semibold text-primary sm:text-sm">
                        {plan?.date || (plan ? translate("待核对") : "—")}
                      </span>
                      <span className="text-muted-foreground">
                        {plan?.date
                          ? plan.time || translate("时间未定")
                          : planSource(patient)}
                      </span>
                    </span>
                    <span className="min-w-0 space-y-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold">
                          {patient.maskedName}
                        </span>
                        <span className="font-mono text-muted-foreground">
                          {patient.patientCode}
                        </span>
                        {patient.pendingTickets > 0 && (
                          <Badge variant="warning" size="sm">
                            {translate("{{count}} 条待办", {
                              count: patient.pendingTickets,
                            })}
                          </Badge>
                        )}
                      </span>
                      <span className="block text-muted-foreground">
                        {translate(patient.diagnosis)}
                      </span>
                    </span>
                    <span className="col-start-2 flex flex-col gap-1 text-muted-foreground sm:col-start-auto">
                      {plan?.date && <span>{planSource(patient)}</span>}
                      {patient.latestWatermarkLabel && (
                        <span className="text-[11px]">
                          {translate(patient.latestWatermarkLabel)}
                        </span>
                      )}
                    </span>
                    <span className="col-start-3 row-start-1 flex items-center gap-1.5 font-medium text-primary sm:col-start-auto sm:row-start-auto">
                      <span className="sr-only lg:not-sr-only">
                        {translate("查看病历")}
                      </span>
                      <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {paged.totalPages > 1 && (
          <div className="flex items-center justify-end gap-3 border-t px-5 py-3">
            <Button
              aria-label={translate("上一页")}
              variant="outline"
              size="icon-sm"
              disabled={paged.page === 1}
              onClick={() => onChange({ ...view, page: paged.page - 1 })}
            >
              <ChevronLeft />
            </Button>
            <span className="text-xs tabular-nums">
              {paged.page} / {paged.totalPages}
            </span>
            <Button
              aria-label={translate("下一页")}
              variant="outline"
              size="icon-sm"
              disabled={paged.page === paged.totalPages}
              onClick={() => onChange({ ...view, page: paged.page + 1 })}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </section>
    </div>
  )
}
