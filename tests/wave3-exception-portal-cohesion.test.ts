/**
 * @file wave3-exception-portal-cohesion.test.ts
 * @description Integration and redaction verification suite for ADR 0082 Wave 3:
 *  - Automated idempotent exception creation on `customs.status.changed` (HOLD/RED) and `shipment.milestone.recorded` (DELAY)
 *  - Safe-draft mitigation plan synthesis (strictly `PROPOSED`, never auto-executed)
 *  - Role-gated mitigation execution & rejection (`OPERATIONS`/`MANAGEMENT` allowed; `SALES`/`ACCOUNTING`/`CUSTOMER` denied 403)
 *  - Exception resolution cascading across `supply_chain_exceptions` and `op_intelligence_exceptions_v2` + outbox events
 *  - Sanitized `portal_po_projections` projector & `/api/tracking/my-shipments` Zero-Leak assertions & cross-tenant isolation
 * @module @atlas/tests/wave3-exception-portal-cohesion
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies } from "../src/db/schema/core.js";
import { quotes } from "../src/db/schema/pricing.js";
import { bookings, shipments } from "../src/db/schema/operations.js";
import { purchaseOrders, poLineItems } from "../src/db/schema/po.js";
import { scmOperationalExceptionsV2 } from "../src/db/schema/scm_operational_intelligence_sqlite.js";
import { supplyChainExceptions } from "../src/db/schema/supply_chain_visibility.js";
import {
  disruptionResolutionPlans,
  reroutingExecutionLogs,
} from "../src/db/schema/resolution_plans.js";
import { portalPoProjections } from "../src/db/schema/portal_projections.js";
import {
  scmOutboxMessages,
  scmInboxProcessedMessages,
} from "../src/db/schema/scm_foundation.js";
import { getJWTConfig } from "../src/config/jwt.js";
import { outboxBus } from "../src/scm/kernel/outbox-bus.js";
import { bootstrapOperationalSubscribers } from "../src/scm/kernel/bootstrap-subscribers.js";
import { DEFAULT_OPERATOR_ACTOR } from "../src/scm/kernel/primitives.js";
import {
  isCustomsHoldEvent,
  classifyMilestoneDisruption,
} from "../src/services/lifecycle/exception-loop.subscribers.js";
import { sanitizeCustomerPortalAlert } from "../src/services/lifecycle/portal-projection.subscriber.js";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  companyId: string;
}): string {
  return jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" });
}

const FORBIDDEN_CUSTOMER_LEAK_KEYS = [
  "buyRate",
  "buyRateTotalCents",
  "sellMarginCents",
  "apCost",
  "vendorCost",
  "margin",
  "financialRiskAmount",
  "rootCause",
  "resolutionNotes",
  "assignedTo",
] as const;

describe("ADR 0082 Wave 3 — Exception Loop & Sanitized Portal Projection", () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const companyA = `comp_w3_a_${suffix}`;
  const companyB = `comp_w3_b_${suffix}`;
  const quoteId = `qt_w3_${suffix}`;
  const poId = `po_w3_${suffix}`;
  const poLineId = `pol_w3_${suffix}`;
  const bookingId = `bkg_w3_${suffix}`;
  const shipmentHoldId = `shp_w3_hold_${suffix}`;
  const shipmentDelayId = `shp_w3_delay_${suffix}`;

  let operationsTokenA: string;
  let managementTokenA: string;
  let salesTokenA: string;
  let accountingTokenA: string;
  let customerTokenA: string;
  let customerTokenB: string;

  let synthesizedPlanIds: string[] = [];

  beforeAll(async () => {
    const now = new Date();
    const nextMonth = new Date(now.getTime() + 30 * 86_400_000);

    await db
      .insert(companies)
      .values([
        { id: companyA, name: "Wave 3 Importer Tenant A" },
        { id: companyB, name: "Wave 3 Rival Tenant B" },
      ])
      .onConflictDoNothing();

    // Seed confidential commercial rates to verify they NEVER leak to portal projections
    await db
      .insert(quotes)
      .values({
        id: quoteId,
        quoteNumber: `QT-W3-${suffix.toUpperCase()}`,
        customerId: companyA,
        equipment: "40HC",
        buyRateTotalCents: 185_000,
        sellMarginCents: 65_000,
        sellRateTotalCents: 250_000,
        status: "CONVERTED",
        validTo: nextMonth,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(shipments)
      .values([
        {
          id: shipmentHoldId,
          trackingNumber: `TRK-W3-HOLD-${suffix.toUpperCase()}`,
          companyId: companyA,
          origin: "CNSHA",
          destination: "ESBCN",
          status: "IN_TRANSIT",
          createdAt: now,
        },
        {
          id: shipmentDelayId,
          trackingNumber: `TRK-W3-DLY-${suffix.toUpperCase()}`,
          companyId: companyA,
          origin: "NLRTM",
          destination: "USNYC",
          status: "IN_TRANSIT",
          createdAt: now,
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(bookings)
      .values({
        id: bookingId,
        referenceNumber: `BKG-W3-${suffix.toUpperCase()}`,
        customerId: companyA,
        quoteId,
        shipmentId: shipmentHoldId,
        origin: "CNSHA",
        destination: "ESBCN",
        serviceType: "FCL",
        status: "Confirmed",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(purchaseOrders)
      .values({
        id: poId,
        tenantId: companyA,
        buyerId: companyA,
        supplierId: companyA,
        poNumber: `PO-W3-${suffix.toUpperCase()}`,
        incoterm: "FOB",
        expectedCargoReadyDate: nextMonth.toISOString().slice(0, 10),
        status: "SHIPPED",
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
        bookingId,
        skuCode: "SKU-W3-VALVE",
        description: "Precision Hydraulic Valves",
        quantity: "120.000",
        allocatedQuantity: "120.000",
        uom: "PCS",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    operationsTokenA = signToken({
      id: `usr_w3_ops_${suffix}`,
      email: `ops+${suffix}@w3.test`,
      role: "OPERATIONS",
      companyId: companyA,
    });
    managementTokenA = signToken({
      id: `usr_w3_mgmt_${suffix}`,
      email: `mgmt+${suffix}@w3.test`,
      role: "MANAGEMENT",
      companyId: companyA,
    });
    salesTokenA = signToken({
      id: `usr_w3_sales_${suffix}`,
      email: `sales+${suffix}@w3.test`,
      role: "SALES",
      companyId: companyA,
    });
    accountingTokenA = signToken({
      id: `usr_w3_acct_${suffix}`,
      email: `acct+${suffix}@w3.test`,
      role: "ACCOUNTING",
      companyId: companyA,
    });
    customerTokenA = signToken({
      id: `usr_w3_cust_a_${suffix}`,
      email: `cust-a+${suffix}@w3.test`,
      role: "CUSTOMER",
      companyId: companyA,
    });
    customerTokenB = signToken({
      id: `usr_w3_cust_b_${suffix}`,
      email: `cust-b+${suffix}@w3.test`,
      role: "CUSTOMER",
      companyId: companyB,
    });

    bootstrapOperationalSubscribers();
    await app.ready();
  });

  afterAll(async () => {
    const planRows = await db
      .select({ id: disruptionResolutionPlans.id })
      .from(disruptionResolutionPlans)
      .where(eq(disruptionResolutionPlans.tenantId, companyA));
    const planIds = planRows.map((p) => p.id);

    if (planIds.length > 0) {
      await db
        .delete(reroutingExecutionLogs)
        .where(inArray(reroutingExecutionLogs.planId, planIds));
      await db
        .delete(disruptionResolutionPlans)
        .where(inArray(disruptionResolutionPlans.id, planIds));
    }

    const scExcRows = await db
      .select({ id: supplyChainExceptions.id })
      .from(supplyChainExceptions)
      .where(eq(supplyChainExceptions.tenantId, companyA));
    const opExcRows = await db
      .select({ exceptionId: scmOperationalExceptionsV2.exceptionId })
      .from(scmOperationalExceptionsV2)
      .where(
        inArray(scmOperationalExceptionsV2.shipmentId, [
          shipmentHoldId,
          shipmentDelayId,
        ]),
      );

    await db
      .delete(supplyChainExceptions)
      .where(eq(supplyChainExceptions.tenantId, companyA));
    await db
      .delete(scmOperationalExceptionsV2)
      .where(
        inArray(scmOperationalExceptionsV2.shipmentId, [
          shipmentHoldId,
          shipmentDelayId,
        ]),
      );
    await db
      .delete(portalPoProjections)
      .where(eq(portalPoProjections.poId, poId));
    await db.delete(poLineItems).where(eq(poLineItems.id, poLineId));
    await db.delete(purchaseOrders).where(eq(purchaseOrders.id, poId));
    await db.delete(bookings).where(eq(bookings.id, bookingId));
    await db
      .delete(shipments)
      .where(inArray(shipments.id, [shipmentHoldId, shipmentDelayId]));
    await db.delete(quotes).where(eq(quotes.id, quoteId));

    const outboxRows = await db
      .select({ eventId: scmOutboxMessages.eventId })
      .from(scmOutboxMessages)
      .where(
        inArray(scmOutboxMessages.aggregateId, [
          shipmentHoldId,
          shipmentDelayId,
          bookingId,
          poId,
          ...planIds,
          ...scExcRows.map((r) => r.id),
          ...opExcRows.map((r) => r.exceptionId),
        ]),
      );
    const outboxIds = outboxRows.map((r) => r.eventId);
    if (outboxIds.length > 0) {
      await db
        .delete(scmInboxProcessedMessages)
        .where(inArray(scmInboxProcessedMessages.eventId, outboxIds));
      await db
        .delete(scmOutboxMessages)
        .where(inArray(scmOutboxMessages.eventId, outboxIds));
    }

    await db
      .delete(companies)
      .where(inArray(companies.id, [companyA, companyB]));
  });

  // ==========================================================================
  // 1. PURE CLASSIFIERS & ZERO-LEAK SANITIZER
  // ==========================================================================

  it("classifies customs HOLD/RED and milestone DELAY signals while ignoring nominal events", () => {
    expect(
      isCustomsHoldEvent({ routingChannel: "RED", status: "SUBMITTED" }),
    ).toBe(true);
    expect(isCustomsHoldEvent({ semanticStatus: "HOLD" })).toBe(true);
    expect(
      isCustomsHoldEvent({ status: "RELEASED", routingChannel: "GREEN" }),
    ).toBe(false);

    expect(
      classifyMilestoneDisruption({ status: "DELAYED", delayHours: 36 }),
    ).toEqual({
      category: "WEATHER_DELAY",
      severity: "MAJOR",
      delayHours: 36,
    });
    expect(classifyMilestoneDisruption({ status: "ROLLED" })?.category).toBe(
      "CARRIER_ROLL",
    );
    expect(classifyMilestoneDisruption({ status: "IN_TRANSIT" })).toBeNull();

    const sanitized = sanitizeCustomerPortalAlert({
      exceptionId: "exc_unit_1",
      category: "CUSTOMS_HOLD",
      severity: "CRITICAL",
      status: "OPEN",
      createdAt: "2026-12-12T00:00:00.000Z",
    });
    expect(Object.keys(sanitized).sort()).toEqual([
      "category",
      "customerMessage",
      "id",
      "recordedAt",
      "severity",
      "status",
    ]);
    expect(sanitized.customerMessage).toContain("Customs clearance");
  });

  // ==========================================================================
  // 2. CUSTOMS HOLD -> IDEMPOTENT OPEN EXCEPTION + STRICTLY PROPOSED PLANS
  // ==========================================================================

  it("opens an idempotent OPEN exception and strictly PROPOSED mitigation plans on customs HOLD", async () => {
    await outboxBus.publish({
      eventType: "customs.status.changed",
      producerContext: "customs-brokerage",
      aggregateType: "Shipment",
      aggregateId: shipmentHoldId,
      correlationId: `corr_w3_hold_${suffix}`,
      actor: {
        ...DEFAULT_OPERATOR_ACTOR,
        organizationId: companyA,
      },
      payload: {
        clearanceId: `clr_w3_${suffix}`,
        clearanceNumber: `CLR-W3-${suffix.toUpperCase()}`,
        shipmentId: shipmentHoldId,
        companyId: companyA,
        status: "HELD",
        semanticStatus: "HOLD",
        routingChannel: "RED",
        reason: "Physical X-ray inspection ordered by port customs",
      },
    });

    await outboxBus.relayPendingEvents();
    // Second relay pass handles downstream `exception.opened` -> portal projection sync
    await outboxBus.relayPendingEvents();

    const opExceptions = await db
      .select()
      .from(scmOperationalExceptionsV2)
      .where(eq(scmOperationalExceptionsV2.shipmentId, shipmentHoldId));

    expect(opExceptions).toHaveLength(1);
    expect(opExceptions[0].status).toBe("OPEN");
    expect(opExceptions[0].category).toBe("CUSTOMS_HOLD");
    expect(Boolean(opExceptions[0].isBlocking)).toBe(true);

    const scExceptions = await db
      .select()
      .from(supplyChainExceptions)
      .where(
        and(
          eq(supplyChainExceptions.tenantId, companyA),
          eq(supplyChainExceptions.poId, poId),
        ),
      );
    expect(scExceptions.length).toBeGreaterThanOrEqual(1);

    const plans = await db
      .select()
      .from(disruptionResolutionPlans)
      .where(
        and(
          eq(disruptionResolutionPlans.tenantId, companyA),
          eq(disruptionResolutionPlans.shipmentId, shipmentHoldId),
        ),
      );

    expect(plans.length).toBeGreaterThanOrEqual(2);
    // ADR 0082 §5: Safe-draft guarantee — NEVER auto-executed on ingestion
    for (const plan of plans) {
      expect(plan.status).toBe("PROPOSED");
      expect(plan.executedAt).toBeNull();
    }
    synthesizedPlanIds = plans.map((p) => p.id);

    // Verify `exception.opened` was emitted to outbox (aggregateId is the created exceptionId)
    const openedEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, opExceptions[0].exceptionId),
          eq(scmOutboxMessages.eventType, "exception.opened"),
        ),
      );
    expect(openedEvents.length).toBeGreaterThanOrEqual(1);

    // Idempotency check: publishing another HOLD event for the same shipment must NOT create duplicate OPEN rows
    await outboxBus.publish({
      eventType: "customs.status.changed",
      producerContext: "customs-brokerage",
      aggregateType: "Shipment",
      aggregateId: shipmentHoldId,
      correlationId: `corr_w3_hold_dup_${suffix}`,
      actor: {
        ...DEFAULT_OPERATOR_ACTOR,
        organizationId: companyA,
      },
      payload: {
        clearanceId: `clr_w3_${suffix}`,
        shipmentId: shipmentHoldId,
        companyId: companyA,
        status: "HELD",
        semanticStatus: "HOLD",
        routingChannel: "RED",
      },
    });
    await outboxBus.relayPendingEvents();

    const opExceptionsAfterReplay = await db
      .select()
      .from(scmOperationalExceptionsV2)
      .where(eq(scmOperationalExceptionsV2.shipmentId, shipmentHoldId));
    expect(opExceptionsAfterReplay).toHaveLength(1);
  });

  // ==========================================================================
  // 3. SHIPMENT MILESTONE DELAY -> IDEMPOTENT OPEN EXCEPTION
  // ==========================================================================

  it("opens an OPEN weather/delay exception when shipment.milestone.recorded reports DELAYED", async () => {
    await outboxBus.publish({
      eventType: "shipment.milestone.recorded",
      producerContext: "tracking-ais",
      aggregateType: "Shipment",
      aggregateId: shipmentDelayId,
      correlationId: `corr_w3_delay_${suffix}`,
      actor: {
        ...DEFAULT_OPERATOR_ACTOR,
        organizationId: companyA,
      },
      payload: {
        shipmentId: shipmentDelayId,
        companyId: companyA,
        status: "DELAYED",
        eventCode: "DELAYED",
        delayHours: 36,
        location: "51.9225,4.47917",
      },
    });

    await outboxBus.relayPendingEvents();

    const delayExceptions = await db
      .select()
      .from(scmOperationalExceptionsV2)
      .where(eq(scmOperationalExceptionsV2.shipmentId, shipmentDelayId));

    expect(delayExceptions).toHaveLength(1);
    expect(delayExceptions[0].status).toBe("OPEN");
    expect(delayExceptions[0].category).toBe("WEATHER_DELAY");
  });

  // ==========================================================================
  // 4. ROLE-GATED MITIGATION EXECUTION & REJECTION
  // ==========================================================================

  it("enforces OPERATIONS/MANAGEMENT RBAC on mitigation execution & rejection and resolves exceptions on approval", async () => {
    expect(synthesizedPlanIds.length).toBeGreaterThanOrEqual(2);
    const [planToExecuteId, planToRejectId] = synthesizedPlanIds;

    // Non-approver roles MUST receive 403
    for (const [roleName, token] of [
      ["SALES", salesTokenA],
      ["ACCOUNTING", accountingTokenA],
      ["CUSTOMER", customerTokenA],
    ] as const) {
      const execDenied = await app.inject({
        method: "POST",
        url: `/api/scm/disruptions/plans/${planToExecuteId}/execute`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(execDenied.statusCode, `${roleName} must be denied execute`).toBe(
        403,
      );

      const rejectDenied = await app.inject({
        method: "POST",
        url: `/api/scm/disruptions/plans/${planToRejectId}/reject`,
        headers: { authorization: `Bearer ${token}` },
        payload: { reason: "Unauthorized attempt" },
      });
      expect(rejectDenied.statusCode, `${roleName} must be denied reject`).toBe(
        403,
      );
    }

    // OPERATIONS can query proposed plans filtered by shipmentId
    const listRes = await app.inject({
      method: "GET",
      url: `/api/scm/disruptions/plans?shipmentId=${encodeURIComponent(shipmentHoldId)}`,
      headers: { authorization: `Bearer ${operationsTokenA}` },
    });
    expect(listRes.statusCode).toBe(200);
    const listedPlans = listRes.json() as Array<{ id: string; status: string }>;
    expect(
      listedPlans.some(
        (p) => p.id === planToExecuteId && p.status === "PROPOSED",
      ),
    ).toBe(true);

    // MANAGEMENT can reject a secondary proposal
    const rejectRes = await app.inject({
      method: "POST",
      url: `/api/scm/disruptions/plans/${planToRejectId}/reject`,
      headers: { authorization: `Bearer ${managementTokenA}` },
      payload: { reason: "Prefer primary customs expedite plan" },
    });
    expect(rejectRes.statusCode).toBe(200);
    expect((rejectRes.json() as { status: string }).status).toBe("REJECTED");

    // OPERATIONS approves & executes the primary mitigation plan
    const execRes = await app.inject({
      method: "POST",
      url: `/api/scm/disruptions/plans/${planToExecuteId}/execute`,
      headers: { authorization: `Bearer ${operationsTokenA}` },
    });
    expect(execRes.statusCode).toBe(200);
    const execBody = execRes.json() as { status: string; exceptionId: string };
    expect(execBody.status).toBe("EXECUTED");

    // Verify linked operational exception in `op_intelligence_exceptions_v2` is now RESOLVED
    const resolvedOpExceptions = await db
      .select()
      .from(scmOperationalExceptionsV2)
      .where(eq(scmOperationalExceptionsV2.shipmentId, shipmentHoldId));
    expect(resolvedOpExceptions).toHaveLength(1);
    expect(resolvedOpExceptions[0].status).toBe("RESOLVED");

    // Verify `exception.mitigation_approved` and `exception.resolved` outbox events exist
    const outboxEvents = await db
      .select({ eventType: scmOutboxMessages.eventType })
      .from(scmOutboxMessages)
      .where(
        inArray(scmOutboxMessages.aggregateId, [
          planToExecuteId,
          execBody.exceptionId,
        ]),
      );
    const eventTypes = new Set(outboxEvents.map((e) => e.eventType));
    expect(eventTypes.has("exception.mitigation_approved")).toBe(true);
    expect(eventTypes.has("exception.resolved")).toBe(true);

    // Relay resolution events so portal_po_projections refreshes
    await outboxBus.relayPendingEvents();
  });

  // ==========================================================================
  // 5. SANITIZED EXTERNAL PORTAL PROJECTION & ZERO-LEAK ASSERTIONS
  // ==========================================================================

  it("synchronizes portal_po_projections and returns strictly sanitized activeAlerts with zero internal leaks", async () => {
    const projections = await db
      .select()
      .from(portalPoProjections)
      .where(eq(portalPoProjections.poId, poId));
    expect(projections).toHaveLength(1);

    const serializedProjection = JSON.stringify(projections[0]);
    for (const forbiddenKey of FORBIDDEN_CUSTOMER_LEAK_KEYS) {
      expect(
        serializedProjection,
        `portal_po_projections must NEVER contain ${forbiddenKey}`,
      ).not.toContain(`"${forbiddenKey}"`);
    }
    expect(serializedProjection).not.toContain("185000");
    expect(serializedProjection).not.toContain("65000");

    // Tenant A CUSTOMER fetches `/api/tracking/my-shipments`
    const portalResA = await app.inject({
      method: "GET",
      url: "/api/tracking/my-shipments",
      headers: { authorization: `Bearer ${customerTokenA}` },
    });
    expect(portalResA.statusCode).toBe(200);
    const portalShipmentsA = portalResA.json() as Array<{
      id: string;
      activeAlerts: Array<Record<string, unknown>>;
    }>;

    const holdShipmentView = portalShipmentsA.find(
      (s) => s.id === shipmentHoldId,
    );
    const delayShipmentView = portalShipmentsA.find(
      (s) => s.id === shipmentDelayId,
    );
    expect(holdShipmentView).toBeDefined();
    expect(delayShipmentView).toBeDefined();
    expect(holdShipmentView!.activeAlerts.length).toBe(1);
    expect(holdShipmentView!.activeAlerts[0].status).toBe("RESOLVED");
    expect(delayShipmentView!.activeAlerts.length).toBe(1);
    expect(delayShipmentView!.activeAlerts[0].status).toBe("OPEN");

    // Strict Zero-Leak key allowlist on every activeAlert
    for (const alert of [
      ...holdShipmentView!.activeAlerts,
      ...delayShipmentView!.activeAlerts,
    ]) {
      expect(Object.keys(alert).sort()).toEqual([
        "category",
        "customerMessage",
        "id",
        "recordedAt",
        "severity",
        "status",
      ]);
    }

    const serializedPortalResponse = JSON.stringify(portalShipmentsA);
    for (const forbiddenKey of FORBIDDEN_CUSTOMER_LEAK_KEYS) {
      expect(
        serializedPortalResponse,
        `/api/tracking/my-shipments must NEVER expose ${forbiddenKey}`,
      ).not.toContain(`"${forbiddenKey}"`);
    }
    // Internal customs hold inspection reason text must NOT leak verbatim into customer portal
    expect(serializedPortalResponse).not.toContain("Physical X-ray inspection");

    // Cross-tenant isolation: Tenant B CUSTOMER sees ZERO shipments from Tenant A
    const portalResB = await app.inject({
      method: "GET",
      url: "/api/tracking/my-shipments",
      headers: { authorization: `Bearer ${customerTokenB}` },
    });
    expect(portalResB.statusCode).toBe(200);
    const portalShipmentsB = portalResB.json() as Array<{ id: string }>;
    expect(
      portalShipmentsB.some(
        (s) => s.id === shipmentHoldId || s.id === shipmentDelayId,
      ),
    ).toBe(false);
  });
});
