import { defineConfig, devices } from "@playwright/test"

// A second run next to the first needs a server of its own.
const port = process.env["E2E_PORT"] ?? "4319"
const baseURL = `http://localhost:${port}`

// Set per project: the device presets bring their own.
const viewport = { width: 1280, height: 900 }

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  outputDir: `test-results/${port}`,
  use: { baseURL },
  webServer: {
    command: `pnpm exec vite --port ${port} --strictPort`,
    url: `${baseURL}/lab.html`,
    reuseExistingServer: !process.env["CI"],
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport } },
    { name: "firefox", use: { ...devices["Desktop Firefox"], viewport } },
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport } },
  ],
})
