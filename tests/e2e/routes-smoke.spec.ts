/**
 * @file routes-smoke.spec.ts
 * @description End-to-end Playwright smoke suite covering all frontend AppRoutes paths not exercised by dedicated feature specs (P5).
 * @module @atlas/tests/e2e/routes-smoke
 */

import { test, expect, type Page } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth";

const ROUTE_GROUPS: Array<{ name: string; routes: string[] }> = [
  {
    name: "Core, Cockpit, Exceptions & Control Tower",
    routes: [
      "/cockpit",
      "/my-work",
      "/exceptions",
      "/control-plane",
      "/control-tower",
      "/globe",
      "/tasks",
      "/workflows",
    ],
  },
  {
    name: "Commercial, Finance, CBAM Ledger & Governance",
    routes: [
      "/rate-comparer",
      "/pricing",
      "/schedules",
      "/purchase-orders",
      "/external-data",
      "/invoices",
      "/settlements",
      "/financial-clearing",
      "/cbam-ledger",
      "/profitability",
    ],
  },
  {
    name: "Warehouse, Multimodal, ESG & Documents",
    routes: [
      "/security-risk",
      "/esg-tracker",
      "/planner",
      "/stowage-3d",
      "/lcl",
      "/warehouse-terminal",
      "/documents",
      "/drayage",
    ],
  },
  {
    name: "Portals, Admin, Knowledge & Public Legal Pages",
    routes: [
      "/portal",
      "/portal/vendor",
      "/track",
      "/system-panel",
      "/knowledge",
      "/settings",
      "/privacy",
      "/terms",
    ],
  },
];

async function assertRouteRendersCleanly(
  page: Page,
  route: string,
  pageErrors: string[],
  api5xxErrors: string[],
): Promise<void> {
  await page.goto(route, { waitUntil: "domcontentloaded" });

  // Wait for Suspense fallback and protected route hydration to finish
  await expect
    .poll(
      async () => {
        const text = await page
          .locator("main")
          .innerText()
          .catch(() => "");
        return text.trim().length;
      },
      {
        message: `Expected non-empty rendered <main> content on ${route}`,
        timeout: 15000,
      },
    )
    .toBeGreaterThan(0);

  const currentUrl = page.url();
  expect(
    currentUrl,
    `Route ${route} should not redirect to /login or /unauthorized`,
  ).not.toMatch(/\/(login|unauthorized)(?:$|\?)/);

  const errorBoundaryVisible = await page
    .locator(
      "text=El módulo se está recargando tras una actualización del servidor.",
    )
    .isVisible()
    .catch(() => false);
  expect(
    errorBoundaryVisible,
    `Route ${route} triggered RouteErrorBoundary`,
  ).toBe(false);

  expect(
    pageErrors,
    `Uncaught pageerror while visiting ${route}: ${pageErrors.join("; ")}`,
  ).toEqual([]);
  expect(
    api5xxErrors,
    `HTTP 5xx API response while visiting ${route}: ${api5xxErrors.join("; ")}`,
  ).toEqual([]);
}

test.describe("Frontend Routes Smoke Suite (P5 — Unvisited AppRoutes)", () => {
  for (const group of ROUTE_GROUPS) {
    test(`renders ${group.name} without errors`, async ({ page }) => {
      test.setTimeout(120000);
      await loginAsAdmin(page);

      const pageErrors: string[] = [];
      const api5xxErrors: string[] = [];

      page.on("pageerror", (err) => {
        pageErrors.push(err.message);
      });
      page.on("response", (res) => {
        if (res.url().includes("/api/") && res.status() >= 500) {
          api5xxErrors.push(`${res.status()} ${res.url()}`);
        }
      });

      for (const route of group.routes) {
        pageErrors.length = 0;
        api5xxErrors.length = 0;
        await assertRouteRendersCleanly(page, route, pageErrors, api5xxErrors);
      }
    });
  }
});
