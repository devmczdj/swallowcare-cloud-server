import {
  ChevronDown,
  LogIn,
  LogOut,
  MapPin,
  RefreshCw,
  ShieldCheck,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu"
import { formatClinicalRole } from "@/lib/clinical-data"
import type { AuthSession } from "@/lib/live-data"

type AccountMenuProps = {
  auth: AuthSession | null
  syncing: boolean
  activeLocationLabel?: string
  onOpenLocationPicker?: () => void
  onGuide: () => void
  onLogin: () => void
  onLogout: () => void
  onRefresh: () => void
}

function initials(name: string): string {
  return name.trim().slice(0, 1) || "管"
}

export function AccountMenu({
  auth,
  syncing,
  activeLocationLabel,
  onOpenLocationPicker,
  onGuide,
  onLogin,
  onLogout,
  onRefresh,
}: AccountMenuProps) {
  if (!auth) {
    return (
      <Button
        className="shrink-0"
        onClick={onLogin}
        size="sm"
        variant="outline"
      >
        <LogIn />
        <span className="hidden sm:inline">登录工作台</span>
        <span className="sm:hidden">登录</span>
      </Button>
    )
  }

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            className="h-10 max-w-56 gap-2 rounded-full pe-2.5 ps-1.5"
            variant="ghost"
          />
        }
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
          {initials(auth.user.displayName)}
        </span>
        <span className="hidden min-w-0 flex-col items-start leading-tight sm:flex">
          <span className="max-w-32 truncate text-[13px] font-medium">
            {auth.user.displayName}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {formatClinicalRole(auth.user.role)}
          </span>
        </span>
        <ChevronDown className="hidden text-muted-foreground sm:block" />
      </MenuTrigger>
      <MenuPopup align="end" className="w-60">
        <MenuGroup>
          <MenuGroupLabel>当前账号</MenuGroupLabel>
          <div className="px-2 pb-2 text-xs text-muted-foreground">
            {auth.user.username}
            {auth.user.hospitalName ? ` · ${auth.user.hospitalName}` : " · 仅存不管算"}
            {activeLocationLabel && (
              <p className="mt-1 truncate text-[11px]">
                执业诊区：{activeLocationLabel}
              </p>
            )}
          </div>
        </MenuGroup>
        <MenuSeparator />
        {onOpenLocationPicker && (
          <MenuItem onClick={onOpenLocationPicker}>
            <MapPin />
            切换执业诊区
          </MenuItem>
        )}
        <MenuItem onClick={onRefresh}>
          <RefreshCw className={syncing ? "animate-spin" : undefined} />
          同步实时数据
        </MenuItem>
        <MenuItem onClick={onGuide}>
          <ShieldCheck />
          权限与职责
        </MenuItem>
        <MenuSeparator />
        <MenuItem onClick={onLogout} variant="destructive">
          <LogOut />
          退出登录
        </MenuItem>
      </MenuPopup>
    </Menu>
  )
}
