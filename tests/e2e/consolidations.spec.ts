/**
 * @file consolidations.spec.ts
 * @description Live zero-mock Playwright E2E + `@axe-core/playwright` WCAG 2.1 AA suite for consolidations (ADR 0092 delivery 4): create an LCL console from `/consolidations`, add a MAIN_CARRIAGE SEA leg of the demo file to it, and check the leg shows locked with a link to its consolidation. Teardown removes the member and cancels the consolidation through the API.
 * @module @atlas/tests/e2e/consolidations
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { loginAsAdmin } from "./helpers/auth";

const FILE_ID = "file_demo_01";
const FILE_NUMBER = "FILE-2026-00001";
const API_URL = process.env.VITE_API_URL || "http://127.0.0.1:3001";
const isPreview = process.env.PLAYWRIGHT_PREVIEW === "1";

// ==== 1. HELPERS ====

async function assertNoBlockingA11yViolations(
  page: Page,
  contextLabel: string,
): Promise<void> {
  if (isPreview) return;
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  expect(
    blocking,
    `WCAG 2.1 AA blocking violations in ${contextLabel}: ${JSON.stringify(
      blocking.map((v) => ({ id: v.id, impact: v.impact, help: v.help })),
    )}`,
  ).toEqual([]);
}

// ==== 2. SPEC ====

test.describe.serial("ADR 0092 Consolidations E2E", () => {
  let consolidationId: string | null = null;

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAsAdmin(page);
  });

  test.afterAll(async ({ browser }) => {
    if (!consolidationId) return;
    const page = await browser.newPage();
    await loginAsAdmin(page);
    const base = `${API_URL}/api/consolidations/${encodeURIComponent(consolidationId)}`;
    const res = await page.request.get(base);
    if (res.ok()) {
      const body = (await res.json()) as { members?: { id: string }[] };
      for (const m of body.members ?? []) {
        await page.request.delete(
          `${base}/members/${encodeURIComponent(m.id)}`,
        );
      }
    }
    await page.request.patch(base, { data: { status: "CANCELLED" } });
    await page.close();
  });

  test("creates an LCL console and lands on its workspace", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/consolidations", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { level: 1, name: "Consolidations" }),
    ).toBeVisible({ timeout: 20_000 });
    await assertNoBlockingA11yViolations(page, "Consolidations list");

    await page.getByRole("button", { name: "New consolidation" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#cons-create-type").selectOption("LCL_CONSOLE");
    await dialog.locator("#cons-create-mode").selectOption("SEA");
    await dialog.getByRole("button", { name: "Create" }).click();

    await page.waitForURL(/\/consolidations\/[^/]+$/, { timeout: 20_000 });
    consolidationId = decodeURIComponent(
      new URL(page.url()).pathname.split("/").pop() ?? "",
    );
    await expect(
      page.getByRole("heading", { level: 1, name: /^CONS-/ }),
    ).toBeVisible();
    await assertNoBlockingA11yViolations(page, "Consolidation workspace");
  });

  test("a leg added to the console shows locked with a link to it", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    expect(consolidationId).not.toBeNull();
    await page.goto(`/files/${FILE_ID}`, { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { level: 1, name: FILE_NUMBER }),
    ).toBeVisible({ timeout: 20_000 });

    const legs = page.getByRole("region", { name: "Legs" });
    const seaLeg = legs
      .getByTestId("file-leg-row")
      .filter({ hasText: "Sea" })
      .first();
    await seaLeg
      .getByRole("button", { name: /^Add leg \d+ to a consolidation$/ })
      .click();

    const dialog = page.getByRole("dialog");
    await dialog
      .locator("#leg-consolidate-pick")
      .selectOption(consolidationId ?? "");
    await dialog.locator("#leg-consolidate-gross").fill("800");
    await dialog.locator("#leg-consolidate-volume").fill("2.5");
    await dialog.getByRole("button", { name: "Add to consolidation" }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });

    const locked = legs.getByTestId("file-leg-row").filter({
      has: page.getByRole("link", { name: /^Consolidated in CONS-/ }),
    });
    await expect(locked).toHaveCount(1);
    await expect(locked.getByRole("button", { name: /^Edit leg/ })).toHaveCount(
      0,
    );
    await assertNoBlockingA11yViolations(page, "Consolidated leg");
  });
});
