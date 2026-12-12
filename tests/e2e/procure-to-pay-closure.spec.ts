/**
 * @file procure-to-pay-closure.spec.ts
 * @description Full ADR 0083 Procure-to-Pay Financial Closure Playwright E2E suite against live
 * Fastify + SQLite WAL (zero mocks): Quote -> Booking -> Shipment -> WMS/CFS Accrual -> AR Paid ->
 * Carrier AP 3-Way Match (within tolerance) -> Shipment 360° Open Job P&L -> Invoicing AP Workbench
 * Approval (GL 600000) -> ISO 20022 pain.001 Generation -> camt.053 DBIT Auto-Settlement ->
 * Shipment 360° Financially Closed + Over-Tolerance AP Dispute Block + Customer Portal Zero-Leak
 * + `@axe-core/playwright` WCAG 2.1 AA accessibility audits.
 * @module @atlas/tests/e2e/procure-to-pay-closure
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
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

test.describe.serial("ADR 0083 Procure-to-Pay Financial Closure E2E", () => {
  const runSuffix = Date.now().toString(36).toUpperCase();
  const tenantCompanyId = "grp_noatum";
  let shipmentId = "";
  let matchedApInvoiceId = "";
  let matchedApInvoiceNumber = "";
  let disputedApInvoiceId = "";

  test("1. Golden Path: Quote -> Shipment -> WMS Accrual -> AR Paid -> AP Match -> UI Approve & pain.001 -> camt.053 DBIT -> Financially Closed", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAsAdmin(page);

    // 1. Create Quote -> Booking -> Confirmed Shipment (auto-accrues FREIGHT_BUY 2000 EUR)
    const salesToken = jwt.sign(
      {
        id: `usr_p2p_sales_${runSuffix}`,
        email: `sales.p2p.${runSuffix.toLowerCase()}@noatum.test`,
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
      const validTo = new Date(Date.now() + 30 * 86_400_000).toISOString();
      const qRes = await salesApi.post(`${API_URL}/api/quotes`, {
        data: {
          quoteNumber: `QT-P2P-${runSuffix}`,
          equipment: "40HC",
          buyRateTotal: 2000,
          sellMargin: 800,
          sellRateTotal: 2800,
          status: "SENT",
          validTo,
        },
      });
      expect(qRes.ok(), `POST /api/quotes failed: ${await qRes.text()}`).toBe(
        true,
      );
      const quoteId = ((await qRes.json()) as { id: string }).id;

      const convRes = await salesApi.post(
        `${API_URL}/api/quotes/${encodeURIComponent(quoteId)}/convert-to-booking`,
        {
          data: {
            origin: "CNSHA",
            destination: "ESBCN",
            carrier: "Maersk",
            commodity: "Precision Motors P2P E2E",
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
          vesselName: "MAERSK P2P CLOSURE",
          voyageNumber: `P2P-${runSuffix}`,
        },
      },
    );
    expect(confirmRes.ok()).toBe(true);
    shipmentId = ((await confirmRes.json()) as { shipment: { id: string } })
      .shipment.id;

    // 2. Trigger live CFS/WMS cargo receipt accrual (4 pieces x 25 EUR = 100 EUR)
    const wmsRes = await page.request.post(
      `${API_URL}/api/operations/crossdock-cfs/plan-deconsolidation`,
      {
        data: {
          shipmentId,
          dryRun: false,
          containerNumber: `MSKU${runSuffix.slice(-7).padStart(7, "1")}`,
          mblNumber: `MBL-P2P-${runSuffix}`,
          vesselName: "MAERSK P2P CLOSURE",
          inboundDockDoor: "DOCK-02",
          manifestItems: [
            {
              hblNumber: `HBL-P2P-${runSuffix}`,
              shipperName: "Shanghai Motors",
              consigneeName: "Noatum Importer",
              destinationPostalCode: "08039",
              destinationCity: "Barcelona",
              destinationCountry: "ES",
              manifestedPieceCount: 4,
              manifestedGrossWeightKg: 2400,
              manifestedVolumeCbm: 8.0,
              commodityDescription: "Precision Motors",
              customsHold: "NONE",
            },
          ],
          actualsList: [],
        },
      },
    );
    expect(wmsRes.ok()).toBe(true);

    // 3. Create, Issue, and settle AR Customer Invoice (2800 EUR)
    const arRes = await page.request.post(`${API_URL}/api/invoices`, {
      data: {
        partyId: tenantCompanyId,
        invoiceNumber: `INV-P2P-AR-${runSuffix}`,
        type: "AR",
        shipmentId,
        currency: "EUR",
        dueDate: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        lines: [
          {
            description: "Ocean Freight 40HC CNSHA-ESBCN",
            quantity: 1,
            unitPrice: 2800,
          },
        ],
      },
    });
    expect(arRes.ok(), `POST /api/invoices failed: ${await arRes.text()}`).toBe(
      true,
    );
    const arInvoiceId = ((await arRes.json()) as { id: string }).id;

    expect(
      (
        await page.request.put(
          `${API_URL}/api/invoices/${encodeURIComponent(arInvoiceId)}/status`,
          { data: { status: "Issued" } },
        )
      ).ok(),
    ).toBe(true);
    expect(
      (
        await page.request.put(
          `${API_URL}/api/invoices/${encodeURIComponent(arInvoiceId)}/status`,
          { data: { status: "Paid" } },
        )
      ).ok(),
    ).toBe(true);

    // 4. Wait for async booking.confirmed FREIGHT_BUY (2000) + WMS (100) accruals = 210,000 cents
    const deadline = Date.now() + 15_000;
    let totalAccruedCents = 0;
    while (Date.now() < deadline) {
      const pnlCheck = await page.request.get(
        `${API_URL}/api/shipments/${encodeURIComponent(shipmentId)}/job-pnl`,
      );
      if (pnlCheck.ok()) {
        const pnlJson = (await pnlCheck.json()) as {
          accruals: { totalAccruedCents: number };
        };
        totalAccruedCents = pnlJson.accruals.totalAccruedCents;
        if (totalAccruedCents >= 210_000) break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(totalAccruedCents).toBeGreaterThanOrEqual(210_000);

    // 5. Ingest within-tolerance Carrier AP Bill (expected + 15 EUR <= 25 EUR)
    matchedApInvoiceNumber = `AP-E2E-OK-${runSuffix}`;
    const billedFreightCents = totalAccruedCents - 10_000 + 1_500;
    const matchRes = await page.request.post(
      `${API_URL}/api/financial/freight-matching/ap-bills/match`,
      {
        data: {
          shipmentId,
          carrierName: "Maersk Line A/S",
          carrierInvoiceNumber: matchedApInvoiceNumber,
          currency: "EUR",
          lines: [
            {
              chargeCode: "BAS_FREIGHT",
              description: "Ocean Freight 40HC",
              amountCents: billedFreightCents,
            },
            {
              chargeCode: "STORAGE_PORT",
              description: "CFS Deconsolidation Storage",
              amountCents: 10_000,
            },
          ],
        },
      },
    );
    expect(
      matchRes.ok(),
      `AP 3-way match failed: ${await matchRes.text()}`,
    ).toBe(true);
    const matchBody = (await matchRes.json()) as {
      data: { apInvoiceId: string; matchStatus: string };
    };
    matchedApInvoiceId = matchBody.data.apInvoiceId;
    expect(
      matchBody.data.matchStatus,
      `Unexpected match result: ${JSON.stringify(matchBody.data)}`,
    ).toBe("MATCHED_PENDING_APPROVAL");

    // 5. Open Shipment 360° -> verify Job P&L panel is Open (blocked by pending AP bill)
    await page.goto(`/shipment-360?id=${encodeURIComponent(shipmentId)}`, {
      waitUntil: "domcontentloaded",
    });
    const pnlPanel = page.getByTestId("shipment-job-pnl-panel");
    await expect(pnlPanel).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("job-pnl-closure-badge")).toContainText(
      /Open — Pending Closure/i,
    );
    await expect(page.getByTestId("job-pnl-blockers")).toContainText(
      /awaiting accounting approval/i,
    );

    // 6. Open Invoicing AP Workbench -> Approve AP & Post GL 600000 -> Generate pain.001
    await page.goto(
      `/invoices?invoiceId=${encodeURIComponent(matchedApInvoiceId)}`,
      { waitUntil: "domcontentloaded" },
    );
    const apBanner = page.getByTestId("ap-workbench-banner");
    await expect(apBanner).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("ap-match-status-badge")).toContainText(
      "MATCHED_PENDING_APPROVAL",
    );

    await page.getByTestId("approve-ap-btn").click();
    await expect(page.getByTestId("ap-action-confirm-bar")).toBeVisible();
    await page.getByTestId("confirm-ap-action-btn").click();

    await expect(page.getByTestId("ap-match-status-badge")).toContainText(
      "APPROVED_FOR_PAYMENT",
      { timeout: 15_000 },
    );

    await assertNoBlockingA11yViolations(
      page,
      "AP Workbench Banner (Approved)",
      '[data-testid="ap-workbench-banner"]',
    );

    await page.getByTestId("generate-ap-pain001-btn").click();
    await expect(page.getByTestId("ap-action-confirm-bar")).toBeVisible();
    await page.getByTestId("confirm-ap-action-btn").click();

    await expect(
      page.getByTestId("ap-payout-transmission-badge"),
    ).toContainText("bt_ap_", { timeout: 15_000 });

    // 7. Reconcile outbound bank debit via live ISO 20022 camt.053 DBIT
    const stmtId = `STMT-E2E-P2P-${runSuffix}`;
    const camtXml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>${stmtId}</MsgId></GrpHdr>
    <Stmt>
      <Id>${stmtId}</Id>
      <Acct><Id><IBAN>ES1221000418450200051332</IBAN></Id><Ccy>EUR</Ccy></Acct>
      <Ntry>
        <Amt Ccy="EUR">2115.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <BookgDt><Dt>2026-12-12</Dt></BookgDt>
        <NtryDtls><TxDtls><Refs><EndToEndId>E2E-${runSuffix}</EndToEndId></Refs><RmtInf><Ustrd>Vendor Payout ${matchedApInvoiceNumber}</Ustrd></RmtInf></TxDtls></NtryDtls>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

    const recRes = await page.request.post(
      `${API_URL}/api/financial/iso20022/statements/reconcile`,
      { data: { xmlContent: camtXml } },
    );
    expect(recRes.ok()).toBe(true);
    const recJson = (await recRes.json()) as {
      reconciliation: { reconciledCount: number };
    };
    expect(recJson.reconciliation.reconciledCount).toBe(1);

    // 8. Return to Shipment 360° -> verify Financially Closed & WCAG 2.1 AA compliance
    await page.goto(`/shipment-360?id=${encodeURIComponent(shipmentId)}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByTestId("shipment-job-pnl-panel")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId("job-pnl-closure-badge")).toContainText(
      /Financially Closed/i,
      { timeout: 15_000 },
    );

    await assertNoBlockingA11yViolations(
      page,
      "Shipment 360 Job P&L Closure Panel",
      '[data-testid="shipment-job-pnl-panel"]',
    );
  });

  test("2. Variance Dispute Hard-Block UI + Customer Portal Zero-Leak Enforcement", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAsAdmin(page);

    // Over-tolerance AP bill on the shipment (+900 EUR variance -> VARIANCE_DISPUTED)
    const disputedNumber = `AP-E2E-DISP-${runSuffix}`;
    const dispRes = await page.request.post(
      `${API_URL}/api/financial/freight-matching/ap-bills/match`,
      {
        data: {
          shipmentId,
          carrierName: "Maersk Line A/S",
          carrierInvoiceNumber: disputedNumber,
          currency: "EUR",
          lines: [
            {
              chargeCode: "BAS_FREIGHT",
              description: "Disputed Surcharge Overbill",
              amountCents: 300_000,
            },
          ],
        },
      },
    );
    expect(dispRes.ok()).toBe(true);
    const dispData = (await dispRes.json()) as {
      data: { apInvoiceId: string; matchStatus: string };
    };
    disputedApInvoiceId = dispData.data.apInvoiceId;
    expect(dispData.data.matchStatus).toBe("VARIANCE_DISPUTED");

    await page.goto(
      `/invoices?invoiceId=${encodeURIComponent(disputedApInvoiceId)}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.getByTestId("ap-workbench-banner")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId("ap-match-status-badge")).toContainText(
      "VARIANCE_DISPUTED",
    );
    await expect(page.getByTestId("ap-disputed-block-notice")).toBeVisible();
    await expect(page.getByTestId("approve-ap-btn")).toHaveCount(0);
    await expect(page.getByTestId("generate-ap-pain001-btn")).toHaveCount(0);

    // Zero-Leak Customer Portal check: CUSTOMER JWT refused on /job-pnl (403) & redacted on /my-shipments
    const customerToken = jwt.sign(
      {
        id: `usr_p2p_cust_${runSuffix}`,
        email: `cust.p2p.${runSuffix.toLowerCase()}@noatum.test`,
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
      const pnlForbidden = await custApi.get(
        `${API_URL}/api/shipments/${encodeURIComponent(shipmentId)}/job-pnl`,
      );
      expect(pnlForbidden.status()).toBe(403);

      const portalRes = await custApi.get(
        `${API_URL}/api/tracking/my-shipments`,
      );
      expect(portalRes.ok()).toBe(true);
      const raw = JSON.stringify(await portalRes.json());
      expect(raw).not.toContain(matchedApInvoiceNumber);
      expect(raw).not.toContain(disputedNumber);
      expect(raw).not.toContain("varianceCents");
      expect(raw).not.toContain("gl600000");
      expect(raw).not.toContain("WMS_STORAGE");
    } finally {
      await custApi.dispose();
    }
  });
});
