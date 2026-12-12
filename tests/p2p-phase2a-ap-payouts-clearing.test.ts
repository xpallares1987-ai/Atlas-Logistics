/**
 * @file p2p-phase2a-ap-payouts-clearing.test.ts
 * @description Integration suite for ADR 0083 Phase 2A (`P2P-2A`): role-gated AP approval
 * (`POST /api/invoices/:id/approve-ap`), GL `600000`/`475000` outbox sync, shipment
 * `costs.reconciledApInvoiceId` linkage, ISO 20022 `pain.001` AP vendor disbursement
 * (`POST /api/financial/iso20022/ap/generate`), Tier-4B `camt.053` `DBIT` auto-reconciliation,
 * manual AP `Paid` sync, and Agent Network Clearing settlement events.
 * @module @atlas/tests/p2p-phase2a-ap-payouts-clearing
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies, users } from "../src/db/schema/core.js";
import { shipments } from "../src/db/schema/operations.js";
import {
  agentSettlements,
  costs,
  invoiceItems,
  invoices,
  payments,
} from "../src/db/schema/finance.js";
import {
  bankStatementEntries,
  bankingTransmissions,
} from "../src/db/schema/financial_clearing.js";
import { scmOutboxMessages } from "../src/db/schema/scm_foundation.js";
import { getJWTConfig } from "../src/config/jwt.js";
import { getOperatorCompanyId } from "../src/lib/tenancy/index.js";
import { bootstrapOperationalSubscribers } from "../src/scm/kernel/bootstrap-subscribers.js";
import { swiftIso20022Service } from "../src/services/swift-iso20022.service.js";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  companyId: string;
}): string {
  return jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" });
}

function buildCamt053Xml(params: {
  statementId: string;
  creditDebit: "CRDT" | "DBIT";
  amount: string;
  currency: string;
  endToEndId: string;
  remittanceInfo: string;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>${params.statementId}</MsgId></GrpHdr>
    <Stmt>
      <Id>${params.statementId}</Id>
      <Acct><Id><IBAN>ES1221000418450200051332</IBAN></Id><Ccy>${params.currency}</Ccy></Acct>
      <Ntry>
        <Amt Ccy="${params.currency}">${params.amount}</Amt>
        <CdtDbtInd>${params.creditDebit}</CdtDbtInd>
        <BookgDt><Dt>2026-12-12</Dt></BookgDt>
        <NtryDtls>
          <TxDtls>
            <Refs><EndToEndId>${params.endToEndId}</EndToEndId></Refs>
            <RmtInf><Ustrd>${params.remittanceInfo}</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;
}

describe("ADR 0083 Phase 2A — AP Approval, GL 600000, ISO 20022 Payouts & Agent Clearing", () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const companyA = `comp_p2p2a_a_${suffix}`;
  const companyB = `comp_p2p2a_b_${suffix}`;
  const vendorCompanyId = `comp_p2p2a_vend_${suffix}`;
  const shipmentId = `shp_p2p2a_${suffix}`;
  const freightCostId = `cost_p2p2a_frt_${suffix}`;
  const accUserId = `usr_op_acc_${suffix}`;

  const matchedApInvoiceId = `inv_ap_match_${suffix}`;
  const matchedApInvoiceNumber = `AP-MATCH-${suffix.toUpperCase()}`;
  const disputedApInvoiceId = `inv_ap_disp_${suffix}`;
  const disputedApInvoiceNumber = `AP-DISP-${suffix.toUpperCase()}`;
  const manualApInvoiceId = `inv_ap_man_${suffix}`;
  const manualApInvoiceNumber = `AP-MAN-${suffix.toUpperCase()}`;
  const arInvoiceId = `inv_ar_p2p2a_${suffix}`;

  let operatorAccountingToken: string;
  let operatorOperationsToken: string;
  let operatorSalesToken: string;
  let tenantAAccountingToken: string;
  let tenantBAccountingToken: string;
  let tenantACustomerToken: string;

  let generatedTransmissionId: string | null = null;
  let createdSettlementId: string | null = null;
  const statementIds: string[] = [];

  beforeAll(async () => {
    bootstrapOperationalSubscribers();
    const now = new Date();
    const operatorCo = getOperatorCompanyId();

    await db
      .insert(companies)
      .values([
        { id: companyA, name: "P2P2A Importer Alpha" },
        { id: companyB, name: "P2P2A Importer Beta" },
        { id: vendorCompanyId, name: "Maersk Line Carrier AP" },
      ])
      .onConflictDoNothing();

    await db
      .insert(users)
      .values({
        id: accUserId,
        email: `acc-${suffix}@atlas.com`,
        hashedPassword:
          "$2b$10$placeholderhashforphase2test000000000000000000000000",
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
        trackingNumber: `TRKP2P2A${suffix.toUpperCase()}`,
        status: "In Transit",
        origin: "CNSHA",
        destination: "ESBCN",
        companyId: companyA,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(costs)
      .values({
        id: freightCostId,
        shipmentId,
        amount: 1500.0,
        currency: "EUR",
        description: "Ocean Freight 40HC Buy Rate",
        costCategory: "FREIGHT_BUY",
        sourceType: "QUOTE_ACCRUAL",
        sourceEntityId: `qt_accrual_${suffix}`,
        reconciledApInvoiceId: null,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(invoices)
      .values([
        {
          id: matchedApInvoiceId,
          invoiceNumber: matchedApInvoiceNumber,
          type: "AP",
          shipmentId,
          companyId: vendorCompanyId,
          amountCents: 150_000,
          expectedAccrualCents: 150_000,
          varianceCents: 0,
          matchStatus: "MATCHED_PENDING_APPROVAL",
          currency: "EUR",
          status: "Draft",
          dueDate: new Date(now.getTime() + 30 * 86_400_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: disputedApInvoiceId,
          invoiceNumber: disputedApInvoiceNumber,
          type: "AP",
          shipmentId,
          companyId: vendorCompanyId,
          amountCents: 220_000,
          expectedAccrualCents: 150_000,
          varianceCents: 70_000,
          matchStatus: "VARIANCE_DISPUTED",
          currency: "EUR",
          status: "Draft",
          dueDate: new Date(now.getTime() + 30 * 86_400_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: manualApInvoiceId,
          invoiceNumber: manualApInvoiceNumber,
          type: "AP",
          shipmentId,
          companyId: vendorCompanyId,
          amountCents: 40_000,
          expectedAccrualCents: 40_000,
          varianceCents: 0,
          matchStatus: "APPROVED_FOR_PAYMENT",
          currency: "EUR",
          status: "Issued",
          dueDate: new Date(now.getTime() + 15 * 86_400_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: arInvoiceId,
          invoiceNumber: `AR-P2P2A-${suffix.toUpperCase()}`,
          type: "AR",
          shipmentId,
          companyId: companyA,
          amountCents: 210_000,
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
          id: `item_ap_frt_${suffix}`,
          invoiceId: matchedApInvoiceId,
          description: "Ocean Freight 40HC CNSHA-ESBCN",
          quantity: 1,
          unitPriceCents: 120_000,
          totalCents: 120_000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `item_ap_sup_${suffix}`,
          invoiceId: matchedApInvoiceId,
          description: "Customs Duty Suplido Pass-Through",
          quantity: 1,
          unitPriceCents: 30_000,
          totalCents: 30_000,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    operatorAccountingToken = signToken({
      id: accUserId,
      email: `acc-${suffix}@atlas.com`,
      role: "ACCOUNTING",
      companyId: operatorCo,
    });
    operatorOperationsToken = signToken({
      id: `usr_op_ops_${suffix}`,
      email: `ops-${suffix}@atlas.com`,
      role: "OPERATIONS",
      companyId: operatorCo,
    });
    operatorSalesToken = signToken({
      id: `usr_op_sales_${suffix}`,
      email: `sales-${suffix}@atlas.com`,
      role: "SALES",
      companyId: operatorCo,
    });
    tenantAAccountingToken = signToken({
      id: `usr_tenA_acc_${suffix}`,
      email: `acc-a-${suffix}@importer.com`,
      role: "ACCOUNTING",
      companyId: companyA,
    });
    tenantBAccountingToken = signToken({
      id: `usr_tenB_acc_${suffix}`,
      email: `acc-b-${suffix}@other.com`,
      role: "ACCOUNTING",
      companyId: companyB,
    });
    tenantACustomerToken = signToken({
      id: `usr_tenA_cust_${suffix}`,
      email: `cust-a-${suffix}@importer.com`,
      role: "CUSTOMER",
      companyId: companyA,
    });

    await app.ready();
  });

  afterAll(async () => {
    if (statementIds.length > 0) {
      await db
        .delete(bankStatementEntries)
        .where(inArray(bankStatementEntries.statementId, statementIds));
    }
    if (generatedTransmissionId) {
      await db
        .delete(bankingTransmissions)
        .where(eq(bankingTransmissions.id, generatedTransmissionId));
    }
    if (createdSettlementId) {
      await db
        .delete(agentSettlements)
        .where(eq(agentSettlements.id, createdSettlementId));
    }

    const invIds = [
      matchedApInvoiceId,
      disputedApInvoiceId,
      manualApInvoiceId,
      arInvoiceId,
    ];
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

  it("enforces RBAC & cross-tenant isolation on POST /api/invoices/:id/approve-ap", async () => {
    for (const token of [
      operatorOperationsToken,
      operatorSalesToken,
      tenantACustomerToken,
      tenantBAccountingToken,
    ]) {
      const res = await app.inject({
        method: "POST",
        url: `/api/invoices/${matchedApInvoiceId}/approve-ap`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(403);
    }
  });

  it("hard-blocks VARIANCE_DISPUTED AP bills and AR invoices on approve-ap (409)", async () => {
    const disputedRes = await app.inject({
      method: "POST",
      url: `/api/invoices/${disputedApInvoiceId}/approve-ap`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    expect(disputedRes.statusCode).toBe(409);
    expect(disputedRes.json().code).toBe("AP_VARIANCE_DISPUTED");

    const arRes = await app.inject({
      method: "POST",
      url: `/api/invoices/${arInvoiceId}/approve-ap`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    expect(arRes.statusCode).toBe(409);
    expect(arRes.json().code).toBe("AP_TYPE_REQUIRED");
  });

  it("approves matched AP bill, reconciles shipment costs, enqueues GL 600000/475000, and replays idempotently", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/invoices/${matchedApInvoiceId}/approve-ap`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.matchStatus).toBe("APPROVED_FOR_PAYMENT");
    expect(body.status).toBe("Issued");
    expect(body.approvedByUserId).toBe(accUserId);
    expect(body.reconciledCostIds).toContain(freightCostId);
    expect(body.glSyncJobId).toBeTruthy();
    expect(body.idempotent).toBe(false);

    const [reconciledCost] = await db
      .select()
      .from(costs)
      .where(eq(costs.id, freightCostId))
      .limit(1);
    expect(reconciledCost.reconciledApInvoiceId).toBe(matchedApInvoiceId);

    const outboxRows = await db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.aggregateId, matchedApInvoiceId));

    const glMsg = outboxRows.find(
      (r) => r.eventType === "accounting.SYNC_GL_INVOICE",
    );
    expect(glMsg).toBeDefined();
    const glPayload = JSON.parse(glMsg!.payloadJson) as {
      lines: Array<{ glAccountNumber: string; isDisbursement: boolean }>;
    };
    expect(glPayload.lines.some((l) => l.glAccountNumber === "600000")).toBe(
      true,
    );
    expect(
      glPayload.lines.some(
        (l) => l.glAccountNumber === "475000" && l.isDisbursement,
      ),
    ).toBe(true);
    expect(outboxRows.some((r) => r.eventType === "ap.invoice.approved")).toBe(
      true,
    );

    const replay = await app.inject({
      method: "POST",
      url: `/api/invoices/${matchedApInvoiceId}/approve-ap`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().idempotent).toBe(true);
  });

  it("enforces operator-only + ACCOUNTING RBAC + approval gate on ISO 20022 pain.001 AP payout", async () => {
    const tenantRes = await app.inject({
      method: "POST",
      url: "/api/financial/iso20022/ap/generate",
      headers: { authorization: `Bearer ${tenantAAccountingToken}` },
      payload: { invoiceId: matchedApInvoiceId },
    });
    expect(tenantRes.statusCode).toBe(403);

    const opsRes = await app.inject({
      method: "POST",
      url: "/api/financial/iso20022/ap/generate",
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
      payload: { invoiceId: matchedApInvoiceId },
    });
    expect(opsRes.statusCode).toBe(403);

    const blockedRes = await app.inject({
      method: "POST",
      url: "/api/financial/iso20022/ap/generate",
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
      payload: { invoiceId: disputedApInvoiceId },
    });
    expect(blockedRes.statusCode).toBe(409);
    expect(blockedRes.json().error).toBe("AP_APPROVAL_REQUIRED");

    const okRes = await app.inject({
      method: "POST",
      url: "/api/financial/iso20022/ap/generate",
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
      payload: {
        invoiceId: matchedApInvoiceId,
        creditorIban: "DK5000400440116243",
        creditorBic: "DABADKKKXXX",
      },
    });
    expect(okRes.statusCode).toBe(200);
    const body = okRes.json();
    expect(body.success).toBe(true);
    expect(body.idempotent).toBe(false);
    expect(body.payoutTransmissionId).toMatch(/^bt_ap_/);
    expect(body.payment.messageType).toBe("PAIN_001");
    expect(body.payment.payloadXml).toContain("pain.001.001.09");
    expect(body.payment.payloadXml).toContain(matchedApInvoiceNumber);
    expect(body.payment.payloadHashSha256).toHaveLength(64);
    generatedTransmissionId = body.payoutTransmissionId;

    const replay = await app.inject({
      method: "POST",
      url: "/api/financial/iso20022/ap/generate",
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
      payload: { invoiceId: matchedApInvoiceId },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().idempotent).toBe(true);
    expect(replay.json().payoutTransmissionId).toBe(generatedTransmissionId);

    const outboxRows = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, matchedApInvoiceId),
          eq(scmOutboxMessages.eventType, "ap.payment.initiated"),
        ),
      );
    expect(outboxRows.length).toBe(1);
  });

  it("auto-settles approved AP bill on camt.053 DBIT ingestion while ignoring disputed AP bills", async () => {
    const stmtBlocked = `STMT-DBIT-BLK-${suffix.toUpperCase()}`;
    statementIds.push(stmtBlocked);
    const blockedResult = await swiftIso20022Service.ingestBankStatement(
      buildCamt053Xml({
        statementId: stmtBlocked,
        creditDebit: "DBIT",
        amount: "2200.00",
        currency: "EUR",
        endToEndId: `E2E-BLK-${suffix}`,
        remittanceInfo: `AP Payout ${disputedApInvoiceNumber}`,
      }),
    );
    expect(blockedResult.reconciledCount).toBe(0);
    expect(blockedResult.unmatchedCount).toBe(1);

    const stmtOk = `STMT-DBIT-OK-${suffix.toUpperCase()}`;
    statementIds.push(stmtOk);
    const okResult = await swiftIso20022Service.ingestBankStatement(
      buildCamt053Xml({
        statementId: stmtOk,
        creditDebit: "DBIT",
        amount: "1500.00",
        currency: "EUR",
        endToEndId: `E2E-OK-${suffix}`,
        remittanceInfo: `Vendor Disbursement ${matchedApInvoiceNumber}`,
      }),
    );
    expect(okResult.reconciledCount).toBe(1);
    expect(okResult.entries[0].matchedInvoiceId).toBe(matchedApInvoiceId);

    const [settledInv] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, matchedApInvoiceId))
      .limit(1);
    expect(settledInv.status).toBe("Paid");
    expect(settledInv.matchStatus).toBe("PAID");
    expect(settledInv.paidDate).not.toBeNull();

    const payRows = await db
      .select()
      .from(payments)
      .where(eq(payments.invoiceId, matchedApInvoiceId));
    expect(payRows.length).toBe(1);
    expect(payRows[0].amount).toBe(1500);

    if (generatedTransmissionId) {
      const [txRow] = await db
        .select()
        .from(bankingTransmissions)
        .where(eq(bankingTransmissions.id, generatedTransmissionId))
        .limit(1);
      expect(txRow.status).toBe("ACKED");
    }

    const settledEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, matchedApInvoiceId),
          eq(scmOutboxMessages.eventType, "ap.invoice.settled"),
        ),
      );
    expect(settledEvents.length).toBe(1);
  });

  it("syncs AP matchStatus=PAID on manual PUT /api/invoices/:id/status and emits Agent Clearing events", async () => {
    const statusRes = await app.inject({
      method: "PUT",
      url: `/api/invoices/${manualApInvoiceId}/status`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
      payload: { status: "Paid" },
    });
    expect(statusRes.statusCode).toBe(200);

    const [manualInv] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, manualApInvoiceId))
      .limit(1);
    expect(manualInv.status).toBe("Paid");
    expect(manualInv.matchStatus).toBe("PAID");

    const manualSettledEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, manualApInvoiceId),
          eq(scmOutboxMessages.eventType, "ap.invoice.settled"),
        ),
      );
    expect(manualSettledEvents.length).toBe(1);

    const createStlRes = await app.inject({
      method: "POST",
      url: "/api/agent-settlements",
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
      payload: {
        agentId: vendorCompanyId,
        periodStart: "2026-12-01T00:00:00.000Z",
        periodEnd: "2026-12-31T23:59:59.000Z",
        currency: "EUR",
      },
    });
    expect(createStlRes.statusCode).toBe(200);
    createdSettlementId = createStlRes.json().id;
    expect(createdSettlementId).toBeTruthy();

    const forbiddenSettle = await app.inject({
      method: "PUT",
      url: `/api/agent-settlements/${createdSettlementId}/settle`,
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
    });
    expect(forbiddenSettle.statusCode).toBe(403);

    const settleRes = await app.inject({
      method: "PUT",
      url: `/api/agent-settlements/${createdSettlementId}/settle`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    expect(settleRes.statusCode).toBe(200);
    expect(settleRes.json().status).toBe("Settled");
    expect(settleRes.json().idempotent).toBe(false);

    const stlOutbox = await db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.aggregateId, createdSettlementId!));
    expect(
      stlOutbox.some((m) => m.eventType === "agent.settlement.created"),
    ).toBe(true);
    expect(
      stlOutbox.some((m) => m.eventType === "agent.settlement.settled"),
    ).toBe(true);
  });
});
