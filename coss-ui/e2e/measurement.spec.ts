import { expect, test, type Page } from "@playwright/test"
import { installMeasurements } from "./measurement-fixture.ts"

async function login(page: Page, lang = "zh", user = "dr_li") {
  await page.goto("/preview/?lang=" + lang + "&view=triage")
  await page.locator("#admin-username").fill(user)
  await page.locator("#admin-password").fill(process.env.SWALLOWCARE_E2E_LOGIN!)
  await page.locator("#admin-consent").check()
  await page.locator("#admin-login-form button[type=submit]").click()
  await page.getByRole("button", { name: /确认切换|Confirm switch/ }).click()
}
const report = (page: Page) => page.locator("[data-measurement-report]")
const printed = (page: Page) => page.locator("[data-measurement-print]")
const professional = (page: Page) =>
  page.getByRole("button", { name: /专业阅览|Professional view/ })
const back = (page: Page) =>
  page.getByRole("button", { name: /返回文字报告|Back to text report/ })
const record = (page: Page, id: number) =>
  page.locator(`[data-measurement-history] [data-session="${id}"]`)
const triageRow = (page: Page, code = "#1001") =>
  page.getByRole("row").filter({ hasText: code }).first()
const noOverflow = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  ).toBeLessThanOrEqual(1)

// Wait for outstanding intercepted responses before Playwright disposes the page.
test.afterEach(async ({ page }, info) => {
  if (info.status === "passed" && !page.isClosed())
    await page.unrouteAll({ behavior: "wait" })
})

// An opt-in, headed preview using only the disposable Playwright backend.
const preview = process.env.SWALLOWCARE_MEASUREMENT_PREVIEW
if (preview === "zh" || preview === "en") {
  test("Local measurement preview", async ({ page, headless }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await installMeasurements(page, preview)
    await login(page, preview)
    await triageRow(page, "A01").click()
    await expect(report(page)).toContainText("A01-1225")
    if (!headless) {
      // Only the interactive portion is open-ended. Startup failures should time out.
      test.setTimeout(0)
      await page.waitForEvent("close", { timeout: 0 })
    }
  })
}

test("A01: select, compare, inspect four channels, return and print only the selected measurement", async ({
  page,
}) => {
  const writes: string[] = []
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/hospital/"))
      writes.push(request.url())
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  await installMeasurements(page)
  await login(page)
  await triageRow(page, "A01").click()
  const panel = report(page)
  await expect(panel).toContainText("单次饮水 5 mL")
  await expect(panel).toContainText("平均时长减少 0.10 秒")
  await expect(panel).toContainText("暂时无法判断吞咽能力是否改善")
  await expect(panel.locator("tbody tr").first().locator("td")).toHaveText([
    "1.10",
    "1.20",
    "−0.10",
  ])
  await expect(panel.locator("tbody tr").last().locator("td")).toHaveText([
    "4",
    "5",
    "−1",
  ])
  await expect(panel.locator("table")).toBeInViewport({ ratio: 1 })
  await expect(panel.locator("figure")).toHaveCount(0)
  await expect(record(page, 5)).toContainText("质量不足")
  await expect(record(page, 4)).toContainText("任务不同")
  await expect(record(page, 3)).toContainText("上次可比")
  await record(page, 5).click()
  await expect(panel).toContainText("本次未提供测量结果")
  await expect(
    panel.getByRole("button", { name: "打印文字报告" })
  ).toBeDisabled()
  await expect(panel).not.toContainText("1.10")
  await record(page, 3).click()
  await expect(panel).toContainText("这是首次测量，暂无历史对比")
  await expect(panel).not.toContainText("A01-1225")
  await professional(page).click()
  await expect(page.locator("[data-professional-heading]")).toContainText(
    "A01-1218"
  )
  await expect(page.getByText("本次未提供波形", { exact: true })).toBeVisible()
  await expect(page.locator("canvas")).toHaveCount(0)
  await back(page).click()
  await expect(record(page, 3)).toHaveAttribute("aria-current", "true")
  await record(page, 6).click()
  await professional(page).click()
  await expect(page.locator("[data-professional-heading]")).toContainText(
    "A01-1225"
  )
  await expect(page.locator("canvas")).toHaveAttribute(
    "aria-label",
    /A01-1225-C1/
  )
  await page
    .getByRole("group", { name: "波形切片选择" })
    .getByRole("button")
    .nth(1)
    .click()
  await expect(page.locator("canvas")).toHaveAttribute(
    "aria-label",
    /A01-1225-C2/
  )
  const clips = page.getByRole("button", { name: "切片编号" })
  await clips.click()
  await expect(page.locator("#measurement-clip-index li").nth(1)).toContainText(
    "A01-1225-C2"
  )
  await clips.click()
  await expect(page.locator("canvas")).toHaveAttribute(
    "aria-label",
    /A01-1225-C2/
  )
  await back(page).click()
  await expect(record(page, 6)).toHaveAttribute("aria-current", "true")
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.printed =
        document.querySelector("[data-measurement-print]")?.textContent ?? ""
    }
  })
  await panel.getByRole("button", { name: "打印文字报告" }).click()
  await expect(page.locator("body")).toHaveAttribute("data-printed", /A01-1225/)
  await page.emulateMedia({ media: "print" })
  await expect(printed(page)).toBeVisible()
  await expect(printed(page)).toContainText("模拟数据")
  await expect(printed(page)).toContainText("A01-1218")
  await expect(printed(page)).toContainText("待复核")
  await expect(printed(page)).not.toContainText(/A01-1223|A01-1221|处方|病历/)
  await expect(
    page.locator(
      "button:visible,canvas:visible,svg:visible,nav:visible,[data-app-header]:visible"
    )
  ).toHaveCount(0)
  const pdf = await page.pdf({ format: "A4", preferCSSPageSize: true })
  expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)).toHaveLength(1)
  await page.emulateMedia({ media: "screen" })
  await expect(panel).toContainText("A01-1225")
  expect(writes).toEqual([])
})

