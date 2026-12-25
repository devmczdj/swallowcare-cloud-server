import { expect, test, type Page } from "@playwright/test"

const preview = "/preview/?lang=zh"

async function enterCredentials(page: Page, username: string) {
  await page.locator("#admin-username").fill(username)
  await page.locator("#admin-password").fill(process.env.SWALLOWCARE_E2E_LOGIN!)
  await page.locator("#admin-consent").check()
  await page.locator("#admin-login-form button[type=submit]").click()
}

async function signIn(page: Page, url = preview, username = "dr_li") {
  await page.goto(url)
  await enterCredentials(page, username)
  await expect(page.locator("[data-app-header]")).toBeVisible()
  if (username === "dr_li" || username === "rn_lin") {
    await page.getByRole("button", { name: /确认切换|Confirm switch/ }).click()
  }
}

async function refreshWorkspace(page: Page) {
  await page.getByRole("button", { name: /个人工作台/ }).click()
  await page.getByRole("button", { name: /立即刷新/ }).click()
  await expect(page.getByRole("dialog", { name: "个人工作台" })).toBeHidden()
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
  ).toBeLessThanOrEqual(1)
}

test("Navigation adapts to resizing and remembers only manual choices", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await page.setViewportSize({ width: 1280, height: 713 })
  await signIn(page, "/preview/?lang=en")
  const sidebar = page.locator("[data-app-sidebar]")
  const menu = page.getByRole("button", { name: "Open navigation" })
  const table = page.locator('[data-slot="table-container"]').first()
  async function expectFit() {
    await expect(table).toBeVisible()
    expect(
      await table.evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBeLessThanOrEqual(1)
    expect(
      await sidebar
        .locator(".truncate")
        .evaluateAll((labels) =>
          labels
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.textContent)
        )
    ).toEqual([])
  }
  await expect(menu).toBeHidden()
  await expect(
    sidebar.getByRole("button", { name: "Collapse navigation" })
  ).toBeVisible()
  await expectFit()
  await expect(
    page.getByText("Showing 1–6 of 6 patients", { exact: true })
  ).toBeVisible()
  const filter = page.getByLabel("Filter patients", { exact: true })
  await filter.fill("#1001")
  await expect(
    page.getByText("Showing 1–1 of 1 patient", { exact: true })
  ).toBeVisible()
  await filter.clear()
  await page.setViewportSize({ width: 1280, height: 1100 })
  await expect(
    sidebar.getByRole("button", { name: "Collapse navigation" })
  ).toBeVisible()
  await page.setViewportSize({ width: 1152, height: 720 })
  await expect(sidebar).toHaveCSS("width", "72px")
  await page.setViewportSize({ width: 1024, height: 768 })
  const expand = sidebar.getByRole("button", { name: "Expand navigation" })
  const logo = expand.locator("img:visible")
  await expect(logo).toHaveCount(1)
  await expect(expand.locator("svg")).toBeHidden()
  await expand.hover()
  await expect(logo).toHaveCount(0)
  await expect(expand.locator("svg")).toBeVisible()
  await expect(page.locator('[data-slot="tooltip-popup"]')).toHaveText(
    "Expand navigation"
  )
  await table.hover()
  await expect(logo).toHaveCount(1)
  await expand.press("Tab")
  await page.keyboard.press("Shift+Tab")
  await expect(expand).toBeFocused()
  await expect(expand.locator("svg")).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(
    sidebar.getByRole("button", { name: "Collapse navigation" })
  ).toBeFocused()
  await expect(sidebar).toHaveCSS("width", "240px")
  await expectFit()
  await page.setViewportSize({ width: 1120, height: 768 })
  await expectFit()
  await page.reload()
  await expect(sidebar).toHaveCSS("width", "240px")
  await sidebar.getByRole("button", { name: "Collapse navigation" }).click()
  await page.setViewportSize({ width: 1080, height: 1920 })
  await expect(sidebar).toBeHidden()
  await menu.click()
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 713 })
  await expect(page.getByRole("dialog")).toBeHidden()
  await expect(
    sidebar.getByRole("button", { name: "Collapse navigation" })
  ).toBeVisible()
  await page.setViewportSize({ width: 640, height: 360 })
  await expect(menu).toBeVisible()
  await expect(sidebar).toBeHidden()
})

