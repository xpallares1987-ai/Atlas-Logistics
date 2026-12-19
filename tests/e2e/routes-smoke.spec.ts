/**
 * @file routes-smoke.spec.ts
 * @description End-to-end Playwright smoke suite covering all frontend AppRoutes paths not exercised by dedicated feature specs (P5).
 * @module @atlas/tests/e2e/routes-smoke
 */

import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { loginAsAdmin } from "./helpers/auth";

// Preview mode (PLAYWRIGHT_PREVIEW=1): the production artifact is served by
// `vite preview`, which renders settled content much faster than the Vite dev
// server. The axe gate below runs right after first paint, so in preview it
// catches transient loading states; a11y stays gated by the dev-server e2e
// job, and this job validates the artifact (no redirect, no page errors, no
// 5xx). The axe analysis is therefore skipped in preview mode.
const isPreview = process.env.PLAYWRIGHT_PREVIEW === "1";

/**
 * Wait until the page has settled before running axe.
 *
 * Routes render behind Suspense/lazy chunks and entrance animations
 * (framer-motion opacity transitions, animate-pulse chips). Running axe
 * right after <main> first has text measures transient states: text caught
 * mid-fade blends toward the background and intermittently fails
 * color-contrast even when the settled page passes (main CI runs #772/#778
 * failed this way while the same tree passed in PR CI #777). Settling first
 * makes the gate deterministic without weakening it: the assertion stays
 * zero critical/serious WCAG 2.1 AA violations, measured on the settled DOM.
 */
async function waitForPageToSettle(page: Page): Promise<void> {
  // Network quiet first; routes with polling/keep-alive may never reach it,
  // so a timeout here is not a failure.
  await page
    .waitForLoadState("networkidle", { timeout: 15000 })
    .catch(() => undefined);

  // Then DOM quiet: no mutations for a 750 ms window, hard-capped at 10 s.
  await page
    .evaluate(async () => {
      await new Promise<void>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const done = () => {
          observer.disconnect();
          resolve();
        };
        const arm = () => {
          if (timer !== undefined) clearTimeout(timer);
          timer = setTimeout(done, 750);
        };
        const observer = new MutationObserver(arm);
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true,
        });
        arm();
        setTimeout(done, 10000);
      });
    })
    .catch(() => undefined);

  // Finally, finite CSS/Web Animations (entrance fades) must have finished;
  // infinite ones (spinners, pulses) are excluded so this cannot hang.
  await page
    .evaluate(async () => {
      const running = document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" &&
            animation.effect?.getTiming().iterations !== Infinity,
        );
      await Promise.race([
        Promise.all(
          running.map((animation) => animation.finished.catch(() => undefined)),
        ),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
    })
    .catch(() => undefined);
}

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
): Promise<
  Array<{
    route: string;
    id: string;
    impact: string | null | undefined;
    help: string;
    nodes: string[];
  }>
> {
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

  if (!isPreview) {
    await waitForPageToSettle(page);
  }

  const axeResults = isPreview
    ? {
        violations: [] as Array<{
          id: string;
          impact: string | null;
          help: string;
          nodes: Array<{ target: string[]; failureSummary?: string }>;
        }>,
      }
    : await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
  const blockingViolations = axeResults.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  return blockingViolations.map((v) => ({
    route,
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes
      .slice(0, 3)
      .map((n) => `${n.target.join(" ")} :: ${n.failureSummary ?? ""}`),
  }));
}

test.describe("Frontend Routes Smoke Suite (P5 — Unvisited AppRoutes)", () => {
  // Each group logs in on its own page and only reads, so the groups are
  // independent. With the global `fullyParallel: false` they would otherwise
  // run back to back on a single worker (~2m45s in CI).
  test.describe.configure({ mode: "parallel" });

  for (const group of ROUTE_GROUPS) {
    test(`renders ${group.name} without errors`, async ({ page }) => {
      test.setTimeout(180000);
      await page.emulateMedia({ reducedMotion: "reduce" });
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

      const axeFindings: Array<{
        route: string;
        id: string;
        impact: string | null | undefined;
        help: string;
        nodes: string[];
      }> = [];

      for (const route of group.routes) {
        pageErrors.length = 0;
        api5xxErrors.length = 0;
        const findings = await assertRouteRendersCleanly(
          page,
          route,
          pageErrors,
          api5xxErrors,
        );
        axeFindings.push(...findings);
      }

      expect(
        axeFindings,
        `Expected zero critical/serious WCAG 2.1 AA violations in ${group.name}`,
      ).toEqual([]);
    });
  }
});
