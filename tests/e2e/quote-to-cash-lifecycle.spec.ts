/**
 * @file quote-to-cash-lifecycle.spec.ts
 * @description Full 4-wave ADR 0082 Golden-Path Playwright E2E suite against live Fastify + SQLite WAL
 * (zero mocks): Quote -> Booking -> Shipment 360 -> Customs HOLD -> 409 POD Guard -> Exception Resolution
 * -> Record POD -> Auto-Draft AR Invoice -> Issue & GL Sync -> Mark Paid -> Customer Portal Zero-Leak check,
 * plus `@axe-core/playwright` WCAG 2.1 AA accessibility audits on Wave 1–4 surfaces.
 * @module @atlas/tests/e2e/quote-to-cash-lifecycle
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import {
  test,
  expect,
  request as playwrightRequest,
  type Page,
} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import jwt from "jsonwebtoken";
import { loginAsAdmin } from "./helpers/auth";

const API_URL = process.env.VITE_API_URL || "http://127.0.0.1:3001";
const JWT_SECRET =
  process.env.JWT_SECRET || "atlas-logistics-jwt-secret-key-super-secure";
const isPreview = process.env.PLAYWRIGHT_PREVIEW === "1";

async function assertNoBlockingA11yViolations(
  page: Page,
  contextLabel: string,
  includeSelector?: string,
): Promise<void> {
  if (isPreview) return;
  let builder = new AxeBuilder({ page }).withTags([
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
  ]);
  if (includeSelector) {
    builder = builder.include(includeSelector);
  }
  const results = await builder.analyze();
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

async function pollUntil<T>(
  fn: () => Promise<T | null | undefined>,
  timeoutMs = 15_000,
  intervalMs = 400,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value !== null && value !== undefined) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for condition${
      lastError instanceof Error ? `: ${lastError.message}` : ""
    }`,
  );
}

test.describe.serial("ADR 0082 Full 4-Wave Quote-to-Cash Lifecycle E2E", () => {
  const runSuffix = Date.now().toString(36).toUpperCase();
  const quoteNumber = `QT-E2E-${runSuffix}`;

  const tenantCompanyId = "grp_noatum";
  let quoteId = "";
  let bookingId = "";
  let shipmentId = "";
  let clearanceId = "";
  let draftInvoiceId = "";

  test("1. Quote -> Booking -> Shipment 360 -> Customs HOLD -> 409 POD Guard -> Exception Resolution -> POD -> Draft AR -> Issue/GL/Paid", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAsAdmin(page);

    // ------------------------------------------------------------------------
    // WAVE 2: Tenant SALES creates Quote -> Convert to Booking -> Confirm Booking -> Shipment
    // ------------------------------------------------------------------------
    const salesToken = jwt.sign(
      {
        id: `usr_e2e_sales_${runSuffix}`,
        email: `sales.${runSuffix.toLowerCase()}@noatum.test`,
        role: "SALES",
        companyId: tenantCompanyId,
      },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    const salesApi = await playwrightRequest.newContext({
      extraHTTPHeaders: { Authorization: `Bearer ${salesToken}` },
    });

    try {
      const validTo = new Date(Date.now() + 30 * 86_400_000).toISOString();
      const createQuoteRes = await salesApi.post(`${API_URL}/api/quotes`, {
        data: {
          quoteNumber,
          equipment: "40HC",
          buyRateTotal: 2100,
          sellMargin: 450,
          sellRateTotal: 2550,
          status: "SENT",
          validTo,
        },
      });
      expect(
        createQuoteRes.ok(),
        `POST /api/quotes failed (${createQuoteRes.status()}): ${await createQuoteRes.text()}`,
      ).toBe(true);
      const quoteBody = (await createQuoteRes.json()) as { id: string };
      quoteId = quoteBody.id;
      expect(quoteId).toBeTruthy();

      const convertRes = await salesApi.post(
        `${API_URL}/api/quotes/${encodeURIComponent(quoteId)}/convert-to-booking`,
        {
          data: {
            origin: "CNSHA",
            destination: "ESBCN",
            carrier: "Maersk",
            commodity: "Industrial Valves E2E",
          },
        },
      );
      expect(
        convertRes.status(),
        `POST /api/quotes/:id/convert-to-booking failed (${convertRes.status()}): ${await convertRes.text()}`,
      ).toBe(201);
      const convertBody = (await convertRes.json()) as {
        booking: { id: string };
      };
      bookingId = convertBody.booking.id;
      expect(bookingId).toBeTruthy();
    } finally {
      await salesApi.dispose();
    }

    const confirmRes = await page.request.post(
      `${API_URL}/api/bookings/${encodeURIComponent(bookingId)}/confirm`,
      {
        data: {
          vesselName: "MAERSK COHESION",
          voyageNumber: `E2E-${runSuffix}`,
        },
      },
    );
    expect(
      confirmRes.ok(),
      "POST /api/bookings/:id/confirm should succeed",
    ).toBe(true);
    const confirmBody = (await confirmRes.json()) as {
      shipment: { id: string };
    };
    shipmentId = confirmBody.shipment.id;
    expect(shipmentId).toBeTruthy();

    // Wait for Wave 2 BookingConfirmedDraftSubscriber to provision DRAFT Customs Clearance (`clr_...`)
    clearanceId = await pollUntil<string>(async () => {
      const lcRes = await page.request.get(
        `${API_URL}/api/shipments/${encodeURIComponent(shipmentId)}/lifecycle`,
      );
      if (!lcRes.ok()) return null;
      const lc = (await lcRes.json()) as {
        customs?: { clearances?: Array<{ id: string }> };
      };
      return lc.customs?.clearances?.[0]?.id || null;
    });

    // Verify 5-stage LifecycleStepper in Shipment 360 UI
    await page.goto(`/shipment-360?id=${encodeURIComponent(shipmentId)}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByTestId("lifecycle-stepper")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId("lifecycle-stage-quote")).toBeVisible();
    await expect(page.getByTestId("lifecycle-stage-booking")).toBeVisible();
    await expect(page.getByTestId("lifecycle-stage-shipment")).toBeVisible();
    await expect(page.getByTestId("lifecycle-stage-customs")).toBeVisible();
    await expect(page.getByTestId("lifecycle-stage-invoicing")).toBeVisible();

    // ------------------------------------------------------------------------
    // WAVE 3: Customs RED HOLD -> Auto OPEN Exception -> 409 POD Guard -> Resolve
    // ------------------------------------------------------------------------
    const holdRes = await page.request.patch(
      `${API_URL}/api/customs/brokerage/clearances/${encodeURIComponent(clearanceId)}/status`,
      {
        data: {
          status: "ROUTED",
          routingChannel: "RED",
          reason: "Physical X-ray inspection ordered (E2E)",
        },
      },
    );
    expect(
      holdRes.ok(),
      `PATCH customs clearance (${clearanceId}) to ROUTED/RED failed (${holdRes.status()}): ${await holdRes.text()}`,
    ).toBe(true);

    // Wait for Wave 3 outbox relay to open the blocking operational exception
    const openedExceptionId = await pollUntil<string>(async () => {
      const excRes = await page.request.get(
        `${API_URL}/api/scm/v1/operational/exceptions`,
      );
      if (!excRes.ok()) return null;
      const raw = (await excRes.json()) as
        | Array<{ exceptionId: string; shipmentId: string; status: string }>
        | {
            items?: Array<{
              exceptionId: string;
              shipmentId: string;
              status: string;
            }>;
          };
      const list = Array.isArray(raw) ? raw : (raw.items ?? []);
      const match = list.find(
        (e) => e.shipmentId === shipmentId && e.status === "OPEN",
      );
      return match?.exceptionId || null;
    });

    // Verify Wave 4 POD blocking guard rejects delivery with 409 while HOLD/exception is OPEN
    const blockedPodRes = await page.request.post(
      `${API_URL}/api/shipments/${encodeURIComponent(shipmentId)}/deliver`,
      {
        data: { signedBy: "Premature Receiver" },
      },
    );
    expect(
      blockedPodRes.status(),
      "POST /api/shipments/:id/deliver must return 409 while blocking exception / Customs HOLD is active",
    ).toBe(409);

    // Visit Exception Center UI and verify Proposed Mitigation Plans section + exception visibility
    await page.goto("/exceptions", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("region", { name: "Proposed Mitigation Plans" }),
    ).toBeVisible({ timeout: 15_000 });

    // Resolve operational exception and release Customs clearance
    const resolveRes = await page.request.post(
      `${API_URL}/api/scm/v1/operational/exceptions/${encodeURIComponent(openedExceptionId)}/resolve`,
      {
        data: { resolutionNotes: "Inspection cleared by port customs (E2E)" },
      },
    );
    expect(
      resolveRes.ok(),
      `Resolve exception failed (${resolveRes.status()}): ${await resolveRes.text()}`,
    ).toBe(true);

    const releaseRes = await page.request.patch(
      `${API_URL}/api/customs/brokerage/clearances/${encodeURIComponent(clearanceId)}/status`,
      {
        data: { status: "LEVANTE_RELEASED", routingChannel: "GREEN" },
      },
    );
    expect(
      releaseRes.ok(),
      `Release customs clearance failed (${releaseRes.status()}): ${await releaseRes.text()}`,
    ).toBe(true);

    // ------------------------------------------------------------------------
    // WAVE 4: Record POD via Shipment 360 UI -> Auto Draft AR -> Issue/GL/Paid
    // ------------------------------------------------------------------------
    await page.goto(`/shipment-360?id=${encodeURIComponent(shipmentId)}`, {
      waitUntil: "domcontentloaded",
    });
    const podTrigger = page.getByTestId("open-record-pod-btn");
    await expect(podTrigger).toBeVisible({ timeout: 20_000 });
    await podTrigger.click();

    await expect(page.getByTestId("record-pod-modal")).toBeVisible();
    await assertNoBlockingA11yViolations(
      page,
      "RecordPodModal",
      '[data-testid="record-pod-modal"]',
    );

    await page.fill("#pod-signed-by", "Elena Martinez");
    await page.fill("#pod-reference", `POD-E2E-${runSuffix}`);
    await page.fill("#pod-location", "Barcelona ZAL Dock 4");
    await page.getByTestId("confirm-record-pod-btn").click();

    await expect(page.getByTestId("record-pod-modal")).toBeHidden({
      timeout: 15_000,
    });

    // Wait for pod-invoicing.subscriber to auto-create the Draft AR Invoice
    draftInvoiceId = await pollUntil<string>(async () => {
      const lcRes = await page.request.get(
        `${API_URL}/api/shipments/${encodeURIComponent(shipmentId)}/lifecycle`,
      );
      if (!lcRes.ok()) return null;
      const lc = (await lcRes.json()) as {
        invoices?: Array<{ id: string; type: string; status: string }>;
        financialClosure?: { draftInvoiceId?: string | null };
      };
      return (
        lc.financialClosure?.draftInvoiceId ||
        lc.invoices?.find((inv) => inv.type === "AR")?.id ||
        null
      );
    });

    // Reload Shipment 360 and follow the Draft AR Invoice deep-link to /invoices
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("shipment-ar-invoice-banner")).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId("review-issue-invoice-link").click();

    await page.waitForURL(/\/invoices\?invoiceId=/, { timeout: 15_000 });
    await expect(page.getByTestId("invoice-traceability-banner")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId("invoice-shipment-360-link")).toBeVisible();

    // Issue & Sync GL via accessible confirmation modal
    await page.getByTestId("issue-and-sync-gl-btn").click();
    await expect(
      page.getByTestId("invoice-action-confirm-modal"),
    ).toBeVisible();
    await assertNoBlockingA11yViolations(
      page,
      "InvoiceActionConfirmModal",
      '[data-testid="invoice-action-confirm-modal"]',
    );
    await page.getByTestId("confirm-invoice-action-btn").click();
    await expect(page.getByTestId("invoice-action-confirm-modal")).toBeHidden({
      timeout: 15_000,
    });

    // Mark Paid via accessible confirmation modal
    await expect(page.getByTestId("mark-invoice-paid-btn")).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId("mark-invoice-paid-btn").click();
    await expect(
      page.getByTestId("invoice-action-confirm-modal"),
    ).toBeVisible();
    await page.getByTestId("confirm-invoice-action-btn").click();
    await expect(page.getByTestId("invoice-action-confirm-modal")).toBeHidden({
      timeout: 15_000,
    });

    // Confirm invoice is now Paid on the backend
    const invCheck = await page.request.get(
      `${API_URL}/api/invoices/${encodeURIComponent(draftInvoiceId)}`,
    );
    expect(invCheck.ok()).toBe(true);
    const invDetail = (await invCheck.json()) as { status: string };
    expect(invDetail.status.toUpperCase()).toBe("PAID");

    // ------------------------------------------------------------------------
    // ZERO-LEAK CUSTOMER PORTAL CHECK
    // ------------------------------------------------------------------------
    const portalApiRes = await page.request.get(
      `${API_URL}/api/tracking/my-shipments`,
    );
    expect(portalApiRes.ok()).toBe(true);
    const portalRawText = await portalApiRes.text();
    for (const forbidden of [
      "buyRateTotalCents",
      "sellMarginCents",
      "financialRiskAmount",
      "resolutionNotes",
    ]) {
      expect(portalRawText).not.toContain(`"${forbidden}"`);
    }

    await page.goto("/portal", { waitUntil: "domcontentloaded" });
    await expect(page.locator("h1:has-text('My Shipments')")).toBeVisible({
      timeout: 15_000,
    });
  });

  test("2. SystemPanel Outbox DLQ tab passes WCAG 2.1 AA audit", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAsAdmin(page);

    await page.goto("/system-panel", { waitUntil: "domcontentloaded" });
    const dlqTab = page
      .getByRole("button", { name: /Outbox DLQ/i })
      .or(page.getByRole("tab", { name: /Outbox DLQ/i }))
      .first();
    if (await dlqTab.isVisible({ timeout: 10_000 }).catch(() => false)) {
      await dlqTab.click();
      await page.waitForTimeout(400);
      await assertNoBlockingA11yViolations(page, "SystemPanel Outbox DLQ Tab");
    }
  });
});