test("English triage and simulated waveform fit a 1024px workspace", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 900 })
  await page.goto("/preview/?lang=en")
  await expect(
    page.getByRole("button", { name: "Appearance: System" })
  ).toBeVisible()
  await enterCredentials(page, "dr_li")
  await page.getByRole("button", { name: /Confirm switch/ }).click()
  const row = page.getByRole("row").filter({ hasText: "#1001" })
  await expect(row).toContainText(
    "[Simulated data · for integration testing only]"
  )
  await expect(row.getByText("1 pending task", { exact: true })).toBeVisible()
  await expect(
    page.getByRole("tab", { name: /Stable follow-up/ })
  ).toBeInViewport({ ratio: 0.99 })
  expect(
    await page
      .locator('[data-slot="table-container"]')
      .first()
      .evaluate((el) => el.scrollWidth - el.clientWidth)
  ).toBeLessThanOrEqual(1)
  await row.click()
  await page
    .locator("[data-app-sidebar]")
    .getByRole("button", { name: /4-channel waveforms/i })
    .click()
  await expect(
    page.getByText(/Laryngeal elevation began 590 ms/)
  ).toContainText("HFR = 0.74")
  const channel = page.getByText("sEMG-1 suprahyoid muscles", { exact: true })
  await expect(channel).toBeVisible()
  expect(
    await channel.evaluate((el) => el.scrollWidth - el.clientWidth)
  ).toBeLessThanOrEqual(1)
  await page.getByRole("button", { name: "Expand navigation" }).click()
  const orders = page
    .locator("[data-app-sidebar]")
    .getByText("Prescriptions and tasks", { exact: true })
  await expect(orders).toBeVisible()
  expect(
    await orders.evaluate((el) => el.scrollWidth - el.clientWidth)
  ).toBeLessThanOrEqual(1)
  await expectNoHorizontalOverflow(page)
  await page.setViewportSize({ width: 1080, height: 1920 })
  await expect(
    page.getByRole("tab", { name: /4-channel waveforms/i })
  ).toHaveAttribute("aria-selected", "true")
})

test("all three public entries show the filing link before login", async ({
  page,
}) => {
  for (const url of ["/web/", "/console/", preview]) {
    await page.goto(url)
    const filing = page.getByRole("link", {
      name: "京ICP备2026092562号-1",
      exact: true,
    })
    await expect(filing).toBeVisible()
    await expect(filing).toHaveAttribute("href", "https://beian.miit.gov.cn/")
    await expect(filing).toHaveAttribute("rel", /noreferrer/)
  }
})

test("credentials stay local until consent and clear on account change", async ({
  page,
}) => {
  const requests: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST") requests.push(new URL(r.url()).pathname)
  })
  await page.goto(preview)
  const user = page.locator("#admin-username")
  const password = page.locator("#admin-password")
  const consent = page.locator("#admin-consent")
  const submit = page.locator("#admin-login-form button[type=submit]")
  await expect(page.locator("[data-app-shell]")).toHaveCount(0)
  await expect(user).toBeVisible()
  await expect(password).toBeVisible()
  await expect(consent).toBeVisible()
  await expect(submit).toHaveText("登录工作台")
  await user.fill(" dr_li ")
  await password.fill("incorrect")
  await page.getByRole("button", { name: "显示密码" }).click()
  await expect(password).toHaveAttribute("type", "text")
  await page.getByRole("button", { name: "隐藏密码" }).click()
  await submit.click()
  await expect(page.getByRole("alert")).toBeVisible()
  expect(requests).toEqual([])
  await consent.check()
  await submit.click()
  await expect(password).toHaveValue("")
  expect(requests).toEqual(["/api/v1/auth/login"])
  await password.fill("draft")
  await page.getByRole("button", { name: "显示密码" }).click()
  await user.fill("rn_lin")
  await expect(password).toHaveAttribute("type", "password")
  await expect(password).toHaveValue("")
  await expect(consent).not.toBeChecked()
})

test("location, masked search and keyboard navigation use only the loaded queue", async ({
  page,
}) => {
  await signIn(page)
  await page.getByRole("button", { name: "切换当前执业诊区" }).first().click()
  await page
    .getByRole("radio")
    .filter({ hasText: "WS-REHAB-01" })
    .last()
    .click()
  await page.getByRole("button", { name: "确认切换" }).click()
  const quick = page.getByRole("button", { name: "全局患者速搜", exact: true })
  const dialog = page.getByRole("dialog", { name: "全局临床患者速搜" })
  const input = dialog.getByRole("combobox", { name: /搜索患者编号/ })
  const rows = dialog.locator("[role=option]")
  await quick.click()
  await expect(rows).toHaveCount(3)
  const requests: string[] = []
  page.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(new URL(r.url()).pathname)
  })
  await input.fill("＃１００２")
  await expect(rows).toHaveCount(0)
  await dialog.getByRole("button", { name: "查看全部诊区" }).click()
  await expect(rows).toHaveCount(1)
  await input.dispatchEvent("keydown", {
    key: "Enter",
    isComposing: true,
    bubbles: true,
  })
  await expect(dialog).toBeVisible()
  await input.fill("Ⅰ 级")
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText("#1005")
  await input.fill("")
  await dialog.getByRole("button", { name: "全部结果与筛选" }).click()
  await expect(rows).toHaveCount(6)
  await dialog.getByLabel("按分级筛选").selectOption("II")
  await expect(rows).toHaveCount(2)
  await dialog.getByRole("button", { name: "有待办工单" }).click()
  await expect(rows).toHaveCount(0)
  await dialog.getByRole("button", { name: "重置筛选" }).click()
  await expect(rows).toHaveCount(6)
  await input.press("Escape")
  await expect(dialog).toBeHidden()
  await page.keyboard.press("/")
  await expect(rows).toHaveCount(3)
  await input.press("ArrowDown")
  const selected = await dialog.locator("[aria-selected=true]").innerText()
  expect(requests).toEqual([])
  await input.press("Enter")
  await expect(page.getByLabel("复制患者编号").first()).toBeVisible()
  await page.keyboard.press("Control+k")
  await expect(rows.first()).toContainText(selected.match(/#\d+/)![0])
  await dialog.getByRole("button", { name: "清除最近查看" }).click()
  await expect(
    dialog.getByRole("button", { name: "清除最近查看" })
  ).toHaveCount(0)
})