test("English dark mode, narrow layouts and bilingual print keep the controls and units accessible", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await page.setViewportSize({ width: 1440, height: 900 })
  await installMeasurements(page, "en")
  await login(page, "en")
  await triageRow(page, "A01").click()
  const panel = report(page)
  await expect(panel).toContainText("decreased by 0.10 seconds")
  await expect(panel).toContainText("Dec 18")
  await expect(panel).not.toContainText(/[\u4e00-\u9fff]/)
  await expect(panel.locator("table")).toBeInViewport({ ratio: 1 })
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await noOverflow(page)
    await expect(
      panel.getByRole("button", { name: "Print text report" })
    ).toBeVisible()
    await professional(page).click()
    await expect(page.locator("canvas")).toBeVisible()
    await noOverflow(page)
    await back(page).click()
    await expect(panel).toContainText("A01-1225")
  }
  await page.getByRole("button", { name: "Switch record" }).click()
  await expect(record(page, 3)).toBeInViewport()
  await record(page, 3).click()
  await expect(panel).toContainText("First measurement")
  await page.emulateMedia({ media: "print" })
  await expect(printed(page)).toContainText("Simulated data")
  await expect(printed(page)).toContainText("A01-1218")
  await expect(printed(page)).not.toContainText("A01-1225")
})

test("a nurse's historical summary never borrows the most recent assessment", async ({
  page,
}) => {
  const requests: string[] = []
  page.on("request", (r) => {
    if (/assessment|waveforms/.test(r.url())) requests.push(r.url())
  })
  await login(page, "zh", "rn_lin")
  await triageRow(page).click()
  await expect(report(page)).toContainText("缺少任务或测量条件，暂无法比较")
  await expect(page.getByText("客观评估前置结论")).toBeVisible()
  await record(page, 5).click()
  await expect(report(page)).toContainText("SC-1001-02")
  await expect(page.getByText("客观评估前置结论")).toHaveCount(0)
  await expect(printed(page)).not.toContainText("SC-1001-03")
  await professional(page).click()
  await expect(page.getByText("本次未提供波形", { exact: true })).toBeVisible()
  await back(page).click()
  await expect(record(page, 5)).toHaveAttribute("aria-current", "true")
  expect(
    requests.some(
      (s) => s.includes("session_id=") || s.includes("professional=true")
    )
  ).toBe(false)
  await record(page, 6).click()
  await professional(page).click()
  await expect(page.locator("canvas")).toBeVisible()
  await expect(page.getByLabel("切片复核备注")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "临床定稿签发" })).toHaveCount(
    0
  )
})

