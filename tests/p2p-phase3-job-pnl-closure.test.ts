/**
 * @file p2p-phase3-job-pnl-closure.test.ts
 * @description Integration suite for ADR 0083 Phase 3A (`P2P-3A`): Unified Accrual-vs-Actual
 * Job P&L API (`GET /api/shipments/:id/job-pnl`), enriched `GET /api/shipments/:id/lifecycle`,
 * strict Zero-Leak `403` for external roles, cross-tenant isolation, GL `700000`/`600000`/`475000`
 * segregation, operational accrual breakdown (Freight/D&D/WMS-CFS), and strict `isFinanciallyClosed`
 * state transitions across AP approval and `camt.053` `DBIT` settlement.
 * @module @atlas/tests/p2p-phase3-job-pnl-closure
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies, users } from "../src/db/schema/core.js";
import { shipments } from "../src/db/schema/operations.js";
import {
  costs,
  invoiceItems,
  invoices,
  payments,
} from "../src/db/schema/finance.js";
import {
  bankStatementEntries,
  bankingTransmissions,
} from "../src/db/schema/financial_clearing.js";
import { getJWTConfig } from "../src/config/jwt.js";
import { getOperatorCompanyId } from "../src/lib/tenancy/index.js";
import { swiftIso20022Service } from "../src/services/swift-iso20022.service.js";

import {
  consolidationCostAllocations,
  consolidationMasterCosts,
  consolidations,
} from "../src/db/schema/index.js";
import { createFile } from "../src/modules/shipment-files/shipment-files.service.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "./helpers/shipment-file-cleanup.js";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  companyId: string;
}): string {
  return jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" });
}

describe("ADR 0083 Phase 3A — Unified Job P&L Closure API & Zero-Leak Guard", () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const companyA = `comp_p2p3_a_${suffix}`;
  const companyB = `comp_p2p3_b_${suffix}`;
  const vendorCompanyId = `comp_p2p3_vend_${suffix}`;
  const shipmentId = `shp_p2p3_${suffix}`;
  const accUserId = `usr_p2p3_acc_${suffix}`;

  const arInvoiceId = `inv_ar_p2p3_${suffix}`;
  const apInvoiceId = `inv_ap_p2p3_${suffix}`;
  const apInvoiceNumber = `AP-P2P3-${suffix.toUpperCase()}`;
  const stmtId = `STMT-P2P3-${suffix.toUpperCase()}`;

  let operatorAccountingToken: string;
  let tenantBAccountingToken: string;
  let tenantACustomerToken: string;
  let generatedTransmissionId: string | null = null;

  beforeAll(async () => {
    const now = new Date();
    const operatorCo = getOperatorCompanyId();

    await db
      .insert(companies)
      .values([
        { id: companyA, name: "P2P3 Importer Alpha" },
        { id: companyB, name: "P2P3 Importer Beta" },
        { id: vendorCompanyId, name: "Hapag-Lloyd Vendor AP" },
      ])
      .onConflictDoNothing();

    await db
      .insert(users)
      .values({
        id: accUserId,
        email: `acc-p2p3-${suffix}@atlas.com`,
        hashedPassword:
          "$2b$10$placeholderhashforphase3test000000000000000000000000",
        role: "ACCOUNTING",
        companyId: operatorCo,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(shipments)
      .values({
        id: shipmentId,
        trackingNumber: `TRKP2P3${suffix.toUpperCase()}`,
        status: "Delivered",
        origin: "CNSHA",
        destination: "ESBCN",
        companyId: companyA,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    // Seed categorized accruals: Freight (1500) + Demurrage (200) + WMS (100) = 1800 EUR (180,000 cents)
    await db
      .insert(costs)
      .values([
        {
          id: `cost_p3_frt_${suffix}`,
          shipmentId,
          amount: 1500.0,
          currency: "EUR",
          description: "Ocean Freight 40HC Buy",
          costCategory: "FREIGHT_BUY",
          sourceType: "QUOTE_ACCRUAL",
          sourceEntityId: `qt_${suffix}`,
          createdAt: now,
        },
        {
          id: `cost_p3_dem_${suffix}`,
          shipmentId,
          amount: 200.0,
          currency: "EUR",
          description: "Port Demurrage Day 1",
          costCategory: "DEMURRAGE",
          sourceType: "DEMURRAGE_ALERT",
          sourceEntityId: `dd_${suffix}`,
          createdAt: now,
        },
        {
          id: `cost_p3_wms_${suffix}`,
          shipmentId,
          amount: 100.0,
          currency: "EUR",
          description: "CFS Deconsolidation Storage",
          costCategory: "WMS_STORAGE",
          sourceType: "WMS_CFS",
          sourceEntityId: `wms_${suffix}`,
          createdAt: now,
        },
      ])
      .onConflictDoNothing();

    // Seed Paid AR invoice: 2500 EUR (2200 GL 700000 + 300 GL 475000 Suplido)
    await db
      .insert(invoices)
      .values([
        {
          id: arInvoiceId,
          invoiceNumber: `AR-P2P3-${suffix.toUpperCase()}`,
          type: "AR",
          shipmentId,
          companyId: companyA,
          amountCents: 250_000,
          currency: "EUR",
          status: "Paid",
          dueDate: new Date(now.getTime() + 30 * 86_400_000),
          paidDate: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: apInvoiceId,
          invoiceNumber: apInvoiceNumber,
          type: "AP",
          shipmentId,
          companyId: vendorCompanyId,
          amountCents: 181_500,
          expectedAccrualCents: 180_000,
          varianceCents: 1_500,
          matchStatus: "MATCHED_PENDING_APPROVAL",
          currency: "EUR",
          status: "Draft",
          dueDate: new Date(now.getTime() + 30 * 86_400_000),
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(invoiceItems)
      .values([
        {
          id: `item_p3_ar_frt_${suffix}`,
          invoiceId: arInvoiceId,
          description: "Ocean Freight 40HC Sell",
          quantity: 1,
          unitPriceCents: 220_000,
          totalCents: 220_000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `item_p3_ar_sup_${suffix}`,
          invoiceId: arInvoiceId,
          description: "Customs Duty Suplido Pass-Through",
          quantity: 1,
          unitPriceCents: 30_000,
          totalCents: 30_000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `item_p3_ap_frt_${suffix}`,
          invoiceId: apInvoiceId,
          description: "Carrier Freight + Port Charges",
          quantity: 1,
          unitPriceCents: 181_500,
          totalCents: 181_500,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    operatorAccountingToken = signToken({
      id: accUserId,
      email: `acc-p2p3-${suffix}@atlas.com`,
      role: "ACCOUNTING",
      companyId: operatorCo,
    });
    tenantBAccountingToken = signToken({
      id: `usr_p2p3_tenB_${suffix}`,
      email: `acc-b-${suffix}@other.com`,
      role: "ACCOUNTING",
      companyId: companyB,
    });
    tenantACustomerToken = signToken({
      id: `usr_p2p3_cust_${suffix}`,
      email: `cust-a-${suffix}@importer.com`,
      role: "CUSTOMER",
      companyId: companyA,
    });

    await app.ready();
  });

  afterAll(async () => {
    await db
      .delete(bankStatementEntries)
      .where(eq(bankStatementEntries.statementId, stmtId));
    if (generatedTransmissionId) {
      await db
        .delete(bankingTransmissions)
        .where(eq(bankingTransmissions.id, generatedTransmissionId));
    }
    const invIds = [arInvoiceId, apInvoiceId];
    await db.delete(payments).where(inArray(payments.invoiceId, invIds));
    await db
      .delete(invoiceItems)
      .where(inArray(invoiceItems.invoiceId, invIds));
    await db.delete(costs).where(eq(costs.shipmentId, shipmentId));
    await db.delete(invoices).where(inArray(invoices.id, invIds));
    await db.delete(users).where(eq(users.id, accUserId));
    await db.delete(shipments).where(eq(shipments.id, shipmentId));
    await db
      .delete(companies)
      .where(inArray(companies.id, [companyA, companyB, vendorCompanyId]));
  });

  it("enforces Zero-Leak (403 for CUSTOMER) and cross-tenant isolation on GET /api/shipments/:id/job-pnl", async () => {
    const custRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/job-pnl`,
      headers: { authorization: `Bearer ${tenantACustomerToken}` },
    });
    expect(custRes.statusCode).toBe(403);
    expect(custRes.json().code).toBe("JOB_PNL_ZERO_LEAK_DENIED");

    const crossTenantRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/job-pnl`,
      headers: { authorization: `Bearer ${tenantBAccountingToken}` },
    });
    expect(crossTenantRes.statusCode).toBe(403);
  });

  it("reports accurate GL 700000/600000/475000 Job P&L and flips isFinanciallyClosed only after AP settles", async () => {
    // 1. Before AP approval: AR is Paid, AP is MATCHED_PENDING_APPROVAL -> NOT closed
    const beforeRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/job-pnl`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    expect(beforeRes.statusCode).toBe(200);
    const before = beforeRes.json();

    expect(before.revenue.arPaidTotalCents).toBe(250_000);
    expect(before.revenue.gl700000OperationalCents).toBe(220_000);
    expect(before.revenue.gl475000SuplidosCents).toBe(30_000);
    expect(before.accruals.freightBuyCents).toBe(150_000);
    expect(before.accruals.demurrageDetentionCents).toBe(20_000);
    expect(before.accruals.wmsCfsCents).toBe(10_000);
    expect(before.accruals.totalAccruedCents).toBe(180_000);
    expect(before.payables.apBilledTotalCents).toBe(181_500);
    expect(before.payables.pendingApprovalCount).toBe(1);
    expect(before.closure.allArSettled).toBe(true);
    expect(before.closure.allApSettled).toBe(false);
    expect(before.closure.isFinanciallyClosed).toBe(false);
    expect(before.closure.blockers.join(" ")).toContain(
      "awaiting accounting approval",
    );

    // 2. Approve AP bill -> accruals reconcile (no double-counting!), still awaits bank settlement
    const approveRes = await app.inject({
      method: "POST",
      url: `/api/invoices/${apInvoiceId}/approve-ap`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    expect(approveRes.statusCode).toBe(200);

    const midRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/job-pnl`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    const mid = midRes.json();
    expect(mid.accruals.reconciledAccrualCents).toBe(180_000);
    expect(mid.accruals.unreconciledAccrualCents).toBe(0);
    expect(mid.profitability.effectiveCostCents).toBe(181_500);
    expect(mid.profitability.grossMarginCents).toBe(68_500); // 250,000 - 181,500
    expect(mid.closure.isFinanciallyClosed).toBe(false);
    expect(mid.closure.blockers.join(" ")).toContain(
      "awaiting bank payout settlement",
    );

    // 3. Generate ISO 20022 pain.001 + settle via camt.053 DBIT -> Financially Closed!
    const payoutRes = await app.inject({
      method: "POST",
      url: "/api/financial/iso20022/ap/generate",
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
      payload: { invoiceId: apInvoiceId },
    });
    expect(payoutRes.statusCode).toBe(200);
    generatedTransmissionId = payoutRes.json().payoutTransmissionId;

    const camtXml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>${stmtId}</MsgId></GrpHdr>
    <Stmt>
      <Id>${stmtId}</Id>
      <Acct><Id><IBAN>ES1221000418450200051332</IBAN></Id><Ccy>EUR</Ccy></Acct>
      <Ntry>
        <Amt Ccy="EUR">1815.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <BookgDt><Dt>2026-12-12</Dt></BookgDt>
        <NtryDtls><TxDtls><Refs><EndToEndId>E2E-${suffix}</EndToEndId></Refs><RmtInf><Ustrd>AP ${apInvoiceNumber}</Ustrd></RmtInf></TxDtls></NtryDtls>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;
    const rec = await swiftIso20022Service.ingestBankStatement(camtXml);
    expect(rec.reconciledCount).toBe(1);

    const closedRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/job-pnl`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    const closed = closedRes.json();
    expect(closed.closure.allArSettled).toBe(true);
    expect(closed.closure.allApSettled).toBe(true);
    expect(closed.closure.isFinanciallyClosed).toBe(true);
    expect(closed.closure.blockers).toEqual([]);
    expect(closed.payables.apPaidTotalCents).toBe(181_500);

    // 4. Verify GET /api/shipments/:id/lifecycle mirrors unified AR+AP closure
    const lcRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/lifecycle`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    expect(lcRes.statusCode).toBe(200);
    const lc = lcRes.json();
    expect(lc.financialClosure.isFinanciallyClosed).toBe(true);
    expect(lc.financialClosure.apPaidTotalCents).toBe(181_500);
    expect(lc.financialClosure.closureBlockers).toEqual([]);
  });

  it("leaves a consolidation share unreconciled on AP approval and lists it in the P&L", async () => {
    const shp = `shp_p2p3_share_${suffix}`;
    const inv = `inv_p2p3_share_${suffix}`;
    const nullCost = `cost_p2p3_null_${suffix}`;
    const shareCost = `cost_p2p3_share_${suffix}`;
    const consId = `test_p2p3_cons_${suffix}`;
    const lineId = `test_p2p3_cmc_${suffix}`;
    let fileId = "";
    try {
      await db.insert(shipments).values({
        id: shp,
        trackingNumber: `TRKSH${suffix.toUpperCase()}`,
        status: "Delivered",
        origin: "CNSHA",
        destination: "ESBCN",
        companyId: companyA,
      });
      const { file } = await createFile(
        {
          userId: accUserId,
          companyId: companyA,
          role: "OPERATOR",
          isSuperAdmin: false,
        },
        {
          title: "test_p2p3_file",
          role: "FORWARDER",
          actingFor: "BUYER",
          incotermRule: "EXW",
          incotermNamedPlace: "Valencia",
        },
      );
      fileId = file.id;
      await db.insert(consolidations).values({
        id: consId,
        companyId: companyA,
        consolidationNumber: `CONS-T-${suffix}`,
        type: "LCL_CONSOLE",
        mode: "SEA",
      });
      await db.insert(consolidationMasterCosts).values({
        id: lineId,
        consolidationId: consId,
        description: "Ocean freight",
        costCategory: "FREIGHT_BUY",
        amount: 70,
        currency: "EUR",
      });
      await db.insert(costs).values([
        {
          id: nullCost,
          shipmentId: shp,
          amount: 30,
          currency: "EUR",
          sourceType: null,
        },
        {
          id: shareCost,
          shipmentId: shp,
          amount: 70,
          currency: "EUR",
          sourceType: "CONSOLIDATION_PRORATE",
          sourceEntityId: `calc_p2p3_${suffix}`,
        },
      ]);
      await db.insert(consolidationCostAllocations).values({
        id: `calc_p2p3_${suffix}`,
        masterCostId: lineId,
        fileId,
        shipmentId: shp,
        basisValue: 1,
        shareRatio: 1,
        amount: 70,
        currency: "EUR",
        status: "POSTED",
        costId: shareCost,
      });
      await db.insert(invoices).values({
        id: inv,
        invoiceNumber: `AP-SHARE-${suffix.toUpperCase()}`,
        type: "AP",
        shipmentId: shp,
        companyId: vendorCompanyId,
        amountCents: 3_000,
        matchStatus: "MATCHED_PENDING_APPROVAL",
        currency: "EUR",
        status: "Draft",
        dueDate: new Date(),
      });

      const approved = await app.inject({
        method: "POST",
        url: `/api/invoices/${inv}/approve-ap`,
        headers: { authorization: `Bearer ${operatorAccountingToken}` },
      });
      expect(approved.statusCode).toBe(200);
      const rows = await db
        .select()
        .from(costs)
        .where(eq(costs.shipmentId, shp));
      const linkOf = new Map(rows.map((c) => [c.id, c.reconciledApInvoiceId]));
      expect(linkOf.get(nullCost)).toBe(inv);
      expect(linkOf.get(shareCost)).toBeNull();

      const pnl = await app.inject({
        method: "GET",
        url: `/api/shipments/${shp}/job-pnl`,
        headers: { authorization: `Bearer ${operatorAccountingToken}` },
      });
      expect(pnl.statusCode).toBe(200);
      expect(pnl.json().accruals.unreconciledAccrualCents).toBe(7_000);
      expect(pnl.json().consolidationShares).toEqual([
        {
          costId: shareCost,
          consolidationId: consId,
          consolidationNumber: `CONS-T-${suffix}`,
          amount: 70,
          currency: "EUR",
        },
      ]);
    } finally {
      await deleteTestConsolidations([consId]);
      if (fileId) await deleteTestShipmentFiles([fileId]);
      await db.delete(costs).where(eq(costs.shipmentId, shp));
      await db.delete(invoiceItems).where(eq(invoiceItems.invoiceId, inv));
      await db.delete(invoices).where(eq(invoices.id, inv));
      await db.delete(shipments).where(eq(shipments.id, shp));
    }
  });
});
