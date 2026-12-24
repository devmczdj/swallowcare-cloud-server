import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react"
import {
  Check,
  ChevronDown,
  CircleHelp,
  Download,
  ExternalLink,
  LayoutDashboard,
  LayoutGrid,
  MapPin,
  Search,
  ShieldCheck,
  Stethoscope,
  X,
} from "lucide-react"

import type { ViewId } from "@/components/navigation-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  CommandDialog,
  CommandDialogPopup,
  CommandFooter,
  CommandPanel,
} from "@/components/ui/command"
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip"
import {
  classifyTriageBucket,
  fetchResearchExport,
  filterLocationsByQuery,
  isProfessionalReviewer,
  searchClinicalPatients,
  type ClinicalLocationOption,
  type TriagePatient,
} from "@/lib/clinical-data"
import { formatAge, sanitizeDownloadFilename } from "@/lib/dashboard-data"
import { AuthExpiredError } from "@/lib/live-data"
import { cn } from "@/lib/utils"
import { translate } from "@/i18n"

type LocationTriggerButtonProps = {
  activeOption?: ClinicalLocationOption
  onClick: () => void
}

export function LocationTriggerButton({
  activeOption,
  onClick,
}: LocationTriggerButtonProps) {
  if (!activeOption) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={translate("切换当前执业诊区")}
            title={activeOption.label}
            className="h-8 max-w-44 gap-1.5 px-2.5 text-xs max-md:w-8 max-md:px-0 lg:max-w-52 xl:max-w-64"
            onClick={onClick}
            size="sm"
            variant="outline"
          />
        }
      >
        <MapPin className="size-3.5 shrink-0 text-primary" />
        <span className="hidden truncate font-medium md:inline">
          {activeOption.label}
        </span>
        <Badge
          className="hidden px-1.5 tabular-nums md:inline-flex"
          size="sm"
          variant="secondary"
        >
          {activeOption.count}
        </Badge>
        <ChevronDown className="hidden size-3.5 shrink-0 text-muted-foreground md:block" />
      </TooltipTrigger>
      <TooltipPopup>
        {translate("切换执业诊区")} · {activeOption.label}
      </TooltipPopup>
    </Tooltip>
  )
}

type LocationPickerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  options: ClinicalLocationOption[]
  activeId: string
  displayName: string
  initialRemember: boolean
  onConfirm: (locationId: string, remember: boolean) => void
}

