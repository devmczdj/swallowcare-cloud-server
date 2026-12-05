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
              平台管理员访问
            </p>
          </div>

          <h2
            className="mt-6 text-2xl font-semibold tracking-[-0.03em] sm:text-[28px]"
            id="login-gate-title"
          >
            请先登录数据中心
          </h2>
          <p className="mt-3 max-w-[30rem] text-[13px] leading-6 text-muted-foreground">
            登录后读取实时账本，查看各协作科室的评估报告、原始文件、设备与成员记录。未登录时不会展示示例
            KPI、医院名或缓存账本。
          </p>

          <ul className="mt-6 grid gap-3 rounded-xl border bg-muted/35 p-4 text-[12px] leading-5 sm:grid-cols-2">
            <li className="flex items-start gap-2">
              <CloudUpload className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>登录后读取实时账本</span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>云侧只存、校验与归档</span>
            </li>
            <li className="flex items-start gap-2">
              <LockKeyhole className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>仅平台系统管理员可访问</span>
            </li>
            <li className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/45"
              />
              <span>空账本会显示真实空态，不回填示例数据</span>
            </li>
          </ul>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button className="w-full sm:w-auto" onClick={onLogin} size="lg">
              <LockKeyhole />
              管理员登录
            </Button>
            <p className="text-[11px] leading-5 text-muted-foreground">
              登录时需确认授权范围与隐私承诺。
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
            正在读取实时账本
          </h2>
          <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
            管理员身份已验证，正在通过现有实时 API
            获取真实数据。返回前不会展示示例数据或旧账本。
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
            实时账本读取失败
          </h2>
          <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
            当前没有可展示的真实数据，页面不会回退到示例数据。请检查后端连接后重试。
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
              重新同步
            </Button>
            <Button onClick={onLogout} variant="outline">
              退出登录
            </Button>
          </div>
        </CardPanel>
      </Card>
    </section>
  )
}
