import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react"
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Filter,
  Search,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  CommandDialog,
  CommandDialogPopup,
  CommandDialogTrigger,
  CommandFooter,
  CommandPanel,
} from "@/components/ui/command"
import { Input } from "@/components/ui/input"
import { demoLabel, translate } from "@/i18n"
import {
  classifyTriageBucket,
  paginateItems,
  patientSearchResults,
  type TriagePatient,
} from "@/lib/clinical-data"
import { formatAge } from "@/lib/dashboard-data"
import { cn } from "@/lib/utils"

type GlobalPatientSearchDialogProps = {
  allPatients: TriagePatient[]
  locationPatients: TriagePatient[]
  activeLocationId: string
  activeLocationLabel: string
  activePatientId: number | null
  recentPatientIds: number[]
  onClearRecent: () => void
  onSelectPatient: (patientId: number) => void
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  )
}

function gradeBadgeVariant(
  grade: string
): "error" | "warning" | "info" | "success" | "outline" {
  if (grade === "IV") return "error"
  if (grade === "III") return "warning"
  if (grade === "II") return "info"
  if (grade === "I") return "success"
  return "outline"
}

export function GlobalPatientSearchDialog(
  props: GlobalPatientSearchDialogProps
) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    function handleShortcut(event: globalThis.KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.altKey
      )
        return
      const command = event.metaKey || event.ctrlKey
      const toggle = command && event.key.toLowerCase() === "k"
      const slash =
        !command && event.key === "/" && !isEditableTarget(event.target)
      if (!toggle && !slash) return
      if (open && !toggle) return
      if (
        !open &&
        Array.from(
          document.querySelectorAll('[role="dialog"],[role="alertdialog"]')
        ).some((dialog) => dialog.getClientRects().length > 0)
      )
        return
      event.preventDefault()
      setOpen(!open)
    }
    window.addEventListener("keydown", handleShortcut)
    return () => window.removeEventListener("keydown", handleShortcut)
  }, [open])

  return (
    <CommandDialog onOpenChange={setOpen} open={open}>
      <CommandDialogTrigger
        render={
          <Button
            aria-label={translate("全局患者速搜")}
            className="h-8 gap-1.5 px-2 text-xs text-muted-foreground sm:px-2.5"
            size="sm"
            title={translate("全局患者速搜 (/ 或 ⌘K)")}
            variant="outline"
          />
        }
      >
        <Search className="size-3.5 shrink-0" />
        <span className="hidden lg:inline">{translate("搜患者")}</span>
        <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] lg:inline">
          ⌘K
        </kbd>
      </CommandDialogTrigger>
      <CommandDialogPopup
        aria-label={translate("全局临床患者速搜")}
        className="max-h-[min(78dvh,44rem)] max-w-2xl"
      >
        <PatientSearchPanel {...props} onClose={() => setOpen(false)} />
      </CommandDialogPopup>
    </CommandDialog>
  )
}