test("triage shortcut retains professional permissions and can return through the report to the list", async ({
  page,
}) => {
  await login(page)
  await triageRow(page).getByRole("button", { name: "展开患者速览" }).click()
  await page.getByRole("button", { name: "看四通道示波" }).click()
  await expect(page.locator("canvas")).toHaveAttribute(
    "aria-label",
    /CLIP-1001/
  )
  await expect(page.getByLabel("切片复核备注")).toBeVisible()
  await expect(page.getByRole("button", { name: "临床定稿签发" })).toBeVisible()
  await back(page).click()
  await expect(report(page)).toContainText("SC-1001-03")
  await page
    .locator("[data-app-sidebar]")
    .getByRole("button", { name: /返回分诊/ })
    .click()
  await expect(triageRow(page)).toBeVisible()
})

test("late responses from an earlier selection cannot replace the report, print or waveform", async ({
  page,
}) => {
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  let delayed = 0
  await page.route(
    /\/(sessions\/6\/waveforms|patients\/1\/assessment\?session_id=6)/,
    async (route) => {
      const response = await route.fetch()
      ++delayed
      await hold
      await route.fulfill({ response })
    }
  )
  await login(page)
  await triageRow(page).click()
  await expect.poll(() => delayed).toBe(2)
  await record(page, 5).click()
  await expect(report(page)).toContainText("SC-1001-02")
  await professional(page).click()
  await expect(page.getByText("本次未提供波形", { exact: true })).toBeVisible()
  const oldWave = page.waitForResponse((r) =>
    r.url().includes("/sessions/6/waveforms")
  )
  const oldAssessment = page.waitForResponse((r) =>
    r.url().includes("/assessment?session_id=6")
  )
  release()
  await Promise.all([oldWave, oldAssessment])
  await expect(page.locator("canvas")).toHaveCount(0)
  await expect(printed(page)).toContainText("SC-1001-02")
  await expect(printed(page)).not.toContainText("SC-1001-03")
  await back(page).click()
  await expect(report(page)).toContainText("SC-1001-02")
  await expect(
    page.getByText("SC-1001-03", { exact: true }).filter({ visible: true })
  ).toHaveCount(1)
})

test("a late profile after switching via search cannot populate another person's screen or print", async ({
  page,
}) => {
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route("**/hospital/patients/1/profile", async (route) => {
    const response = await route.fetch()
    await hold
    await route.fulfill({ response })
  })
  await login(page)
  const started = page.waitForRequest("**/hospital/patients/1/profile")
  await triageRow(page).click()
  await started
  await page.keyboard.press("Control+k")
  const dialog = page.getByRole("dialog", { name: "全局临床患者速搜" })
  await dialog.getByRole("combobox").fill("#1003")
  await dialog.getByRole("option").filter({ hasText: "#1003" }).first().click()
  await expect(report(page)).toContainText("SC-1003")
  const responded = page.waitForResponse("**/hospital/patients/1/profile")
  release()
  await responded
  await expect(page.getByLabel("复制患者编号").first()).toContainText("#1003")
  await expect(printed(page)).toContainText("SC-1003")
  await expect(printed(page)).not.toContainText("1001")
  await professional(page).click()
  await expect(page.locator("canvas")).toHaveAttribute(
    "aria-label",
    /CLIP-1003/
  )
})

