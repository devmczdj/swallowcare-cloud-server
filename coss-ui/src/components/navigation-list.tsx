import {
  FileText,
  FolderOpen,
  LayoutDashboard,
  Monitor,
  Users,
  type LucideIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { DashboardData } from "@/lib/dashboard-data"

export type ViewId = "overview" | "devices" | "reports" | "raw" | "members"

type NavigationListProps = {
  activeView: ViewId
  collapsed?: boolean
  data: DashboardData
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
  data,
  showCounts,
  onSelect,
}: NavigationListProps) {
  const activeDevices = data.departments.reduce(
    (total, department) => total + department.deviceActive,
    0
  )
  const reportCount = data.departments.reduce(
    (total, department) => total + department.reportCount,
    0
  )
  const memberCount = data.departments.reduce(
    (total, department) => total + department.memberCount,
    0
  )
  const items: NavigationItem[] = [
    { id: "overview", label: "数据总览", icon: LayoutDashboard },
    { id: "devices", label: "设备管理", icon: Monitor, count: activeDevices },
    { id: "reports", label: "评估报告", icon: FileText, count: reportCount },
    {
      id: "raw",
      label: "原始文件",
      icon: FolderOpen,
      count: data.rawFiles.length,
    },
    { id: "members", label: "成员与记录", icon: Users, count: memberCount },
  ]

  return (
    <nav aria-label="数据中心目录">
      <ul className="flex flex-col gap-1">
        {items.map((item) => {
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
              onClick={() => onSelect(item.id)}
              disabled={!showCounts}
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
    </nav>
  )
}
