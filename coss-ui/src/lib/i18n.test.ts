import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import ts from "typescript"

import {
  getLocaleDisplayName,
  hasLocalePreferenceChange,
  i18n,
  normalizeLocale,
  translate,
} from "../i18n.ts"
import { enMessages } from "../locales/en.ts"
import { apiErrorMessage, loginWebUser } from "./live-data.ts"
import { formatLocalizedCtarSummary } from "./clinical-data.ts"

test("locale normalization and OpenMRS-compatible labels", () => {
  assert.equal(normalizeLocale("zh-CN"), "zh")
  assert.equal(normalizeLocale("zh_TW"), "zh")
  assert.equal(normalizeLocale("en-US"), "en")
  assert.equal(normalizeLocale("fr"), null)
  assert.equal(getLocaleDisplayName("zh"), "中文")
  assert.equal(getLocaleDisplayName("en"), "English")
})

test("Chinese source fallback interpolates and English uses OpenMRS verbatim strings", async () => {
  try {
    await i18n.changeLanguage("zh")
    assert.equal(translate("取消"), "取消")
    assert.equal(translate("共 {{count}} 条", { count: 6 }), "共 6 条")

    await i18n.changeLanguage("en")
    assert.equal(translate("取消"), "Cancel")
    assert.equal(translate("更改语言"), "Change language")
    assert.equal(
      translate("更新您的默认语言环境"),
      "Update your default locale"
    )
    assert.equal(
      translate("取消选中此项仅可更改本次会话的语言。"),
      "Leave this unchecked to change language for this session only"
    )
    assert.equal(translate("共 {{count}} 条", { count: 6 }), "共 6 条")
  } finally {
    await i18n.changeLanguage("zh")
  }
})

test("temporary session language can be promoted to saved default (review #5)", () => {
  assert.equal(
    hasLocalePreferenceChange({
      selected: "en",
      saveAsDefault: true,
      current: "en",
      savedDefault: "zh",
      sessionLocale: "en",
    }),
    true
  )
  assert.equal(
    hasLocalePreferenceChange({
      selected: "zh",
      saveAsDefault: true,
      current: "zh",
      savedDefault: "zh",
      sessionLocale: null,
    }),
    false
  )
  assert.equal(
    hasLocalePreferenceChange({
      selected: "zh",
      saveAsDefault: false,
      current: "zh",
      savedDefault: "en",
      sessionLocale: null,
    }),
    true
  )
})

test("API validation and auth errors localize in English and stay Chinese in zh", async () => {
  try {
    await i18n.changeLanguage("en")
    assert.equal(
      apiErrorMessage(401, { detail: "账号或密码错误" }, ""),
      "Invalid username or password"
    )
    assert.equal(apiErrorMessage(401, {}, ""), "Invalid username or password")
    await i18n.changeLanguage("zh")
    assert.equal(
      apiErrorMessage(401, { detail: "账号或密码错误" }, ""),
      "账号或密码错误"
    )
  } finally {
    await i18n.changeLanguage("zh")
  }
})

test("login 401 shows credential error instead of session-expired message", async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ detail: "账号或密码错误" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      })) as typeof fetch
    await i18n.changeLanguage("en")
    await assert.rejects(loginWebUser("dr_li", "wrong"), (err: unknown) => {
      assert.ok(err instanceof Error)
      assert.equal(err.name, "Error")
      assert.equal(err.message, "Invalid username or password")
      return true
    })
    await i18n.changeLanguage("zh")
    await assert.rejects(loginWebUser("dr_li", "wrong"), /账号或密码错误/)
  } finally {
    globalThis.fetch = originalFetch
    await i18n.changeLanguage("zh")
  }
})

test("CTAR summary localizes numbers while preserving unknown text", async () => {
  try {
    await i18n.changeLanguage("zh")
    assert.equal(
      formatLocalizedCtarSummary("每日 3 组 × 5 次（保持 5s）"),
      "每日 3 组 × 5 次（保持 5s）"
    )
    await i18n.changeLanguage("en")
    assert.equal(
      formatLocalizedCtarSummary("每日 3 组 × 5 次（保持 5s）"),
      "3 sets × 5 reps daily (hold 5 s)"
    )
    assert.equal(formatLocalizedCtarSummary("custom"), "custom")
  } finally {
    await i18n.changeLanguage("zh")
  }
})

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1].trim()).sort()
}

test("all literal translate() keys have complete, non-Chinese English messages (review #9)", () => {
  const srcDir = path.resolve(import.meta.dirname, "..")
  const literalKeys = new Set<string>()

  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== "ui") walk(full)
        continue
      }
      if (!/\.(ts|tsx)$/.test(entry.name) || entry.name.includes(".test."))
        continue
      const code = fs.readFileSync(full, "utf8")
      const sf = ts.createSourceFile(
        full,
        code,
        ts.ScriptTarget.Latest,
        true,
        entry.name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
      )
      function visit(node: ts.Node): void {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "translate" &&
          node.arguments[0] &&
          ts.isStringLiteral(node.arguments[0])
        ) {
          literalKeys.add(node.arguments[0].text)
        }
        ts.forEachChild(node, visit)
      }
      visit(sf)
    }
  }

  walk(srcDir)
  assert.ok(
    literalKeys.size >= 700,
    `expected full app key extraction, got ${literalKeys.size}`
  )

  const missing: string[] = []
  const badPlaceholders: string[] = []
  for (const key of literalKeys) {
    const value = enMessages[key]
    if (
      typeof value !== "string" ||
      !value.trim() ||
      /[\u4e00-\u9fff]/.test(value)
    ) {
      missing.push(key)
      continue
    }
    if (placeholders(key).join("|") !== placeholders(value).join("|")) {
      badPlaceholders.push(key)
    }
  }

  assert.deepEqual(missing, [], `Missing English keys (${missing.length})`)
  assert.deepEqual(
    badPlaceholders,
    [],
    `Placeholder mismatch (${badPlaceholders.length})`
  )

  const reviewRequired: Record<string, string> = {
    临床分诊: "Clinical triage",
    搜患者: "Find a patient",
    高危待处理: "High-risk cases",
    评估报告: "Assessment reports",
    设备管理: "Device management",
    原始文件: "Raw data files",
    退出登录: "Log out",
    登录工作台: "Log in to workspace",
    当前账号: "Current account",
    执业诊区: "Practice location",
  }
  for (const [key, expected] of Object.entries(reviewRequired)) {
    assert.equal(enMessages[key], expected, `review string for ${key}`)
  }
})
