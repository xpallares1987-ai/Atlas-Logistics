/**
 * @file wave2-lifecycle-cohesion.test.ts
 * @description Unit and integration verification suite for ADR 0082 Wave 2:
 * OperationalLifecycleGuard, idempotent Quote -> Booking conversion with rate-lock & PO linkage,
 * Booking -> Shipment confirmation + `booking.confirmed` safe-draft subscriber (DRAFT customs dossier
 * + initial cost accrual), role-gated customs clearance transitions, and unified `GET /api/shipments/:id/lifecycle`.
 * @module @atlas/tests/wave2-lifecycle-cohesion
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { companies, addresses, addressTypes } from "../src/db/schema/core.js";
import { quotes } from "../src/db/schema/pricing.js";
import {
  bookings,
  shipments,
  shipmentContainers,
  customsDeclarations,
} from "../src/db/schema/operations.js";
import { purchaseOrders, poLineItems } from "../src/db/schema/po.js";
import {
  customsClearances,
  customsClearanceShipments,
} from "../src/db/schema/customs_brokerage.js";
import { costs } from "../src/db/schema/finance.js";
import { drayageTransportOrders } from "../src/db/schema/drayage.js";
import { shipmentEventLogs } from "../src/db/schema/audit.js";
import { documents } from "../src/db/schema/support.js";
import {
  scmOutboxMessages,
  scmInboxProcessedMessages,
} from "../src/db/schema/scm_foundation.js";
import { getJWTConfig } from "../src/config/jwt.js";
import { authMiddleware } from "../src/middleware/auth.js";
import {
  tenancyPlugin,
  getOperatorCompanyId,
} from "../src/lib/tenancy/index.js";
import { outboxBus } from "../src/scm/kernel/outbox-bus.js";
import { bootstrapOperationalSubscribers } from "../src/scm/kernel/bootstrap-subscribers.js";
import {
  assertQuoteConvertible,
  assertBookingConfirmable,
  assertCustomsClearanceTransition,
  LifecycleTransitionError,
} from "../src/services/lifecycle/operational-lifecycle-guard.js";
import { handleBookingConfirmedDraftProvisioning } from "../src/services/lifecycle/booking-confirmed-draft.subscriber.js";
import { DEFAULT_OPERATOR_ACTOR } from "../src/scm/kernel/primitives.js";
import quotesRoutes from "../src/routes/quotes.routes.js";
import bookingsRoutes from "../src/routes/bookings.routes.js";
import customsBrokerageRoutes from "../src/routes/customs/customs-brokerage.routes.js";
import shipmentLifecycleRoutes from "../src/routes/shipments/lifecycle.routes.js";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  companyId: string;
}): string {
  return jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" });
}

describe("ADR 0082 Wave 2 — Commercial-to-Execution Lifecycle Cohesion", () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const companyA = `comp_w2_a_${suffix}`;
  const companyB = `comp_w2_b_${suffix}`;
  const declarantAddrId = `addr_w2_decl_${suffix}`;
  const activeQuoteId = `qt_w2_active_${suffix}`;
  const expiredQuoteId = `qt_w2_expired_${suffix}`;
  const poId = `po_w2_${suffix}`;
  const poLineId = `pol_w2_${suffix}`;

  let app: FastifyInstance;
  let salesTokenA: string;
  let opsTokenA: string;
  let customsTokenA: string;
  let accountingTokenA: string;
  let opsTokenB: string;
  let operatorOpsToken: string;
  let operatorCustomsToken: string;

  let createdBookingId: string | null = null;
  let createdShipmentId: string | null = null;
  let createdClearanceId: string | null = null;

  beforeAll(async () => {
    const now = new Date();
    const nextMonth = new Date(now.getTime() + 30 * 86_400_000);
    const lastWeek = new Date(now.getTime() - 7 * 86_400_000);

    await db
      .insert(companies)
      .values([
        { id: companyA, name: "Wave 2 Tenant A" },
        { id: companyB, name: "Wave 2 Tenant B" },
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
        companyName: "Wave 2 AEO Customs Broker SL",
        street1: "Moll de Barcelona 1",
        zipCode: "08039",
        city: "Barcelona",
        country: "ES",
        unLocode: "ESBCN",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(quotes)
      .values([
        {
          id: activeQuoteId,
          quoteNumber: `QT-W2-${suffix.toUpperCase()}`,
          customerId: companyA,
          equipment: "40HC",
          buyRateTotalCents: 210_000, // $2,100.00
          sellMarginCents: 45_000, // $450.00
          sellRateTotalCents: 255_000, // $2,550.00
          status: "SENT",
          validTo: nextMonth,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: expiredQuoteId,
          quoteNumber: `QT-W2-EXP-${suffix.toUpperCase()}`,
          customerId: companyA,
          equipment: "40HC",
          buyRateTotalCents: 200_000,
          sellMarginCents: 30_000,
          sellRateTotalCents: 230_000,
          status: "SENT",
          validTo: lastWeek,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(purchaseOrders)
      .values({
        id: poId,
        tenantId: companyA,
        buyerId: companyA,
        supplierId: companyA,
        poNumber: `PO-W2-${suffix.toUpperCase()}`,
        incoterm: "FOB",
        expectedCargoReadyDate: nextMonth.toISOString().slice(0, 10),
        status: "ISSUED",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(poLineItems)
      .values({
        id: poLineId,
        tenantId: companyA,
        poId,
        skuCode: "SKU-W2-001",
        description: "Industrial Valves",
        quantity: "250.000",
        allocatedQuantity: "0.000",
        uom: "PCS",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    bootstrapOperationalSubscribers();

    salesTokenA = signToken({
      id: `u_sales_${suffix}`,
      email: "sales@a.test",
      role: "SALES",
      companyId: companyA,
    });
    opsTokenA = signToken({
      id: `u_ops_${suffix}`,
      email: "ops@a.test",
      role: "OPERATIONS",
      companyId: companyA,
    });
    customsTokenA = signToken({
      id: `u_customs_${suffix}`,
      email: "customs@a.test",
      role: "CUSTOMS",
      companyId: companyA,
    });
    accountingTokenA = signToken({
      id: `u_acct_${suffix}`,
      email: "acct@a.test",
      role: "ACCOUNTING",
      companyId: companyA,
    });
    opsTokenB = signToken({
      id: `u_ops_b_${suffix}`,
      email: "ops@b.test",
      role: "OPERATIONS",
      companyId: companyB,
    });
    const operatorCompanyId = getOperatorCompanyId();
    operatorOpsToken = signToken({
      id: `u_op_ops_${suffix}`,
      email: "ops@operator.test",
      role: "OPERATIONS",
      companyId: operatorCompanyId,
    });
    operatorCustomsToken = signToken({
      id: `u_op_customs_${suffix}`,
      email: "customs@operator.test",
      role: "CUSTOMS",
      companyId: operatorCompanyId,
    });

    app = Fastify();
    app.addHook("preHandler", authMiddleware);
    await app.register(tenancyPlugin);
    await app.register(quotesRoutes, { prefix: "/api/quotes" });
    await app.register(bookingsRoutes, { prefix: "/api/bookings" });
    await app.register(customsBrokerageRoutes, {
      prefix: "/api/customs/brokerage",
    });
    await app.register(shipmentLifecycleRoutes, { prefix: "/api/shipments" });
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();

    // Clean up in FK-safe reverse order
    if (createdClearanceId) {
      await db
        .delete(customsClearanceShipments)
        .where(eq(customsClearanceShipments.clearanceId, createdClearanceId));
      await db
        .delete(customsClearances)
        .where(eq(customsClearances.id, createdClearanceId));
    }

    await db.delete(poLineItems).where(eq(poLineItems.id, poLineId));
    await db.delete(purchaseOrders).where(eq(purchaseOrders.id, poId));

    if (createdBookingId) {
      await db.delete(bookings).where(eq(bookings.id, createdBookingId));
    }

    if (createdShipmentId) {
      await db.delete(costs).where(eq(costs.shipmentId, createdShipmentId));
      await db
        .delete(customsDeclarations)
        .where(eq(customsDeclarations.shipmentId, createdShipmentId));
      await db
        .delete(drayageTransportOrders)
        .where(eq(drayageTransportOrders.shipmentId, createdShipmentId));
      await db
        .delete(documents)
        .where(eq(documents.shipmentId, createdShipmentId));
      await db
        .delete(shipmentEventLogs)
        .where(eq(shipmentEventLogs.shipmentId, createdShipmentId));
      await db
        .delete(shipmentContainers)
        .where(eq(shipmentContainers.shipmentId, createdShipmentId));
      await db.delete(shipments).where(eq(shipments.id, createdShipmentId));
    }

    await db
      .delete(quotes)
      .where(inArray(quotes.id, [activeQuoteId, expiredQuoteId]));
    await db.delete(addresses).where(eq(addresses.id, declarantAddrId));
    await db
      .delete(companies)
      .where(inArray(companies.id, [companyA, companyB]));

    const aggregateIds = [
      activeQuoteId,
      createdBookingId,
      createdClearanceId,
    ].filter((x): x is string => Boolean(x));
    if (aggregateIds.length > 0) {
      const evts = await db
        .select({ eventId: scmOutboxMessages.eventId })
        .from(scmOutboxMessages)
        .where(inArray(scmOutboxMessages.aggregateId, aggregateIds));
      const ids = evts.map((e) => e.eventId);
      if (ids.length > 0) {
        await db
          .delete(scmInboxProcessedMessages)
          .where(inArray(scmInboxProcessedMessages.eventId, ids));
        await db
          .delete(scmOutboxMessages)
          .where(inArray(scmOutboxMessages.eventId, ids));
      }
    }
  });

  // ==========================================================================
  // 1. UNIT TESTS — OperationalLifecycleGuard
  // ==========================================================================

  it("enforces quote expiry, booking confirmability, and legal customs state transitions", () => {
    expect(() =>
      assertQuoteConvertible({
        id: "q-exp",
        quoteNumber: "QT-EXP",
        equipment: "40HC",
        buyRateTotalCents: 100_000,
        sellMarginCents: 20_000,
        sellRateTotalCents: 120_000,
        status: "SENT",
        validTo: new Date(Date.now() - 1000),
        convertedBookingId: null,
      }),
    ).toThrow(LifecycleTransitionError);

    expect(() =>
      assertBookingConfirmable({
        id: "b-can",
        referenceNumber: "BKG-CAN",
        status: "CANCELLED",
        shipmentId: null,
      }),
    ).toThrow(LifecycleTransitionError);

    expect(() =>
      assertCustomsClearanceTransition("DRAFT", "ROUTED"),
    ).not.toThrow();
    expect(() =>
      assertCustomsClearanceTransition("DISCHARGED", "DRAFT"),
    ).toThrow(LifecycleTransitionError);
  });

  // ==========================================================================
  // 2. NEGATIVE RBAC & EXPIRED QUOTE REJECTION
  // ==========================================================================

  it("rejects unauthorized roles (403) and expired quotes (409 QUOTE_EXPIRED)", async () => {
    const forbiddenConvert = await app.inject({
      method: "POST",
      url: `/api/quotes/${activeQuoteId}/convert-to-booking`,
      headers: { authorization: `Bearer ${accountingTokenA}` },
      payload: {},
    });
    expect(forbiddenConvert.statusCode).toBe(403);

    const expiredRes = await app.inject({
      method: "POST",
      url: `/api/quotes/${expiredQuoteId}/convert-to-booking`,
      headers: { authorization: `Bearer ${salesTokenA}` },
      payload: {},
    });
    expect(expiredRes.statusCode).toBe(409);
    expect(expiredRes.json().code).toBe("QUOTE_EXPIRED");
  });

  // ==========================================================================
  // 3. FULL END-TO-END FLOW: PO + QUOTE -> BOOKING -> SHIPMENT -> DRAFT CUSTOMS & ACCRUAL
  // ==========================================================================

  it("executes PO + Quote -> Booking -> Shipment -> DRAFT Customs/Accrual -> Customs Clearance -> Lifecycle Read Model", async () => {
    // Step A: SALES converts Quote -> PENDING Booking + links PO line item
    const convertRes = await app.inject({
      method: "POST",
      url: `/api/quotes/${activeQuoteId}/convert-to-booking`,
      headers: { authorization: `Bearer ${salesTokenA}` },
      payload: {
        origin: "CNSHA",
        destination: "ESBCN",
        carrier: "Maersk",
        commodity: "Industrial Valves",
        poId,
      },
    });
    expect(convertRes.statusCode).toBe(201);
    const convertBody = convertRes.json();
    expect(convertBody.alreadyConverted).toBe(false);
    expect(convertBody.booking.status).toBe("PENDING");
    expect(convertBody.booking.quoteId).toBe(activeQuoteId);
    expect(convertBody.linkedPoLineItemsCount).toBe(1);
    expect(convertBody.lockedRateSnapshot.buyRateTotalCents).toBe(210_000);
    expect(convertBody.lockedRateSnapshot.sellRateTotalCents).toBe(255_000);

    createdBookingId = convertBody.booking.id as string;

    // Step B: Double-submit idempotency returns same booking with HTTP 200
    const replayRes = await app.inject({
      method: "POST",
      url: `/api/quotes/${activeQuoteId}/convert-to-booking`,
      headers: { authorization: `Bearer ${salesTokenA}` },
      payload: { origin: "CNSHA", destination: "ESBCN" },
    });
    expect(replayRes.statusCode).toBe(200);
    expect(replayRes.json().alreadyConverted).toBe(true);
    expect(replayRes.json().booking.id).toBe(createdBookingId);

    // Step C: Negative RBAC — SALES cannot confirm booking (OPERATIONS required)
    const salesConfirmRes = await app.inject({
      method: "POST",
      url: `/api/bookings/${createdBookingId}/confirm`,
      headers: { authorization: `Bearer ${salesTokenA}` },
      payload: {},
    });
    expect(salesConfirmRes.statusCode).toBe(403);

    // Step D: OPERATIONS confirms booking -> creates Shipment & sets bookings.shipmentId FK
    const confirmRes = await app.inject({
      method: "POST",
      url: `/api/bookings/${createdBookingId}/confirm`,
      headers: { authorization: `Bearer ${opsTokenA}` },
      payload: { vesselName: "MAERSK WAVE2", voyageNumber: "2612E" },
    });
    expect(confirmRes.statusCode).toBe(200);
    const confirmBody = confirmRes.json();
    expect(confirmBody.shipment.id).toBeTruthy();
    createdShipmentId = confirmBody.shipment.id as string;

    const bookingRows = await db
      .select({
        status: bookings.status,
        quoteId: bookings.quoteId,
        shipmentId: bookings.shipmentId,
      })
      .from(bookings)
      .where(eq(bookings.id, createdBookingId));
    expect(bookingRows[0]?.status).toBe("CONFIRMED");
    expect(bookingRows[0]?.quoteId).toBe(activeQuoteId);
    expect(bookingRows[0]?.shipmentId).toBe(createdShipmentId);

    // Step E: Relay outbox -> BookingConfirmedDraftSubscriber provisions DRAFT customs_clearances & cost accrual
    await outboxBus.relayPendingEvents();

    const clearanceLinks = await db
      .select()
      .from(customsClearanceShipments)
      .where(eq(customsClearanceShipments.shipmentId, createdShipmentId));
    expect(clearanceLinks.length).toBe(1);
    createdClearanceId = clearanceLinks[0].clearanceId;

    const clearanceRows = await db
      .select()
      .from(customsClearances)
      .where(eq(customsClearances.id, createdClearanceId));
    expect(clearanceRows[0]?.status).toBe("DRAFT");
    expect(clearanceRows[0]?.importerCompanyId).toBe(companyA);

    const accrualRows = await db
      .select()
      .from(costs)
      .where(eq(costs.shipmentId, createdShipmentId));
    expect(accrualRows.length).toBe(1);
    expect(accrualRows[0]?.amount).toBe(2100); // Exact locked buyRateTotalCents (210_000 / 100)

    // Re-running subscriber handler is strictly idempotent (zero duplicate rows)
    await handleBookingConfirmedDraftProvisioning({
      eventId: `replay_${suffix}`,
      eventType: "booking.confirmed",
      schemaVersion: 1,
      producerContext: "test",
      aggregateType: "Booking",
      aggregateId: createdBookingId,
      aggregateVersion: 1,
      correlationId: createdBookingId,
      causationId: createdBookingId,
      actor: DEFAULT_OPERATOR_ACTOR,
      occurredAt: new Date().toISOString(),
      payload: {
        bookingId: createdBookingId,
        shipmentId: createdShipmentId,
        companyId: companyA,
        quoteId: activeQuoteId,
      },
    });
    const accrualAfterReplay = await db
      .select()
      .from(costs)
      .where(eq(costs.shipmentId, createdShipmentId));
    expect(accrualAfterReplay.length).toBe(1);

    // Step F: Negative Tenancy & RBAC on operator brokerage book:
    // 1) Tenant-bound customer caller (even with CUSTOMS role) is refused by operator-only guard
    const tenantCustomsRes = await app.inject({
      method: "PATCH",
      url: `/api/customs/brokerage/clearances/${createdClearanceId}/status`,
      headers: { authorization: `Bearer ${customsTokenA}` },
      payload: { status: "ROUTED", routingChannel: "RED" },
    });
    expect(tenantCustomsRes.statusCode).toBe(403);
    expect(tenantCustomsRes.json().code).toBe("TENANT_ACCESS_DENIED");

    // 2) Operator OPERATIONS staff cannot transition customs clearance (CUSTOMS/COMPLIANCE required)
    const opsCustomsRes = await app.inject({
      method: "PATCH",
      url: `/api/customs/brokerage/clearances/${createdClearanceId}/status`,
      headers: { authorization: `Bearer ${operatorOpsToken}` },
      payload: { status: "ROUTED", routingChannel: "RED" },
    });
    expect(opsCustomsRes.statusCode).toBe(403);

    // Step G: Operator CUSTOMS routes RED (HOLD) then releases LEVANTE_RELEASED (CLEARED)
    const holdRes = await app.inject({
      method: "PATCH",
      url: `/api/customs/brokerage/clearances/${createdClearanceId}/status`,
      headers: { authorization: `Bearer ${operatorCustomsToken}` },
      payload: {
        status: "ROUTED",
        routingChannel: "RED",
        reason: "Physical inspection requested",
      },
    });
    expect(holdRes.statusCode).toBe(200);
    expect(holdRes.json().semanticStatus).toBe("HOLD");

    const releaseRes = await app.inject({
      method: "PATCH",
      url: `/api/customs/brokerage/clearances/${createdClearanceId}/status`,
      headers: { authorization: `Bearer ${operatorCustomsToken}` },
      payload: { status: "LEVANTE_RELEASED", routingChannel: "GREEN" },
    });
    expect(releaseRes.statusCode).toBe(200);
    expect(releaseRes.json().semanticStatus).toBe("CLEARED");

    // Confirm customs.status.changed outbox events were persisted
    const customsEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.aggregateId, createdClearanceId!));
    expect(
      customsEvents.filter((e) => e.eventType === "customs.status.changed")
        .length,
    ).toBeGreaterThanOrEqual(2);

    // Step H: Unified Lifecycle Read Model (tenant-scoped)
    const lifecycleRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${createdShipmentId}/lifecycle`,
      headers: { authorization: `Bearer ${opsTokenA}` },
    });
    expect(lifecycleRes.statusCode).toBe(200);
    const lc = lifecycleRes.json();
    expect(lc.quote?.id).toBe(activeQuoteId);
    expect(lc.booking?.id).toBe(createdBookingId);
    expect(lc.shipment?.id).toBe(createdShipmentId);
    expect(lc.poLineItems).toHaveLength(1);
    expect(lc.customs.clearances).toHaveLength(1);
    expect(lc.customs.clearances[0].status).toBe("LEVANTE_RELEASED");
    expect(lc.accruals).toHaveLength(1);
    expect(
      lc.stages.map(
        (s: { key: string; state: string }) => `${s.key}:${s.state}`,
      ),
    ).toEqual([
      "quote:COMPLETED",
      "booking:COMPLETED",
      "shipment:ACTIVE",
      "customs:COMPLETED",
    ]);

    // Step I: Cross-tenant isolation on lifecycle endpoint
    const crossTenantRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${createdShipmentId}/lifecycle`,
      headers: { authorization: `Bearer ${opsTokenB}` },
    });
    expect(crossTenantRes.statusCode).toBe(403);
  });
});