function PatientSearchPanel({
  allPatients,
  locationPatients,
  activeLocationId,
  activeLocationLabel,
  activePatientId,
  recentPatientIds,
  onClearRecent,
  onSelectPatient,
  onClose,
}: GlobalPatientSearchDialogProps & { onClose: () => void }) {
  const [query, setQuery] = useState("")
  const [expanded, setExpanded] = useState(false)
  const [includeOtherLocations, setIncludeOtherLocations] = useState(false)
  const [grade, setGrade] = useState("")
  const [pendingOnly, setPendingOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  const scoped = activeLocationId !== "all" && !includeOtherLocations
  const pool = scoped ? locationPatients : allPatients
  const matches = useMemo(
    () =>
      patientSearchResults(pool, query, recentPatientIds, {
        grade,
        pendingOnly,
      }),
    [pool, query, recentPatientIds, grade, pendingOnly]
  )
  const result = paginateItems(matches, page, expanded ? 8 : 5)
  const index = Math.min(activeIndex, result.pageItems.length - 1)
  const active = result.pageItems[index]
  const selectedId = active ? listId + "-" + active.patientId : undefined
  const showHistory =
    !query.trim() && pool.some((p) => recentPatientIds.includes(p.patientId))

  useEffect(() => {
    if (selectedId)
      document.getElementById(selectedId)?.scrollIntoView({ block: "nearest" })
  }, [selectedId, expanded])

  function showPage(next = 1) {
    setPage(next)
    setActiveIndex(0)
    inputRef.current?.focus()
  }
  function resetFilters() {
    setGrade("")
    setPendingOnly(false)
    showPage()
  }
  function choose(patient: TriagePatient) {
    onClose()
    onSelectPatient(patient.patientId)
  }
  function handleKeys(event: KeyboardEvent<HTMLInputElement>) {
    // The first Enter often commits a candidate in a Chinese input method.
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !active)
      return
    const count = result.pageItems.length
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      setActiveIndex(
        (index + (event.key === "ArrowDown" ? 1 : -1) + count) % count
      )
    } else if (event.key === "Enter") {
      event.preventDefault()
      choose(active)
    } else if (
      expanded &&
      (event.key === "PageUp" || event.key === "PageDown")
    ) {
      event.preventDefault()
      const next = result.page + (event.key === "PageUp" ? -1 : 1)
      if (next >= 1 && next <= result.totalPages) showPage(next)
    }
  }

  return (
    <>
      <div className="relative shrink-0 px-3 pt-2 pb-2.5 sm:px-4">
        <div className="flex items-center gap-1">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            nativeInput
            unstyled
            autoFocus
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={selectedId}
            aria-label={translate("搜索患者编号、脱敏姓名、诊断或设备号")}
            className="min-w-0 flex-1 text-base"
            placeholder={translate("编号、脱敏姓名、诊断或设备号")}
            onChange={(e) => {
              setQuery(e.target.value)
              showPage()
            }}
            onKeyDown={handleKeys}
            ref={inputRef}
            value={query}
          />
          {query && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setQuery("")
                showPage()
              }}
            >
              {translate("清空搜索")}
            </Button>
          )}
          <Button
            aria-label={translate("关闭")}
            size="icon-sm"
            variant="ghost"
            onClick={onClose}
          >
            <X />
          </Button>
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span
            className="truncate"
            title={scoped ? activeLocationLabel : undefined}
          >
            {scoped
              ? translate("仅 {{activeLocationLabel}}", { activeLocationLabel })
              : translate("全部权限患者")}
          </span>
          {activeLocationId !== "all" && (
            <Button
              className="shrink-0"
              variant="outline"
              size="xs"
              onClick={() => {
                setIncludeOtherLocations(scoped)
                showPage()
              }}
            >
              {scoped ? translate("查看全部诊区") : translate("仅当前诊区")}
            </Button>
          )}
        </div>
        {expanded && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <select
              className="h-7 rounded-lg border bg-background px-2 text-xs"
              value={grade}
              aria-label={translate("按分级筛选")}
              onChange={(e) => {
                setGrade(e.target.value)
                showPage()
              }}
            >
              <option value="">{translate("全部分级")}</option>
              {["I", "II", "III", "IV"].map((currentGrade) => (
                <option key={currentGrade} value={currentGrade}>
                  {translate("{{currentGrade}}级", { currentGrade })}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              aria-pressed={pendingOnly}
              variant={pendingOnly ? "default" : "outline"}
              onClick={() => {
                setPendingOnly(!pendingOnly)
                showPage()
              }}
            >
              {translate("有待办工单")}
            </Button>
            {(grade || pendingOnly) && (
              <Button size="xs" variant="ghost" onClick={resetFilters}>
                {translate("重置筛选")}
              </Button>
            )}
          </div>
        )}
      </div>
      <CommandPanel className="overflow-y-auto overscroll-contain p-1.5">
        <div className="flex min-h-7 items-center justify-between gap-1 px-2 text-xs text-muted-foreground">
          <span role="status">
            {translate("匹配患者 {{length}}位", { length: result.total })}
          </span>
          {showHistory && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                onClearRecent()
                showPage()
              }}
            >
              {translate("清除最近查看")}
            </Button>
          )}
        </div>
        <div
          id={listId}
          className="space-y-1"
          role="listbox"
          aria-label={translate("搜患者")}
        >
          {result.pageItems.map((patient, i) => (
            <button
              key={patient.patientId}
              id={listId + "-" + patient.patientId}
              role="option"
              type="button"
              tabIndex={-1}
              aria-selected={i === index}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg border border-transparent px-2 py-2.5 text-left transition-colors sm:gap-3 sm:px-3",
                i === index
                  ? "border-primary/25 bg-accent"
                  : "hover:bg-accent/60"
              )}
              onClick={() => choose(patient)}
            >
              <span
                aria-hidden="true"
                className="hidden size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-sm font-semibold text-primary sm:grid"
              >
                {patient.surnameBadge}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-semibold">
                    {patient.maskedName}
                  </span>
                  <Badge size="sm" className="font-mono" variant="outline">
                    {patient.patientCode}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {translate(patient.gender)} · {formatAge(patient.age)}
                  </span>
                  <Badge
                    size="sm"
                    variant={gradeBadgeVariant(patient.currentGrade)}
                  >
                    {translate("{{currentGrade}}级", {
                      currentGrade: patient.currentGrade,
                    })}
                  </Badge>
                  {classifyTriageBucket(patient) === "high_risk" && (
                    <Badge size="sm" variant="error">
                      {translate("高危")}
                    </Badge>
                  )}
                  {patient.currentFois != null && (
                    <Badge size="sm" variant="secondary">
                      FOIS {patient.currentFois}
                    </Badge>
                  )}
                  {patient.pendingTickets > 0 && (
                    <Badge size="sm" variant="warning">
                      {translate("{{count}} 条待办", {
                        count: patient.pendingTickets,
                      })}
                    </Badge>
                  )}
                  {patient.patientId === activePatientId ? (
                    <Badge size="sm" variant="info">
                      {translate("当前查看")}
                    </Badge>
                  ) : (
                    showHistory &&
                    recentPatientIds.includes(patient.patientId) && (
                      <Badge size="sm" variant="outline">
                        {translate("最近查看")}
                      </Badge>
                    )
                  )}
                </span>
                <span
                  className={cn(
                    "mt-1 block text-xs text-muted-foreground",
                    expanded ? "wrap-anywhere" : "truncate"
                  )}
                >
                  {[
                    translate(patient.diagnosis),
                    patient.deviceSn || translate("未绑"),
                    demoLabel(patient.mdtGroup),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {expanded && (
                  <span className="mt-1 block text-xs wrap-anywhere text-muted-foreground">
                    {[demoLabel(patient.hospitalName), patient.workstationId]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </span>
              {i === index && (
                <ArrowRight className="hidden size-4 text-primary sm:block" />
              )}
            </button>
          ))}
        </div>
        {!result.total && (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            {scoped
              ? translate("当前诊区下无匹配患者。")
              : translate("没有匹配的患者，请调整关键词或筛选条件。")}
          </p>
        )}
      </CommandPanel>
      <CommandFooter className="relative shrink-0 flex-wrap px-3 py-2.5">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setExpanded(!expanded)
            resetFilters()
          }}
        >
          {expanded ? <ChevronLeft /> : <Filter />}
          {expanded ? translate("返回速搜") : translate("全部结果与筛选")}
        </Button>
        {expanded && result.totalPages > 1 ? (
          <div className="flex items-center gap-1.5">
            <Button
              size="icon-sm"
              variant="outline"
              disabled={result.page === 1}
              aria-label={translate("上一页")}
              onClick={() => showPage(result.page - 1)}
            >
              <ChevronLeft />
            </Button>
            <span className="tabular-nums">
              {result.page} / {result.totalPages}
            </span>
            <Button
              size="icon-sm"
              variant="outline"
              disabled={result.page === result.totalPages}
              aria-label={translate("下一页")}
              onClick={() => showPage(result.page + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        ) : (
          <span className="hidden text-[11px] sm:inline">
            {translate("↑ / ↓ 选择患者 · Enter 打开工作区 · Esc 关闭")}
          </span>
        )}
      </CommandFooter>
    </>
  )
}
