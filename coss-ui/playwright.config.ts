import { randomUUID } from "node:crypto"
import { defineConfig } from "@playwright/test"

const baseURL = "http://127.0.0.1:18768"
// Each test worker inherits the same throwaway login as the fixture process.
process.env.SWALLOWCARE_E2E_LOGIN ??= randomUUID()

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  reporter: "list",
  use: {
    baseURL,
    browserName: "chromium",
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
    locale: "zh-CN",
    timezoneId: "America/Los_Angeles",
    reducedMotion: "reduce",
  },
  webServer: {
    command: "../backend/.venv/bin/python e2e/serve_fixture.py",
    url: baseURL + "/preview/",
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGINT", timeout: 5000 },
    env: { SWALLOWCARE_E2E_LOGIN: process.env.SWALLOWCARE_E2E_LOGIN },
  },
})
