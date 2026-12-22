import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests run against the production static export (./out), served by
 * scripts/serve-static.mjs — the same files a CDN would serve.
 * Run `npm run build` first (CI does this automatically).
 */
const PORT = 4321;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Heavy pages (PDF, image) can take longer than the defaults (5 s per expectation, 30 s per
  // test) when ~300 tests run fully parallel on one machine; nothing waits longer than needed.
  expect: { timeout: 10_000 },
  timeout: 60_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `node scripts/serve-static.mjs ${PORT}`,
    url: `http://localhost:${PORT}/en/`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
