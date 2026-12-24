import { Activity, CloudUpload, Database, ShieldCheck } from "lucide-react"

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
import { translate } from "@/i18n"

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