function LocationDialogBody({
  options,
  activeId,
  displayName,
  initialRemember,
  onConfirm,
}: Omit<LocationPickerDialogProps, "open" | "onOpenChange">) {
  const [searchQuery, setSearchQuery] = useState("")
  const [draftId, setDraftId] = useState(activeId)
  const [draftRemember, setDraftRemember] = useState(initialRemember)
  const checkboxId = useId()
  const filtered = filterLocationsByQuery(options, searchQuery)

  return (
    <>
      <DialogHeader>
        <DialogTitle>{translate("选择执业诊区")}</DialogTitle>
        <DialogDescription>
          {translate(
            "当前账号：{{displayName}}· 切换后即时联动分诊队列、MDT 工单与患者速搜。",
            { displayName: displayName }
          )}
        </DialogDescription>
      </DialogHeader>

      <DialogPanel className="space-y-3" scrollFade={false}>
        <div className="relative">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={translate("搜索诊区、院区或工作站编号")}
            autoFocus
            className="ps-8 pe-8"
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={translate("搜索诊区、院区、MDT 分组或工位编号")}
            size="sm"
            value={searchQuery}
          />
          {searchQuery && (
            <Button
              aria-label={translate("清空诊区搜索")}
              className="absolute end-1 top-1/2 -translate-y-1/2"
              onClick={() => setSearchQuery("")}
              size="icon-xs"
              variant="ghost"
            >
              <X />
            </Button>
          )}
        </div>

        <div
          aria-label={translate("可选执业诊区列表")}
          className="max-h-64 space-y-1 overflow-y-auto rounded-lg border bg-muted/20 p-1.5"
          role="radiogroup"
        >
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              {translate("未找到匹配的诊区或评估工作站。")}
            </p>
          ) : (
            filtered.map((option) => {
              const checked = option.id === draftId
              const isCurrent = option.id === activeId
              return (
                <button
                  key={option.id}
                  aria-checked={checked}
                  className={cn(
                    "flex w-full items-start gap-2.5 rounded-md border border-transparent px-2.5 py-2 text-left transition-colors hover:bg-accent",
                    checked && "border-primary/25 bg-accent/85"
                  )}
                  onClick={() => setDraftId(option.id)}
                  role="radio"
                  type="button"
                >
                  <span
                    className={cn(
                      "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
                      checked
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-muted-foreground/45 bg-background"
                    )}
                  >
                    {checked && (
                      <span className="size-1.5 rounded-full bg-current" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {option.label}
                        </span>
                        {isCurrent && (
                          <Badge size="sm" variant="info">
                            {translate("当前")}
                          </Badge>
                        )}
                      </div>
                      <Badge
                        className="shrink-0 tabular-nums"
                        size="sm"
                        variant="secondary"
                      >
                        {translate("{{count}}人", { count: option.count })}
                      </Badge>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {option.subtitle}
                    </p>
                  </div>
                </button>
              )
            })
          )}
        </div>

        <label
          className="flex cursor-pointer items-center gap-2 rounded-lg border bg-muted/25 px-3 py-2 text-xs text-foreground"
          htmlFor={checkboxId}
        >
          <Checkbox
            checked={draftRemember}
            id={checkboxId}
            onCheckedChange={(nextChecked) =>
              setDraftRemember(Boolean(nextChecked))
            }
          />
          <span>{translate("记住我的执业诊区（下次登录默认沿用）")}</span>
        </label>
      </DialogPanel>

      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>
          {translate("取消")}
        </DialogClose>
        <Button onClick={() => onConfirm(draftId, draftRemember)}>
          {translate("确认切换")}
        </Button>
      </DialogFooter>
    </>
  )
}

export function LocationPickerDialog({
  open,
  onOpenChange,
  options,
  activeId,
  displayName,
  initialRemember,
  onConfirm,
}: LocationPickerDialogProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup className="max-w-md">
        {open && (
          <LocationDialogBody
            key={`${activeId}-${String(initialRemember)}`}
            activeId={activeId}
            displayName={displayName}
            initialRemember={initialRemember}
            onConfirm={(nextId, remember) => {
              onOpenChange(false)
              onConfirm(nextId, remember)
            }}
            options={options}
          />
        )}
      </DialogPopup>
    </Dialog>
  )
}

type AppSwitcherMenuProps = {
  activeView: ViewId
  isAdmin: boolean
  onSelectView: (view: ViewId) => void
  onOpenGuide: () => void
}

