import { useState } from "react"
import {
  ChevronRight,
  Languages,
  LogOut,
  MapPin,
  RefreshCw,
} from "lucide-react"
import { LanguageDialog } from "@/components/language-switcher"
import { ThemeSelector } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetTrigger,
  SheetPopup,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetPanel,
  SheetFooter,
} from "@/components/ui/sheet"
import {
  currentLocale,
  getLocaleDisplayName,
  demoLabel,
  translate,
} from "@/i18n"
import { formatClinicalRole } from "@/lib/clinical-data"
import type { AuthSession } from "@/lib/live-data"
import { cn } from "@/lib/utils"

type AccountMenuProps = {
  auth: AuthSession
  activeLocationLabel?: string
  syncState: "syncing" | "live" | "error"
  syncCopy: string
  onRefresh: () => void
  onLocation: () => void
  requestSafeAction: (action: () => void) => void
  onLogout: () => void
}

const row =
  "h-auto min-h-10 w-full justify-start gap-3 rounded-lg px-2 py-2 text-sm font-medium whitespace-normal text-start [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
const heading = "mb-1 px-2 text-xs font-medium text-muted-foreground"

export function AccountMenu({
  auth,
  activeLocationLabel,
  syncCopy,
  syncState,
  onRefresh,
  onLocation,
  requestSafeAction,
  onLogout,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false)
  const [languageOpen, setLanguageOpen] = useState(false)
  const languageDialog = languageOpen && (
    <LanguageDialog
      requestSafeAction={requestSafeAction}
      onOpenChange={setLanguageOpen}
    />
  )
  const { user } = auth
  const displayName = demoLabel(user.displayName)
  const initial =
    displayName
      .replace(/^Dr\. /, "")
      .trim()
      .slice(0, 1) || user.username.slice(0, 1)
  function run(action: () => void) {
    setOpen(false)
    action()
  }
  return (
    <>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger
          aria-label={translate("个人工作台") + " · " + displayName}
          title={syncCopy}
          render={
            <Button
              variant="ghost"
              size="icon"
              className="relative rounded-full"
            />
          }
        >
          <span className="grid size-8 place-items-center rounded-full bg-primary/10 font-semibold text-primary">
            {initial}
          </span>
          <span
            className={cn(
              "absolute end-0.5 bottom-0.5 size-2.5 rounded-full ring-2 ring-background",
              syncState === "error"
                ? "bg-destructive"
                : syncState === "live"
                  ? "bg-success"
                  : "animate-pulse bg-primary"
            )}
          />
          <span className="sr-only" role="status">
            {syncCopy}
          </span>
        </SheetTrigger>
        <SheetPopup
          className="w-full max-w-[22rem]"
          closeProps={{ "aria-label": translate("关闭") }}
        >
          <SheetHeader>
            <SheetTitle>{translate("个人工作台")}</SheetTitle>
            <div className="mt-2 flex items-center gap-3 rounded-xl bg-muted/60 p-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 font-semibold text-primary">
                {initial}
              </span>
              <div className="min-w-0 break-words">
                <p className="text-sm font-semibold">{displayName}</p>
                <SheetDescription className="text-xs leading-5">
                  {formatClinicalRole(user.role)} · {user.username}
                  <br />
                  {demoLabel(user.hospitalName || "") ||
                    translate("只存不管算")}
                </SheetDescription>
              </div>
            </div>
          </SheetHeader>
          <SheetPanel className="divide-y px-4">
            <section className="space-y-2 pb-3">
              <h3 className={heading}>{translate("工作环境")}</h3>
              {activeLocationLabel && (
                <Button
                  className={row}
                  variant="ghost"
                  onClick={() => run(onLocation)}
                >
                  <MapPin />
                  <span className="min-w-0 flex-1 leading-5">
                    {translate("执业诊区")}
                    <span
                      className="block truncate text-xs font-normal text-muted-foreground"
                      title={activeLocationLabel}
                    >
                      {activeLocationLabel}
                    </span>
                  </span>
                  <ChevronRight />
                </Button>
              )}
              <Button
                className={row}
                variant="ghost"
                onClick={() => run(onRefresh)}
                disabled={syncState === "syncing"}
              >
                <RefreshCw
                  className={cn(syncState === "syncing" && "animate-spin")}
                />
                <span className="leading-5">
                  {translate("立即刷新")}
                  <span
                    className={cn(
                      "block text-xs font-normal text-muted-foreground",
                      syncState === "error" && "text-destructive"
                    )}
                  >
                    {syncCopy}
                  </span>
                </span>
              </Button>
            </section>
            <section className="py-3">
              <h3 className={heading}>{translate("偏好设置")}</h3>
              <Button
                className={row}
                variant="ghost"
                onClick={() => run(() => setLanguageOpen(true))}
              >
                <Languages />
                {translate("更改语言")}
                <span className="ms-auto text-xs text-muted-foreground">
                  {getLocaleDisplayName(currentLocale())}
                </span>
                <ChevronRight />
              </Button>
              <div className="px-2 pt-2">
                <p className="mb-2 text-sm font-medium">{translate("外观")}</p>
                <ThemeSelector />
              </div>
            </section>
          </SheetPanel>
          <SheetFooter className="mt-auto bg-transparent">
            <Button
              className="w-full text-destructive"
              variant="ghost"
              onClick={() => run(onLogout)}
            >
              <LogOut />
              {translate("退出登录")}
            </Button>
          </SheetFooter>
        </SheetPopup>
      </Sheet>
      {languageDialog}
    </>
  )
}
