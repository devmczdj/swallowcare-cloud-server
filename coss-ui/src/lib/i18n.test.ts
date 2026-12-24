import assert from "node:assert/strict"
import test from "node:test"

import {
  getLocaleDisplayName,
  i18n,
  normalizeLocale,
  translate,
} from "../i18n.ts"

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
    assert.equal(translate("更新您的默认语言环境"), "Update your default locale")
    assert.equal(
      translate("取消选中此项仅可更改本次会话的语言。"),
      "Leave this unchecked to change language for this session only"
    )
    assert.equal(translate("共 {{count}} 条", { count: 6 }), "共 6 条")
  } finally {
    await i18n.changeLanguage("zh")
  }
})
