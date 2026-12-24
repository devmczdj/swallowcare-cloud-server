import { AlertTriangle, RefreshCw } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardPanel } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import { translate } from "@/i18n"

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
