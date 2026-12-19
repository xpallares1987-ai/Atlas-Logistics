import { defineConfig, devices } from "@playwright/test";

// Preview mode (PLAYWRIGHT_PREVIEW=1): tests run against a production
// artifact served by `vite preview` (see the e2e-preview CI job) instead of
// the Vite dev server. The backend is still started by Playwright; the
// preview server itself must already be running on PLAYWRIGHT_TEST_BASE_URL.
const isPreview = process.env.PLAYWRIGHT_PREVIEW === "1";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 1,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "html",
  timeout: 60000,
  expect: {
    timeout: 15000,
  },
  use: {
    baseURL: process.env.PLAYWRIGHT_TEST_BASE_URL || "http://127.0.0.1:3100",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 20000,
    navigationTimeout: 45000,
  },

  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],

  webServer: [
    {
      // `pnpm exec`, not `npx`: npm would warn about the pnpm-only keys in
      // .npmrc (enable-pre-post-scripts, pm-on-fail) on every run.
      command: "pnpm exec cross-env PORT=3001 tsx src/server.ts",
      url: "http://127.0.0.1:3001/api/health",
      reuseExistingServer: true,
      timeout: 120000,
    },
    // No dev server in preview mode: the artifact is served by `vite preview`.
    ...(isPreview
      ? []
      : [
          {
            command: "pnpm exec vite packages/frontend",
            url: "http://127.0.0.1:3100",
            reuseExistingServer: true,
            timeout: 120000,
          },
        ]),
  ],
});
