import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { translate } from "@/i18n"
import {
  paginateItems,
  queryTicketPage,
  type MdtStageFilter,
  type MdtTicketItem,
  type PaginationSlice,
  type TicketPagination,
} from "@/lib/clinical-data"
import { AuthExpiredError } from "@/lib/live-data"

type Props = {
  token: string
  source: TicketPagination | null
  items: MdtTicketItem[]
  patientIds: number[] | null
  page: number
  pageSize: number
  stage?: MdtStageFilter
  onAuthExpired: (message: string) => void
}
type Result = {
  source: TicketPagination
  request: string
  attempt: number
  slice: PaginationSlice<MdtTicketItem> | null
}

// Reuse small queues. When a queue is truncated, the server filters *before*
// slicing so a patient's oldest open task can still be found.
export function useTicketPage({
  token,
  source,
  items,
  patientIds,
  page,
  pageSize,
  stage = "ALL",
  onAuthExpired,
}: Props) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const request =
    source && source.matchingTotal > source.pageSize
      ? JSON.stringify({
          patient_ids: patientIds,
          page,
          page_size: pageSize,
          snapshot_id: source.snapshotId,
          stage: stage === "ALL" ? null : stage,
        })
      : null
  useEffect(() => {
    if (!request || !source) return
    let cancelled = false
    queryTicketPage(token, request).then(
      (slice) => {
        if (!cancelled) setResult({ source, request, attempt, slice })
      },
      (reason) => {
        if (cancelled) return
        if (reason instanceof AuthExpiredError) onAuthExpired(reason.message)
        else setResult({ source, request, attempt, slice: null })
      }
    )
    return () => {
      cancelled = true
    }
  }, [token, source, request, attempt, onAuthExpired])

  if (!request) {
    const local =
      stage === "ALL"
        ? items
        : items.filter((item) => item.workflowStage === stage)
    return {
      slice: paginateItems(local, page, pageSize),
      items: local,
      feedback: null,
    }
  }

  // Never show a previous patient's response (or a different stage) during navigation.
  const current =
    result?.request === request &&
    result.source === source &&
    result.attempt === attempt
      ? result
      : null
  const feedback = !current ? (
    <p className="py-4 text-center text-sm text-muted-foreground" role="status">
      {translate("正在读取工单…")}
    </p>
  ) : !current.slice ? (
    <div
      role="alert"
      className="flex items-center justify-center gap-3 py-4 text-sm"
    >
      {translate("工单暂不可用")}
      <Button
        size="sm"
        variant="outline"
        onClick={() => setAttempt((n) => n + 1)}
      >
        {translate("重试")}
      </Button>
    </div>
  ) : null
  const slice = current?.slice ?? paginateItems<MdtTicketItem>([], 1, pageSize)
  return { slice, items: slice.pageItems, feedback }
}

export function LimitedTicketHistory() {
  return (
    <p className="text-xs text-muted-foreground" role="status">
      {translate("服务端仅提供最近 30 条工单，当前列表可能不完整。")}
    </p>
  )
}