test("a chart returns to its filtered schedule, including on a narrow display", async ({
  page,
}) => {
  await signIn(page, preview + "&view=followups")
  const agenda = page.locator("[data-followup-agenda]")
  const patients = agenda.locator("li button")
  await expect(patients.first()).toBeVisible()
  const code = (await patients.first().innerText()).match(/#\d+/)![0]
  const query = agenda.getByRole("searchbox")
  await query.fill(code)
  await expect(patients).toHaveCount(1)
  await patients.first().click()
  await expect(page.getByLabel("复制患者编号").first()).toBeVisible()
  expect(decodeURIComponent(page.url())).not.toContain(code)
  await page.getByRole("button", { name: "返回复诊日程" }).first().click()
  await expect(query).toHaveValue(code)
  await query.fill("")
  await page.setViewportSize({ width: 360, height: 780 })
  await agenda.locator("button[aria-label*='计划复诊']").nth(3).click()
  await expect(agenda.locator("input[type=date]")).toHaveValue(
    /\d{4}-\d{2}-\d{2}/
  )
  await agenda.getByRole("button", { name: "清除日期" }).click()
  await expect(patients.first()).toBeVisible()
  await expectNoHorizontalOverflow(page)
})

test("English dark mode works with the deployed base path", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await signIn(page, "/preview/?view=followups&lang=en")
  await expect(page.locator("html")).toHaveClass(/dark/)
  await page.getByRole("button", { name: /My workspace/ }).click()
  const drawer = page.getByRole("dialog", { name: "My workspace" })
  await drawer.getByRole("button", { name: "Light", exact: true }).click()
  await expect(page.locator("html")).toHaveClass(/light/)
  await drawer.getByRole("button", { name: "System", exact: true }).click()
  await expect(page.locator("html")).toHaveClass(/dark/)
  await page.keyboard.press("Escape")
  await expect(drawer).toBeHidden()
  await expect(page.locator("[data-followup-agenda]")).toContainText("Beijing")
  await page
    .getByRole("button", { name: "Patient quick search", exact: true })
    .click()
  await page.getByRole("button", { name: "All results and filters" }).click()
  await expect(page.getByLabel("Filter by grade")).toBeVisible()
  await expectNoHorizontalOverflow(page)
})

test("older API still shows the queue without making up a schedule", async ({
  page,
}) => {
  await page.route("**/api/v1/hospital/triage**", async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    delete json.followup_timezone
    for (const patient of json.patients) delete patient.followup
    await route.fulfill({ response, json })
  })
  await signIn(page, preview + "&view=followups")
  await expect(page.getByText("当前服务端未提供复诊日程。")).toBeVisible()
  await expect(page.locator("[data-followup-agenda]")).toHaveCount(0)
  await page.getByRole("button", { name: "返回分诊队列" }).first().click()
  await expect(
    page.getByRole("heading", { name: "MDT 临床分诊队列" })
  ).toBeVisible()
})

test("a hidden mobile drawer does not block keyboard search", async ({
  page,
}) => {
  await signIn(page, preview + "&view=followups")
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator("[data-followup-agenda] li button").first().click()
  const openRx = page.getByRole("button", { name: "开处方", exact: true })
  await expect(openRx).toBeVisible()
  await page.keyboard.press("Control+k")
  await expect(
    page.getByRole("dialog", { name: "全局临床患者速搜" })
  ).toBeVisible()
  await page.keyboard.press("Escape")
  await openRx.click()
  await expect(page.locator("#rx-followup")).toBeVisible()
  await page.keyboard.press("Control+k")
  await expect(
    page.getByRole("dialog", { name: "全局临床患者速搜" })
  ).toHaveCount(0)
})

test("a local signed plan refreshes the chart and schedule in Beijing time", async ({
  page,
}) => {
  await signIn(page, preview + "&view=followups")
  const agenda = page.locator("[data-followup-agenda]")
  const row = agenda.locator("li button").filter({ hasText: "#1001" })
  await row.click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole("button", { name: "开处方", exact: true }).click()
  const dateInput = page.locator("#rx-followup")
  const submit = page.getByRole("button", { name: "签发新版本处方并同步四域" })
  const prescriptions: string[] = []
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/api/v1/hospital/prescriptions")
    )
      prescriptions.push(request.postDataJSON().followup_date)
  })
  await expect(dateInput).toHaveValue("")
  await submit.click()
  await expect(dateInput).toHaveJSProperty("required", true)
  await expect(dateInput).toHaveValue("")
  expect(
    await dateInput.evaluate(
      (field: HTMLInputElement) => field.validity.valueMissing
    )
  ).toBe(true)
  expect(prescriptions).toEqual([])
  const day = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10)
  await dateInput.fill(day + "T00:15")
  await page.getByRole("button", { name: "关闭临床工作区" }).click()
  await page.getByRole("button", { name: "继续编辑" }).click()
  await expect(dateInput).toHaveValue(day + "T00:15")
  const signed = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/hospital/prescriptions") &&
      r.request().method() === "POST"
  )
  await submit.click()
  const response = await signed
  expect(response.status()).toBe(200)
  expect(prescriptions).toEqual([day + " 00:15"])
  await expect(
    page.getByText(day + " 00:15", { exact: false }).first()
  ).toBeAttached()
  await page.getByRole("button", { name: "关闭临床工作区" }).click()
  await page.getByRole("button", { name: "返回复诊日程" }).first().click()
  await expect(row).toContainText(day)
  await expect(row).toContainText("00:15")
  await expect(row).toContainText("处方 v" + (await response.json()).version_id)
})

