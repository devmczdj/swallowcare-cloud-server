import { useRef, useState, type FormEvent } from "react"
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Languages,
  ShieldCheck,
} from "lucide-react"

import { SiteRegistration } from "@/components/site-registration"
import { SwallowLabLogo } from "@/components/swallowlab-logo"
import { ThemeToggleButton } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { currentLocale, getLocaleDisplayName, translate } from "@/i18n"
import { loginWebUser, type AuthSession } from "@/lib/live-data"

type Props = {
  notice: { message: string; tone: "default" | "error" } | null
  onSuccess: (session: AuthSession) => void
}

// A decorative echo of the project mark, never patient data.
function SignalBackground() {
  return (
    <svg
      viewBox="0 0 1440 640"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-1/2 -z-10 hidden h-[min(80svh,42rem)] w-full -translate-y-1/2 text-primary opacity-[0.14] sm:block dark:opacity-[0.12]"
      stroke="currentColor"
      fill="none"
    >
      {Array.from({ length: 22 }, (_, i) => (
        <path
          key={i}
          strokeWidth=".8"
          d={`M -20 ${336 + i * 3.5}
            C 125 ${330 + i * 5} 180 ${150 + i * 10} 327 ${221 + i * 5}
            S 562 ${455 - i * 4} 742 ${352 - i * 2}
            S 948 ${145 + i * 9} 1105 ${268 + i * 5}
            S 1300 ${520 - i * 6.4} 1460 ${330 - i * 4.7}`}
        />
      ))}
    </svg>
  )
}

