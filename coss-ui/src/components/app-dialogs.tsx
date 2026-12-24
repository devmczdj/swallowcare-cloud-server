import { useRef, useState, type FormEvent } from "react"
import {
  Activity,
  CloudUpload,
  Database,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { loginWebUser, type AuthSession } from "@/lib/live-data"
import { cn } from "@/lib/utils"
import { translate } from "@/i18n"

type LoginDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: (session: AuthSession) => void
}

export function LoginDialog({
  open,
  onOpenChange,
  onSuccess,
}: LoginDialogProps) {
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const consentRef = useRef<HTMLInputElement>(null)

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setPassword("")
      setConsent(false)
      setError("")
    }
    onOpenChange(nextOpen)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError("")
    if (!consent) {
      setError(translate("请先确认账号仅用于本人授权范围内的数据查阅。"))
      consentRef.current?.focus()
      return
    }
    setLoading(true)
    try {
      const session = await loginWebUser(username, password)
      setPassword("")
      setConsent(false)
      setError("")
      onSuccess(session)
      onOpenChange(false)
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : translate("登录失败，请稍后重试。")
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{translate("医护与管理员登录")}</DialogTitle>
          <DialogDescription>
            {translate(
              "医生、言语治疗师与护师登录后进入临床工作台，平台管理员同时开放数据中心。"
            )}
          </DialogDescription>
        </DialogHeader>
        <form id="admin-login-form" onSubmit={handleSubmit}>
          <DialogPanel>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="admin-username">{translate("账号")}</Label>
                <Input
                  autoComplete="username"
                  autoFocus
                  id="admin-username"
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder={translate("请输入医护或管理员账号")}
                  required
                  value={username}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="admin-password">{translate("密码")}</Label>
                <Input
                  autoComplete="current-password"
                  id="admin-password"
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={translate("请输入密码")}
                  required
                  type="password"
                  value={password}
                />
              </div>
              <label
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs leading-5",
                  consent && "border-primary/25 bg-primary/5"
                )}
                htmlFor="admin-consent"
              >
                <input
                  checked={consent}
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  id="admin-consent"
                  onChange={(event) => {
                    setConsent(event.target.checked)
                    if (event.target.checked) setError("")
                  }}
                  ref={consentRef}
                  type="checkbox"
                />
                <span>
                  {translate(
                    "我确认仅在本人授权范围内查阅数据，不截屏、不转发受试者隐私信息。"
                  )}
                </span>
              </label>
              {error && (
                <p
                  className="rounded-lg border border-destructive/20 bg-destructive/6 px-3 py-2 text-xs leading-5 text-destructive-foreground"
                  role="alert"
                >
                  {error}
                </p>
              )}
              <div className="flex items-start gap-2 text-[11px] leading-5 text-muted-foreground">
                <LockKeyhole className="mt-0.5 size-3.5 shrink-0" />
                {translate(
                  "登录凭证仅在当前浏览器标签页会话中用于调用云端接口，关闭标签页后需要重新登录。"
                )}
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              {translate("取消")}
            </DialogClose>
            <Button form="admin-login-form" loading={loading} type="submit">
              {translate("登录并同步")}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  )
}

type GuideDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function GuideDialog({ open, onOpenChange }: GuideDialogProps) {
  const steps = [
    {
      icon: CloudUpload,
      title: translate("临床工作站上传"),
      text: translate(
        "上位机完成滤波、事件识别与 64 位校验码生成后，单向加密上传。"
      ),
    },
    {
      icon: Database,
      title: translate("云端归档与核验"),
      text: translate(
        "云端只保存结果和原始字节，逐位核对校验码，不重算任何生理指标。"
      ),
    },
    {
      icon: Activity,
      title: translate("临床只读查阅"),
      text: translate(
        "医生、治疗师与护士按角色和机构范围查看，导出与签发均留痕。"
      ),
    },
  ]

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{translate("数据从哪来、云端做什么")}</DialogTitle>
          <DialogDescription>
            {translate(
              "本中心坚持“只存不管算”，以下三步是所有页面共同遵守的边界。"
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ol className="space-y-4">
            {steps.map((step, index) => {
              const Icon = step.icon
              return (
                <li className="flex gap-3" key={step.title}>
                  <span className="relative grid size-9 shrink-0 place-items-center rounded-lg bg-primary/8 text-primary">
                    <Icon className="size-4.5" />
                    {index < steps.length - 1 && (
                      <span
                        aria-hidden="true"
                        className="absolute top-full h-4 border-s border-dashed border-primary/25"
                      />
                    )}
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold">{step.title}</h3>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {step.text}
                    </p>
                  </div>
                </li>
              )
            })}
          </ol>
          <div className="mt-6 rounded-xl border bg-muted/35 p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" />
              <h3 className="text-[13px] font-semibold">
                {translate("权限边界")}
              </h3>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge variant="secondary">{translate("跨院隔离")}</Badge>
              <Badge variant="secondary">{translate("原始字节只读")}</Badge>
              <Badge variant="secondary">{translate("不重算信号")}</Badge>
              <Badge variant="secondary">{translate("导出与签发留痕")}</Badge>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button />}>{translate("知道了")}</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}