test("unverified samples are hidden and unknown metadata cannot produce a comparison", async ({
  page,
}) => {
  await page.route("**/hospital/sessions/*/waveforms*", async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    data.patient_code = "#1002"
    await route.fulfill({ response, json: data })
  })
  await page.route("**/hospital/patients/*/assessment*", async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    data.session_id = 55
    await route.fulfill({ response, json: data })
  })
  await login(page)
  await triageRow(page).click()
  await expect(report(page)).toContainText("缺少任务或测量条件")
  await expect(page.getByText(/无法确认评估与本次测量/)).toBeVisible()
  await expect(printed(page)).not.toContainText("AI 初筛待复核")
  await professional(page).click()
  await expect(page.getByText(/无法确认波形与本次测量/)).toBeVisible()
  await expect(page.locator("canvas")).toHaveCount(0)
  await expect(page.getByLabel("切片复核备注")).toHaveCount(0)
})

test("results remain available after a waveform error, never fabricating data on profile failure", async ({
  page,
}) => {
  await page.route(
    "**/hospital/patients/1/profile",
    (route) => route.fulfill({ status: 503, json: {} }),
    { times: 1 }
  )
  await page.route("**/hospital/sessions/*/waveforms*", (route) =>
    route.fulfill({ status: 503, json: {} })
  )
  await login(page)
  await triageRow(page).click()
  await expect(
    page.getByRole("button", { name: "重试", exact: true })
  ).toBeVisible()
  await expect(report(page)).toHaveCount(0)
  await page.getByRole("button", { name: "重试", exact: true }).click()
  await expect(report(page)).toContainText("SC-1001-03")
  await expect(page.getByText("客观评估前置结论")).toBeVisible()
  await professional(page).click()
  await expect(page.getByText(/波形加载失败/)).toBeVisible()
  await expect(printed(page)).toContainText("SC-1001-03")
  await expect(page.locator("canvas")).toHaveCount(0)
})

test("three matches show a trend; selecting an older match excludes later data and preserves true zeros", async ({
  page,
}) => {
  const rows = await installMeasurements(page)
  Object.assign(rows[2], {
    task_code: "water.single",
    task_label: "单次饮水",
    dose_ml: 5,
  })
  Object.assign(rows[1], { valid_event_count: 0, mean_event_duration_s: 0 })
  await login(page)
  await triageRow(page, "A01").click()
  const trend = report(page).locator("[data-measurement-trend]")
  await expect(trend.locator("circle")).toHaveCount(3)
  await expect(trend.locator("line")).toHaveCount(1)
  await record(page, 4).click()
  await expect(trend).toHaveCount(0)
  await expect(report(page)).toContainText("减少 0.25 秒")
  await record(page, 5).click()
  await expect(report(page)).toContainText("有效记录 0 次")
  await expect(report(page)).toContainText("0.00 秒")
  await expect(report(page)).not.toContainText("减少")
})

test("empty history never requests an assessment or supplies a printable conclusion", async ({
  page,
}) => {
  const details: string[] = []
  page.on("request", (r) => {
    if (/assessment|waveforms/.test(r.url())) details.push(r.url())
  })
  await page.route("**/hospital/patients/1/profile", async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    data.session_history = []
    await route.fulfill({ response, json: data })
  })
  await login(page)
  await triageRow(page).click()
  await expect(report(page)).toContainText("暂无测量数据，不能生成报告")
  await expect(
    report(page).getByRole("button", { name: "打印文字报告" })
  ).toHaveCount(0)
  await expect(printed(page)).toContainText("暂无可打印")
  await expect(page.locator("[data-measurement-summary]")).toHaveCount(0)
  expect(details).toEqual([])
})

test("refreshing a removed measurement never replaces it with the newest one", async ({
  page,
}) => {
  const records = await installMeasurements(page)
  await login(page)
  await triageRow(page, "A01").click()
  await record(page, 3).click()
  await expect(report(page)).toContainText("A01-1218")
  records.pop()
  await page.getByRole("button", { name: /个人工作台/ }).click()
  await page.getByRole("button", { name: /立即刷新/ }).click()
  await expect(report(page)).toContainText("无法确认所选记录")
  await expect(report(page)).not.toContainText("A01-1225")
  await expect(printed(page)).toContainText("暂无可打印")
  await expect(professional(page)).toHaveCount(0)
  await record(page, 6).click()
  await expect(report(page)).toContainText("A01-1225")
  await expect(report(page)).not.toContainText("减少 0.10 秒")
})

