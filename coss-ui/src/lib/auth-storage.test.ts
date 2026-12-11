import assert from "node:assert/strict"
import test from "node:test"

import {
  AuthExpiredError,
  clearStoredAuth,
  fetchLiveDashboard,
  loginAdmin,
  readStoredAuth,
  storeAuth,
  type AuthSession,
} from "./live-data.ts"

test("admin credentials stay in session storage and clear legacy storage", () => {
  class MemoryStorage {
    data = new Map<string, string>()

    getItem(key: string) {
      return this.data.get(key) ?? null
    }

    setItem(key: string, value: string) {
      this.data.set(key, value)
    }

    removeItem(key: string) {
      this.data.delete(key)
    }

    clear() {
      this.data.clear()
    }
  }

  const session = new MemoryStorage()
  const legacy = new MemoryStorage()
  Object.defineProperty(globalThis, "sessionStorage", {
    value: session,
    configurable: true,
  })
  Object.defineProperty(globalThis, "localStorage", {
    value: legacy,
    configurable: true,
  })

  const auth: AuthSession = {
    token: ["fixture", "token"].join("-"),
    user: {
      username: "admin",
      displayName: "平台管理员",
      role: "admin",
    },
  }

  storeAuth(auth)
  const authKey = [...session.data.keys()][0]
  assert.ok(authKey)
  assert.deepEqual(readStoredAuth(), auth)
  assert.equal(legacy.getItem(authKey), null)

  session.clear()
  legacy.setItem(authKey, JSON.stringify(auth))
  assert.equal(readStoredAuth(), null)
  assert.equal(legacy.getItem(authKey), null)

  storeAuth(auth)
  legacy.setItem(authKey, JSON.stringify(auth))
  clearStoredAuth()
  assert.equal(session.getItem(authKey), null)
  assert.equal(legacy.getItem(authKey), null)

  const docAuth: AuthSession = {
    token: "t-doc",
    user: { username: "dr_li", displayName: "李哲康", role: "doctor" },
  }
  session.setItem(authKey, JSON.stringify(docAuth))
  assert.equal(readStoredAuth()?.user.role, "doctor")
  session.setItem(authKey, JSON.stringify({ token: "t", user: { username: "slp_chen", role: "slp" } }))
  assert.equal(readStoredAuth()?.user.role, "slp")
  session.setItem(authKey, JSON.stringify({ token: "t", user: { username: "rn_lin", role: "nurse" } }))
  assert.equal(readStoredAuth()?.user.role, "nurse")
  session.setItem(authKey, JSON.stringify({ token: "t", user: { username: "pat_1", role: "patient" } }))
  assert.equal(readStoredAuth(), null)
  session.setItem(authKey, JSON.stringify({ token: "t", user: { username: "doc" } }))
  assert.equal(readStoredAuth(), null)

  const failingStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError")
    },
    removeItem: () => {},
  }
  Object.defineProperty(globalThis, "sessionStorage", {
    value: failingStorage,
    configurable: true,
  })
  assert.doesNotThrow(() => storeAuth(auth))
})

test("fetchLiveDashboard throws AuthExpiredError on 401/403 and loginAdmin hides HTML 502 markup", async () => {
  const originalFetch = globalThis.fetch
  try {
    for (const status of [401, 403]) {
      globalThis.fetch = async () => new Response("", { status })
      await assert.rejects(
        () => fetchLiveDashboard("token-1"),
        (error) => error instanceof AuthExpiredError
      )
    }

    globalThis.fetch = async () =>
      new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", {
        status: 502,
        headers: { "Content-Type": "text/html" },
      })
    await assert.rejects(
      () => loginAdmin("admin", "Admin@2026"),
      (error) =>
        error instanceof Error &&
        !error.message.includes("<html>") &&
        error.message.includes("502")
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})
