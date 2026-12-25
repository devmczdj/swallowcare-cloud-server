import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react"
import { ChevronLeft, ChevronRight, Crosshair } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { translate as t } from "@/i18n"
import type { WaveformClipItem } from "@/lib/clinical-data"
import { clipReadout, nearestSample } from "@/lib/clip-readout"
import { duration } from "@/lib/measurement-text"

type Props = {
  clip: WaveformClipItem
  patientCode: string
  sessionCode: string
  source: string
}

export function ClipReadout({ clip, patientCode, sessionCode, source }: Props) {
  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button variant="outline" size="sm" className="ms-auto max-sm:h-9" />
        }
        aria-label={t("逐行读数 · 切片 {{code}}", { code: clip.clipCode })}
      >
        <Crosshair />
        {t("逐行读数")}
      </DialogTrigger>
      <DialogPopup
        className="max-w-5xl"
        closeProps={{ "aria-label": t("关闭") }}
      >
        <DialogHeader className="pe-12">
          <DialogTitle className="flex items-center gap-2 text-lg">
            {t("逐行读数")}
            <span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
              {t("只读")}
            </span>
          </DialogTitle>
          <DialogDescription className="flex flex-wrap gap-x-3 gap-y-1 [overflow-wrap:anywhere] tabular-nums">
            <span>{patientCode}</span>
            <span>
              {t("记录编号")} {sessionCode}
            </span>
            <span>
              #{clip.clipIndex} · {clip.clipCode}
            </span>
            <span>{clip.triggerTimeLabel}</span>
            <span>{source}</span>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel scrollFade={false} className="max-sm:px-4">
          <ChannelRows key={clip.clipId} clip={clip} />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  )
}

function ChannelRows({ clip }: { clip: WaveformClipItem }) {
  const data = useMemo(() => clipReadout(clip), [clip])
  const plot = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(() =>
    data ? nearestSample(data.times, clip.windowSec / 2) : 0
  )
  if (!data)
    return <p role="status">{t("四通道采样时间不一致，无法同步读数。")}</p>
  const { times, position, lanes } = data
  const last = times.length - 1
  const current = Math.min(index, last)
  const left = position[current] * 100 + "%"
  const time = duration(times[current]) + " s"
  const values = lanes.map((l) =>
    l.values[current].toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 9,
      useGrouping: false,
    })
  )

  function step(next: number) {
    setIndex(Math.max(0, Math.min(next, last)))
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const bounds = plot.current?.getBoundingClientRect()
    if (!bounds?.width) return
    const x = (event.clientX - bounds.left) / bounds.width
    step(nearestSample(times, x * clip.windowSec))
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const target: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      ArrowDown: current - 1,
      ArrowUp: current + 1,
      Home: 0,
      End: last,
      PageDown: current - 10,
      PageUp: current + 10,
    }
    if (!Object.hasOwn(target, event.key)) return
    event.preventDefault()
    step(target[event.key])
  }
  return (
    <div data-clip-readout="" className="@container space-y-3 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-sm">{t("切片内时间")}</span>
          <strong className="font-mono text-lg text-primary">{time}</strong>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={t("上一个采样点")}
            disabled={current === 0}
            onClick={() => step(current - 1)}
          >
            <ChevronLeft />
          </Button>
          <span className="min-w-20 text-center font-mono text-xs">
            {current + 1} / {times.length}
          </span>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={t("下一个采样点")}
            disabled={current === last}
            onClick={() => step(current + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={t("只读游标")}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={current}
        aria-valuetext={[
          time,
          ...lanes.map(
            (lane, i) => t(lane.label) + " " + values[i] + " " + lane.unit
          ),
        ].join(", ")}
        onKeyDown={navigate}
        onPointerDown={(event) => {
          if (
            event.button !== 0 ||
            !event.isPrimary ||
            !(
              event.target instanceof Element &&
              event.target.closest("[data-readout-plot]")
            )
          )
            return
          const bounds = plot.current?.getBoundingClientRect()
          if (
            !bounds ||
            event.clientX < bounds.left ||
            event.clientX > bounds.right
          )
            return
          event.currentTarget.focus({ preventScroll: true })
          event.currentTarget.setPointerCapture(event.pointerId)
          move(event)
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            move(event)
        }}
        className="touch-pan-y divide-y overflow-hidden rounded-lg border outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {lanes.map((lane, i) => {
          const color = `var(--waveform-lane-${i + 1})`
          return (
            <div
              key={lane.key}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center @2xl:grid-cols-[minmax(145px,22%)_1fr_minmax(135px,18%)]"
            >
              <div className="flex items-center gap-2 p-2.5 text-xs font-medium [overflow-wrap:anywhere] @2xl:px-4">
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: color }}
                />
                {t(lane.label)}
              </div>
              <div
                ref={i === 0 ? plot : undefined}
                data-readout-plot=""
                className="relative col-span-2 row-start-2 mx-2 h-14 cursor-crosshair @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1 @2xl:h-[88px]"
                style={{
                  backgroundColor: "var(--waveform-bg)",
                  backgroundImage:
                    "linear-gradient(to right, var(--waveform-grid-major) 1px, transparent 1px),linear-gradient(var(--waveform-grid-minor) 1px, transparent 1px)",
                  backgroundSize: "12.5% 100%,100% 25%",
                }}
              >
                <svg
                  viewBox="0 0 1000 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 size-full"
                  aria-hidden="true"
                >
                  <path
                    fill="none"
                    stroke={color}
                    vectorEffect="non-scaling-stroke"
                    strokeWidth="1.5"
                    d={lane.path}
                  />
                </svg>
                <div
                  className="pointer-events-none absolute inset-y-0 w-px bg-foreground"
                  style={{ left }}
                />
                <div
                  className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card ring-1"
                  style={{
                    left,
                    top: lane.y[current] + "%",
                    color,
                    background: color,
                  }}
                />
              </div>
              <div className="flex flex-wrap items-baseline justify-end gap-x-1.5 px-3 py-1.5 text-end">
                <span
                  className="font-mono text-base font-semibold [overflow-wrap:anywhere]"
                  data-reading={lane.key}
                  title={String(lane.values[current])}
                >
                  {values[i]}
                </span>
                <span className="text-xs text-muted-foreground">
                  {lane.unit}
                </span>
              </div>
            </div>
          )
        })}
      </div>
      <div className="px-2 font-mono text-[11px] text-muted-foreground @2xl:ms-[22%] @2xl:me-[18%]">
        <div className="relative h-4">
          {[0, 0.25, 0.5, 0.75, 1].map((x) => (
            <span
              key={x}
              className="absolute whitespace-nowrap"
              style={{
                left: x * 100 + "%",
                transform: `translateX(${x === 0 ? 0 : x === 1 ? -100 : -50}%)`,
              }}
            >
              {duration(x * clip.windowSec)} s
            </span>
          ))}
        </div>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(
          "点击或拖动游标，或用左右键逐点查看。各通道独立缩放，读数取自同一采样时刻。游标不会修改事件边界。"
        )}
      </p>
    </div>
  )
}
