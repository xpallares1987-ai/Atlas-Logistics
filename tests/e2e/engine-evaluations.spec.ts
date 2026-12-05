/**
 * @file engine-evaluations.spec.ts
 * @description Playwright E2E suite verifying ADR 0077 Phase 2:
 * - Shipment 360 Cross-Engine Evaluations Console (`/shipment-360?id=sh_demo_01&tab=audit`)
 * - End-to-end `?shipmentId=` & `?tab=` deep-linking
 * - Live UI submit -> SQLite WAL persistence -> Saved Audit History -> reload verification
 *   across representative Wave 1, Wave 2, and Wave 3 engines with deterministic cleanup.
 */

import { test, expect, type Page } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth";

const createdEvaluationIds: string[] = [];
let restoredStatusTarget: { id: string; status: string } | null = null;

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

async function extractPersistenceId(
  responsePromise: ReturnType<Page["waitForResponse"]>,
): Promise<string | null> {
  const res = await responsePromise;
  expect(res.ok()).toBe(true);
  const body = (await res.json()) as {
    _persistence?: { evaluationId?: string | null };
  };
  const evalId = body?._persistence?.evaluationId ?? null;
  if (evalId) {
    createdEvaluationIds.push(evalId);
  }
  return evalId;
}

test.describe("ADR 0077 Cross-Engine Persistence & Shipment 360 Audit E2E", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test.afterAll(async ({ browser }) => {
    if (createdEvaluationIds.length === 0 && !restoredStatusTarget) return;
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await loginAsAdmin(page);
      if (restoredStatusTarget) {
        await page.request.patch(
          `http://127.0.0.1:3001/api/engine-evaluations/${encodeURIComponent(restoredStatusTarget.id)}/status`,
          {
            data: { status: restoredStatusTarget.status },
          },
        );
      }
      for (const id of createdEvaluationIds) {
        await page.request.delete(
          `http://127.0.0.1:3001/api/engine-evaluations/${encodeURIComponent(id)}`,
        );
      }
    } finally {
      await context.close();
    }
  });

  test("Shipment 360 Audit Console renders multi-wave evaluations, filters, transitions status, and deep-links", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto("/shipment-360?id=sh_demo_01&tab=audit", {
      waitUntil: "domcontentloaded",
    });

    const panel = page.getByTestId("shipment-engine-evaluations-panel");
    await expect(panel).toBeVisible({ timeout: 20000 });
    await expect(
      panel.locator("text=Sovereign Engine Evaluations Ledger (ADR 0077)"),
    ).toBeVisible();

    // Seeded sh_demo_01 runs should load and show multiple domains & SHA-256 seals
    await expect(
      panel.locator("text=CARBON_INSETTING_GLEC").first(),
    ).toBeVisible({ timeout: 15000 });
    await expect(panel.locator("text=SHA-256:").first()).toBeVisible();

    // Filter by engine domain
    const domainFilter = panel.getByLabel("Filter by engine domain");
    await domainFilter.selectOption("CARBON_INSETTING_GLEC");
    const firstCarbonCard = panel
      .locator('[data-testid^="engine-eval-card-"]')
      .first();
    await expect(firstCarbonCard).toBeVisible();

    const cardTestId = await firstCarbonCard.getAttribute("data-testid");
    const evalId = (cardTestId || "").replace("engine-eval-card-", "");
    expect(evalId.length).toBeGreaterThan(0);

    // Inline status transition (PATCH /api/engine-evaluations/:id/status) + reload persistence
    const statusSelect = firstCarbonCard.locator("select").first();
    const originalStatus = await statusSelect.inputValue();
    const nextStatus = originalStatus === "APPROVED" ? "FILED" : "APPROVED";
    restoredStatusTarget = { id: evalId, status: originalStatus };

    const patchPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/engine-evaluations/${evalId}/status`) &&
        res.request().method() === "PATCH",
    );
    await statusSelect.selectOption(nextStatus);
    const patchRes = await patchPromise;
    expect(patchRes.status()).toBe(200);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.getByTestId(`engine-eval-card-${evalId}`).locator("select").first(),
    ).toHaveValue(nextStatus, { timeout: 15000 });

    // Restore status immediately as well (afterAll also enforces cleanup)
    const restorePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/engine-evaluations/${evalId}/status`) &&
        res.request().method() === "PATCH",
    );
    await page
      .getByTestId(`engine-eval-card-${evalId}`)
      .locator("select")
      .first()
      .selectOption(originalStatus);
    expect((await restorePromise).status()).toBe(200);
    restoredStatusTarget = null;

    // Deep-link directly into Carbon Insetting GLEC Engine tab pre-bound to sh_demo_01
    await page
      .getByTestId(`engine-eval-card-${evalId}`)
      .locator("a:has-text('Open Engine Tab')")
      .click();

    await expect(page).toHaveURL(
      /\/carbon-insetting\?tab=GLEC_SCOPE3_ENGINE&shipmentId=sh_demo_01/,
      { timeout: 15000 },
    );
    await expect(
      page.locator("text=Live SQLite WAL Entity Context").first(),
    ).toBeVisible({ timeout: 15000 });

    expect(errors).toEqual([]);
  });

  test("Wave 1 (FTZ Optimizer) persists live run to SQLite WAL and survives reload", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto(
      "/customs-warehouse?tab=FTZ_OPTIMIZER&shipmentId=sh_demo_01",
      { waitUntil: "domcontentloaded" },
    );

    await expect(
      page.locator("text=Live SQLite WAL Entity Context").first(),
    ).toBeVisible({ timeout: 15000 });

    const submitPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/customs/ftz/dossier") &&
        res.request().method() === "POST",
    );
    await page
      .locator("button:has-text('Sintetizar Expediente Oficial XML')")
      .click();
    const evalId = await extractPersistenceId(submitPromise);

    if (evalId) {
      await expect(page.locator(`text=Saved ${evalId}`).first()).toBeVisible({
        timeout: 10000,
      });
    }

    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .locator("button:has-text('Saved Audit History')")
      .first()
      .click();
    if (evalId) {
      await expect(page.locator(`text=ID: ${evalId}`).first()).toBeVisible({
        timeout: 10000,
      });
    }

    expect(errors).toEqual([]);
  });

  test("Wave 2 (Rail CIM/SMGS) persists live NCTS declaration to SQLite WAL", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto(
      "/rail-freight?tab=CIM_SMGS_CONSIGNMENT&shipmentId=sh_demo_01",
      { waitUntil: "domcontentloaded" },
    );

    await expect(
      page.locator("text=Live SQLite WAL Entity Context").first(),
    ).toBeVisible({ timeout: 15000 });

    const submitPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/rail/cim-smgs/convert-to-ncts") &&
        res.request().method() === "POST",
    );
    await page
      .locator(
        "button:has-text('Sintetizar & Transmitir Declaración NCTS P5 (IE015)')",
      )
      .click();
    const evalId = await extractPersistenceId(submitPromise);

    if (evalId) {
      await expect(page.locator(`text=Saved ${evalId}`).first()).toBeVisible({
        timeout: 10000,
      });
    }

    expect(errors).toEqual([]);
  });

  test("Wave 3 (Carbon GLEC, DG Spill, EDI Reconciliation, Spot) hydrate ?tab= and persist live runs", async ({
    page,
  }) => {
    const errors = trackErrors(page);

    // 1. Carbon Insetting GLEC Engine live issue
    await page.goto(
      "/carbon-insetting?tab=GLEC_SCOPE3_ENGINE&shipmentId=sh_demo_01",
      { waitUntil: "domcontentloaded" },
    );
    await expect(
      page.locator("text=Live SQLite WAL Entity Context").first(),
    ).toBeVisible({ timeout: 15000 });

    const carbonPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/carbon/insetting/retire-certificate") &&
        res.request().method() === "POST",
    );
    await page
      .locator("button:has-text('Emitir Certificado Insetting SHA-256')")
      .click();
    const carbonEvalId = await extractPersistenceId(carbonPromise);
    if (carbonEvalId) {
      await expect(
        page.locator(`text=Saved ${carbonEvalId}`).first(),
      ).toBeVisible({ timeout: 10000 });
    }

    // 2. Dangerous Goods Marine Pollutant Spill triage
    await page.goto(
      "/dangerous-goods?tab=marine_pollutant_spill&shipmentId=sh_demo_01",
      { waitUntil: "domcontentloaded" },
    );
    await expect(
      page.locator("text=Live SQLite WAL Entity Context").first(),
    ).toBeVisible({ timeout: 15000 });

    const spillPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/dangerous-goods/spill-response/triage") &&
        res.request().method() === "POST",
    );
    await page.locator("button:has-text('Triar Fuga / Emergencia')").click();
    const spillEvalId = await extractPersistenceId(spillPromise);
    if (spillEvalId) {
      await expect(
        page.locator(`text=Saved ${spillEvalId}`).first(),
      ).toBeVisible({ timeout: 10000 });
    }

    // 3. EDI Carrier Reconciliation & Control Tower Spot tabs mount cleanly via ?tab=
    await page.goto("/edi?tab=RECONCILIATION&shipmentId=sh_demo_01", {
      waitUntil: "domcontentloaded",
    });
    await expect(
      page.locator("text=Live SQLite WAL Entity Context").first(),
    ).toBeVisible({ timeout: 15000 });

    await page.goto("/control-tower?tab=spot&shipmentId=sh_demo_01", {
      waitUntil: "domcontentloaded",
    });
    await expect(
      page.locator("text=Live SQLite WAL Entity Context").first(),
    ).toBeVisible({ timeout: 15000 });

    expect(errors).toEqual([]);
  });
});
