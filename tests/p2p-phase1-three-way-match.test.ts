/**
 * @file p2p-phase1-three-way-match.test.ts
 * @description Unit and integration verification suite for ADR 0083 Phase 1A (`P2P-1A`):
 * integer-cents dual tolerance (`<= 2%` or `<= $25`), live DB shipment accrual benchmarking,
 * safe-draft `MATCHED_PENDING_APPROVAL` vs `VARIANCE_DISPUTED` with auto-opened blocking
 * exception + carrier dispute draft, `ap.invoice.matched` / `ap.invoice.variance_detected`
 * outbox emission, `ap.invoice.ingested` subscriber idempotency, and operator tenancy + RBAC.
 * @module @atlas/tests/p2p-phase1-three-way-match
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies } from "../src/db/schema/core.js";
import { quotes } from "../src/db/schema/pricing.js";
import { bookings, shipments } from "../src/db/schema/operations.js";
import { costs, invoices, invoiceItems } from "../src/db/schema/finance.js";
import {
  freightInvoiceLines,
  freightOcrExtractions,
  threeWayMatchAudits,
} from "../src/db/schema/freight_matching.js";
import { scmOperationalExceptionsV2 } from "../src/db/schema/scm_operational_intelligence_sqlite.js";
import {
  scmOutboxMessages,
  scmInboxProcessedMessages,
} from "../src/db/schema/scm_foundation.js";
import { getJWTConfig } from "../src/config/jwt.js";
import { getOperatorCompanyId } from "../src/lib/tenancy/index.js";
import { outboxBus } from "../src/scm/kernel/outbox-bus.js";
import { bootstrapOperationalSubscribers } from "../src/scm/kernel/bootstrap-subscribers.js";
import { DEFAULT_OPERATOR_ACTOR } from "../src/scm/kernel/primitives.js";
import {
  evaluateApMatchTolerance,
  resolveShipmentApBenchmark,
} from "../src/services/accounting/three-way-match.service.js";
import { handleApInvoiceIngested } from "../src/services/lifecycle/ap-matching.subscriber.js";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  companyId: string;
}): string {
  return jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" });
}

describe("ADR 0083 Phase 1A — Procure-to-Pay Safe-Draft 3-Way Match & Variance Escalation", () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const companyA = `comp_p2p1a_${suffix}`;
  const quoteId = `qt_p2p1a_${suffix}`;
  const bookingId = `bkg_p2p1a_${suffix}`;
  const shipmentId = `shp_p2p1a_${suffix}`;
  const freightCostId = `cost_p2p1a_frt_${suffix}`;
  const demurrageCostId = `cost_p2p1a_dem_${suffix}`;
  const subscriberApInvoiceId = `inv_ap_sub_${suffix}`;

  let tenantAccountingToken: string;
  let operatorSalesToken: string;
  let operatorAccountingToken: string;

  const createdApInvoiceIds: string[] = [subscriberApInvoiceId];
  const createdExtractionIds: string[] = [];
  const createdExceptionIds: string[] = [];

  beforeAll(async () => {
    const now = new Date();
    const nextMonth = new Date(now.getTime() + 30 * 86_400_000);
    const operatorCo = getOperatorCompanyId();

    await db
      .insert(companies)
      .values([{ id: companyA, name: "P2P Phase 1A Importer" }])
      .onConflictDoNothing();

    await db
      .insert(quotes)
      .values({
        id: quoteId,
        quoteNumber: `QT-P2P1A-${suffix.toUpperCase()}`,
        customerId: companyA,
        equipment: "40HC",
        buyRateTotalCents: 180_000,
        sellMarginCents: 60_000,
        sellRateTotalCents: 240_000,
        status: "CONVERTED",
        validTo: nextMonth,
        convertedBookingId: bookingId,
        convertedAt: now,
        lockedRateSnapshotJson: {
          quoteId,
          quoteNumber: `QT-P2P1A-${suffix.toUpperCase()}`,
          equipment: "40HC",
          buyRateTotalCents: 180_000,
          sellMarginCents: 60_000,
          sellRateTotalCents: 240_000,
          currency: "EUR",
          validTo: nextMonth.toISOString(),
          lockedAt: now.toISOString(),
        },
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(shipments)
      .values({
        id: shipmentId,
        trackingNumber: `TRKP2P1A${suffix.toUpperCase()}`,
        status: "IN_TRANSIT",
        origin: "CNSHA",
        destination: "ESBCN",
        companyId: companyA,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(bookings)
      .values({
        id: bookingId,
        referenceNumber: `BKG-P2P1A-${suffix.toUpperCase()}`,
        status: "CONFIRMED",
        origin: "CNSHA",
        destination: "ESBCN",
        equipment: "40HC",
        quoteId,
        shipmentId,
        customerId: companyA,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    // Seed live shipment accruals: EUR 1,800 Freight Buy + EUR 150 Demurrage = EUR 1,950 (195,000 cents)
    await db
      .insert(costs)
      .values([
        {
          id: freightCostId,
          shipmentId,
          amount: 1800,
          currency: "EUR",
          description: "Ocean Freight Buy Accrual",
          costCategory: "FREIGHT_BUY",
          sourceType: "QUOTE_ACCRUAL",
          sourceEntityId: quoteId,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: demurrageCostId,
          shipmentId,
          amount: 150,
          currency: "EUR",
          description: "Port Demurrage Accrual (1 day)",
          costCategory: "DEMURRAGE",
          sourceType: "DEMURRAGE_ALERT",
          sourceEntityId: `dem_${suffix}`,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    bootstrapOperationalSubscribers();

    tenantAccountingToken = signToken({
      id: `u_p2p1a_ten_acct_${suffix}`,
      email: "acct@tenant.test",
      role: "ACCOUNTING",
      companyId: companyA,
    });
    operatorSalesToken = signToken({
      id: `u_p2p1a_op_sales_${suffix}`,
      email: "sales@operator.test",
      role: "SALES",
      companyId: operatorCo,
    });
    operatorAccountingToken = signToken({
      id: `u_p2p1a_op_acct_${suffix}`,
      email: "acct@operator.test",
      role: "ACCOUNTING",
      companyId: operatorCo,
    });

    await app.ready();
  }, 60_000);

  afterAll(async () => {
    if (createdExceptionIds.length > 0) {
      await db
        .delete(scmOperationalExceptionsV2)
        .where(
          inArray(scmOperationalExceptionsV2.exceptionId, createdExceptionIds),
        );
    }
    await db
      .delete(threeWayMatchAudits)
      .where(eq(threeWayMatchAudits.shipmentId, shipmentId));
    if (createdApInvoiceIds.length > 0) {
      await db
        .delete(invoiceItems)
        .where(inArray(invoiceItems.invoiceId, createdApInvoiceIds));
      await db
        .delete(scmOutboxMessages)
        .where(inArray(scmOutboxMessages.aggregateId, createdApInvoiceIds));
      await db
        .delete(invoices)
        .where(inArray(invoices.id, createdApInvoiceIds));
    }
    if (createdExtractionIds.length > 0) {
      await db
        .delete(freightInvoiceLines)
        .where(inArray(freightInvoiceLines.extractionId, createdExtractionIds));
      await db
        .delete(freightOcrExtractions)
        .where(inArray(freightOcrExtractions.id, createdExtractionIds));
    }
    await db
      .delete(scmInboxProcessedMessages)
      .where(
        eq(
          scmInboxProcessedMessages.consumerName,
          "ap-three-way-match-subscriber",
        ),
      );
    await db
      .delete(costs)
      .where(inArray(costs.id, [freightCostId, demurrageCostId]));
    await db.delete(bookings).where(eq(bookings.id, bookingId));
    await db.delete(shipments).where(eq(shipments.id, shipmentId));
    await db.delete(quotes).where(eq(quotes.id, quoteId));
    await db.delete(companies).where(eq(companies.id, companyA));
  });

  // ==========================================================================
  // 1. PURE DUAL-TOLERANCE UNIT TESTS (<= 2% OR <= $25 IN INTEGER CENTS)
  // ==========================================================================

  it("evaluates dual tolerance (<= 2% or <= $25 / 2,500 cents) accurately in integer cents", () => {
    // Exact match
    const exact = evaluateApMatchTolerance({
      billedCents: 195_000,
      expectedCents: 195_000,
    });
    expect(exact.withinTolerance).toBe(true);
    expect(exact.matchStatus).toBe("MATCHED_PENDING_APPROVAL");
    expect(exact.varianceCents).toBe(0);

    // Within $25 (2,500 cents) even when > 2% (5% on $500)
    const withinDollar = evaluateApMatchTolerance({
      billedCents: 52_500,
      expectedCents: 50_000,
    });
    expect(withinDollar.variancePercent).toBe(5);
    expect(withinDollar.withinTolerance).toBe(true);
    expect(withinDollar.matchStatus).toBe("MATCHED_PENDING_APPROVAL");

    // Within 2% even when > $25 ($90 on $5,000 = 1.8%)
    const withinPct = evaluateApMatchTolerance({
      billedCents: 509_000,
      expectedCents: 500_000,
    });
    expect(withinPct.variancePercent).toBe(1.8);
    expect(withinPct.withinTolerance).toBe(true);
    expect(withinPct.matchStatus).toBe("MATCHED_PENDING_APPROVAL");

    // Over BOTH 2% AND $25 ($400 on $1,950 = 20.51%) -> VARIANCE_DISPUTED
    const overBoth = evaluateApMatchTolerance({
      billedCents: 235_000,
      expectedCents: 195_000,
    });
    expect(overBoth.varianceCents).toBe(40_000);
    expect(overBoth.variancePercent).toBe(20.51);
    expect(overBoth.withinTolerance).toBe(false);
    expect(overBoth.matchStatus).toBe("VARIANCE_DISPUTED");
    expect(overBoth.auditVerdict).toBe("DISPUTED_REJECTED");
  });

  // ==========================================================================
  // 2. OPERATOR TENANCY, RBAC & END-TO-END MATCH / VARIANCE DISPUTE FLOW
  // ==========================================================================

  it("enforces operator tenancy & RBAC, matches within-tolerance AP bills to MATCHED_PENDING_APPROVAL, and escalates over-tolerance variances to VARIANCE_DISPUTED with blocking exception + dispute draft", async () => {
    // Verify live benchmark resolver reads persisted shipment accruals (195,000 cents)
    const benchmark = await resolveShipmentApBenchmark(shipmentId);
    expect(benchmark?.expectedTotalCents).toBe(195_000);
    expect(benchmark?.hasLiveBenchmark).toBe(true);

    // Negative Tenancy: tenant-bound caller refused with 403 TENANT_ACCESS_DENIED
    const tenantRes = await app.inject({
      method: "POST",
      url: "/api/financial/freight-matching/ap-bills/match",
      headers: { authorization: `Bearer ${tenantAccountingToken}` },
      payload: { shipmentId, billedAmountCents: 195_000 },
    });
    expect(tenantRes.statusCode).toBe(403);
    expect(tenantRes.json().code).toBe("TENANT_ACCESS_DENIED");

    // Negative RBAC: operator SALES refused with 403
    const salesRes = await app.inject({
      method: "POST",
      url: "/api/financial/freight-matching/ap-bills/match",
      headers: { authorization: `Bearer ${operatorSalesToken}` },
      payload: { shipmentId, billedAmountCents: 195_000 },
    });
    expect(salesRes.statusCode).toBe(403);

    // A) Within-tolerance AP bill: 197,000 cents (+2,000 cents / 1.03%) -> MATCHED_PENDING_APPROVAL
    const withinInvNumber = `AP-P2P1A-OK-${suffix.toUpperCase()}`;
    const matchRes = await app.inject({
      method: "POST",
      url: "/api/financial/freight-matching/ap-bills/match",
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
      payload: {
        shipmentId,
        carrierName: "Maersk Line A/S",
        carrierInvoiceNumber: withinInvNumber,
        currency: "EUR",
        lines: [
          {
            chargeCode: "BAS_FREIGHT",
            description: "Ocean Freight 40HC",
            amountCents: 182_000,
          },
          {
            chargeCode: "DEMURRAGE",
            description: "Port Demurrage 1 day",
            amountCents: 15_000,
          },
        ],
      },
    });
    expect(matchRes.statusCode).toBe(200);
    const matchData = matchRes.json().data;
    createdApInvoiceIds.push(matchData.apInvoiceId);
    if (matchData.extractionId)
      createdExtractionIds.push(matchData.extractionId);

    expect(matchData.matchStatus).toBe("MATCHED_PENDING_APPROVAL");
    expect(matchData.evaluation.withinTolerance).toBe(true);
    expect(matchData.evaluation.expectedCents).toBe(195_000);
    expect(matchData.evaluation.varianceCents).toBe(2_000);
    expect(matchData.blockingExceptionId).toBeNull();
    expect(matchData.disputeDraft).toBeNull();

    // Verify AP invoice stays in Draft (never auto-posted!) with matchStatus = MATCHED_PENDING_APPROVAL
    const [matchedInv] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, matchData.apInvoiceId))
      .limit(1);
    expect(matchedInv.type).toBe("AP");
    expect(matchedInv.status).toBe("Draft");
    expect(matchedInv.matchStatus).toBe("MATCHED_PENDING_APPROVAL");
    expect(matchedInv.expectedAccrualCents).toBe(195_000);
    expect(matchedInv.varianceCents).toBe(2_000);

    // Verify ap.invoice.matched outbox event
    const matchedEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.aggregateId, matchData.apInvoiceId));
    expect(
      matchedEvents.some((e) => e.eventType === "ap.invoice.matched"),
    ).toBe(true);

    // B) Over-tolerance AP bill: 235,000 cents (+40,000 cents / 20.51%) -> VARIANCE_DISPUTED
    const disputedInvNumber = `AP-P2P1A-VAR-${suffix.toUpperCase()}`;
    const disputeRes = await app.inject({
      method: "POST",
      url: "/api/financial/freight-matching/ap-bills/match",
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
      payload: {
        shipmentId,
        carrierName: "MSC Mediterranean Shipping",
        carrierInvoiceNumber: disputedInvNumber,
        currency: "EUR",
        lines: [
          {
            chargeCode: "BAS_FREIGHT",
            description: "Ocean Freight 40HC Overcharge",
            amountCents: 220_000,
          },
          {
            chargeCode: "DEMURRAGE",
            description: "Port Demurrage 1 day",
            amountCents: 15_000,
          },
        ],
      },
    });
    expect(disputeRes.statusCode).toBe(200);
    const disputeData = disputeRes.json().data;
    createdApInvoiceIds.push(disputeData.apInvoiceId);
    if (disputeData.extractionId) {
      createdExtractionIds.push(disputeData.extractionId);
    }
    if (disputeData.blockingExceptionId) {
      createdExceptionIds.push(disputeData.blockingExceptionId);
    }

    expect(disputeData.matchStatus).toBe("VARIANCE_DISPUTED");
    expect(disputeData.evaluation.withinTolerance).toBe(false);
    expect(disputeData.evaluation.varianceCents).toBe(40_000);
    expect(disputeData.blockingExceptionId).toBeTruthy();
    expect(disputeData.disputeDraft).toBeTruthy();
    expect(disputeData.disputeDraft.recommendedCreditNoteCents).toBe(40_000);

    // Confirm blocking exception persisted in op_intelligence_exceptions_v2
    const [exc] = await db
      .select()
      .from(scmOperationalExceptionsV2)
      .where(
        eq(
          scmOperationalExceptionsV2.exceptionId,
          disputeData.blockingExceptionId,
        ),
      )
      .limit(1);
    expect(exc).toBeTruthy();
    expect(exc.isBlocking).toBe(1);
    expect(exc.status).toBe("OPEN");
    expect(exc.assignedTeam).toBe("ACCOUNTING");

    // Confirm ap.invoice.variance_detected outbox event
    const varianceEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.aggregateId, disputeData.apInvoiceId));
    expect(
      varianceEvents.some(
        (e) => e.eventType === "ap.invoice.variance_detected",
      ),
    ).toBe(true);

    // Verify GET /api/financial/freight-matching/ap-bills/:id/match detail endpoint
    const detailRes = await app.inject({
      method: "GET",
      url: `/api/financial/freight-matching/ap-bills/${disputeData.apInvoiceId}/match`,
      headers: { authorization: `Bearer ${operatorAccountingToken}` },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json().data;
    expect(detail.matchStatus).toBe("VARIANCE_DISPUTED");
    expect(detail.blockingExceptionId).toBe(disputeData.blockingExceptionId);
    expect(detail.disputeDraft.recommendedCreditNoteCents).toBe(40_000);
    expect(detail.lines.length).toBe(2);
  });

  // ==========================================================================
  // 3. OUTBOX SUBSCRIBER (`ap.invoice.ingested`) & IDEMPOTENT REPLAY
  // ==========================================================================

  it("auto-reconciles AP invoices via ap.invoice.ingested outbox subscriber and skips idempotent replay", async () => {
    const now = new Date();
    const invNum = `AP-P2P1A-SUB-${suffix.toUpperCase()}`;

    await db.insert(invoices).values({
      id: subscriberApInvoiceId,
      invoiceNumber: invNum,
      type: "AP",
      shipmentId,
      companyId: companyA,
      amountCents: 196_000, // +1,000 cents / 0.51% -> within tolerance
      currency: "EUR",
      status: "Draft",
      matchStatus: "UNMATCHED",
      dueDate: new Date(now.getTime() + 30 * 86_400_000),
      createdAt: now,
      updatedAt: now,
    });

    await outboxBus.publish({
      eventType: "ap.invoice.ingested",
      producerContext: "test",
      aggregateType: "Invoice",
      aggregateId: subscriberApInvoiceId,
      correlationId: shipmentId,
      causationId: `ing_${suffix}`,
      actor: { ...DEFAULT_OPERATOR_ACTOR, organizationId: companyA },
      payload: {
        apInvoiceId: subscriberApInvoiceId,
        shipmentId,
      },
    });

    await outboxBus.relayPendingEvents();

    const [reconciled] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, subscriberApInvoiceId))
      .limit(1);
    expect(reconciled.matchStatus).toBe("MATCHED_PENDING_APPROVAL");
    expect(reconciled.expectedAccrualCents).toBe(195_000);
    expect(reconciled.varianceCents).toBe(1_000);
    if (reconciled.sourceExtractionId) {
      createdExtractionIds.push(reconciled.sourceExtractionId);
    }

    // Replaying subscriber skips already-matched invoice cleanly
    const replay = await handleApInvoiceIngested({
      eventId: `evt_ap_replay_${suffix}`,
      eventType: "ap.invoice.ingested",
      schemaVersion: 1,
      producerContext: "test",
      aggregateType: "Invoice",
      aggregateId: subscriberApInvoiceId,
      aggregateVersion: 1,
      correlationId: shipmentId,
      causationId: shipmentId,
      actor: DEFAULT_OPERATOR_ACTOR,
      occurredAt: new Date().toISOString(),
      payload: { apInvoiceId: subscriberApInvoiceId, shipmentId },
    });
    expect(replay).toBeNull();
  });

  // ==========================================================================
  // 4. CONSOLIDATION SHARES STAY OUT OF THE AP BENCHMARK (ADR 0092 D7)
  // ==========================================================================

  it("keeps the benchmark unchanged by a consolidation share", async () => {
    const before = await resolveShipmentApBenchmark(shipmentId);
    const shareCostId = `cost_p2p1a_share_${suffix}`;
    await db.insert(costs).values({
      id: shareCostId,
      shipmentId,
      amount: 500,
      currency: "EUR",
      description: "Ocean Freight (CONS-T share)",
      costCategory: "FREIGHT_BUY",
      sourceType: "CONSOLIDATION_PRORATE",
      sourceEntityId: `calc_p2p1a_${suffix}`,
    });
    try {
      const after = await resolveShipmentApBenchmark(shipmentId);
      expect(after?.expectedTotalCents).toBe(before?.expectedTotalCents);
      expect(after?.costIds).not.toContain(shareCostId);
      expect(after?.costIds).toEqual(before?.costIds);
    } finally {
      await db.delete(costs).where(eq(costs.id, shareCostId));
    }
  });
});