test("expanded results are paged, and a new search starts on page one", async ({
  page,
}) => {
  await page.route("**/api/v1/hospital/triage**", async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const extra = json.patients.map((patient: object, index: number) => ({
      ...patient,
      patient_id: 9800 + index,
      patient_code: "#" + (9800 + index),
    }))
    json.patients.push(...extra)
    await route.fulfill({ response, json })
  })
  await signIn(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole("button", { name: "全局患者速搜", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "全局临床患者速搜" })
  const rows = dialog.locator("[role=option]")
  await expect(rows).toHaveCount(5)
  await dialog.getByRole("button", { name: "全部结果与筛选" }).click()
  await expect(rows).toHaveCount(8)
  await dialog.getByRole("button", { name: "下一页" }).click()
  await expect(rows).toHaveCount(4)
  await expect(dialog.getByRole("button", { name: "下一页" })).toBeDisabled()
  await dialog.getByRole("combobox", { name: /搜索患者编号/ }).fill("#1001")
  await expect(rows).toHaveCount(1)
  await dialog.getByRole("button", { name: "清空搜索" }).click()
  await expect(dialog.getByRole("button", { name: "上一页" })).toBeDisabled()
  await expectNoHorizontalOverflow(page)
})

test("an administrator can retry a failed queue even if the registry succeeded", async ({
  page,
}) => {
  await page.route(
    "**/api/v1/hospital/triage**",
    (route) => route.fulfill({ status: 503, json: { detail: "fixture" } }),
    { times: 1 }
  )
  await signIn(page, preview + "&view=followups", "admin")
  await expect(page.locator("#dashboard-error-title")).toBeVisible()
  await expect(page.getByRole("alert")).toContainText("临床分诊")
  await expect(page.locator("#dashboard-loading-title")).toHaveCount(0)
  await page.getByRole("button", { name: "重新同步" }).click()
  await page.getByRole("button", { name: "确认切换" }).click()
  await expect(page.locator("[data-followup-agenda]")).toBeVisible()
  await expect(page.locator("#dashboard-error-title")).toHaveCount(0)
})

test("a failed ticket feed keeps the schedule usable and reloads without another chart request", async ({
  page,
}) => {
  let calls = 0
  await page.route("**/api/v1/hospital/mdt-tickets**", async (route) => {
    calls++
    if (calls === 1)
      await route.fulfill({ status: 503, json: { detail: "fixture" } })
    else await route.continue()
  })
  await signIn(page, preview + "&view=followups")
  await expect(page.getByRole("alert")).toContainText("MDT 工单")
  await page.locator("[data-followup-agenda] li button").first().click()
  await expect(page.getByLabel("复制患者编号").first()).toBeVisible()
  expect(calls).toBe(1)
  await page.getByRole("button", { name: "重新同步" }).click()
  await expect(
    page.getByRole("status").filter({ hasText: "已连接实时接口" })
  ).toBeVisible()
  expect(calls).toBe(2)
  await expect(page.getByRole("alert")).toHaveCount(0)
})

for (const status of [401, 403]) {
  test(
    "the whole workspace signs out when a clinical request returns " + status,
    async ({ page }) => {
      await signIn(page, preview, "admin")
      const connected = page
        .getByRole("status")
        .filter({ hasText: "已连接实时接口" })
      await expect(connected).toBeVisible()
      await page.route("**/api/v1/hospital/mdt-tickets**", (route) =>
        route.fulfill({ status, json: { detail: "fixture" } })
      )
      await refreshWorkspace(page)
      await expect(page.locator("#admin-username")).toBeVisible()
      await expect(page.getByRole("alert")).toContainText(
        status === 401 ? "登录已失效" : "无临床工作台访问权限"
      )
      await expect(page.locator("[data-app-shell]")).toHaveCount(0)
      await page.unrouteAll()
      await page.reload()
      await expect(page.locator("#admin-username")).toBeVisible()
    }
  )
}

