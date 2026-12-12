/**
 * @file wave4-pod-invoicing-cohesion.test.ts
 * @description Unit and integration verification suite for ADR 0082 Wave 4 Track A:
 * POD blocking guards (open blocking exceptions + Customs HOLD + ADMIN override),
 * idempotent POD -> Draft AR Invoice creation (Freight GL 700000 + SUPLIDO GL 475000 split,
 * customs_disbursements deduplication & arInvoiceId stamping, 0-cent skip), strict
 * Draft -> Issued -> Paid guard + ACCOUNTING RBAC, invoice.* outbox events, ISO 20022
 * camt.053 Tier-4 AR auto-settlement, upstream invoice traceability, and 5-stage lifecycle read model.
 * @module @atlas/tests/wave4-pod-invoicing-cohesion
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies, addresses, addressTypes } from "../src/db/schema/core.js";
import { quotes } from "../src/db/schema/pricing.js";
import { bookings, shipments } from "../src/db/schema/operations.js";
import {
  customsClearances,
  customsClearanceShipments,
  customsDisbursements,
} from "../src/db/schema/customs_brokerage.js";
import {
  costs,
  invoices,
  invoiceItems,
  payments,
} from "../src/db/schema/finance.js";
import { bankStatementEntries } from "../src/db/schema/financial_clearing.js";
import { shipmentEventLogs } from "../src/db/schema/audit.js";
import {
  scmOutboxMessages,
  scmInboxProcessedMessages,
} from "../src/db/schema/scm_foundation.js";
import { scmOperationalExceptionsV2 } from "../src/db/schema/scm_operational_intelligence_sqlite.js";
import { getJWTConfig } from "../src/config/jwt.js";
import { outboxBus } from "../src/scm/kernel/outbox-bus.js";
import { bootstrapOperationalSubscribers } from "../src/scm/kernel/bootstrap-subscribers.js";
import { DEFAULT_OPERATOR_ACTOR } from "../src/scm/kernel/primitives.js";
import {
  assertShipmentDeliverable,
  assertInvoiceStatusTransition,
  normalizeInvoiceStatus,
  LifecycleTransitionError,
} from "../src/services/lifecycle/operational-lifecycle-guard.js";
import { handleShipmentDeliveredPodInvoicing } from "../src/services/lifecycle/pod-invoicing.subscriber.js";
import { GlSyncService } from "../src/services/accounting/gl-sync.service.js";
import { swiftIso20022Service } from "../src/services/swift-iso20022.service.js";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  companyId: string;
}): string {
  return jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" });
}

describe("ADR 0082 Wave 4 Track A — POD, Safe-Draft AR Invoicing, GL & ISO 20022 Settlement", () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const companyA = `comp_w4_a_${suffix}`;
  const companyB = `comp_w4_b_${suffix}`;
  const declarantAddrId = `addr_w4_decl_${suffix}`;
  const quoteId = `qt_w4_${suffix}`;
  const bookingId = `bkg_w4_${suffix}`;
  const shipmentId = `shp_w4_${suffix}`;
  const zeroShipmentId = `shp_w4_zero_${suffix}`;
  const holdOverrideShipmentId = `shp_w4_hold_${suffix}`;
  const clearanceId = `clr_w4_${suffix}`;
  const holdClearanceId = `clr_w4_hold_${suffix}`;
  const disbursementId = `disb_w4_${suffix}`;
  const exceptionId = `exc_w4_${suffix}`;
  const costId = `cost_w4_${suffix}`;
  const camtStatementId = `STMT-W4-${suffix.toUpperCase()}`;

  let salesTokenA: string;
  let opsTokenA: string;
  let accountingTokenA: string;
  let adminTokenA: string;
  let opsTokenB: string;
  let createdInvoiceId: string | null = null;

  beforeAll(async () => {
    const now = new Date();
    const nowIso = now.toISOString();
    const nextMonth = new Date(now.getTime() + 30 * 86_400_000);

    await db
      .insert(companies)
      .values([
        { id: companyA, name: "Wave 4 Importer A" },
        { id: companyB, name: "Wave 4 Foreign B" },
      ])
      .onConflictDoNothing();

    await db
      .insert(addressTypes)
      .values({
        code: "CUSTOMS_BROKER",
        name: "Customs Broker",
        description: "Licensed Customs Declarant",
      })
      .onConflictDoNothing();

    await db
      .insert(addresses)
      .values({
        id: declarantAddrId,
        companyId: companyA,
        addressType: "CUSTOMS_BROKER",
        companyName: "Wave 4 Customs Broker SL",
        street1: "Muelle de Poniente 10",
        city: "Barcelona",
        zipCode: "08039",
        country: "ES",
      })
      .onConflictDoNothing();

    // Seed Quote -> Booking -> Shipment chain with frozen lockedRateSnapshotJson
    await db
      .insert(quotes)
      .values({
        id: quoteId,
        quoteNumber: `QT-W4-${suffix.toUpperCase()}`,
        customerId: companyA,
        equipment: "40HC",
        buyRateTotalCents: 180_000, // EUR 1,800.00
        sellMarginCents: 70_000, // EUR 700.00
        sellRateTotalCents: 250_000, // EUR 2,500.00
        status: "CONVERTED",
        validTo: nextMonth,
        convertedBookingId: bookingId,
        convertedAt: now,
        lockedRateSnapshotJson: {
          quoteId,
          quoteNumber: `QT-W4-${suffix.toUpperCase()}`,
          equipment: "40HC",
          buyRateTotalCents: 180_000,
          sellMarginCents: 70_000,
          sellRateTotalCents: 250_000,
          currency: "EUR",
          validTo: nextMonth.toISOString(),
          lockedAt: nowIso,
        },
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(shipments)
      .values([
        {
          id: shipmentId,
          trackingNumber: `TRKW4${suffix.toUpperCase()}`,
          status: "IN_TRANSIT",
          origin: "CNSHA",
          destination: "ESBCN",
          clearanceStatus: "HOLD",
          companyId: companyA,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: zeroShipmentId,
          trackingNumber: `TRKW4Z${suffix.toUpperCase()}`,
          status: "IN_TRANSIT",
          origin: "NLRTM",
          destination: "DEHAM",
          clearanceStatus: "CLEARED",
          companyId: companyA,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: holdOverrideShipmentId,
          trackingNumber: `TRKW4H${suffix.toUpperCase()}`,
          status: "IN_TRANSIT",
          origin: "CNSHA",
          destination: "ESBCN",
          clearanceStatus: "HOLD",
          companyId: companyA,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(bookings)
      .values({
        id: bookingId,
        referenceNumber: `BKG-W4-${suffix.toUpperCase()}`,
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

    await db
      .insert(costs)
      .values({
        id: costId,
        shipmentId,
        amount: 1800,
        currency: "EUR",
        description: "Locked Ocean Buy Rate Accrual",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    // Seed Customs Clearance initially on RED/HOLD with assessed duty & VAT
    await db
      .insert(customsClearances)
      .values([
        {
          id: clearanceId,
          clearanceNumber: `DUA-W4-${suffix.toUpperCase()}`,
          mrn: `26ESW4${suffix.toUpperCase()}01`,
          procedureType: "IMPORT_4000",
          customsOfficeCode: "ES000801",
          importerCompanyId: companyA,
          declarantAddressId: declarantAddrId,
          taricCode: "8481809990",
          goodsDescription: "Industrial Valves",
          originCountryCode: "CN",
          grossMassKg: 12000,
          netMassKg: 11200,
          customsValueEur: 25000,
          assessedDutyAmountEur: 320, // Covered by disbursement row below (must not double-bill!)
          assessedVatAmountEur: 525, // Not in disbursements -> must create SUPLIDO VAT line!
          routingChannel: "RED",
          status: "ROUTED",
          tenantId: companyA,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: holdClearanceId,
          clearanceNumber: `DUA-W4H-${suffix.toUpperCase()}`,
          mrn: `26ESW4H${suffix.toUpperCase()}2`,
          procedureType: "IMPORT_4000",
          customsOfficeCode: "ES000801",
          importerCompanyId: companyA,
          declarantAddressId: declarantAddrId,
          taricCode: "8481809990",
          goodsDescription: "Override Test Cargo",
          originCountryCode: "CN",
          grossMassKg: 5000,
          netMassKg: 4800,
          customsValueEur: 10000,
          routingChannel: "RED",
          status: "ROUTED",
          tenantId: companyA,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(customsClearanceShipments)
      .values([
        {
          id: `ccs_w4_${suffix}`,
          clearanceId,
          shipmentId,
          allocatedNetMassKg: 11200,
          proratedDutyEur: 320,
          proratedVatEur: 525,
          allocatedAt: nowIso,
        },
        {
          id: `ccs_w4h_${suffix}`,
          clearanceId: holdClearanceId,
          shipmentId: holdOverrideShipmentId,
          allocatedNetMassKg: 4800,
          allocatedAt: nowIso,
        },
      ])
      .onConflictDoNothing();

    // Seed 1 unbilled zero-markup IMPORT_DUTY disbursement (EUR 320)
    await db
      .insert(customsDisbursements)
      .values({
        id: disbursementId,
        clearanceId,
        shipmentId,
        disbursementType: "IMPORT_DUTY",
        officialVoucherNumber: `031-2026-W4-${suffix.toUpperCase()}`,
        incurredCostAmountEur: 320,
        billedRevenueAmountEur: 320,
        markupAmountEur: 0,
        isZeroMarkupValidated: true,
        apInvoiceReference: `AP-AEAT-${suffix}`,
        arInvoiceId: null,
        isReconciled: false,
        tenantId: companyA,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoNothing();

    // Seed 1 open blocking operational exception (Wave 3)
    await db
      .insert(scmOperationalExceptionsV2)
      .values({
        exceptionId,
        shipmentId,
        category: "CUSTOMS_HOLD",
        severity: "CRITICAL",
        status: "OPEN",
        isBlocking: 1,
        title: "Customs physical inspection hold",
        description: "Red channel physical inspection required before POD",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    bootstrapOperationalSubscribers();

    salesTokenA = signToken({
      id: `u_w4_sales_${suffix}`,
      email: "sales@w4.test",
      role: "SALES",
      companyId: companyA,
    });
    opsTokenA = signToken({
      id: `u_w4_ops_${suffix}`,
      email: "ops@w4.test",
      role: "OPERATIONS",
      companyId: companyA,
    });
    accountingTokenA = signToken({
      id: `u_w4_acct_${suffix}`,
      email: "acct@w4.test",
      role: "ACCOUNTING",
      companyId: companyA,
    });
    adminTokenA = signToken({
      id: `u_w4_admin_${suffix}`,
      email: "admin@w4.test",
      role: "ADMIN",
      companyId: companyA,
    });
    opsTokenB = signToken({
      id: `u_w4_ops_b_${suffix}`,
      email: "ops@w4b.test",
      role: "OPERATIONS",
      companyId: companyB,
    });

    await app.ready();
  }, 60_000);

  afterAll(async () => {
    const allShipmentIds = [shipmentId, zeroShipmentId, holdOverrideShipmentId];

    await db
      .delete(bankStatementEntries)
      .where(eq(bankStatementEntries.statementId, camtStatementId));

    const invRows = await db
      .select({ id: invoices.id })
      .from(invoices)
      .where(inArray(invoices.shipmentId, allShipmentIds));
    const invIds = invRows.map((r) => r.id);

    if (invIds.length > 0) {
      await db.delete(payments).where(inArray(payments.invoiceId, invIds));
      await db
        .delete(invoiceItems)
        .where(inArray(invoiceItems.invoiceId, invIds));
      await db
        .delete(scmOutboxMessages)
        .where(inArray(scmOutboxMessages.aggregateId, invIds));
    }

    await db
      .delete(customsDisbursements)
      .where(eq(customsDisbursements.id, disbursementId));

    if (invIds.length > 0) {
      await db.delete(invoices).where(inArray(invoices.id, invIds));
    }

    await db
      .delete(customsClearanceShipments)
      .where(inArray(customsClearanceShipments.shipmentId, allShipmentIds));
    await db
      .delete(customsClearances)
      .where(inArray(customsClearances.id, [clearanceId, holdClearanceId]));
    await db
      .delete(scmOperationalExceptionsV2)
      .where(eq(scmOperationalExceptionsV2.exceptionId, exceptionId));
    await db
      .delete(shipmentEventLogs)
      .where(inArray(shipmentEventLogs.shipmentId, allShipmentIds));
    await db.delete(costs).where(eq(costs.id, costId));
    await db.delete(bookings).where(eq(bookings.id, bookingId));
    await db.delete(shipments).where(inArray(shipments.id, allShipmentIds));
    await db.delete(quotes).where(eq(quotes.id, quoteId));
    await db.delete(addresses).where(eq(addresses.id, declarantAddrId));
    await db
      .delete(scmOutboxMessages)
      .where(inArray(scmOutboxMessages.aggregateId, allShipmentIds));
    await db
      .delete(scmOutboxMessages)
      .where(eq(scmOutboxMessages.aggregateId, camtStatementId));
    await db
      .delete(scmInboxProcessedMessages)
      .where(
        eq(
          scmInboxProcessedMessages.consumerName,
          "pod-draft-ar-invoice-subscriber",
        ),
      );
    await db
      .delete(companies)
      .where(inArray(companies.id, [companyA, companyB]));
  });

  // ==========================================================================
  // 1. UNIT TESTS — POD & INVOICE LIFECYCLE GUARDS
  // ==========================================================================

  it("enforces POD delivery and Invoice transition invariants in OperationalLifecycleGuard", () => {
    // Already DELIVERED is idempotent
    expect(
      assertShipmentDeliverable(
        {
          id: "s1",
          trackingNumber: "TRK1",
          status: "DELIVERED",
          clearanceStatus: "CLEARED",
        },
        [],
        [],
      ),
    ).toEqual({ alreadyDelivered: true });

    // CANCELLED shipment blocked with 409
    expect(() =>
      assertShipmentDeliverable(
        {
          id: "s2",
          trackingNumber: "TRK2",
          status: "CANCELLED",
          clearanceStatus: "CLEARED",
        },
        [],
        [],
      ),
    ).toThrow(LifecycleTransitionError);

    // Open blocking exception blocks non-admin even with forceOverride
    try {
      assertShipmentDeliverable(
        {
          id: "s3",
          trackingNumber: "TRK3",
          status: "IN_TRANSIT",
          clearanceStatus: "CLEARED",
        },
        [],
        [
          {
            exceptionId: "e1",
            category: "CUSTOMS_HOLD",
            status: "OPEN",
            isBlocking: true,
          },
        ],
        { forceOverride: true, isAdmin: false },
      );
      expect.unreachable("Should have thrown SHIPMENT_BLOCKING_EXCEPTION");
    } catch (err) {
      expect(err).toBeInstanceOf(LifecycleTransitionError);
      const lte = err as LifecycleTransitionError;
      expect(lte.code).toBe("SHIPMENT_BLOCKING_EXCEPTION");
      expect(lte.statusCode).toBe(409);
      expect(lte.blockers?.length).toBe(1);
    }

    // Invoice normalization & strict Draft -> Issued -> Paid guard
    expect(normalizeInvoiceStatus("DRAFT")).toBe("Draft");
    expect(normalizeInvoiceStatus("issued")).toBe("Issued");
    expect(normalizeInvoiceStatus("PAID")).toBe("Paid");
    expect(() => normalizeInvoiceStatus("BOGUS")).toThrow(
      LifecycleTransitionError,
    );

    expect(assertInvoiceStatusTransition("Draft", "Issued")).toEqual({
      idempotent: false,
      currentCanonical: "Draft",
    });
    expect(assertInvoiceStatusTransition("Issued", "Issued")).toEqual({
      idempotent: true,
      currentCanonical: "Issued",
    });
    expect(() => assertInvoiceStatusTransition("Draft", "Paid")).toThrow(
      LifecycleTransitionError,
    );
    expect(() => assertInvoiceStatusTransition("Paid", "Issued")).toThrow(
      LifecycleTransitionError,
    );
  });

  // ==========================================================================
  // 2. END-TO-END INTEGRATION — POD -> DRAFT AR INVOICE -> GL -> CAMT.053 PAID
  // ==========================================================================

  it("executes POD guards, idempotent Draft AR Invoice with SUPLIDO GL 475000 split, Issuance, GL Sync, and ISO 20022 camt.053 settlement", async () => {
    // Step A: RBAC & cross-tenant refusal on POST /api/shipments/:id/deliver
    const salesDeliverRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${shipmentId}/deliver`,
      headers: { authorization: `Bearer ${salesTokenA}` },
      payload: { signedBy: "Unauthorized Sales" },
    });
    expect(salesDeliverRes.statusCode).toBe(403);

    const acctDeliverRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${shipmentId}/deliver`,
      headers: { authorization: `Bearer ${accountingTokenA}` },
      payload: { signedBy: "Unauthorized Accounting" },
    });
    expect(acctDeliverRes.statusCode).toBe(403);

    const crossTenantDeliverRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${shipmentId}/deliver`,
      headers: { authorization: `Bearer ${opsTokenB}` },
      payload: { signedBy: "Cross Tenant Ops" },
    });
    expect(crossTenantDeliverRes.statusCode).toBe(403);

    // Step B: Hard-block 409 on open blocking operational exception
    const blockedExcRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${shipmentId}/deliver`,
      headers: { authorization: `Bearer ${opsTokenA}` },
      payload: { signedBy: "Warehouse Lead" },
    });
    expect(blockedExcRes.statusCode).toBe(409);
    const blockedExcBody = blockedExcRes.json();
    expect(blockedExcBody.code).toBe("SHIPMENT_BLOCKING_EXCEPTION");
    expect(blockedExcBody.blockers.length).toBe(1);

    // Step C: Resolve exception -> still hard-blocked 409 on un-released Customs HOLD
    await db
      .update(scmOperationalExceptionsV2)
      .set({ status: "RESOLVED", updatedAt: new Date() })
      .where(eq(scmOperationalExceptionsV2.exceptionId, exceptionId));

    const blockedCustomsRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${shipmentId}/deliver`,
      headers: { authorization: `Bearer ${opsTokenA}` },
      payload: { signedBy: "Warehouse Lead" },
    });
    expect(blockedCustomsRes.statusCode).toBe(409);
    const blockedCustomsBody = blockedCustomsRes.json();
    expect(blockedCustomsBody.code).toBe("SHIPMENT_CUSTOMS_HOLD");
    expect(blockedCustomsBody.blockers.length).toBe(1);

    // Step D: Release Customs Clearance (LEVANTE_RELEASED / GREEN) -> POD succeeds!
    await db
      .update(customsClearances)
      .set({
        status: "LEVANTE_RELEASED",
        routingChannel: "GREEN",
        levanteReleasedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(customsClearances.id, clearanceId));
    await db
      .update(shipments)
      .set({ clearanceStatus: "CLEARED", updatedAt: new Date() })
      .where(eq(shipments.id, shipmentId));

    const podRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${shipmentId}/deliver`,
      headers: { authorization: `Bearer ${opsTokenA}` },
      payload: {
        signedBy: "Elena Consignee",
        podReference: `POD-W4-${suffix}`,
        notes: "Intact seal verified",
      },
    });
    expect(podRes.statusCode).toBe(200);
    const podBody = podRes.json();
    expect(podBody.success).toBe(true);
    expect(podBody.shipmentId).toBe(shipmentId);
    expect(podBody.status).toBe("DELIVERED");
    expect(podBody.idempotent).toBe(false);
    expect(podBody.eventLogId).toBeTruthy();

    // Idempotent second POD call returns 200 with idempotent: true
    const podReplayRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${shipmentId}/deliver`,
      headers: { authorization: `Bearer ${opsTokenA}` },
      payload: { signedBy: "Elena Consignee" },
    });
    expect(podReplayRes.statusCode).toBe(200);
    expect(podReplayRes.json().idempotent).toBe(true);

    // Step E: Relay outbox -> PodInvoicingSubscriber provisions Draft AR Invoice
    await outboxBus.relayPendingEvents();

    const arInvoices = await db
      .select()
      .from(invoices)
      .where(eq(invoices.shipmentId, shipmentId));
    expect(arInvoices).toHaveLength(1);
    const draftInv = arInvoices[0];
    createdInvoiceId = draftInv.id;
    expect(draftInv.type).toBe("AR");
    expect(draftInv.status).toBe("Draft");
    // 250,000 (Freight) + 32,000 (Duty disbursement, deduplicated) + 52,500 (Assessed VAT) = 334,500 cents
    expect(draftInv.amountCents).toBe(334_500);
    expect(draftInv.currency).toBe("EUR");

    const lines = await db
      .select()
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, draftInv.id));
    expect(lines).toHaveLength(3);

    const glMappings = lines.map((line) => ({
      description: line.description,
      totalCents: line.totalCents,
      gl: GlSyncService.mapGlAccount(line.description, "AR"),
    }));
    const freightLines = glMappings.filter(
      (m) => m.gl.glAccountNumber === "700000",
    );
    const suplidoLines = glMappings.filter(
      (m) => m.gl.glAccountNumber === "475000",
    );
    expect(freightLines).toHaveLength(1);
    expect(freightLines[0].totalCents).toBe(250_000);
    expect(suplidoLines).toHaveLength(2);
    expect(suplidoLines.reduce((s, l) => s + l.totalCents, 0)).toBe(84_500);

    // Confirm customs_disbursements.arInvoiceId was stamped to prevent double-billing
    const [stampedDisb] = await db
      .select()
      .from(customsDisbursements)
      .where(eq(customsDisbursements.id, disbursementId))
      .limit(1);
    expect(stampedDisb.arInvoiceId).toBe(draftInv.id);

    // Confirm replay idempotency of subscriber
    const replayResult = await handleShipmentDeliveredPodInvoicing({
      eventId: `evt_replay_${suffix}`,
      eventType: "shipment.delivered_pod",
      schemaVersion: 1,
      producerContext: "test",
      aggregateType: "Shipment",
      aggregateId: shipmentId,
      aggregateVersion: 1,
      correlationId: shipmentId,
      causationId: shipmentId,
      actor: DEFAULT_OPERATOR_ACTOR,
      occurredAt: new Date().toISOString(),
      payload: { shipmentId, companyId: companyA },
    });
    expect(replayResult.created).toBe(false);
    expect(replayResult.skippedReason).toBe("ALREADY_EXISTS");

    // Step F: Zero-cent shipment skips auto-drafting cleanly
    const zeroPodRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${zeroShipmentId}/deliver`,
      headers: { authorization: `Bearer ${opsTokenA}` },
      payload: { signedBy: "Zero Test" },
    });
    expect(zeroPodRes.statusCode).toBe(200);
    await outboxBus.relayPendingEvents();
    const zeroInvoices = await db
      .select()
      .from(invoices)
      .where(eq(invoices.shipmentId, zeroShipmentId));
    expect(zeroInvoices).toHaveLength(0);

    // Step G: GET /api/invoices & GET /api/invoices/:id return upstream Quote->Booking->Shipment traceability
    const listInvRes = await app.inject({
      method: "GET",
      url: "/api/invoices",
      headers: { authorization: `Bearer ${accountingTokenA}` },
    });
    expect(listInvRes.statusCode).toBe(200);
    const listedInv = listInvRes
      .json()
      .find((i: { id: string }) => i.id === draftInv.id);
    expect(listedInv).toBeTruthy();
    expect(listedInv.traceability).toEqual({
      quoteId,
      quoteNumber: `QT-W4-${suffix.toUpperCase()}`,
      bookingId,
      bookingReference: `BKG-W4-${suffix.toUpperCase()}`,
      shipmentId,
      shipmentTrackingNumber: `TRKW4${suffix.toUpperCase()}`,
    });

    const detailInvRes = await app.inject({
      method: "GET",
      url: `/api/invoices/${draftInv.id}`,
      headers: { authorization: `Bearer ${accountingTokenA}` },
    });
    expect(detailInvRes.statusCode).toBe(200);
    expect(detailInvRes.json().traceability.quoteId).toBe(quoteId);

    // Step H: Invoice RBAC & strict Draft -> Issued -> Paid guard
    const opsIssueRes = await app.inject({
      method: "PUT",
      url: `/api/invoices/${draftInv.id}/status`,
      headers: { authorization: `Bearer ${opsTokenA}` },
      payload: { status: "Issued" },
    });
    expect(opsIssueRes.statusCode).toBe(403);

    const salesIssueRes = await app.inject({
      method: "PUT",
      url: `/api/invoices/${draftInv.id}/status`,
      headers: { authorization: `Bearer ${salesTokenA}` },
      payload: { status: "Issued" },
    });
    expect(salesIssueRes.statusCode).toBe(403);

    // Cannot skip Issued (Draft -> Paid rejected with 409)
    const skipToPaidRes = await app.inject({
      method: "PUT",
      url: `/api/invoices/${draftInv.id}/status`,
      headers: { authorization: `Bearer ${accountingTokenA}` },
      payload: { status: "Paid" },
    });
    expect(skipToPaidRes.statusCode).toBe(409);
    expect(skipToPaidRes.json().code).toBe("INVALID_INVOICE_TRANSITION");

    // ACCOUNTING issues invoice (case-insensitive "ISSUED" -> canonical "Issued")
    const issueRes = await app.inject({
      method: "PUT",
      url: `/api/invoices/${draftInv.id}/status`,
      headers: { authorization: `Bearer ${accountingTokenA}` },
      payload: { status: "ISSUED" },
    });
    expect(issueRes.statusCode).toBe(200);
    expect(issueRes.json().status).toBe("Issued");

    // ACCOUNTING triggers GL sync -> emits invoice.gl_synced
    const glSyncRes = await app.inject({
      method: "POST",
      url: `/api/invoices/${draftInv.id}/sync-gl`,
      headers: { authorization: `Bearer ${accountingTokenA}` },
    });
    expect(glSyncRes.statusCode).toBe(200);

    // Step I: ISO 20022 camt.053 Tier-4 AR auto-settlement reconciles the Issued invoice
    const camtXml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>MSG-${suffix}</MsgId></GrpHdr>
    <Stmt>
      <Id>${camtStatementId}</Id>
      <Acct><Id><IBAN>ES9121000418450200051332</IBAN></Id><Ccy>EUR</Ccy></Acct>
      <Ntry>
        <Amt Ccy="EUR">3345.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <BookgDt><Dt>2026-12-12</Dt></BookgDt>
        <NtryDtls>
          <TxDtls>
            <Refs><EndToEndId>E2E-${suffix}</EndToEndId></Refs>
            <RmtInf><Ustrd>Wire settlement for ${draftInv.invoiceNumber}</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

    const camtResult = await swiftIso20022Service.ingestBankStatement(
      camtXml,
      companyA,
    );
    expect(camtResult.reconciledCount).toBe(1);
    expect(camtResult.entries[0].matchedInvoiceId).toBe(draftInv.id);

    const [settledInv] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, draftInv.id))
      .limit(1);
    expect(settledInv.status).toBe("Paid");
    expect(settledInv.paidDate).toBeTruthy();

    const paymentRows = await db
      .select()
      .from(payments)
      .where(eq(payments.invoiceId, draftInv.id));
    expect(paymentRows).toHaveLength(1);
    expect(paymentRows[0].amount).toBe(3345);

    // Immutable once Paid (Paid -> Issued rejected with 409)
    const mutatePaidRes = await app.inject({
      method: "PUT",
      url: `/api/invoices/${draftInv.id}/status`,
      headers: { authorization: `Bearer ${accountingTokenA}` },
      payload: { status: "Issued" },
    });
    expect(mutatePaidRes.statusCode).toBe(409);

    // Confirm invoice.draft_created, invoice.issued, invoice.gl_synced, invoice.settled in outbox
    const invoiceOutboxEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.aggregateId, draftInv.id));
    const eventTypes = new Set(invoiceOutboxEvents.map((e) => e.eventType));
    expect(eventTypes.has("invoice.draft_created")).toBe(true);
    expect(eventTypes.has("invoice.issued")).toBe(true);
    expect(eventTypes.has("invoice.gl_synced")).toBe(true);
    expect(eventTypes.has("invoice.settled")).toBe(true);

    // Step J: Unified 5-stage lifecycle read model confirms full financial closure
    const lcRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/lifecycle`,
      headers: { authorization: `Bearer ${opsTokenA}` },
    });
    expect(lcRes.statusCode).toBe(200);
    const lc = lcRes.json();
    expect(
      lc.stages.map(
        (s: { key: string; state: string }) => `${s.key}:${s.state}`,
      ),
    ).toEqual([
      "quote:COMPLETED",
      "booking:COMPLETED",
      "shipment:COMPLETED",
      "customs:COMPLETED",
      "invoicing:COMPLETED",
    ]);
    expect(lc.invoices).toHaveLength(1);
    expect(lc.profitability.revenueTotal).toBe(3345);
    expect(lc.profitability.costTotal).toBe(1800);
    expect(lc.profitability.marginTotal).toBe(1545);
    expect(lc.financialClosure.isFinanciallyClosed).toBe(true);
    expect(lc.canRecordPod).toBe(false);
    expect(createdInvoiceId).toBe(draftInv.id);
  });

  // ==========================================================================
  // 3. ADMIN EMERGENCY FORCE-OVERRIDE ON CUSTOMS HOLD
  // ==========================================================================

  it("allows ADMIN-only forceOverride on Customs HOLD while refusing OPERATIONS override", async () => {
    const opsOverrideRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${holdOverrideShipmentId}/deliver`,
      headers: { authorization: `Bearer ${opsTokenA}` },
      payload: { signedBy: "Ops Trying Override", forceOverride: true },
    });
    expect(opsOverrideRes.statusCode).toBe(409);
    expect(opsOverrideRes.json().code).toBe("SHIPMENT_CUSTOMS_HOLD");

    const adminOverrideRes = await app.inject({
      method: "POST",
      url: `/api/shipments/${holdOverrideShipmentId}/deliver`,
      headers: { authorization: `Bearer ${adminTokenA}` },
      payload: {
        signedBy: "Admin Emergency Release",
        forceOverride: true,
        notes: "Customs director verbal clearance",
      },
    });
    expect(adminOverrideRes.statusCode).toBe(200);
    expect(adminOverrideRes.json().status).toBe("DELIVERED");
  });
});
