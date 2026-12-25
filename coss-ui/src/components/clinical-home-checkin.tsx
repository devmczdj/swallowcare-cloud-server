import { useEffect, useState } from "react"
import {
  CalendarDays,
  Check,
  Circle,
  Clock3,
  House,
  RefreshCw,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardPanel } from "@/components/ui/card"
import { translate } from "@/i18n"
import {
  readHomeWeek,
  type CheckinDay,
  type HomeCheckin,
  type HomeMeal,
} from "@/lib/home-checkin"
import { AuthExpiredError, requestJson } from "@/lib/live-data"
import { cn } from "@/lib/utils"

const meals = {
  breakfast: "早餐",
  lunch: "午餐",
  dinner: "晚餐",
  snack: "加餐",
}
const effort = ["不费劲", "有点费劲", "很费劲"]
const signs = ["清嗓", "呛到", "清嗓和呛到都没有"]
const followup = {
  PENDING: "待家属跟进",
  CLAIMED: "家属跟进中",
  RESOLVED: "家属已处理",
}

function Meal({ meal }: { meal: HomeMeal }) {
  const { slot, done, entry } = meal
  const label = translate(meals[slot])
  return (
    <li
      data-meal={slot}
      className={cn(
        "min-w-0 rounded-lg border px-3 py-2.5 text-xs",
        done ? "border-primary/20 bg-primary/4" : "border-dashed bg-muted/20"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          {done ? (
            <Check aria-hidden className="size-3.5 text-primary" />
          ) : (
            <Circle aria-hidden className="size-3 text-muted-foreground/70" />
          )}
          {label}
        </span>
        {entry?.time && (
          <span className="font-mono text-[11px] text-muted-foreground">
            {entry.time}
          </span>
        )}
      </div>
      {entry ? (
        <>
          <p className="mt-2 leading-5 font-medium">
            {translate(
              entry.effort === null ? "费力程度未自述" : effort[entry.effort]
            )}
          </p>
          <p className="leading-5">
            {entry.signs.map((code) => translate(signs[code])).join(" · ")}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {translate(
              entry.observed
                ? "家属观察"
                : entry.assisted
                  ? "家人协助"
                  : "本人填写"
            )}
          </p>
          {entry.followup && (
            <p className="mt-1 text-[11px] font-medium text-primary">
              {translate(followup[entry.followup])}
            </p>
          )}
        </>
      ) : (
        <p className="mt-2 text-muted-foreground">
          {translate(
            done == null
              ? "状态未知"
              : !done
                ? "未打卡"
                : meal.invalid
                  ? "已打卡，详情待核对"
                  : "已打卡，未填详情"
          )}
        </p>
      )}
    </li>
  )
}

function Day({ day, checkin }: CheckinDay) {
  const state = (flag: boolean | null) =>
    flag == null ? "—" : translate(flag ? "已勾选" : "未勾选")
  return (
    <div className="space-y-3" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <time className="font-mono text-foreground" dateTime={day}>
          {day}
        </time>
        <span className="inline-flex items-center gap-1">
          <Clock3 className="size-3.5" aria-hidden />
          {translate("北京时间")}
          {checkin?.updated &&
            " · " + translate("{{time}} 更新", { time: checkin.updated })}
        </span>
        {checkin?.recorded && (
          <span>
            {translate("已打卡 {{count}} / 4 餐", {
              count: checkin.meals.filter((meal) => meal.done).length,
            })}
          </span>
        )}
      </div>
      {!checkin?.recorded ? (
        <p className="text-xs text-muted-foreground">
          {translate("当天暂无居家打卡记录。")}
        </p>
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
            {checkin.meals.map((meal) => (
              <Meal key={meal.slot} meal={meal} />
            ))}
          </ul>
          <dl className="grid grid-cols-2 gap-3 text-xs @2xl:grid-cols-4">
            {[
              [
                translate("增稠饮水"),
                checkin.cups == null
                  ? "—"
                  : checkin.cupGoal == null
                    ? translate("{{count}} 杯", { count: checkin.cups })
                    : translate("{{count}} / {{goal}} 杯", {
                        count: checkin.cups,
                        goal: checkin.cupGoal,
                      }),
              ],
              [translate("餐后坐直 30 分钟"), state(checkin.upright)],
              [translate("口腔清洁"), state(checkin.oralCare)],
              [
                translate("CTAR 训练"),
                checkin.sets == null
                  ? "—"
                  : translate("{{count}} 组", { count: checkin.sets }),
              ],
            ].map(([name, value]) => (
              <div key={name} className="min-w-0">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="mt-1 font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  )
}

type Props = {
  today: HomeCheckin
  token: string
  patientId: number
  onAuthExpired: (message: string) => void
}

function Week({ today, token, patientId, onAuthExpired }: Props) {
  const [day, setDay] = useState(today.day)
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{
    source: HomeCheckin
    attempt: number
    days: CheckinDay[] | null
  } | null>(null)
  useEffect(() => {
    let cancelled = false
    void requestJson(`/api/v1/patient/${patientId}/checkin/history?days=7`, {
      token,
      cache: "no-store",
    })
      .then((raw) => {
        if (!cancelled)
          setResult({
            source: today,
            attempt,
            days: readHomeWeek(raw, patientId, today.day),
          })
      })
      .catch((reason) => {
        if (cancelled) return
        if (reason instanceof AuthExpiredError) {
          onAuthExpired(reason.message)
          return
        }
        setResult({ source: today, attempt, days: null })
      })
    return () => {
      cancelled = true
    }
  }, [token, patientId, onAuthExpired, today, attempt])
  if (result?.source !== today || result.attempt !== attempt)
    return (
      <p className="text-xs text-muted-foreground" role="status">
        {translate("正在读取近 7 天记录…")}
      </p>
    )
  const selected = result.days?.find((item) => item.day === day)
  if (!result.days || !selected)
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 text-xs">
        {translate("记录暂不可用，请重新同步后再试。")}
        <Button size="xs" variant="outline" onClick={() => retry((x) => x + 1)}>
          <RefreshCw />
          {translate("重试")}
        </Button>
      </div>
    )
  return (
    <>
      <div
        className="grid grid-cols-7 gap-1"
        role="group"
        aria-label={translate("选择打卡日期")}
      >
        {result.days.map((item) => (
          <button
            key={item.day}
            aria-pressed={day === item.day}
            aria-label={
              item.day + " · " + translate(item.checkin ? "有记录" : "暂无记录")
            }
            type="button"
            className="flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-transparent bg-muted/35 text-[11px] tabular-nums hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:font-semibold aria-pressed:text-primary"
            onClick={() => setDay(item.day)}
          >
            <span className="hidden @md:inline">
              {item.day.slice(5).replace("-", "/")}
            </span>
            <span className="@md:hidden">{item.day.slice(-2)}</span>
            <span
              aria-hidden
              className={cn(
                "size-1.5 rounded-full border border-muted-foreground/40",
                item.checkin && "border-primary bg-primary"
              )}
            />
          </button>
        ))}
      </div>
      <Day {...selected} />
    </>
  )
}

export function ClinicalHomeCheckin(props: Props) {
  const [history, toggle] = useState(false)
  return (
    <Card data-home-checkin="" role="region" aria-label={translate("居家打卡")}>
      <CardPanel className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <House className="size-4 text-primary" aria-hidden />
            {translate("居家打卡")}
          </h3>
          <Button
            size="xs"
            variant="outline"
            aria-expanded={history}
            onClick={() => toggle(!history)}
          >
            <CalendarDays />
            {translate(history ? "返回今天" : "近 7 天")}
          </Button>
        </div>
        {history ? (
          <Week {...props} />
        ) : (
          <Day day={props.today.day} checkin={props.today} />
        )}
      </CardPanel>
    </Card>
  )
}
