import {
  Activity,
  ArrowLeft,
  CalendarDays,
  ClipboardCheck,
  FileText,
  FolderOpen,
  LayoutDashboard,
  Monitor,
  Pill,
  Stethoscope,
  Ticket,
  Users,
  type LucideIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip"
import { isClinicianRole } from "@/lib/clinical-data"
import type { DashboardData } from "@/lib/dashboard-data"
import { cn } from "@/lib/utils"
import { translate } from "@/i18n"

export type ViewId =
  | "triage"
  | "followups"
  | "tickets"
  | "overview"
  | "devices"
  | "reports"
  | "raw"
  | "members"

export type ChartSection = "summary" | "waveforms" | "scales" | "orders"

export const PATIENT_CHART_SECTIONS: Array<{
  id: ChartSection
  label: string
  icon: LucideIcon
}> = [
  { id: "summary", label: translate("临床摘要"), icon: FileText },
  { id: "waveforms", label: translate("四通道示波"), icon: Activity },
  { id: "scales", label: translate("量表与档案"), icon: ClipboardCheck },
  { id: "orders", label: translate("处方与工单"), icon: Pill },
]

type NavigationListProps = {
  activeView: ViewId
  collapsed?: boolean
  role: string | null
  data: DashboardData
  triageCount?: number
  followupCount?: number
  ticketPendingCount?: number
  showCounts: boolean
  onSelect: (view: ViewId) => void
}

type NavigationItem = {
  id: ViewId
  label: string
  icon: LucideIcon
  count?: number
}

export function NavigationList({
  activeView,
  collapsed = false,
  role,
  data,
  triageCount,
  followupCount,
  ticketPendingCount,
  showCounts,
  onSelect,
}: NavigationListProps) {
  const activeDevices = data.devices.filter(
    (device) => device.status === "active"
  ).length
  const clinicalItems: NavigationItem[] = [
    {
      id: "triage",
      label: translate("临床分诊"),
      icon: Stethoscope,
      count: triageCount,
    },
    {
      id: "tickets",
      label: translate("MDT 工单"),
      icon: Ticket,
      count: ticketPendingCount,
    },
  ]
  if (followupCount !== undefined) {
    clinicalItems.push({
      id: "followups",
      label: translate("复诊日程"),
      icon: CalendarDays,
      count: followupCount,
    })
  }
  const adminItems: NavigationItem[] = [
    { id: "overview", label: translate("数据总览"), icon: LayoutDashboard },
    {
      id: "devices",
      label: translate("设备管理"),
      icon: Monitor,
      count: data.isLive ? activeDevices : undefined,
    },
    {
      id: "reports",
      label: translate("评估报告"),
      icon: FileText,
      count: data.isLive ? data.reports.length : undefined,
    },
    {
      id: "raw",
      label: translate("原始文件"),
      icon: FolderOpen,
      count: data.isLive ? data.rawFiles.length : undefined,
    },
    {
      id: "members",
      label: translate("成员与记录"),
      icon: Users,
      count: data.isLive ? data.members.length : undefined,
    },
  ]

  const sections: Array<{ title: string; items: NavigationItem[] }> = []
  if (!role || isClinicianRole(role)) {
    sections.push({ title: translate("临床工作台"), items: clinicalItems })
  }
  if (!role || role === "admin") {
    sections.push({ title: translate("数据中心"), items: adminItems })
  }

  return (
    <nav aria-label={translate("平台工作台目录")} className="space-y-4">
      {sections.map((section) => (
        <div key={section.title} className="space-y-1">
          {!collapsed && (
            <p className="px-2.5 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground/80 uppercase">
              {section.title}
            </p>
          )}
          <ul className="flex flex-col gap-1">
            {section.items.map((item) => {
              const Icon = item.icon
              const active = item.id === activeView
              const button = (
                <Button
                  aria-current={active ? "page" : undefined}
                  aria-label={collapsed ? item.label : undefined}
                  className={cn(
                    "group relative h-10 w-full justify-start gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
                    active &&
                      "bg-sidebar-accent text-sidebar-accent-foreground hover:bg-sidebar-accent",
                    collapsed && "justify-center px-0"
                  )}
                  disabled={!showCounts}
                  onClick={() => onSelect(item.id)}
                  variant="ghost"
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-2 start-0 w-0.5 rounded-full bg-primary"
                    />
                  )}
                  <Icon
                    className={cn(
                      "size-4.5 shrink-0",
                      active ? "text-primary" : "text-muted-foreground"
                    )}
                  />
                  <span className={cn("truncate", collapsed && "sr-only")}>
                    {item.label}
                  </span>
                  {!collapsed &&
                    showCounts &&
                    typeof item.count === "number" && (
                      <Badge
                        className="ms-auto min-w-5 px-1.5 tabular-nums"
                        size="sm"
                        variant="secondary"
                      >
                        {item.count}
                      </Badge>
                    )}
                </Button>
              )

              return (
                <li key={item.id}>
                  {collapsed ? (
                    <Tooltip>
                      <TooltipTrigger render={button} />
                      <TooltipPopup side="right">{item.label}</TooltipPopup>
                    </Tooltip>
                  ) : (
                    button
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </nav>
  )
}

type PatientChartNavProps = {
  collapsed?: boolean
  patientLabel?: string
  activeSection: ChartSection
  waveformCount?: number | null
  openTicketCount?: number
  backLabel: string
  onBack: () => void
  onSelectSection: (section: ChartSection) => void
}

export function PatientChartNav({
  collapsed = false,
  patientLabel,
  activeSection,
  waveformCount,
  openTicketCount = 0,
  backLabel,
  onBack,
  onSelectSection,
}: PatientChartNavProps) {
  const backButton = (
    <Button
      aria-label={backLabel}
      className={cn(
        "h-10 w-full justify-start gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
        collapsed && "justify-center px-0"
      )}
      onClick={onBack}
      variant="ghost"
    >
      <ArrowLeft className="size-4.5 shrink-0" />
      <span className={cn("truncate", collapsed && "sr-only")}>
        {backLabel}
      </span>
    </Button>
  )

  return (
    <nav aria-label={translate("患者病历目录")} className="space-y-3">
      {collapsed ? (
        <Tooltip>
          <TooltipTrigger render={backButton} />
          <TooltipPopup side="right">{backLabel}</TooltipPopup>
        </Tooltip>
      ) : (
        backButton
      )}

      {!collapsed && (
        <p className="truncate px-2.5 text-[11px] font-medium text-muted-foreground">
          {patientLabel || translate("患者病历")}
        </p>
      )}

      <ul className="flex flex-col gap-1">
        {PATIENT_CHART_SECTIONS.map((item) => {
          const Icon = item.icon
          const active = item.id === activeSection
          const count =
            item.id === "waveforms"
              ? waveformCount
              : item.id === "orders"
                ? openTicketCount
                : null
          const button = (
            <Button
              aria-current={active ? "page" : undefined}
              aria-label={collapsed ? item.label : undefined}
              className={cn(
                "group relative h-10 w-full justify-start gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
                active &&
                  "bg-sidebar-accent text-sidebar-accent-foreground hover:bg-sidebar-accent",
                collapsed && "justify-center px-0"
              )}
              onClick={() => onSelectSection(item.id)}
              variant="ghost"
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-2 start-0 w-0.5 rounded-full bg-primary"
                />
              )}
              <Icon
                className={cn(
                  "size-4.5 shrink-0",
                  active ? "text-primary" : "text-muted-foreground"
                )}
              />
              <span className={cn("truncate", collapsed && "sr-only")}>
                {item.label}
              </span>
              {!collapsed && count != null && count > 0 && (
                <Badge
                  className="ms-auto min-w-5 px-1.5 tabular-nums"
                  size="sm"
                  variant={item.id === "orders" ? "error" : "secondary"}
                >
                  {count}
                </Badge>
              )}
            </Button>
          )

          return (
            <li key={item.id}>
              {collapsed ? (
                <Tooltip>
                  <TooltipTrigger render={button} />
                  <TooltipPopup side="right">{item.label}</TooltipPopup>
                </Tooltip>
              ) : (
                button
              )}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
