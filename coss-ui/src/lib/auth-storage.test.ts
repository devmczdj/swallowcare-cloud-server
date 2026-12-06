import assert from "node:assert/strict"
import test from "node:test"

import {
  clearStoredAuth,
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
})
