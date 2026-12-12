/**
 * @file carrier-tracking-eta-slip.spec.ts
 * @description Live zero-mock Playwright E2E + `@axe-core/playwright` WCAG 2.1 AA suite for
 * ADR 0084 (Carrier Tracking, EDI/DCSA Webhooks & Autonomous ETA-Slip Cohesion):
 * creates a live shipment, pushes DCSA 3.0 `DISC` (auto-starting ISO 6346 Demurrage free-time
 * clock) and a `+36h` ETA-slip event, verifies the live Shipment 360° Carrier Telemetry Panel,
 * confirms Customer Portal Zero-Leak redaction, and passes WCAG 2.1 AA audits.
 * @module @atlas/tests/e2e/carrier-tracking-eta-slip
 * @see {@link docs/adr/0084-carrier-tracking-edi-dcsa-webhooks-and-eta-slip-cohesion.md}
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

function makeValidIsoContainer(ownerPrefix: string, serial6: string): string {
  const letters = "0123456789A BCDEFGHIJK LMNOPQRSTU VWXYZ";
  const base = `${ownerPrefix}U${serial6}`;
  let sum = 0;
  for (let i = 0; i < base.length; i++) {
    const ch = base[i];
    const val = /\d/.test(ch) ? Number(ch) : letters.indexOf(ch);
    sum += val * 2 ** i;
  }
  const checkDigit = (sum % 11) % 10;
  return `${base}${checkDigit}`;
}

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

test.describe.serial("ADR 0084 Carrier Tracking, DCSA & ETA-Slip E2E", () => {
  const runSuffix = Date.now().toString(36).toUpperCase();
  const serial6 = String(Math.floor(100000 + Math.random() * 800000));
  const containerNumber = makeValidIsoContainer("MSK", serial6);
  const tenantCompanyId = "grp_noatum";

  test("DCSA DISC + 36h ETA Slip -> Live Shipment 360° Carrier Telemetry Panel + Demurrage Clock + Zero-Leak + WCAG 2.1 AA", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAsAdmin(page);

    // 1. Create Quote -> Booking -> Confirmed Shipment
    const salesToken = jwt.sign(
      {
        id: `usr_ct_sales_${runSuffix}`,
        email: `sales.ct.${runSuffix.toLowerCase()}@noatum.test`,
        role: "SALES",
        companyId: tenantCompanyId,
      },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    let bookingId = "";
    const salesApi = await playwrightRequest.newContext({
      extraHTTPHeaders: { Authorization: `Bearer ${salesToken}` },
    });
    try {
      const qRes = await salesApi.post(`${API_URL}/api/quotes`, {
        data: {
          quoteNumber: `QT-CT84-${runSuffix}`,
          equipment: "40HC",
          buyRateTotal: 1900,
          sellMargin: 600,
          sellRateTotal: 2500,
          status: "SENT",
          validTo: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        },
      });
      expect(qRes.ok()).toBe(true);
      const quoteId = ((await qRes.json()) as { id: string }).id;

      const convRes = await salesApi.post(
        `${API_URL}/api/quotes/${encodeURIComponent(quoteId)}/convert-to-booking`,
        {
          data: {
            origin: "CNSHA",
            destination: "ESBCN",
            carrier: "Maersk",
            commodity: "Telemetry E2E Cargo",
          },
        },
      );
      expect(convRes.status()).toBe(201);
      bookingId = ((await convRes.json()) as { booking: { id: string } })
        .booking.id;
    } finally {
      await salesApi.dispose();
    }

    const confirmRes = await page.request.post(
      `${API_URL}/api/bookings/${encodeURIComponent(bookingId)}/confirm`,
      {
        data: {
          vesselName: "MAERSK TELEMETRY",
          voyageNumber: `CT84-${runSuffix}`,
        },
      },
    );
    expect(confirmRes.ok()).toBe(true);
    const confirmBody = (await confirmRes.json()) as {
      shipment: { id: string; trackingNumber?: string };
    };
    const shipmentId = confirmBody.shipment.id;
    const trackingRef = confirmBody.shipment.trackingNumber || shipmentId;

    // 2. Push DCSA DISC event (starts Demurrage free-time clock) via authenticated operator endpoint
    const discRes = await page.request.post(`${API_URL}/api/dcsa/events`, {
      data: {
        eventId: `e2e_disc_${runSuffix}`,
        eventType: "EQUIPMENT",
        eventClassifierCode: "ACT",
        eventDateTime: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        eventTypeCode: "DISC",
        carrierBookingReference: trackingRef,
        equipmentReference: containerNumber,
        location: { unLocationCode: "ESBCN", locationName: "Barcelona" },
        vessel: { vesselName: "MAERSK TELEMETRY" },
        carrierVoyageNumber: `CT84-${runSuffix}`,
      },
    });
    expect(
      discRes.ok(),
      `POST /api/dcsa/events (DISC) failed: ${await discRes.text()}`,
    ).toBe(true);

    // 3. Push DCSA EST arrival slip (+36h delay) -> triggers autonomous ETA Slip alert
    const slipRes = await page.request.post(`${API_URL}/api/dcsa/events`, {
      data: {
        eventId: `e2e_slip_${runSuffix}`,
        eventType: "TRANSPORT",
        eventClassifierCode: "EST",
        eventDateTime: new Date(Date.now() + 36 * 3_600_000).toISOString(),
        eventTypeCode: "ARRI",
        carrierBookingReference: trackingRef,
        equipmentReference: containerNumber,
        location: { unLocationCode: "ESBCN", locationName: "Barcelona" },
        vessel: { vesselName: "MAERSK TELEMETRY" },
        delayHours: 36,
        disruptionReason: "Port congestion delaying berth window by 36h",
      },
    });
    expect(
      slipRes.ok(),
      `POST /api/dcsa/events (ETA slip) failed: ${await slipRes.text()}`,
    ).toBe(true);

    // 4. Open Shipment 360° -> verify live Carrier Telemetry Panel, ETA Slip badge, and D&D clock
    await page.goto(`/shipment-360?id=${encodeURIComponent(shipmentId)}`, {
      waitUntil: "domcontentloaded",
    });

    const telemetryPanel = page.getByTestId("shipment-carrier-telemetry-panel");
    await expect(telemetryPanel).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("carrier-eta-slip-badge")).toContainText(
      /ETA Slip \(\+36h\)/i,
    );
    await expect(page.getByTestId("carrier-container-clock")).toContainText(
      containerNumber,
    );
    await expect(page.getByTestId("carrier-telemetry-events")).toContainText(
      "DISC",
    );

    await assertNoBlockingA11yViolations(
      page,
      "Shipment 360 Carrier Telemetry Panel",
      '[data-testid="shipment-carrier-telemetry-panel"]',
    );

    // 5. Verify Customer Portal Zero-Leak on /carrier-telemetry
    const customerToken = jwt.sign(
      {
        id: `usr_ct_cust_${runSuffix}`,
        email: `cust.ct.${runSuffix.toLowerCase()}@noatum.test`,
        role: "CUSTOMER",
        companyId: tenantCompanyId,
      },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    const custApi = await playwrightRequest.newContext({
      extraHTTPHeaders: { Authorization: `Bearer ${customerToken}` },
    });
    try {
      const custRes = await custApi.get(
        `${API_URL}/api/shipments/${encodeURIComponent(shipmentId)}/carrier-telemetry`,
      );
      expect(custRes.ok()).toBe(true);
      const raw = JSON.stringify(await custRes.json());
      expect(raw).toContain(containerNumber);
      expect(raw).not.toContain("estimatedDemurrageFee");
      expect(raw).not.toContain("estimatedDetentionFee");
      expect(raw).not.toContain("isBlocking");
    } finally {
      await custApi.dispose();
    }
  });
});