export function LoginPage({ notice, onSuccess }: Props) {
  const [account, setAccount] = useState("")
  const [revealed, setRevealed] = useState(false)
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const [language, setLanguage] = useState<
    typeof import("./language-switcher") | null
  >(null)
  const [openingLanguage, setOpeningLanguage] = useState(false)
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const consentRef = useRef<HTMLInputElement>(null)
  const locale = currentLocale()

  async function openLanguage() {
    setOpeningLanguage(true)
    try {
      setLanguage(await import("./language-switcher"))
    } catch {
      setError(translate("语言设置加载失败，请重试。"))
    } finally {
      setOpeningLanguage(false)
    }
  }

  function changeAccount() {
    if (passwordRef.current) passwordRef.current.value = ""
    setAccount("")
    setRevealed(false)
    setConsent(false)
    setError("")
    requestAnimationFrame(() => usernameRef.current?.select())
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    setError("")
    // Read native values so browser/password-manager autofill works on both steps.
    const username = usernameRef.current?.value.trim() ?? ""
    if (!username) {
      changeAccount()
      setError(translate("请输入医护或管理员账号"))
      return
    }
    if (!account || account !== username) {
      if (account) {
        changeAccount()
        return
      }
      setAccount(username)
      requestAnimationFrame(() => passwordRef.current?.focus())
      return
    }
    const password = passwordRef.current?.value ?? ""
    if (!password.trim()) {
      setError(translate("请输入密码"))
      passwordRef.current?.focus()
      return
    }
    if (!consent) {
      setError(translate("请先确认账号仅用于本人授权范围内的数据查阅。"))
      consentRef.current?.focus()
      return
    }
    setLoading(true)
    setRevealed(false)
    try {
      const session = await loginWebUser(account, password)
      onSuccess(session)
    } catch (reason) {
      if (passwordRef.current) passwordRef.current.value = ""
      setError(
        reason instanceof Error
          ? reason.message
          : translate("登录失败，请稍后重试。")
      )
      requestAnimationFrame(() => passwordRef.current?.focus())
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative isolate flex min-h-svh flex-col overflow-clip bg-background text-foreground">
      <SignalBackground />
      <header className="flex items-center justify-end gap-2 px-4 py-4 sm:px-8 sm:py-6">
        <ThemeToggleButton />
        <div aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />
        <Button
          aria-label={translate("更改语言")}
          variant="ghost"
          size="sm"
          className="gap-2"
          loading={openingLanguage}
          onClick={() => void openLanguage()}
        >
          <Languages />
          {getLocaleDisplayName(locale)}
        </Button>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-6 sm:py-10">
        <section
          aria-labelledby="signin-title"
          className="w-full max-w-[25.5rem] rounded-2xl border bg-card px-6 py-8 shadow-[0_12px_48px_-20px_rgba(26,52,60,0.16)] sm:px-10 sm:py-10"
        >
          <div className="flex items-center justify-center gap-3 text-primary">
            <SwallowLabLogo className="size-12" />
            <div className="flex flex-col">
              {locale === "zh" && (
                <strong className="text-[23px] leading-6 font-semibold tracking-[.08em]">
                  咽安护
                </strong>
              )}
              <span
                className={
                  locale === "zh"
                    ? "mt-1 text-xs leading-none font-medium tracking-[.015em]"
                    : "text-2xl font-semibold tracking-tight"
                }
              >
                SwallowCare
              </span>
            </div>
          </div>
          <h1
            className="mt-6 text-center text-lg font-semibold tracking-tight"
            id="signin-title"
          >
            {translate("医护与管理员登录")}
          </h1>
          {notice && !error && !account && (
            <p
              className="mt-4 text-center text-sm text-muted-foreground"
              role={notice.tone === "error" ? "alert" : "status"}
            >
              {notice.message}
            </p>
          )}
          <form
            className="mt-7 space-y-5"
            id="admin-login-form"
            onSubmit={submit}
            aria-busy={loading}
          >
            <div className="space-y-2" hidden={!!account}>
              <Label htmlFor="admin-username">{translate("账号")}</Label>
              <Input
                nativeInput
                autoFocus
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                ref={usernameRef}
                name="username"
                id="admin-username"
                placeholder={translate("请输入医护或管理员账号")}
                className="h-11 bg-card [&_input]:h-full [&_input]:placeholder:text-muted-foreground"
                readOnly={!!account}
                required={!account}
                onInput={() => setError("")}
              />
            </div>
            {account && (
              <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2.5">
                <span className="min-w-0">
                  <span className="block text-xs text-muted-foreground">
                    {translate("账号")}
                  </span>
                  <span
                    className="mt-0.5 block truncate text-sm font-medium"
                    title={account}
                  >
                    {account}
                  </span>
                </span>
                <Button
                  disabled={loading}
                  onClick={changeAccount}
                  size="sm"
                  variant="ghost"
                  className="text-primary"
                >
                  <ArrowLeft />
                  {translate("切换账号")}
                </Button>
              </div>
            )}
            <div className="space-y-2" hidden={!account}>
              <Label htmlFor="admin-password">{translate("密码")}</Label>
              <div className="relative">
                <Input
                  nativeInput
                  autoComplete="current-password"
                  type={revealed ? "text" : "password"}
                  className="h-11 bg-card [&_input]:h-full [&_input]:pe-12 [&_input]:placeholder:text-muted-foreground"
                  placeholder={translate("请输入密码")}
                  id="admin-password"
                  name="password"
                  ref={passwordRef}
                  required={!!account}
                  disabled={loading}
                  onInput={() => setError("")}
                />
                <Button
                  aria-label={
                    revealed ? translate("隐藏密码") : translate("显示密码")
                  }
                  variant="ghost"
                  className="absolute end-1.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                  disabled={loading}
                  size="icon-sm"
                  onClick={() => setRevealed((value) => !value)}
                >
                  {revealed ? <EyeOff /> : <Eye />}
                </Button>
              </div>
            </div>
            {account && (
              <label
                className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-5"
                htmlFor="admin-consent"
              >
                <input
                  ref={consentRef}
                  id="admin-consent"
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  type="checkbox"
                  checked={consent}
                  disabled={loading}
                  onChange={(event) => {
                    setConsent(event.target.checked)
                    setError("")
                  }}
                />
                <span>
                  {translate(
                    "我确认仅在本人授权范围内查阅数据，不截屏、不转发受试者隐私信息。"
                  )}
                </span>
              </label>
            )}
            {error && (
              <p
                role="alert"
                className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-[13px] leading-5 text-destructive-foreground"
              >
                {error}
              </p>
            )}
            <Button
              type="submit"
              size="lg"
              className="h-11 w-full justify-between px-4 text-sm sm:h-11"
              loading={loading}
            >
              {account ? translate("登录工作台") : translate("继续")}
              <ArrowRight />
            </Button>
          </form>
          <p className="mt-5 flex items-start justify-center gap-1.5 text-xs leading-5 text-muted-foreground">
            <ShieldCheck
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-primary"
            />
            {translate("登录仅在当前标签页有效。")}
          </p>
        </section>
      </main>
      <footer className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-6 text-xs text-muted-foreground">
        <SwallowLabLogo className="w-24" wordmark />
        <span aria-hidden="true" className="h-3 w-px bg-border" />
        <SiteRegistration />
      </footer>
      {language && (
        <language.LanguageDialog
          requestSafeAction={(apply) => apply()}
          onOpenChange={(open) => {
            if (!open) setLanguage(null)
          }}
        />
      )}
    </div>
  )
}