export function AppSwitcherMenu({
  activeView,
  isAdmin,
  onSelectView,
  onOpenGuide,
}: AppSwitcherMenuProps) {
  const [open, setOpen] = useState(false)

  const clinicalApps: Array<{
    id: ViewId
    label: string
    icon: typeof Stethoscope
  }> = [{ id: "triage", label: translate("临床工作台"), icon: Stethoscope }]
  const adminApps: Array<{
    id: ViewId
    label: string
    icon: typeof LayoutDashboard
  }> = [
    { id: "overview", label: translate("平台数据中心"), icon: LayoutDashboard },
  ]
  const clinicalActive =
    activeView === "triage" ||
    activeView === "tickets" ||
    activeView === "followups"
  const dataCenterActive = !clinicalActive

  function trigger(fn: () => void) {
    setOpen(false)
    fn()
  }

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        render={
          <Button
            aria-expanded={open}
            aria-label={translate("应用与工具切换")}
            size="icon-sm"
            title={translate("应用与工具切换")}
            variant={open ? "secondary" : "ghost"}
          />
        }
      >
        {open ? <X /> : <LayoutGrid />}
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-64 p-1.5">
        <div className="space-y-2">
          <div>
            <p className="px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              {translate("临床与科研工作台")}
            </p>
            <div className="space-y-0.5">
              {clinicalApps.map((item) => {
                const Icon = item.icon
                const active =
                  item.id === "triage" ? clinicalActive : dataCenterActive
                return (
                  <button
                    key={item.id}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent",
                      active && "bg-accent/85 font-semibold text-foreground"
                    )}
                    onClick={() => trigger(() => onSelectView(item.id))}
                    type="button"
                  >
                    <Icon
                      className={cn(
                        "size-3.5 shrink-0",
                        active ? "text-primary" : "text-muted-foreground"
                      )}
                    />
                    <span className="flex-1 truncate">{item.label}</span>
                    {active && <Check className="size-3.5 text-primary" />}
                  </button>
                )
              })}
            </div>
          </div>

          {isAdmin && (
            <div className="border-t pt-1.5">
              <p className="px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                {translate("平台数据中心")}
              </p>
              <div className="space-y-0.5">
                {adminApps.map((item) => {
                  const Icon = item.icon
                  const active =
                    item.id === "overview" ? dataCenterActive : clinicalActive
                  return (
                    <button
                      key={item.id}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent",
                        active && "bg-accent/85 font-semibold text-foreground"
                      )}
                      onClick={() => trigger(() => onSelectView(item.id))}
                      type="button"
                    >
                      <Icon
                        className={cn(
                          "size-3.5 shrink-0",
                          active ? "text-primary" : "text-muted-foreground"
                        )}
                      />
                      <span className="flex-1 truncate">{item.label}</span>
                      {active && <Check className="size-3.5 text-primary" />}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div className="border-t pt-1.5">
            <p className="px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              {translate("系统工具与帮助")}
            </p>
            <div className="space-y-0.5">
              <a
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent"
                href="/console/"
              >
                <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate">
                  {translate("旧版临床控制台 (/console/)")}
                </span>
              </a>
              <button
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                onClick={() => trigger(onOpenGuide)}
                type="button"
              >
                <CircleHelp className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate">
                  {translate("使用引导与权限边界")}
                </span>
              </button>
            </div>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  )
}

type ResearchExportDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  token: string
  role: string
  onAuthExpired: (message: string) => void
  onNotice: (message: string, tone?: "default" | "error") => void
}

function triggerFileDownload(
  content: string,
  contentType: string,
  filename: string
) {
  const blob = new Blob([content], { type: contentType })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = sanitizeDownloadFilename(filename)
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function ResearchExportBody({
  token,
  role,
  onAuthExpired,
  onNotice,
  onClose,
}: Omit<ResearchExportDialogProps, "open" | "onOpenChange"> & {
  onClose: () => void
}) {
  const [fmt, setFmt] = useState<"csv" | "json">("csv")
  const [excludeSimulated, setExcludeSimulated] = useState(true)
  const [loading, setLoading] = useState(false)
  const [emptyHint, setEmptyHint] = useState("")
  const [error, setError] = useState("")
  const checkboxId = useId()

  async function handleExport() {
    setLoading(true)
    setError("")
    setEmptyHint("")
    try {
      const result = await fetchResearchExport(token, {
        fmt,
        excludeSimulated,
        professional: isProfessionalReviewer(role),
      })
      if (result.recordCount === 0) {
        setEmptyHint(
          translate(
            "当前实测库暂无符合条件的可导出会话（演示种子会话已被排除）。如需验证导出格式，可取消勾选“排除模拟演示数据”后再导出。"
          )
        )
        return
      }
      const body =
        fmt === "csv" && !result.content.startsWith("\ufeff")
          ? `\ufeff${result.content}`
          : result.content
      triggerFileDownload(body, result.contentType, result.filename)
      onNotice(
        translate(
          "已导出 {{recordCount}} 条 0-PII 科研脱敏记录（{{filename}}）。",
          { recordCount: result.recordCount, filename: result.filename }
        )
      )
      onClose()
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : translate("科研脱敏导出失败。")
      if (reason instanceof AuthExpiredError) {
        onClose()
        onAuthExpired(message)
        return
      }
      setError(message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{translate("科研脱敏数据包导出（0-PII）")}</DialogTitle>
        <DialogDescription>
          {translate(
            "按课题研究规范剥离姓名、手机号、OpenID 与院内病历号，仅保留匿名的 UUID 与生理标志物指标。"
          )}
        </DialogDescription>
      </DialogHeader>

      <DialogPanel className="space-y-4" scrollFade={false}>
        <div className="space-y-1.5">
          <Label>{translate("导出文件格式")}</Label>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["csv", translate("CSV 表格（推荐 SPSS / Excel）")],
                ["json", translate("JSON 结构化数据")],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                className={cn(
                  "rounded-lg border px-3 py-2 text-left text-xs transition-colors hover:bg-accent",
                  fmt === value && "border-primary bg-primary/6 font-semibold"
                )}
                onClick={() => setFmt(value)}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <label
          className="flex cursor-pointer items-start gap-2.5 rounded-lg border bg-muted/25 p-3 text-xs leading-5"
          htmlFor={checkboxId}
        >
          <Checkbox
            checked={excludeSimulated}
            className="mt-0.5"
            id={checkboxId}
            onCheckedChange={(checked) => {
              setExcludeSimulated(Boolean(checked))
              setEmptyHint("")
            }}
          />
          <div>
            <p className="font-medium text-foreground">
              {translate("排除模拟演示数据（防污染科研数据集）")}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {translate(
                "开启后仅导出真实上位机或临床验证记录；联调演示库若全为模拟种子，将提示无实测记录。"
              )}
            </p>
          </div>
        </label>

        <div className="flex items-start gap-2 rounded-lg border border-primary/15 bg-primary/5 p-3 text-[11px] leading-5 text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <span>
            {translate(
              "隐私合规：导出结果包含来源水印（real_device / simulated / open_dataset）、离线与异常断电溯源列，不含任何明文 PII。"
            )}
          </span>
        </div>

        {emptyHint && (
          <p
            className="rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-xs leading-5 text-warning-foreground"
            role="status"
          >
            {emptyHint}
          </p>
        )}

        {error && (
          <p
            className="rounded-lg border border-destructive/25 bg-destructive/8 px-3 py-2 text-xs leading-5 text-destructive-foreground"
            role="alert"
          >
            {error}
          </p>
        )}
      </DialogPanel>

      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>
          {translate("关闭")}
        </DialogClose>
        <Button loading={loading} onClick={() => void handleExport()}>
          <Download />
          {translate("立即导出 ({{v}})", { v: fmt.toUpperCase() })}
        </Button>
      </DialogFooter>
    </>
  )
}

export function ResearchExportDialog({
  open,
  onOpenChange,
  token,
  role,
  onAuthExpired,
  onNotice,
}: ResearchExportDialogProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup className="max-w-md">
        {open && (
          <ResearchExportBody
            onAuthExpired={onAuthExpired}
            onClose={() => onOpenChange(false)}
            onNotice={onNotice}
            role={role}
            token={token}
          />
        )}
      </DialogPopup>
    </Dialog>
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

function gradeBadgeVariant(
  grade: string
): "error" | "warning" | "info" | "success" | "outline" {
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
          (patient) =>
            !recentPatients.some((r) => r.patientId === patient.patientId)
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
        aria-label={translate("全局患者速搜")}
        className="h-8 gap-1.5 px-2 text-xs text-muted-foreground sm:px-2.5"
        onClick={openSearch}
        size="sm"
        title={translate("全局患者速搜 (/ 或 ⌘K)")}
        variant="outline"
      >
        <Search className="size-3.5 shrink-0" />
        <span className="hidden lg:inline">{translate("搜患者")}</span>
        <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground lg:inline">
          ⌘K
        </kbd>
      </Button>

      <CommandDialog onOpenChange={handleDialogOpenChange} open={open}>
        <CommandDialogPopup
          aria-label={translate("全局临床患者速搜")}
          className="max-w-2xl"
        >
          <div className="flex items-center gap-2 px-3 py-2.5">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Input
              aria-label={translate("搜索患者编号、脱敏姓名、诊断或设备号")}
              autoFocus
              className="flex-1"
              onChange={(event) => {
                setQuery(event.target.value)
                setActiveIndex(0)
              }}
              onKeyDown={handleInputKeyDown}
              placeholder={translate(
                "输入编号 (#1003)、姓名、诊断、设备或分级（支持空格多词筛选）"
              )}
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
                {scopeToLocation
                  ? translate("仅 {{activeLocationLabel}}", {
                      activeLocationLabel: activeLocationLabel,
                    })
                  : translate("全部权限患者")}
              </Button>
            )}
            {query && (
              <Button
                aria-label={translate("清空搜索")}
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
                {translate("最近查看（{{length}}）与重点随访队列", {
                  length: recentPatients.length,
                })}
              </p>
            )}
            {trimmedQuery && (
              <p className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
                {translate("匹配患者 {{length}}位", {
                  length: searchResults.length,
                })}
              </p>
            )}
            {searchResults.length === 0 ? (
              <p className="py-10 text-center text-xs text-muted-foreground">
                {translate(
                  "未找到符合条件的患者，可切换“全部权限患者”或缩减关键词。"
                )}
              </p>
            ) : (
              <div className="space-y-1" role="listbox">
                {searchResults.map((patient, index) => {
                  const highlighted = index === clampedIndex
                  const isCurrent = patient.patientId === activePatientId
                  const isRecent =
                    !trimmedQuery && recentSet.has(patient.patientId)
                  const isHighRisk =
                    classifyTriageBucket(patient) === "high_risk"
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
                          <Badge
                            className="font-mono"
                            size="sm"
                            variant="outline"
                          >
                            {patient.patientCode}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {translate(patient.gender)} ·{" "}
                            {formatAge(patient.age)}
                          </span>
                          <Badge
                            size="sm"
                            variant={gradeBadgeVariant(patient.currentGrade)}
                          >
                            {translate("{{currentGrade}}级", {
                              currentGrade: patient.currentGrade,
                            })}
                          </Badge>
                          {patient.currentFois != null && (
                            <Badge size="sm" variant="secondary">
                              FOIS {patient.currentFois}
                            </Badge>
                          )}
                          {isHighRisk && (
                            <Badge size="sm" variant="error">
                              {translate("高危")}
                            </Badge>
                          )}
                          {isRecent && (
                            <Badge size="sm" variant="outline">
                              {translate("最近查看")}
                            </Badge>
                          )}
                          {isCurrent && (
                            <Badge size="sm" variant="info">
                              {translate("当前查看")}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 truncate text-xs text-muted-foreground">
                          {translate("{{diagnosis}}· 设备", {
                            diagnosis: translate(patient.diagnosis),
                          })}
                          {patient.deviceSn || translate("未绑")}
                          {patient.workstationId
                            ? translate(" · 诊位 {{workstationId}}", {
                                workstationId: patient.workstationId,
                              })
                            : ""}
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
            <span>
              {translate("↑ / ↓ 选择患者 · Enter 打开工作区 · Esc 关闭")}
            </span>
            <span className="font-mono">
              {translate("按 / 或 ⌘K 随时呼出")}
            </span>
          </CommandFooter>
        </CommandDialogPopup>
      </CommandDialog>
    </>
  )
}
