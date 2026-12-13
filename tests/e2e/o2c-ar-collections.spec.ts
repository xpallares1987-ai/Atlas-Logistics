/**
 * @file o2c-ar-collections.spec.ts
 * @description Playwright E2E verification for ADR 0085 Phase 2 — Finance AR Collections,
 * Aging Buckets, Automated Dunning Dry-Run, and Credit-Hold Governance UI inside /invoices.
 * @module tests/e2e/o2c-ar-collections
 */

import { test, expect } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth";

test.describe("ADR 0085 Phase 2 — AR Collections & Dunning Workbench", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("renders AR Collections tab with 5 aging bucket KPIs and executes dunning dry-run", async ({
    page,
  }) => {
    await page.goto("/invoices");

    const arTabButton = page.getByRole("button", { name: "AR Collections" });
    await expect(arTabButton).toBeVisible({ timeout: 15000 });
    await arTabButton.click();

    await expect(page.getByTestId("o2c-ar-collections-tab")).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByTestId("o2c-total-outstanding")).toBeVisible();
    await expect(page.getByTestId("o2c-bucket-CURRENT")).toBeVisible();
    await expect(page.getByTestId("o2c-bucket-DAYS_1_30")).toBeVisible();
    await expect(page.getByTestId("o2c-bucket-DAYS_31_60")).toBeVisible();
    await expect(page.getByTestId("o2c-bucket-DAYS_61_90")).toBeVisible();
    await expect(page.getByTestId("o2c-bucket-DAYS_90_PLUS")).toBeVisible();

    // Execute non-mutating Dry-Run Dunning Cycle against live backend
    const dryRunBtn = page.getByRole("button", {
      name: /Preview Dunning \(Dry-Run\)/i,
    });
    await expect(dryRunBtn).toBeVisible();
    await dryRunBtn.click();

    await expect(
      page.getByTestId("o2c-ar-collections-tab").getByRole("status"),
    ).toContainText("Dunning Dry-Run", {
      timeout: 10000,
    });
  });
});