test("a missing channel or missing samples do not render a substitute curve", async ({
  page,
}) => {
  await page.route("**/hospital/sessions/*/waveforms*", async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    data.clips[0].channels.emg1_uv = [null, null, null]
    await route.fulfill({ response, json: data })
  })
  await login(page)
  await triageRow(page).click()
  await professional(page).click()
  await expect(page.getByText(/四通道数据不完整/)).toBeVisible()
  await expect(page.locator("canvas")).toHaveCount(0)
  await expect(printed(page)).toContainText("SC-1001-03")
})

test("a long note flows onto later A4 pages, with no workflow UI or history items", async ({
  page,
}) => {
  const rows = await installMeasurements(page)
  Object.assign(rows[0], {
    report_note: "模拟备注，检查打印分页。".repeat(400) + "LAST-LINE-A01",
  })
  await login(page)
  await triageRow(page, "A01").click()
  await expect(printed(page)).toContainText("LAST-LINE-A01")
  await page.emulateMedia({ media: "print" })
  await expect(
    page.locator("button:visible,canvas:visible,svg:visible,nav:visible")
  ).toHaveCount(0)
  await expect(printed(page)).not.toContainText("A01-1221")
  const pdf = await page.pdf({ format: "A4", preferCSSPageSize: true })
  expect(
    (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length
  ).toBeGreaterThan(1)
})

test("source and algorithm changes invalidate the comparison in both report and print", async ({
  page,
}) => {
  const rows = await installMeasurements(page)
  Object.assign(rows[3], { algorithm_version: "v0" })
  await login(page)
  await triageRow(page, "A01").click()
  await expect(record(page, 3)).toContainText("版本不同或缺失")
  await expect(report(page)).not.toContainText("1.20")
  await expect(printed(page)).not.toContainText("A01-1218")
  Object.assign(rows[3], {
    algorithm_version: rows[0].algorithm_version,
    is_simulated: false,
    data_origin: "real_device",
    watermark_label: "",
  })
  await page.getByRole("button", { name: /个人工作台/ }).click()
  await page.getByRole("button", { name: /立即刷新/ }).click()
  await expect(record(page, 3)).toContainText("来源待核对")
  await expect(report(page)).not.toContainText("减少 0.10")
  await expect(printed(page)).not.toContainText("A01-1218")
  await record(page, 3).click()
  await expect(printed(page)).toContainText("实测设备数据")
  await expect(printed(page)).not.toContainText("模拟数据")
})

for (const user of ["slp_chen", "admin"]) {
  test(`professional actions respect the original ${user} permissions without submitting a review`, async ({
    page,
  }) => {
    const requests: string[] = []
    page.on("request", (r) => {
      // The admin's paged ticket lookup is a read-only POST.
      if (
        r.method() === "POST" &&
        new URL(r.url()).pathname === "/api/v1/hospital/mdt-tickets/query"
      )
        return
      if (
        r.url().includes("/hospital/") &&
        (r.method() !== "GET" ||
          r.url().includes("professional=true") ||
          r.url().includes("session_id="))
      )
        requests.push(r.method() + " " + r.url())
    })
    await login(page, "zh", user)
    await triageRow(page).click()
    await professional(page).click()
    await expect(page.locator("canvas")).toHaveAttribute(
      "aria-label",
      /CLIP-1001/
    )
    await expect(page.getByLabel("切片复核备注")).toBeVisible()
    await expect(
      page.getByRole("button", { name: "临床定稿签发" })
    ).toHaveCount(user === "admin" ? 0 : 1)
    await back(page).click()
    await expect(report(page)).toContainText("SC-1001-03")
    if (user === "admin") expect(requests).toEqual([])
    else
      expect(requests.some((r) => r.includes("professional=true"))).toBe(true)
    expect(requests.every((r) => r.startsWith("GET "))).toBe(true)
  })
}

test("read-only sample inspection keeps clip, report, event data and review state isolated", async ({
  page,
}) => {
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() !== "GET" && r.url().includes("/hospital/"))
      writes.push(r.url())
  })
  await installMeasurements(page)
  await login(page)
  const response = page.waitForResponse((r) =>
    r.url().includes("/sessions/6/waveforms")
  )
  await triageRow(page, "A01").click()
  const actual = (await (await response).json()).clips[1]
  await professional(page).click()
  await page.getByRole("button", { name: "切片编号" }).click()
  await page.getByRole("button", { name: /逐行读数.*A01-1225-C2/ }).click()
  const dialog = page.getByRole("dialog", { name: /逐行读数/ })
  await expect(dialog).toContainText("A01-1225-C2")
  await expect(dialog.locator("[data-readout-plot]")).toHaveCount(4)
  const bar = dialog.getByRole("slider", { name: "只读游标" })
  const values = dialog.locator("[data-reading]")
  const check = async (i: number) => {
    await expect(bar).toHaveAttribute("aria-valuenow", String(i))
    expect(
      await values.evaluateAll((entries) =>
        entries.map((e) => Number(e.textContent))
      )
    ).toEqual(
      ["emg1_uv", "emg2_uv", "pressure_kpa", "audio_db"].map(
        (key) => actual.channels[key][i]
      )
    )
  }
  await bar.press("Home")
  await check(0)
  await expect(
    dialog.getByRole("button", { name: "上一个采样点" })
  ).toBeDisabled()
  await bar.press("ArrowRight")
  await check(1)
  await bar.press("End")
  await check(actual.channels.emg1_uv.length - 1)
  await expect(
    dialog.getByRole("button", { name: "下一个采样点" })
  ).toBeDisabled()
  const bounds = (await dialog
    .locator("[data-readout-plot]")
    .first()
    .boundingBox())!
  await page.mouse.move(bounds.x + 10, bounds.y + 12)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width * 0.48, bounds.y + 20, {
    steps: 6,
  })
  await page.mouse.up()
  await check(120)
  await expect(bar).toHaveAttribute("aria-valuetext", /2\.40 s/)
  await expect(dialog.locator("input,textarea,form")).toHaveCount(0)
  await page.emulateMedia({ media: "print" })
  await expect(printed(page)).toContainText("A01-1225")
  await expect(
    page.locator("[data-clip-readout]:visible,svg:visible,canvas:visible")
  ).toHaveCount(0)
  await page.emulateMedia({ media: "screen" })
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(page.locator("canvas")).toHaveAttribute(
    "aria-label",
    /A01-1225-C1/
  )
  await back(page).click()
  await expect(record(page, 6)).toHaveAttribute("aria-current", "true")
  expect(writes).toEqual([])
})

