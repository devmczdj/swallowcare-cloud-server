import { lazy, Suspense, useCallback, useEffect, useState } from "react"

import { LoginPage } from "@/components/login-page"
import { Button } from "@/components/ui/button"
import { normalizeLocale, translate } from "@/i18n"
import { clearSessionClinicalState } from "@/lib/clinical-data"
import {
  clearStoredAuth,
  readStoredAuth,
  storeAuth,
  type AuthSession,
} from "@/lib/live-data"

type Notice = { message: string; tone: "default" | "error" }

// The clinical and reporting modules are first requested after sign-in.
const Workspace = lazy(() =>
  import("./App").catch(() => ({ default: UnavailableWorkspace }))
)

function UnavailableWorkspace({
  onExit,
}: {
  onExit: (notice: Notice) => void
}) {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 p-6 text-center">
      <p role="alert">
        {translate("工作台资源加载失败，请检查网络并刷新页面。")}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={() => window.location.reload()}>
          {translate("刷新页面")}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            onExit({
              message: translate("已退出工作台账号。"),
              tone: "default",
            })
          }
        >
          {translate("退出登录")}
        </Button>
      </div>
    </main>
  )
}

export function SessionEntry() {
  const [auth, setAuth] = useState<AuthSession | null>(() => readStoredAuth())
  const [freshLogin, setFreshLogin] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  useEffect(() => {
    if (!auth)
      document.title = translate("{{label}} · 咽安护", {
        label: translate("工作台登录"),
      })
  }, [auth])
  function signIn(session: AuthSession) {
    clearSessionClinicalState()
    storeAuth(session)
    setNotice(null)
    setFreshLogin(true)
    setAuth(session)
  }
  const exit = useCallback((next: Notice) => {
    // Unmount the entire previous workspace, including search history and drafts.
    clearSessionClinicalState()
    clearStoredAuth()
    setAuth(null)
    setNotice(next)
    const lang = normalizeLocale(
      new URLSearchParams(window.location.search).get("lang")
    )
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (lang ? "?lang=" + lang : "")
    )
    window.scrollTo({ top: 0 })
  }, [])

  if (!auth) return <LoginPage notice={notice} onSuccess={signIn} />
  return (
    <Suspense
      fallback={
        <p
          role="status"
          className="grid min-h-svh place-items-center text-sm text-muted-foreground"
        >
          {translate("正在打开工作台…")}
        </p>
      }
    >
      <Workspace auth={auth} freshLogin={freshLogin} onExit={exit} />
    </Suspense>
  )
}
