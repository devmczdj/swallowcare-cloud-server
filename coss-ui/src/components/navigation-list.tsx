import {
  FileText,
  FolderOpen,
  LayoutDashboard,
  Monitor,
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

export type ViewId =
  | "triage"
  | "tickets"
  | "overview"
  | "devices"
  | "reports"
  | "raw"
  | "members"

type NavigationListProps = {
  activeView: ViewId
  collapsed?: boolean
  role: string | null
  data: DashboardData
  triageCount?: number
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
  ticketPendingCount,
  showCounts,
  onSelect,
}: NavigationListProps) {
  const activeDevices = data.devices.filter(
    (device) => device.status === "active"
  ).length
  const clinicalItems: NavigationItem[] = [
    { id: "triage", label: "临床分诊", icon: Stethoscope, count: triageCount },
    { id: "tickets", label: "MDT 工单", icon: Ticket, count: ticketPendingCount },
  ]
  const adminItems: NavigationItem[] = [
    { id: "overview", label: "数据总览", icon: LayoutDashboard },
    { id: "devices", label: "设备管理", icon: Monitor, count: activeDevices },
    {
      id: "reports",
      label: "评估报告",
      icon: FileText,
      count: data.reports.length,
    },
    {
      id: "raw",
      label: "原始文件",
      icon: FolderOpen,
      count: data.rawFiles.length,
    },
    {
      id: "members",
      label: "成员与记录",
      icon: Users,
      count: data.members.length,
    },
  ]

  const sections: Array<{ title: string; items: NavigationItem[] }> = []
  if (!role || isClinicianRole(role)) {
    sections.push({ title: "临床工作台", items: clinicalItems })
  }
  if (!role || role === "admin") {
    sections.push({ title: "数据中心", items: adminItems })
  }

  return (
    <nav aria-label="平台工作台目录" className="space-y-4">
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
                  {!collapsed && showCounts && typeof item.count === "number" && (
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
