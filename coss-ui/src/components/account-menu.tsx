import { useState } from "react"
import { ChevronDown, Languages, LogIn, LogOut } from "lucide-react"

import { LanguageDialog } from "@/components/language-switcher"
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
import { currentLocale, getLocaleDisplayName, translate } from "@/i18n"
import { formatClinicalRole } from "@/lib/clinical-data"
import type { AuthSession } from "@/lib/live-data"

type AccountMenuProps = {
  auth: AuthSession | null
  activeLocationLabel?: string
  onLogin: () => void
  onLogout: () => void
}

function initials(name: string): string {
  return name.trim().slice(0, 1) || "管"
}

export function AccountMenu({
  auth,
  activeLocationLabel,
  onLogin,
  onLogout,
}: AccountMenuProps) {
  const [languageOpen, setLanguageOpen] = useState(false)

  if (!auth) {
    return (
      <>
        <Button
          aria-label={translate("更改语言")}
          onClick={() => setLanguageOpen(true)}
          size="icon-sm"
          title={translate("更改语言")}
          variant="ghost"
        >
          <Languages />
        </Button>
        <Button
          className="shrink-0"
          onClick={onLogin}
          size="sm"
          variant="outline"
        >
          <LogIn />
          <span className="hidden sm:inline">{translate("登录工作台")}</span>
          <span className="sm:hidden">{translate("登录")}</span>
        </Button>
        {languageOpen && <LanguageDialog onOpenChange={setLanguageOpen} />}
      </>
    )
  }

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              className="h-10 max-w-56 gap-2 rounded-full ps-1.5 pe-2.5"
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
        <MenuPopup align="end" className="w-64">
          <MenuGroup>
            <MenuGroupLabel>{translate("当前账号")}</MenuGroupLabel>
            <div className="px-2 pb-2 text-xs text-muted-foreground">
              {auth.user.username}
              {auth.user.hospitalName
                ? ` · ${auth.user.hospitalName}`
                : ` · ${translate("只存不管算")}`}
              {activeLocationLabel && (
                <p className="mt-1 truncate text-[11px]">
                  {translate("执业诊区")}：{activeLocationLabel}
                </p>
              )}
            </div>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem onClick={() => setLanguageOpen(true)}>
            <Languages />
            <span>{getLocaleDisplayName(currentLocale())}</span>
            <span className="ms-auto text-xs text-muted-foreground">
              {translate("更改")}
            </span>
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={onLogout} variant="destructive">
            <LogOut />
            {translate("退出登录")}
          </MenuItem>
        </MenuPopup>
      </Menu>
      {languageOpen && <LanguageDialog onOpenChange={setLanguageOpen} />}
    </>
  )
}
