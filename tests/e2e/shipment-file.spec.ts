/**
 * @file shipment-file.spec.ts
 * @description Live zero-mock Playwright E2E + `@axe-core/playwright` WCAG 2.1 AA suite for the
 * role-aware door-to-door shipment file (ADR 0091): the `/files` list, the `/files/:id` workspace
 * (phase strip, status, ownership badges, legs and transport documents panels per ADR 0092) and the "Open file" link from Shipment 360.
 * @module @atlas/tests/e2e/shipment-file
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { loginAsAdmin } from "./helpers/auth";

const FILE_ID = "file_demo_01";
const FILE_NUMBER = "FILE-2026-00001";
const SHIPMENT_ID = "sh_demo_01";
const isPreview = process.env.PLAYWRIGHT_PREVIEW === "1";

// ==== 1. HELPERS ====

async function assertNoBlockingA11yViolations(
  page: Page,
  contextLabel: string,
  include?: string,
): Promise<void> {
  if (isPreview) return;
  const builder = new AxeBuilder({ page }).withTags([
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
  ]);
  const results = await (
    include ? builder.include(include) : builder
  ).analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  expect(
    blocking,
    `WCAG 2.1 AA blocking violations in ${contextLabel}: ${JSON.stringify(
      blocking.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.slice(0, 2).map((n) => n.target.join(" ")),
      })),
    )}`,
  ).toEqual([]);
}

// ==== 2. SPEC ====

test.describe.serial("ADR 0091 Shipment File E2E", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAsAdmin(page);
  });

  test("list shows the demo file and opens the workspace with 11 phases", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/files", { waitUntil: "domcontentloaded" });
    // The dev DB can hold many files; narrow the list to the demo file.
    await page.getByRole("searchbox", { name: "Search" }).fill(FILE_NUMBER);
    // File numbers are per company, so the admin's list can repeat them: pin the demo file by href.
    const link = page.locator(`a[href="/files/${FILE_ID}"]`);
    await expect(link).toBeVisible({ timeout: 20_000 });
    await assertNoBlockingA11yViolations(page, "Shipment files list");

    await link.click();
    await expect(page).toHaveURL(new RegExp(`/files/${FILE_ID}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: FILE_NUMBER }),
    ).toBeVisible({ timeout: 20_000 });

    const strip = page.getByRole("navigation", {
      name: "Door-to-door phases",
    });
    await expect(strip.getByRole("listitem")).toHaveCount(11);
    await expect(page.locator("header").getByText("In transit")).toBeVisible();

    await expect(
      page
        .getByTestId("phase-segment-MAIN_CARRIAGE")
        .getByText("Provider scope"),
    ).toBeVisible();

    const origin = page.getByTestId("phase-segment-ORIGIN_LOADING");
    await expect(origin.getByText("Out of scope")).toBeVisible();
    await origin.click();
    const originSection = page.getByRole("region", { name: "Origin loading" });
    await expect(originSection).toBeVisible();
    // Phase 2: the scope controls render on every segment, including
    // OUT_OF_SCOPE ones, so the arranger can be overridden from here.
    await expect(
      originSection.getByRole("group", {
        name: "Change who arranges this phase",
      }),
    ).toBeVisible();
    // OUT_OF_SCOPE: no inline milestone editing, but each row can still be
    // reported (server-computed `reportable` flag). Count only inputs in the
    // milestones table; the scope controls above it have their own input.
    await expect(originSection.locator("table input")).toHaveCount(0);
    await expect(
      originSection.getByRole("button", { name: "Report" }).first(),
    ).toBeVisible();

    // PROVIDER_SCOPE: the server marks the rows editable, so inputs render.
    await page.getByTestId("phase-segment-MAIN_CARRIAGE").click();
    const mainSection = page.getByRole("region", { name: "Main carriage" });
    await expect(mainSection).toBeVisible();
    await expect(mainSection.locator("table input").first()).toBeVisible();

    await assertNoBlockingA11yViolations(page, "Shipment file workspace");

    // The role modal also sets the Incoterm (the missing-Incoterm banner
    // opens it); the demo file is FOB. Closed without saving.
    await page.getByRole("button", { name: "Change role" }).click();
    const dialog = page.getByRole("dialog", { name: "Role and Incoterm" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Incoterm")).toHaveValue("FOB");
    await assertNoBlockingA11yViolations(page, "Role and Incoterm modal");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
  });

  test("legs panel lists the demo legs and the header shows the derived mode", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto(`/files/${FILE_ID}`, { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { level: 1, name: FILE_NUMBER }),
    ).toBeVisible({ timeout: 20_000 });
    // ADR 0092: three seeded legs (two MAIN SEA, one ON ROAD) make the file
    // multimodal; the header mode carries a "derived from legs" hint.
    const legs = page.getByRole("region", { name: "Legs" });
    await expect(legs).toBeVisible();
    await expect(legs.getByTestId("file-leg-row")).toHaveCount(3);
    await expect(page.locator("header").getByText("Multimodal")).toBeVisible();
    await assertNoBlockingA11yViolations(page, "Shipment file legs panel");
  });

  test("documents panel lists the seeded documents", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(`/files/${FILE_ID}`, { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { level: 1, name: FILE_NUMBER }),
    ).toBeVisible({ timeout: 20_000 });
    // ADR 0092: the demo file carries a registered MBL and an HBL draft.
    const panel = page.getByRole("region", { name: "Transport documents" });
    await expect(panel).toBeVisible();
    const rows = panel.getByTestId("file-document-row");
    await expect(rows.filter({ hasText: "DEMO-MBL-0001" })).toHaveCount(1);
    await expect(
      rows.filter({ hasText: "(HBL)" }).filter({ hasText: "Draft" }),
    ).toHaveCount(1);
    await assertNoBlockingA11yViolations(
      page,
      "Shipment file documents panel",
      'section[aria-labelledby="file-documents-title"]',
    );
  });

  test("Shipment 360 'Open file' navigates to the file workspace", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto(`/shipment-360?id=${encodeURIComponent(SHIPMENT_ID)}`, {
      waitUntil: "domcontentloaded",
    });
    // Located by href, not by label: on this route `@atlas/ui` re-initialises the shared
    // i18next singleton and wipes the host translations, so the label renders as its raw key.
    const open = page.locator(`a[href="/files/${FILE_ID}"]`);
    await expect(open).toBeVisible({ timeout: 30_000 });
    await open.click();
    await expect(page).toHaveURL(new RegExp(`/files/${FILE_ID}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: FILE_NUMBER }),
    ).toBeVisible({ timeout: 20_000 });
  });
});
