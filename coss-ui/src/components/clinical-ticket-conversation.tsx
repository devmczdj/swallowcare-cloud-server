import { useEffect, useRef, useState, type FormEvent } from "react"
import { History, RefreshCw, Send } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  canReplyToTicket,
  fetchTicketMessages,
  replyMdtTicket,
  ticketStage,
  type MdtTicketItem,
  type TicketConversation,
  type TicketReplyPayload,
} from "@/lib/clinical-data"
import { AuthExpiredError } from "@/lib/live-data"
import { translate } from "@/i18n"

type Props = {
  token: string
  patientId: number
  ticket: MdtTicketItem
  onEdit: () => void
  onAuthExpired: (message: string) => void
  onSaved: (message: string) => void
}

function sender(role: string) {
  switch (role) {
    case "doctor":
      return translate("医生")
    case "slp":
      return translate("言语治疗师")
    case "nurse":
      return translate("护士")
    case "admin":
      return translate("平台管理员")
    default:
      return translate("医护")
  }
}

export function ClinicalTicketConversation({
  ticket,
  token,
  patientId,
  onEdit,
  onAuthExpired,
  onSaved,
}: Props) {
  const [draft, setDraft] = useState("")
  const [close, setClose] = useState(false)
  const [saving, setSaving] = useState(false)
  const [submitError, setSubmitError] = useState("")
  const [attempt, retry] = useState(0)
  const [cursor, setCursor] = useState<number>()
  const [history, setHistory] = useState<TicketConversation | null>(null)
  const [readState, setReadState] = useState<"loading" | "failed" | "ready">(
    "loading"
  )
  const pending = useRef<TicketReplyPayload | null>(null)
  const inFlight = useRef(false)
  const mounted = useRef(true)
  const alertId = ticket.alertId
  const samePatient = patientId === ticket.patientId
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    if (!samePatient) return
    let cancelled = false
    void fetchTicketMessages(token, patientId, alertId, cursor)
      .then((data) => {
        if (cancelled) return
        setHistory((prev) =>
          data && cursor && prev
            ? { ...data, messages: [...data.messages, ...prev.messages] }
            : data
        )
        setReadState("ready")
      })
      .catch((reason) => {
        if (cancelled) return
        if (reason instanceof AuthExpiredError) {
          onAuthExpired(reason.message)
          return
        }
        setReadState("failed")
      })
    return () => {
      cancelled = true
    }
  }, [token, patientId, samePatient, alertId, onAuthExpired, cursor, attempt])

  if (!samePatient)
    return <p role="alert">{translate("回访记录与当前工单不一致，请刷新。")}</p>

  const current = history ?? ticket
  const canReply = canReplyToTicket(current)
  const stage = ticketStage(current)
  const replies = history?.messages.filter((item) => item.isReply) ?? []
  const disabled =
    !canReply || !history || !draft.trim() || readState !== "ready" || saving
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (disabled || inFlight.current) return
    const text = draft.trim()
    inFlight.current = true
    setSaving(true)
    setSubmitError("")
    try {
      // A lost response may follow a successful commit. Keep the request ID for an unchanged retry.
      if (
        !pending.current ||
        pending.current.reply_text !== text ||
        pending.current.close_ticket !== close
      ) {
        pending.current = {
          patient_id: patientId,
          client_message_id: crypto.randomUUID(),
          reply_text: text,
          close_ticket: close,
        }
      }
      const result = await replyMdtTicket(token, alertId, pending.current)
      if (!mounted.current) return
      pending.current = null
      setDraft("")
      setClose(false)
      onSaved(
        translate("工单 {{code}} 已回复（{{status}}）。", {
          code: ticket.alertCode,
          status:
            result.workflowStage === "CLOSED"
              ? translate("已闭环")
              : translate("跟进中"),
        })
      )
    } catch (reason) {
      if (!mounted.current) return
      if (reason instanceof AuthExpiredError) {
        onAuthExpired(reason.message)
        return
      }
      setSubmitError(
        reason instanceof Error ? reason.message : translate("工单回复失败。")
      )
    } finally {
      inFlight.current = false
      if (mounted.current) setSaving(false)
    }
  }

  return (
    <div
      className="space-y-4 text-xs [overflow-wrap:anywhere]"
      data-ticket-conversation=""
    >
      <div className="rounded-lg border bg-muted/35 p-3 leading-5">
        <div className="flex flex-wrap items-center gap-1.5 font-semibold">
          <span className="font-mono">{ticket.alertCode}</span>
          <Badge variant={stage.tone}>{stage.label}</Badge>
        </div>
        <p className="mt-1 font-medium">{ticket.titleDoctor}</p>
        <p className="mt-1 whitespace-pre-wrap">{ticket.detailText}</p>
        <p className="mt-2 text-[11px] text-muted-foreground">
          {ticket.createdAt} · {translate("北京时间")}
        </p>
      </div>
      {history?.before && readState === "ready" && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setReadState("loading")
            setCursor(history.before ?? undefined)
          }}
        >
          <History />
          {translate("查看更早回复")}
        </Button>
      )}
      {readState === "loading" && (
        <p role="status" className="text-muted-foreground">
          {translate("正在读取回访记录…")}
        </p>
      )}
      {readState === "failed" && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          {translate("回访记录暂不可用。")}
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setReadState("loading")
              retry((n) => n + 1)
            }}
          >
            <RefreshCw />
            {translate("重试")}
          </Button>
        </div>
      )}
      {replies.length > 0 ? (
        <ol className="space-y-2" aria-label={translate("回访记录")}>
          {replies.map((reply) => (
            <li
              key={reply.id}
              className="space-y-1 border-s-2 border-primary/40 ps-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                <span className="font-medium text-primary">
                  {sender(reply.role)}
                </span>
                <span className="tabular-nums">{reply.createdAt}</span>
              </div>
              <p className="leading-5 whitespace-pre-wrap">{reply.content}</p>
            </li>
          ))}
        </ol>
      ) : (
        ticket.resolutionNote && (
          <p className="border-s-2 ps-3 leading-5 text-muted-foreground">
            {translate("最近回访：{{resolutionNote}}", {
              resolutionNote: ticket.resolutionNote,
            })}
          </p>
        )
      )}
      {!canReply ? (
        <p className="border-t pt-3 text-muted-foreground" role="status">
          {translate("此工单已处理，回访记录仅供查阅。")}
        </p>
      ) : readState === "ready" && !history ? (
        <p className="border-t pt-3 text-muted-foreground" role="status">
          {translate(
            "无法核对这张工单的会话，已暂停发送。请刷新或联系管理员。"
          )}
        </p>
      ) : (
        <form
          className="clinical-form space-y-3 border-t pt-3"
          onSubmit={submit}
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="ticket-reply">
                {translate("护师 / 医师回访回复")}
              </Label>
              <span className="text-muted-foreground tabular-nums">
                {draft.length} / 500
              </span>
            </div>
            <Textarea
              id="ticket-reply"
              maxLength={500}
              disabled={saving}
              onChange={(event) => {
                onEdit()
                setDraft(event.target.value)
                setSubmitError("")
              }}
              placeholder={translate("填写本次回复，发送前请核对患者和工单。")}
              required
              rows={4}
              value={draft}
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 leading-5">
            <input
              checked={close}
              disabled={saving}
              className="size-4 shrink-0 accent-primary"
              onChange={(event) => {
                onEdit()
                setClose(event.target.checked)
                setSubmitError("")
              }}
              type="checkbox"
            />
            <span>{translate("回复后直接将本工单标记为已闭环")}</span>
          </label>
          {submitError && (
            <p
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 leading-5 text-destructive-foreground"
            >
              {submitError}
            </p>
          )}
          <Button
            className="w-full"
            loading={saving}
            disabled={disabled}
            type="submit"
          >
            <Send />
            {translate("发送回访留言")}
          </Button>
        </form>
      )}
    </div>
  )
}
