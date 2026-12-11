import { useState } from "react"
import { ArrowRight, Search, ShieldCheck, Ticket } from "lucide-react"

import { ClinicalWorkspaceDrawer } from "@/components/clinical-workspace-drawer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardPanel } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import {
  classifyTriageBucket,
  clinicalQueueCounts,
  filterTriagePatients,
  type MdtStageFilter,
  type MdtTicketItem,
  type MdtTicketsPayload,
  type TriagePatient,
  type TriagePayload,
  type TriageQueueTab,
} from "@/lib/clinical-data"
import { formatAge } from "@/lib/dashboard-data"
import { cn } from "@/lib/utils"

type ClinicalTriagePageProps = {
  triage: TriagePayload
  onSelectPatient: (patientId: number) => void
}

function alertLevelMeta(patient: TriagePatient): {
  label: string
  variant: "error" | "warning" | "success"
} {
  const bucket = classifyTriageBucket(patient)
  if (bucket === "high_risk") return { label: "高危预警", variant: "error" }
  if (bucket === "attention") return { label: "关注/质控", variant: "warning" }
  return { label: "稳定随访", variant: "success" }
}

function gradeVariant(grade: string): "error" | "warning" | "info" | "success" | "outline" {
  if (grade === "IV") return "error"
  if (grade === "III") return "warning"
  if (grade === "II") return "info"
  if (grade === "I") return "success"
  return "outline"
}

