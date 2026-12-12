export type ActivityRefreshInput = {
  now: number
  lastActivity: number
  lastRefresh: number
  visible: boolean
  blocked: boolean
  intervalMs?: number
  idleMs?: number
}

export function shouldActivityRefresh({
  now,
  lastActivity,
  lastRefresh,
  visible,
  blocked,
  intervalMs = 45_000,
  idleMs = 60_000,
}: ActivityRefreshInput): boolean {
  return (
    visible &&
    !blocked &&
    now - lastActivity <= idleMs &&
    now - lastRefresh >= intervalMs
  )
}

type ActivityRefreshOptions = {
  onRefresh: () => void
  isBlocked: () => boolean
  intervalMs?: number
  idleMs?: number
  resumeMinAgeMs?: number
}

export function startActivityRefresh({
  onRefresh,
  isBlocked,
  intervalMs = 45_000,
  idleMs = 60_000,
  resumeMinAgeMs = 15_000,
}: ActivityRefreshOptions): () => void {
  let lastActivity = Date.now()
  let lastRefresh = Date.now()
  let stopped = false

  const markActivity = () => {
    lastActivity = Date.now()
  }

  const refreshIfAllowed = () => {
    if (stopped || isBlocked()) return
    lastRefresh = Date.now()
    onRefresh()
  }

  const timer = window.setInterval(() => {
    if (stopped) return
    if (
      shouldActivityRefresh({
        now: Date.now(),
        lastActivity,
        lastRefresh,
        visible: document.visibilityState === "visible",
        blocked: isBlocked(),
        intervalMs,
        idleMs,
      })
    ) {
      refreshIfAllowed()
    }
  }, 15_000)

  const handleVisibility = () => {
    if (document.visibilityState !== "visible") return
    markActivity()
    if (Date.now() - lastRefresh >= resumeMinAgeMs) {
      refreshIfAllowed()
    }
  }

  window.addEventListener("pointerdown", markActivity, { passive: true })
  window.addEventListener("keydown", markActivity)
  window.addEventListener("scroll", markActivity, { passive: true })
  document.addEventListener("visibilitychange", handleVisibility)

  return () => {
    stopped = true
    window.clearInterval(timer)
    window.removeEventListener("pointerdown", markActivity)
    window.removeEventListener("keydown", markActivity)
    window.removeEventListener("scroll", markActivity)
    document.removeEventListener("visibilitychange", handleVisibility)
  }
}
