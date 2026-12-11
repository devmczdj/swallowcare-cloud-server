import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { Check, ChevronDown, MapPin, Search, X } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  CommandDialog,
  CommandDialogPopup,
  CommandFooter,
  CommandPanel,
} from "@/components/ui/command"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  classifyTriageBucket,
  searchClinicalPatients,
  type ClinicalLocationOption,
  type TriagePatient,
} from "@/lib/clinical-data"
import { formatAge } from "@/lib/dashboard-data"
import { cn } from "@/lib/utils"

type LocationPickerPopoverProps = {
  options: ClinicalLocationOption[]
  activeId: string
  onSelect: (locationId: string) => void
}

export function LocationPickerPopover({
  options,
  activeId,
  onSelect,
}: LocationPickerPopoverProps) {
  const [open, setOpen] = useState(false)
  const activeOption =
    options.find((option) => option.id === activeId) ?? options[0]

  if (!activeOption) return null

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        render={
          <Button
            aria-label="切换当前执业诊区"
            className="h-8 max-w-60 gap-1.5 px-2.5 text-xs"
            size="sm"
            variant="outline"
          />
        }
      >
        <MapPin className="size-3.5 shrink-0 text-primary" />
        <span className="truncate font-medium">{activeOption.label}</span>
        <Badge className="px-1.5 tabular-nums" size="sm" variant="secondary">
          {activeOption.count}
        </Badge>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverPopup align="start" className="w-80 p-1.5">
        <div className="px-2.5 py-1.5">
          <p className="text-xs font-semibold text-foreground">
            选择当前执业诊区 / 工作站上下文
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            切换后即时联动分诊队列、MDT 工单与患者速搜范围
          </p>
        </div>
        <div className="mt-1 space-y-0.5">
          {options.map((option) => {
            const selected = option.id === activeOption.id
            return (
              <button
                key={option.id}
                className={cn(
                  "flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent",
                  selected && "bg-accent/75"
                )}
                onClick={() => {
                  setOpen(false)
                  if (option.id !== activeOption.id) onSelect(option.id)
                }}
                type="button"
              >
                <span className="mt-0.5 grid size-4 shrink-0 place-items-center text-primary">
                  {selected && <Check className="size-3.5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">
                      {option.label}
                    </span>
                    <Badge className="tabular-nums" size="sm" variant="secondary">
                      {option.count}
                    </Badge>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {option.subtitle}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
      </PopoverPopup>
    </Popover>
  )
}

type GlobalPatientSearchDialogProps = {
  allPatients: TriagePatient[]
  locationPatients: TriagePatient[]
  activeLocationId: string
  activeLocationLabel: string
  activePatientId: number | null
  recentPatientIds: number[]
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

function gradeBadgeVariant(grade: string): "error" | "warning" | "info" | "success" | "outline" {
  if (grade === "IV") return "error"
  if (grade === "III") return "warning"
  if (grade === "II") return "info"
  if (grade === "I") return "success"
  return "outline"
}

export function GlobalPatientSearchDialog({
  allPatients,
  locationPatients,
  activeLocationId,
  activeLocationLabel,
  activePatientId,
  recentPatientIds,
  onSelectPatient,
}: GlobalPatientSearchDialogProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [scopeToLocation, setScopeToLocation] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const hasLocationFilter = activeLocationId !== "all"
  const pool =
    hasLocationFilter && scopeToLocation ? locationPatients : allPatients

  const trimmedQuery = query.trim()
  const recentPatients = recentPatientIds
    .map((id) => pool.find((patient) => patient.patientId === id))
    .filter((item): item is TriagePatient => Boolean(item))

  const searchResults = trimmedQuery
    ? searchClinicalPatients(pool, trimmedQuery)
    : [
        ...recentPatients,
        ...pool.filter(
          (patient) => !recentPatients.some((r) => r.patientId === patient.patientId)
        ),
      ].slice(0, 8)

  const clampedIndex =
    searchResults.length > 0
      ? Math.min(Math.max(activeIndex, 0), searchResults.length - 1)
      : -1

  function openSearch() {
    setQuery("")
    setActiveIndex(0)
    setOpen(true)
  }

  function handleDialogOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    if (!nextOpen) {
      setQuery("")
      setActiveIndex(0)
    }
  }

  function choosePatient(patient: TriagePatient) {
    setOpen(false)
    setQuery("")
    setActiveIndex(0)
    onSelectPatient(patient.patientId)
  }

  useEffect(() => {
    function handleGlobalKeyDown(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        if (open) {
          setOpen(false)
        } else {
          setQuery("")
          setActiveIndex(0)
          setOpen(true)
        }
        return
      }
      if (
        event.key === "/" &&
        !open &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault()
        setQuery("")
        setActiveIndex(0)
        setOpen(true)
      }
    }
    window.addEventListener("keydown", handleGlobalKeyDown)
    return () => window.removeEventListener("keydown", handleGlobalKeyDown)
  }, [open])

  useEffect(() => {
    if (!open || clampedIndex < 0) return
    itemRefs.current[clampedIndex]?.scrollIntoView({ block: "nearest" })
  }, [clampedIndex, open])

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!searchResults.length) {
      if (event.key === "Escape") {
        event.preventDefault()
        setOpen(false)
      }
      return
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActiveIndex((prev) => (prev + 1) % searchResults.length)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActiveIndex((prev) =>
        prev <= 0 ? searchResults.length - 1 : prev - 1
      )
    } else if (event.key === "Enter" && clampedIndex >= 0) {
      event.preventDefault()
      choosePatient(searchResults[clampedIndex])
    } else if (event.key === "Escape") {
      event.preventDefault()
      setOpen(false)
    }
  }

  const recentSet = new Set(recentPatients.map((item) => item.patientId))

  return (
    <>
      <Button
        aria-label="全局患者速搜"
        className="h-8 gap-2 px-2.5 text-xs text-muted-foreground"
        onClick={openSearch}
        size="sm"
        variant="outline"
      >
        <Search className="size-3.5 shrink-0" />
        <span className="hidden sm:inline">搜患者</span>
        <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground md:inline">
          ⌘K
        </kbd>
      </Button>

      <CommandDialog onOpenChange={handleDialogOpenChange} open={open}>
        <CommandDialogPopup aria-label="全局临床患者速搜" className="max-w-2xl">
          <div className="flex items-center gap-2 px-3 py-2.5">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Input
              aria-label="搜索患者编号、脱敏姓名、诊断或设备号"
              autoFocus
              className="flex-1"
              onChange={(event) => {
                setQuery(event.target.value)
                setActiveIndex(0)
              }}
              onKeyDown={handleInputKeyDown}
              placeholder="输入编号 (#1003)、姓名、诊断、设备或分级（支持空格多词筛选）"
              ref={inputRef}
              unstyled
              value={query}
            />
            {hasLocationFilter && (
              <Button
                className="shrink-0 text-[11px]"
                onClick={() => {
                  setScopeToLocation((prev) => !prev)
                  setActiveIndex(0)
                }}
                size="xs"
                variant={scopeToLocation ? "default" : "outline"}
              >
                {scopeToLocation ? `仅 ${activeLocationLabel}` : "全部权限患者"}
              </Button>
            )}
            {query && (
              <Button
                aria-label="清空搜索"
                onClick={() => {
                  setQuery("")
                  setActiveIndex(0)
                  inputRef.current?.focus()
                }}
                size="icon-xs"
                variant="ghost"
              >
                <X />
              </Button>
            )}
          </div>

          <CommandPanel className="max-h-96 overflow-y-auto p-2">
            {!trimmedQuery && recentPatients.length > 0 && (
              <p className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
                最近查看（{recentPatients.length}）与重点随访队列
              </p>
            )}
            {trimmedQuery && (
              <p className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
                匹配患者 {searchResults.length} 位
              </p>
            )}
            {searchResults.length === 0 ? (
              <p className="py-10 text-center text-xs text-muted-foreground">
                未找到符合条件的患者，可切换“全部权限患者”或缩减关键词。
              </p>
            ) : (
              <div className="space-y-1" role="listbox">
                {searchResults.map((patient, index) => {
                  const highlighted = index === clampedIndex
                  const isCurrent = patient.patientId === activePatientId
                  const isRecent = !trimmedQuery && recentSet.has(patient.patientId)
                  const isHighRisk = classifyTriageBucket(patient) === "high_risk"
                  return (
                    <button
                      key={patient.patientId}
                      aria-selected={highlighted}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-lg border border-transparent px-3 py-2 text-left transition-colors",
                        highlighted
                          ? "border-primary/25 bg-accent"
                          : "hover:bg-accent/60"
                      )}
                      onClick={() => choosePatient(patient)}
                      onMouseEnter={() => setActiveIndex(index)}
                      ref={(node) => {
                        itemRefs.current[index] = node
                      }}
                      role="option"
                      type="button"
                    >
                      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-xs font-semibold text-primary">
                        {patient.surnameBadge}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-foreground">
                            {patient.maskedName}
                          </span>
                          <Badge className="font-mono" size="sm" variant="outline">
                            {patient.patientCode}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {patient.gender} · {formatAge(patient.age)}
                          </span>
                          <Badge size="sm" variant={gradeBadgeVariant(patient.currentGrade)}>
                            {patient.currentGrade} 级
                          </Badge>
                          {patient.currentFois != null && (
                            <Badge size="sm" variant="secondary">
                              FOIS {patient.currentFois}
                            </Badge>
                          )}
                          {isHighRisk && (
                            <Badge size="sm" variant="error">
                              高危
                            </Badge>
                          )}
                          {isRecent && (
                            <Badge size="sm" variant="outline">
                              最近查看
                            </Badge>
                          )}
                          {isCurrent && (
                            <Badge size="sm" variant="info">
                              当前查看
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 truncate text-xs text-muted-foreground">
                          {patient.diagnosis} · 设备 {patient.deviceSn || "未绑"}
                          {patient.workstationId ? ` · 诊位 ${patient.workstationId}` : ""}
                          {patient.mdtGroup ? ` · ${patient.mdtGroup}` : ""}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </CommandPanel>

          <CommandFooter>
            <span>↑ / ↓ 选择患者 · Enter 打开工作区 · Esc 关闭</span>
            <span className="font-mono">按 / 或 ⌘K 随时呼出</span>
          </CommandFooter>
        </CommandDialogPopup>
      </CommandDialog>
    </>
  )
}
