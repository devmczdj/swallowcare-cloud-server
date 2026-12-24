import {
  AlertTriangle,
  CloudUpload,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardPanel } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import { translate } from "@/i18n"

export function LoginGate({ onLogin }: { onLogin: () => void }) {
  return (
    <section
      aria-labelledby="login-gate-title"
      className="mx-auto flex min-h-[calc(100svh-10rem)] w-full max-w-[36rem] items-center py-8 sm:py-12"
    >
      <Card className="w-full overflow-hidden">
        <CardPanel className="p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/8 text-primary">
              <LockKeyhole className="size-5" />
            </span>
            <p className="text-[11px] font-semibold tracking-[0.14em] text-primary uppercase">
              {translate("医护与平台管理入口")}
            </p>
          </div>

          <h2
            className="mt-6 text-2xl font-semibold tracking-[-0.03em] sm:text-[28px]"
            id="login-gate-title"
          >
            {translate("请先登录咽安护工作台")}
          </h2>
          <p className="mt-3 max-w-[30rem] text-[13px] leading-6 text-muted-foreground">
            {translate(
              "康复医师、言语治疗师与延续护师登录后进入临床分诊与患者评估工作台；平台管理员同时可查看跨科室实时账本。"
            )}
          </p>

          <ul className="mt-6 grid gap-3 rounded-xl border bg-muted/35 p-4 text-[12px] leading-5 sm:grid-cols-2">
            <li className="flex items-start gap-2">
              <CloudUpload className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>{translate("登录后按角色载入工作台")}</span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>{translate("跨院权限隔离与姓名脱敏")}</span>
            </li>
            <li className="flex items-start gap-2">
              <LockKeyhole className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>{translate("支持医护 / 管理员账号登录")}</span>
            </li>
            <li className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/45"
              />
              <span>{translate("空账本显示真实空态，不伪造示例")}</span>
            </li>
          </ul>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button className="w-full sm:w-auto" onClick={onLogin} size="lg">
              <LockKeyhole />
              {translate("登录工作台")}
            </Button>
            <p className="text-[11px] leading-5 text-muted-foreground">
              {translate("登录时需确认授权范围与隐私承诺。")}
            </p>
          </div>
        </CardPanel>
      </Card>
    </section>
  )
}

export function DashboardLoadingGate() {
  return (
    <section
      aria-labelledby="dashboard-loading-title"
      aria-live="polite"
      className="mx-auto flex min-h-[calc(100svh-10rem)] w-full max-w-[36rem] items-center py-8 sm:py-12"
    >
      <Card className="w-full">
        <CardPanel className="p-6 sm:p-8">
          <span className="grid size-11 place-items-center rounded-xl bg-primary/8 text-primary">
            <Spinner className="size-5" />
          </span>
          <h2
            className="mt-6 text-xl font-semibold tracking-[-0.02em]"
            id="dashboard-loading-title"
          >
            {translate("正在读取实时数据")}
          </h2>
          <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
            {translate(
              "身份已验证，正在通过实时接口获取所属机构的临床工作台与账本数据。"
            )}
          </p>
        </CardPanel>
      </Card>
    </section>
  )
}

export function DashboardErrorGate({
  message,
  onLogout,
  onRetry,
}: {
  message: string | null
  onLogout: () => void
  onRetry: () => void
}) {
  return (
    <section
      aria-labelledby="dashboard-error-title"
      className="mx-auto flex min-h-[calc(100svh-10rem)] w-full max-w-[36rem] items-center py-8 sm:py-12"
    >
      <Card className="w-full">
        <CardPanel className="p-6 sm:p-8">
          <span className="grid size-11 place-items-center rounded-xl bg-destructive/8 text-destructive-foreground">
            <AlertTriangle className="size-5" />
          </span>
          <h2
            className="mt-6 text-xl font-semibold tracking-[-0.02em]"
            id="dashboard-error-title"
          >
            {translate("实时账本读取失败")}
          </h2>
          <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
            {translate(
              "当前没有可展示的真实数据，页面不会回退到示例数据。请检查后端连接后重试。"
            )}
          </p>
          {message && (
            <p
              className="mt-4 rounded-lg border border-destructive/20 bg-destructive/6 px-3 py-2 text-xs leading-5 text-destructive-foreground"
              role="alert"
            >
              {message}
            </p>
          )}
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <Button onClick={onRetry}>
              <RefreshCw />
              {translate("重新同步")}
            </Button>
            <Button onClick={onLogout} variant="outline">
              {translate("退出登录")}
            </Button>
          </div>
        </CardPanel>
      </Card>
    </section>
  )
}