test("an older task is reachable by page, stage and patient even outside the first 30", async ({
  page,
}) => {
  await signIn(page, preview + "&view=tickets", "dr_zhou")
  const main = page.getByRole("main")
  const oldest = main.getByText("PAGE-00", { exact: true })
  await expect(main.getByText("PAGE-36", { exact: true })).toBeVisible()
  await expect(main.getByText("待办 37", { exact: true })).toBeVisible()
  const next = main.getByRole("button", { name: "下一页" })
  for (let i = 1; i <= 6; i++) {
    await next.click()
    await expect(
      main.getByText("PAGE-" + String(36 - 6 * i).padStart(2, "0"), {
        exact: true,
      })
    ).toBeVisible()
  }
  await expect(oldest).toBeVisible()
  await main.getByRole("tab", { name: "待护师回访" }).click()
  await expect(main.getByRole("button", { name: "查看病历" })).toHaveCount(1)
  await expect(oldest).toBeVisible()
  await main.getByRole("button", { name: "查看病历" }).click()
  await expect(page.getByLabel("复制患者编号").first()).toBeVisible()
  await page
    .getByRole("button", { name: /处方与工单/ })
    .first()
    .click()
  await expect(oldest).toBeVisible()
  await expect(main.getByText("PAGE-36", { exact: true })).toHaveCount(0)
})

test("a scoped ticket page can retry a temporary failure without showing another location", async ({
  page,
}) => {
  await signIn(page, preview + "&view=tickets", "admin")
  await page.getByRole("radio").filter({ hasText: "WS-LAB-01" }).last().click()
  await page.getByRole("button", { name: "确认切换" }).click()
  const main = page.getByRole("main")
  await expect(main.getByText("待办 37", { exact: true })).toBeVisible()
  await expect(main.getByText("PAGE-36", { exact: true })).toBeVisible()
  await page.route(
    "**/api/v1/hospital/mdt-tickets/query",
    (route) => route.fulfill({ status: 503, json: { detail: "fixture" } }),
    { times: 1 }
  )
  await main.getByRole("tab", { name: "待护师回访" }).click()
  await expect(main.getByText("工单暂不可用")).toBeVisible()
  await expect(main.getByText("PAGE-36", { exact: true })).toHaveCount(0)
  await main.getByRole("button", { name: "重试" }).click()
  await expect(main.getByText("PAGE-00", { exact: true })).toBeVisible()
  await expect(main.getByText(/ALT-100/)).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 780 })
  await expect(page.locator("[data-app-sidebar]")).toBeHidden()
  await expectNoHorizontalOverflow(page)
})

test("a legacy queue discloses its 30-row limit", async ({ page }) => {
  await page.route("**/api/v1/hospital/mdt-tickets**", async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    delete json.pagination
    await route.fulfill({ response, json })
  })
  await signIn(page, preview + "&view=tickets", "dr_zhou")
  await expect(page.getByText(/服务端仅提供最近 30 条工单/)).toBeVisible()
  await expect(page.getByText("PAGE-36", { exact: true })).toBeVisible()
})

