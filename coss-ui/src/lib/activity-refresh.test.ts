import assert from "node:assert/strict"
import test from "node:test"

import { shouldActivityRefresh } from "./activity-refresh.ts"

test("activity refresh pauses when idle or blocked and resumes on activity", () => {
  const base = {
    now: 100_000,
    lastActivity: 95_000,
    lastRefresh: 50_000,
    visible: true,
    blocked: false,
  }

  assert.equal(shouldActivityRefresh(base), true)
  assert.equal(
    shouldActivityRefresh({ ...base, blocked: true }),
    false
  )
  assert.equal(
    shouldActivityRefresh({ ...base, visible: false }),
    false
  )
  assert.equal(
    shouldActivityRefresh({
      ...base,
      lastActivity: 20_000,
      now: 100_000,
    }),
    false
  )
  assert.equal(
    shouldActivityRefresh({
      ...base,
      lastRefresh: 90_000,
      now: 100_000,
    }),
    false
  )
})