export function ClinicalTriagePage({
  triage,
  onSelectPatient,
}: ClinicalTriagePageProps) {
  const [queueTab, setQueueTab] = useState<TriageQueueTab>("all")
  const [query, setQuery] = useState("")

  const counts = clinicalQueueCounts(triage.patients)
  const visiblePatients = filterTriagePatients(triage.patients, queueTab, query)

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">
            {triage.clinician.hospitalName || "协作临床机构"}
            {triage.clinician.mdtGroup ? ` · ${triage.clinician.mdtGroup}` : ""}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">MDT 临床分诊队列</h2>
            {triage.piiDesensitizationEnabled && (
              <Badge variant="outline">
                <ShieldCheck />
                PII 姓名脱敏已开启
              </Badge>
            )}
          </div>
        </div>
        {triage.monitoringDate && (
          <span className="font-mono text-xs text-muted-foreground">
            随访窗口：{triage.monitoringDate}
          </span>
        )}
      </section>

      <section
        aria-label="分诊核心统计"
        className="grid grid-cols-2 divide-y rounded-xl border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0"
      >
        <div className="p-4">
          <p className="text-xs text-muted-foreground">高危待处理</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-destructive-foreground">
            {triage.kpi.highRiskPending}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">待办工单</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {triage.kpi.pendingReviewTotal}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">在线采集终端</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {triage.kpi.onlineDevices}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">在管受试者</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {counts.all}
          </p>
        </div>
      </section>

      <Card>
        <CardPanel className="space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <Tabs
              onValueChange={(value) => {
                if (
                  value === "all" ||
                  value === "high_risk" ||
                  value === "attention" ||
                  value === "stable"
                ) {
                  setQueueTab(value)
                }
              }}
              value={queueTab}
            >
              <TabsList variant="underline">
                <TabsTab value="all">全部 ({counts.all})</TabsTab>
                <TabsTab value="high_risk">高危预警 ({counts.high_risk})</TabsTab>
                <TabsTab value="attention">
                  异常与待同步 ({counts.attention})
                </TabsTab>
                <TabsTab value="stable">稳定随访 ({counts.stable})</TabsTab>
              </TabsList>
            </Tabs>

            <div className="relative w-full lg:w-72">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="筛选患者"
                className="ps-8"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索编号、脱敏姓名、诊断或设备号"
                size="sm"
                type="search"
                value={query}
              />
            </div>
          </div>

          {visiblePatients.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              当前筛选条件下没有匹配的患者记录。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>患者</TableHead>
                  <TableHead>临床分级与诊断</TableHead>
                  <TableHead>最近监测与质量</TableHead>
                  <TableHead>设备与同步</TableHead>
                  <TableHead>工单</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visiblePatients.map((patient) => {
                  const alertMeta = alertLevelMeta(patient)
                  return (
                    <TableRow
                      key={patient.patientId}
                      className="cursor-pointer"
                      onClick={() => onSelectPatient(patient.patientId)}
                    >
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-xs font-semibold text-primary">
                            {patient.surnameBadge}
                          </span>
                          <div>
                            <div className="flex items-center gap-1.5 font-medium">
                              <span>{patient.maskedName}</span>
                              <Badge className="font-mono" size="sm" variant="outline">
                                {patient.patientCode}
                              </Badge>
                            </div>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {patient.gender} · {formatAge(patient.age)}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge size="sm" variant={alertMeta.variant}>
                            {alertMeta.label}
                          </Badge>
                          <Badge size="sm" variant={gradeVariant(patient.currentGrade)}>
                            {patient.currentGrade} 级
                          </Badge>
                          {patient.currentFois != null && (
                            <Badge size="sm" variant="secondary">
                              FOIS {patient.currentFois}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {patient.diagnosis}
                        </p>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="font-mono text-xs tabular-nums">
                          {patient.latestSmoothPct == null
                            ? "暂无监测"
                            : `顺畅 ${patient.latestSmoothPct}%`}
                          {patient.latestSuspectedCount != null &&
                            ` · 疑似 ${patient.latestSuspectedCount}`}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {patient.electrodeDetached && (
                            <Badge size="sm" variant="warning">
                              阻抗 {patient.maxImpedanceKohm ?? "≥50"} kΩ
                            </Badge>
                          )}
                          {patient.latestAbnormalShutdown && (
                            <Badge size="sm" variant="warning">
                              异常断电
                            </Badge>
                          )}
                          {patient.latestIsOfflineCapture && (
                            <Badge size="sm" variant="outline">
                              SD 离线
                            </Badge>
                          )}
                          {patient.latestWatermarkLabel && (
                            <Badge size="sm" variant="outline">
                              {patient.latestWatermarkLabel}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="font-mono text-xs">
                          {patient.deviceSn || "未绑定"}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              patient.deviceOnline === "online"
                                ? "bg-success"
                                : "bg-muted-foreground/40"
                            )}
                          />
                          <span>
                            {patient.deviceOnline === "online" ? "在线" : "离线"}
                          </span>
                          {patient.pendingSyncCount > 0 && (
                            <span>· 待传 {patient.pendingSyncCount}</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {patient.pendingTickets > 0 ? (
                          <Badge variant="error">{patient.pendingTickets} 待办</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          onClick={(event) => {
                            event.stopPropagation()
                            onSelectPatient(patient.patientId)
                          }}
                          size="sm"
                          variant="ghost"
                        >
                          病历工作区
                          <ArrowRight />
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardPanel>
      </Card>
    </div>
  )
}

type MdtTicketsPageProps = {
  token: string
  payload: MdtTicketsPayload
  onOpenPatient: (patientId: number) => void
  onUpdated: (message: string) => void
  onAuthExpired: (message: string) => void
}

const STAGE_TABS: Array<{ value: MdtStageFilter; label: string }> = [
  { value: "ALL", label: "全部工单" },
  { value: "WAIT_SLP", label: "待 SLP 复核" },
  { value: "WAIT_DOCTOR", label: "待医师处置" },
  { value: "WAIT_NURSE", label: "待护师回访" },
  { value: "CLOSED", label: "已闭环" },
]

function stageBadge(stage: string): {
  label: string
  variant: "error" | "warning" | "info" | "success" | "outline"
} {
  if (stage === "WAIT_DOCTOR") return { label: "待医师", variant: "error" }
  if (stage === "WAIT_SLP") return { label: "待 SLP", variant: "warning" }
  if (stage === "WAIT_NURSE") return { label: "待护师", variant: "info" }
  if (stage === "CLOSED") return { label: "已闭环", variant: "success" }
  return { label: stage, variant: "outline" }
}

export function MdtTicketsPage({
  token,
  payload,
  onOpenPatient,
  onUpdated,
  onAuthExpired,
}: MdtTicketsPageProps) {
  const [stage, setStage] = useState<MdtStageFilter>("ALL")
  const [selectedTicket, setSelectedTicket] = useState<MdtTicketItem | null>(null)

  const filtered =
    stage === "ALL"
      ? payload.tickets
      : payload.tickets.filter((item) => item.workflowStage === stage)

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">MDT 多学科协作流转</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">异常预警工单队列</h2>
            <Badge variant="error">待办 {payload.pendingTotal}</Badge>
            <Badge variant="warning">高危误吸 {payload.pendingHighRisk}</Badge>
          </div>
        </div>
      </section>

      <div className="flex flex-col gap-5 xl:flex-row xl:items-start">
        <Card className="min-w-0 flex-1">
          <CardPanel className="space-y-4">
            <Tabs
              onValueChange={(value) => {
                if (
                  value === "ALL" ||
                  value === "WAIT_SLP" ||
                  value === "WAIT_DOCTOR" ||
                  value === "WAIT_NURSE" ||
                  value === "CLOSED"
                ) {
                  setStage(value)
                }
              }}
              value={stage}
            >
              <TabsList variant="underline">
                {STAGE_TABS.map((item) => (
                  <TabsTab key={item.value} value={item.value}>
                    {item.label}
                  </TabsTab>
                ))}
              </TabsList>
            </Tabs>

            {filtered.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                当前流转阶段下暂无工单。
              </p>
            ) : (
              <div className="space-y-2.5">
                {filtered.map((ticket) => {
                  const st = stageBadge(ticket.workflowStage)
                  return (
                    <div
                      key={ticket.alertId}
                      className="flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold">
                            {ticket.alertCode}
                          </span>
                          <Badge size="sm" variant={st.variant}>
                            {st.label}
                          </Badge>
                          <Badge
                            size="sm"
                            variant={ticket.severity === "high" ? "error" : "outline"}
                          >
                            {ticket.maskedName} ({ticket.patientCode})
                          </Badge>
                          {ticket.watermarkLabel && (
                            <Badge size="sm" variant="outline">
                              {ticket.watermarkLabel}
                            </Badge>
                          )}
                        </div>
                        <p className="text-sm font-medium">{ticket.titleDoctor}</p>
                        <p className="text-xs leading-5 text-muted-foreground">
                          {ticket.detailText}
                        </p>
                        {ticket.resolutionNote && (
                          <p className="text-[11px] text-foreground">
                            回访记录：{ticket.resolutionNote}
                          </p>
                        )}
                        <p className="text-[11px] text-muted-foreground">
                          终端 {ticket.deviceSn || "—"} · {ticket.createdAt}
                        </p>
                      </div>

                      <div className="flex shrink-0 flex-wrap gap-1.5">
                        <Button
                          onClick={() => onOpenPatient(ticket.patientId)}
                          size="sm"
                          variant="outline"
                        >
                          查看病历
                        </Button>
                        <Button
                          onClick={() => setSelectedTicket(ticket)}
                          size="sm"
                        >
                          <Ticket />
                          回访回复
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </CardPanel>
        </Card>

        {selectedTicket && (
          <ClinicalWorkspaceDrawer
            mode="ticket"
            onAuthExpired={onAuthExpired}
            onClose={() => setSelectedTicket(null)}
            onModeChange={() => {}}
            onSaved={(msg) => {
              setSelectedTicket(null)
              onUpdated(msg)
            }}
            open={Boolean(selectedTicket)}
            patientId={selectedTicket.patientId}
            patientLabel={`${selectedTicket.maskedName} (${selectedTicket.patientCode})`}
            prescriptionPrefill={null}
            ticket={selectedTicket}
            token={token}
          />
        )}
      </div>
    </div>
  )
}