test.describe("touch readout", () => {
  test.use({
    hasTouch: true,
    colorScheme: "dark",
    viewport: { width: 390, height: 844 },
  })
  test("English channel readings fit a narrow display and support touch", async ({
    page,
  }) => {
    await installMeasurements(page, "en")
    await login(page, "en")
    await triageRow(page, "A01").click()
    await professional(page).click()
    await page.getByRole("button", { name: "Clip IDs" }).click()
    await page
      .getByRole("button", { name: /Channel readings.*A01-1225-C1/ })
      .tap()
    const dialog = page.getByRole("dialog", { name: /Channel readings/ })
    await expect(dialog).not.toContainText(/[\u4e00-\u9fff]/)
    const bar = dialog.getByRole("slider", { name: "Read-only cursor" })
    await expect(bar).toBeVisible()
    await expect(dialog.getByText("Read-only", { exact: true })).toBeVisible()
    await noOverflow(page)
    const plot = dialog.locator("[data-readout-plot]").first()
    await plot.tap({ position: { x: 1, y: 18 } })
    await expect(bar).toHaveAttribute("aria-valuenow", /^[01]$/)
    const before = Number(await bar.getAttribute("aria-valuenow"))
    await dialog.getByRole("button", { name: "Next sample" }).tap()
    await expect(bar).toHaveAttribute("aria-valuenow", String(before + 1))
    await dialog.getByRole("button", { name: "Close" }).tap()
    await expect(dialog).toHaveCount(0)
    await back(page).click()
    await expect(report(page)).toContainText("A01-1225")
  })
})