test("English stage tabs can scroll without widening a phone layout", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await signIn(page, "/preview/?lang=en&view=tickets", "dr_zhou")
  await expect(page.getByText("PAGE-36", { exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.getByRole("tab", { name: "Pending nurse follow-up" }).click()
  await expect(page.getByText("PAGE-00", { exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(page)
})

test("the language picker works without downloading the authenticated application", async ({
  page,
}) => {
  const scripts: string[] = []
  page.on("request", (request) => {
    if (request.resourceType() === "script")
      scripts.push(new URL(request.url()).pathname)
  })
  await page.goto(preview)
  await expect(page.locator("#admin-username")).toBeVisible()
  expect(
    scripts.filter((path) => /\/(App|language-switcher)-/.test(path))
  ).toEqual([])
  await page.getByRole("button", { name: "更改语言" }).click()
  await page.getByRole("radio", { name: "English" }).check()
  await page.getByRole("button", { name: "更改", exact: true }).click()
  await expect(page.locator("html")).toHaveAttribute("lang", "en")
  await expect(page.locator("#admin-username")).toBeVisible()
  expect(scripts.some((path) => path.includes("/App-"))).toBeFalsy()
  await enterCredentials(page, "admin")
  await expect(page.locator("[data-app-shell]")).toBeVisible()
  expect(scripts.some((path) => path.includes("/App-"))).toBeTruthy()
})

test("workspace download failure leaves a working retry and session exit", async ({
  page,
}) => {
  await page.route("**/preview/assets/App-*.js", (route) => route.abort(), {
    times: 1,
  })
  await page.goto(preview)
  await enterCredentials(page, "admin")
  await expect(page.getByRole("alert")).toContainText("工作台资源加载失败")
  await expect(page.getByRole("button", { name: "退出登录" })).toBeVisible()
  await page.getByRole("button", { name: "刷新页面" }).click()
  await expect(page.locator("[data-app-shell]")).toBeVisible()
  await expect(
    page.getByRole("status").filter({ hasText: "已连接实时接口" })
  ).toBeVisible()
})

test("restoring a chart and changing accounts clears the previous patient and history", async ({
  page,
}) => {
  await signIn(page, preview + "&view=followups")
  await page
    .locator("[data-followup-agenda] li button")
    .filter({ hasText: "#1001" })
    .click()
  await expect(page.getByLabel("复制患者编号").first()).toBeVisible()
  await page.reload()
  await expect(page.getByLabel("复制患者编号").first()).toBeVisible()
  await page
    .locator("[data-app-header]")
    .getByRole("button", { name: /李哲康/ })
    .click()
  await page.getByRole("button", { name: "退出登录" }).click()
  await expect(page.locator("#admin-username")).toBeVisible()
  expect(new URL(page.url()).search).toBe("?lang=zh")
  await enterCredentials(page, "dr_zhou")
  await page.getByRole("button", { name: "全局患者速搜", exact: true }).click()
  const search = page.getByRole("dialog", { name: "全局临床患者速搜" })
  await expect(search.locator("[role=option]")).toHaveCount(2)
  await expect(search).not.toContainText("#1001")
  await expect(search).not.toContainText("最近查看")
})

async function fixtureIdentity(page: Page, username: string) {
  const response = await page.request.post("/api/v1/auth/login", {
    data: {
      username,
      password: process.env.SWALLOWCARE_E2E_LOGIN,
      accept_consent: true,
    },
  })
  expect(response.ok()).toBe(true)
  const data = await response.json()
  return {
    headers: { Authorization: "Bearer " + data.access_token },
    patientId: data.user.default_patient_id,
  }
}

test("an open chart refreshes a patient's meal, without fetching the waveform twice", async ({
  page,
}) => {
  const { headers, patientId } = await fixtureIdentity(page, "pat_zhang")
  const path = "/api/v1/patient/" + patientId + "/checkin"
  const start = await (await page.request.get(path, { headers })).json()
  let waves = 0
  let history = 0
  page.on("request", (request) => {
    if (request.url().includes("/waveforms")) waves++
    if (request.url().includes("/checkin/history")) history++
  })
  await signIn(page, preview + "&view=followups")
  await page
    .locator("[data-followup-agenda] li button")
    .filter({ hasText: "#1001" })
    .click()
  const card = page.getByRole("region", { name: "居家打卡", exact: true })
  await expect(card).toContainText(start.checkin_date)
  await expect(card.locator("[data-meal=breakfast]")).toContainText(
    "已打卡，未填详情"
  )
  await expect(card.locator("[data-meal=dinner]")).toContainText("未打卡")
  await expect(page.getByText("客观评估前置结论")).toBeVisible()
  const initialWaves = waves
  expect(initialWaves).toBeGreaterThan(0)
  expect(history).toBe(0)
  const put = await page.request.put(path + "/meals/lunch", {
    headers,
    data: {
      patient_id: patientId,
      checkin_date: start.checkin_date,
      expected_revision: start.revision,
      effort: 1,
      signs: [0, 1],
      helper: 1,
    },
  })
  expect(put.status()).toBe(200)
  await refreshWorkspace(page)
  const lunch = card.locator("[data-meal=lunch]")
  await expect(lunch).toContainText("有点费劲")
  await expect(lunch).toContainText("清嗓 · 呛到")
  await expect(lunch).toContainText("家人协助")
  expect(waves).toBe(initialWaves)
  await card.getByRole("button", { name: "近 7 天" }).click()
  const dates = card.getByRole("group").getByRole("button")
  await expect(dates).toHaveCount(7)
  expect(history).toBe(1)
  await dates.first().click()
  await expect(lunch).toContainText("未填详情")
  await expect(card).not.toContainText("有点费劲")
  await card.getByRole("button", { name: "返回今天" }).click()
  await expect(lunch).toContainText("家人协助")
  await page.setViewportSize({ width: 360, height: 780 })
  await card.getByRole("button", { name: "近 7 天" }).click()
  await expect(dates).toHaveCount(7)
  await expectNoHorizontalOverflow(page)
  const stored = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage])
  )
  expect(stored).not.toContain(start.revision)
  expect(stored).not.toContain("meal_entries")
})

test("a family observation stays distinct as the family follows up on another meal", async ({
  page,
}) => {
  const patient = await fixtureIdentity(page, "pat_zhang")
  const family = await fixtureIdentity(page, "fam_zhang")
  const patient_id = patient.patientId
  expect(family.patientId).toBe(patient_id)
  const path = "/api/v1/patient/" + patient_id + "/checkin"
  const read = async () =>
    (await page.request.get(path, { headers: patient.headers })).json()
  const initial = await read()
  const checkin_date = initial.checkin_date
  const observation = await page.request.put(
    path + "/family-observations/dinner",
    {
      headers: family.headers,
      data: {
        patient_id,
        checkin_date,
        expected_revision: initial.revision,
        effort: null,
        helper: 2,
        signs: [0],
      },
    }
  )
  expect(observation.status()).toBe(200)
  const request = await page.request.put(path + "/meals/lunch", {
    headers: patient.headers,
    data: {
      patient_id,
      checkin_date,
      expected_revision: (await observation.json()).revision,
      effort: 1,
      helper: 0,
      signs: [2],
      request_family_followup: true,
    },
  })
  expect(request.status()).toBe(200)
  const alert = (await request.json()).meal_entries.lunch.family_followup
  await signIn(page, preview + "&view=followups")
  await page
    .locator("[data-followup-agenda] li button")
    .filter({ hasText: "#1001" })
    .click()
  const card = page.locator("[data-home-checkin]")
  const dinner = card.locator("[data-meal=dinner]")
  const lunch = card.locator("[data-meal=lunch]")
  await expect(dinner).toContainText("家属观察")
  await expect(dinner).toContainText("费力程度未自述")
  await expect(dinner).toContainText("清嗓")
  await expect(dinner).not.toContainText("不费劲")
  await expect(lunch).toContainText("待家属跟进")
  for (const [action, label] of [
    ["claim", "家属跟进中"],
    ["resolve", "家属已处理"],
  ]) {
    const result = await page.request.post(
      "/api/v1/family/alerts/" + alert.alert_id + "/action",
      {
        headers: family.headers,
        data: {
          patient_id,
          action,
          resolution_note: action === "resolve" ? "家属备注测试" : "",
        },
      }
    )
    expect(result.status()).toBe(200)
    await refreshWorkspace(page)
    await expect(lunch).toContainText(label)
  }
  expect((await read()).meal_entries.lunch.family_followup.status).toBe(
    "RESOLVED"
  )
  await page.setViewportSize({ width: 360, height: 780 })
  await card.getByRole("button", { name: "近 7 天" }).click()
  await expect(lunch).toContainText("家属已处理")
  await expect(card).not.toContainText("家属备注测试")
  await expect(dinner).toContainText("家属观察")
  await expectNoHorizontalOverflow(page)
})

test("home check-ins work without a workstation session, with retry and English narrow layout", async ({
  page,
}) => {
  await page.route("**/api/v1/hospital/patients/*/assessment*", (route) =>
    route.fulfill({ status: 404, json: {} })
  )
  let count = 0
  await page.route("**/api/v1/patient/*/checkin/history*", (route) => {
    if (++count === 1) return route.fulfill({ status: 503, json: {} })
    return route.continue()
  })
  await page.emulateMedia({ colorScheme: "dark" })
  await signIn(page, "/preview/?lang=en&view=followups")
  await page
    .locator("[data-followup-agenda] li button")
    .filter({ hasText: "#1001" })
    .click()
  const card = page.getByRole("region", { name: "Home check-ins", exact: true })
  await expect(card).toContainText("Breakfast")
  await expect(card).toContainText("Checked in, no details")
  await page.setViewportSize({ width: 390, height: 844 })
  await card.getByRole("button", { name: "Past 7 days" }).click()
  await expect(card).toContainText("Check-ins unavailable")
  await card.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(card.getByRole("group").getByRole("button")).toHaveCount(7)
  await expectNoHorizontalOverflow(page)
})

test("a legacy chart does not manufacture missing daily records", async ({
  page,
}) => {
  await page.route("**/api/v1/hospital/patients/*/profile", async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    delete data.today_checkin
    delete data.home_adherence.ctar_sets_target
    delete data.home_adherence.target_version
    await route.fulfill({ response, json: data })
  })
  await signIn(page, preview + "&view=followups")
  await page
    .locator("[data-followup-agenda] li button")
    .filter({ hasText: "#1001" })
    .click()
  await expect(page.getByText("居家打卡与处方预览")).toBeVisible()
  await expect(page.locator("[data-home-checkin]")).toHaveCount(0)
})

test("a family message can be answered once even if the close acknowledgement is lost", async ({
  page,
}) => {
  const { headers, patientId } = await fixtureIdentity(page, "fam_zhang")
  const sent = await page.request.post("/api/v1/family/nurse-message", {
    headers,
    data: {
      patient_id: patientId,
      content_text: "联调留言，请核对今天的打卡。",
      client_message_id: "family_e2e_one",
    },
  })
  expect(sent.ok()).toBe(true)
  const ticket = await sent.json()
  const bodyIds: string[] = []
  const routePath = "/api/v1/hospital/mdt-tickets/" + ticket.alert_id + "/reply"
  await page.route("**" + routePath, async (route) => {
    const form = route.request().postDataJSON()
    expect(form.patient_id).toBe(patientId)
    bodyIds.push(form.client_message_id)
    const actual = await route.fetch()
    expect(actual.status()).toBe(200)
    if (bodyIds.length === 1) {
      await route.fulfill({ status: 503, json: { detail: "联调回执中断" } })
    } else {
      expect((await actual.json()).replayed).toBe(true)
      await route.fulfill({ response: actual })
    }
  })
  await signIn(page, preview + "&view=tickets", "rn_lin")
  const row = page
    .locator("[data-ticket-row]")
    .filter({ hasText: ticket.mdt_ticket_code })
  await row.getByRole("button", { name: "回访回复" }).click()
  const drawer = page.locator("[data-ticket-conversation]")
  await expect(drawer).toContainText("联调留言，请核对今天的打卡。")
  const input = drawer.locator("#ticket-reply")
  await expect(input).toHaveValue("")
  const send = drawer.getByRole("button", { name: "发送回访留言" })
  await input.fill("   ")
  await expect(send).toBeDisabled()
  const message = "今天的打卡记录已收到。"
  await input.fill(message)
  await drawer.getByRole("checkbox").check()
  await send.click()
  await expect(drawer.getByRole("alert")).toContainText("联调回执中断")
  await expect(input).toHaveValue(message)
  await send.click()
  await expect(drawer).toHaveCount(0)
  expect(bodyIds[0]).toMatch(/^[a-z0-9-]{36}$/)
  expect(bodyIds).toEqual([bodyIds[0], bodyIds[0]])
  const chat = await page.request.get(
    "/api/v1/family/" +
      patientId +
      "/followup-and-chat?alert_id=" +
      ticket.alert_id,
    { headers }
  )
  const data = await chat.json()
  expect(data.nurse_messages).toHaveLength(2)
  expect(data.nurse_messages[1].content_text).toBe(message)
  await expect(row).toContainText("已闭环")
  await page.setViewportSize({ width: 360, height: 780 })
  await row.getByRole("button", { name: "查看回访" }).click()
  await expect(drawer.getByRole("list")).toContainText(message)
  await expect(input).toHaveCount(0)
  await expect(send).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
})

test("a ticket reply stays empty after earlier messages and a history retry", async ({
  page,
}) => {
  const { headers, patientId } = await fixtureIdentity(page, "fam_zhang")
  const nurse = await fixtureIdentity(page, "rn_lin")
  const sent = await page.request.post("/api/v1/family/nurse-message", {
    headers,
    data: {
      patient_id: patientId,
      content_text: "联调留言二",
      client_message_id: "family_e2e_two",
    },
  })
  const ticket = await sent.json()
  const path = "/api/v1/hospital/mdt-tickets/" + ticket.alert_id
  expect(
    (
      await page.request.post(path + "/reply", {
        headers: nurse.headers,
        data: {
          patient_id: patientId,
          reply_text: "已收到您的上一条留言。",
          close_ticket: false,
        },
      })
    ).ok()
  ).toBe(true)
  let attempts = 0
  await page.route("**" + path + "/messages", async (route) => {
    if (++attempts === 1) return route.fulfill({ status: 503, json: {} })
    await route.continue()
  })
  await signIn(page, preview + "&view=tickets")
  const row = page
    .locator("[data-ticket-row]")
    .filter({ hasText: ticket.mdt_ticket_code })
  await row.getByRole("button", { name: "回访回复" }).click()
  const drawer = page.locator("[data-ticket-conversation]")
  await drawer.getByRole("button", { name: "重试" }).click()
  await expect(drawer.getByRole("list")).toContainText("已收到您的上一条留言。")
  await expect(drawer.locator("#ticket-reply")).toHaveValue("")
  await expect(
    drawer.getByRole("button", { name: "发送回访留言" })
  ).toBeDisabled()
})

test("a service without the conversation endpoint cannot accept an unverified reply", async ({
  page,
}) => {
  let posts = 0
  await page.route("**/hospital/mdt-tickets/*/messages", (route) =>
    route.fulfill({ status: 404, json: { detail: "Not Found" } })
  )
  await page.route("**/hospital/mdt-tickets/*/reply", async (route) => {
    posts += 1
    await route.abort()
  })
  await signIn(page, preview + "&view=tickets", "rn_lin")
  await page
    .locator("[data-ticket-row]")
    .getByRole("button", { name: "回访回复" })
    .first()
    .click()
  const drawer = page.locator("[data-ticket-conversation]")
  await expect(drawer).toContainText("已暂停发送")
  await expect(drawer.locator("#ticket-reply")).toHaveCount(0)
  await expect(
    drawer.getByRole("button", { name: "发送回访留言" })
  ).toHaveCount(0)
  expect(posts).toBe(0)
})

test("language changes preserve the hospital, six patient IDs and open chart", async ({
  page,
}) => {
  const queue = "/preview/?view=triage&lang="
  await signIn(page, queue + "en", "admin")
  await page
    .getByRole("radio")
    .filter({ hasText: /South China Rehab Center|华南康复随访中心/ })
    .first()
    .click()
  await page.getByRole("button", { name: "Confirm switch" }).click()
  const ids = ["#1001", "#1002", "#1003", "#1004", "#1005", "#1006"]
  const codes = page.locator("tbody").getByText(/^#\d+$/)
  async function expectSamePatients() {
    await expect(codes).toHaveCount(6)
    expect((await codes.allTextContents()).sort()).toEqual(ids)
  }
  await expectSamePatients()
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("swallowcare.cossUi.location")
    )
  ).toBe("hospital:华南康复随访中心 · 吞咽康复科")
  for (const lang of ["zh", "en"]) {
    await page.goto(queue + lang)
    await expectSamePatients()
  }
  // Older portfolio builds saved the displayed English title.
  const title = await page
    .getByRole("button", { name: "Change practice location" })
    .getAttribute("title")
  await page.evaluate(
    (label) =>
      sessionStorage.setItem(
        "swallowcare.cossUi.location",
        "hospital:" + label
      ),
    title
  )
  await page.locator("tbody").getByText("#1001", { exact: true }).click()
  await expect(page).toHaveURL(/patient=\d+/)
  const chart = new URL(page.url())
  for (const lang of ["zh", "en"]) {
    chart.searchParams.set("lang", lang)
    await page.goto(chart.href)
    await expect(
      page.getByLabel(/复制患者编号|Copy patient ID/).first()
    ).toContainText("#1001")
    await expect(
      page.getByRole("button", {
        name: /切换当前执业诊区|Change practice location/,
      })
    ).toHaveAttribute("title", /South China Rehab Center|华南康复随访中心/)
  }
})
