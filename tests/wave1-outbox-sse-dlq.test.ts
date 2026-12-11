/**
 * @file wave1-outbox-sse-dlq.test.ts
 * @description Integration and unit verification suite for ADR 0082 Wave 1:
 * unified TransactionalOutboxBus relay scheduler, tenant-scoped wildcard SSE bridge,
 * additive bookings/quotes foreign keys, and Admin Outbox DLQ API with RBAC enforcement.
 * @module @atlas/tests/wave1-outbox-sse-dlq
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import crypto from "node:crypto";
import { db } from "../src/db/index.js";
import { companies } from "../src/db/schema/core.js";
import { quotes } from "../src/db/schema/pricing.js";
import { bookings, shipments } from "../src/db/schema/operations.js";
import {
  scmOutboxMessages,
  scmInboxProcessedMessages,
} from "../src/db/schema/scm_foundation.js";
import { outboxBus } from "../src/scm/kernel/outbox-bus.js";
import { OutboxRelayScheduler } from "../src/scm/kernel/outbox-relay-scheduler.js";
import {
  resolveEnvelopeCompanyId,
  buildSseOperationalEvent,
  registerSseOutboxBridge,
} from "../src/scm/kernel/sse-outbox-bridge.js";
import { canReceiveEvent } from "../src/routes/events.routes.js";
import adminOutboxRoutes from "../src/routes/admin-outbox.routes.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type DomainEventEnvelope,
} from "../src/scm/kernel/primitives.js";

describe("ADR 0082 Wave 1 — Unified Outbox Relay, SSE Bridge, Additive FKs & Admin DLQ", () => {
  const runSuffix = crypto.randomBytes(4).toString("hex");
  const companyA = `comp_w1_a_${runSuffix}`;
  const companyB = `comp_w1_b_${runSuffix}`;
  const quoteId = `qt_w1_${runSuffix}`;
  const bookingId = `bk_w1_${runSuffix}`;
  const shipmentId = `sh_w1_${runSuffix}`;
  const createdEventIds: string[] = [];

  let adminApp: FastifyInstance;
  let opsApp: FastifyInstance;

  beforeAll(async () => {
    await db
      .insert(companies)
      .values([
        { id: companyA, name: "Wave 1 Tenant A" },
        { id: companyB, name: "Wave 1 Tenant B" },
      ])
      .onConflictDoNothing();

    adminApp = Fastify();
    adminApp.addHook("onRequest", async (request) => {
      request.user = {
        id: "u-admin-w1",
        email: "admin@atlas.test",
        role: "ADMIN",
        companyId: companyA,
      };
    });
    await adminApp.register(adminOutboxRoutes, { prefix: "/api/admin/outbox" });
    await adminApp.ready();

    opsApp = Fastify();
    opsApp.addHook("onRequest", async (request) => {
      request.user = {
        id: "u-ops-w1",
        email: "ops@atlas.test",
        role: "OPERATIONS",
        companyId: companyA,
      };
    });
    await opsApp.register(adminOutboxRoutes, { prefix: "/api/admin/outbox" });
    await opsApp.ready();
  });

  afterEach(() => {
    outboxBus.setMaxRetries(3);
  });

  afterAll(async () => {
    if (adminApp) await adminApp.close();
    if (opsApp) await opsApp.close();

    for (const eventId of createdEventIds) {
      await db
        .delete(scmInboxProcessedMessages)
        .where(eq(scmInboxProcessedMessages.eventId, eventId));
      await db
        .delete(scmOutboxMessages)
        .where(eq(scmOutboxMessages.eventId, eventId));
    }

    await db.delete(bookings).where(eq(bookings.id, bookingId));
    await db.delete(shipments).where(eq(shipments.id, shipmentId));
    await db.delete(quotes).where(eq(quotes.id, quoteId));
    await db.delete(companies).where(eq(companies.id, companyA));
    await db.delete(companies).where(eq(companies.id, companyB));
  });

  it("persists additive bookings.quote_id, bookings.shipment_id, and quotes rate-lock snapshot columns", async () => {
    const now = new Date();
    const validTo = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const snapshot = {
      quoteId,
      quoteNumber: `QT-${runSuffix}`,
      equipment: "40HC",
      buyRateTotalCents: 185000,
      sellMarginCents: 25000,
      sellRateTotalCents: 210000,
      currency: "EUR",
      validTo: validTo.toISOString(),
      lockedAt: now.toISOString(),
    };

    await db.insert(quotes).values({
      id: quoteId,
      quoteNumber: `QT-${runSuffix}`,
      customerId: companyA,
      equipment: "40HC",
      buyRateTotalCents: 185000,
      sellMarginCents: 25000,
      sellRateTotalCents: 210000,
      status: "CONVERTED",
      validTo,
      convertedBookingId: bookingId,
      convertedAt: now,
      lockedRateSnapshotJson: snapshot,
    });

    await db.insert(shipments).values({
      id: shipmentId,
      trackingNumber: `TRK-${runSuffix}`,
      origin: "CNSHA",
      destination: "ESBCN",
      status: "BOOKED",
      companyId: companyA,
    });

    await db.insert(bookings).values({
      id: bookingId,
      referenceNumber: `BK-${runSuffix}`,
      customerId: companyA,
      quoteId,
      shipmentId,
      status: "Confirmed",
      origin: "CNSHA",
      destination: "ESBCN",
      serviceType: "FCL",
    });

    const [savedBooking] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);
    const [savedQuote] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, quoteId))
      .limit(1);

    expect(savedBooking?.quoteId).toBe(quoteId);
    expect(savedBooking?.shipmentId).toBe(shipmentId);
    expect(savedQuote?.convertedBookingId).toBe(bookingId);
    expect(savedQuote?.lockedRateSnapshotJson).toEqual(snapshot);
  });

  it("relays enqueued events automatically via OutboxRelayScheduler post-commit nudge", async () => {
    const eventId = `evt_w1_nudge_${runSuffix}`;
    createdEventIds.push(eventId);
    const eventType = `wave1.scheduler.test_${runSuffix}`;
    const received: string[] = [];

    outboxBus.subscribe<{ tag: string }>(
      eventType,
      `consumer_nudge_${runSuffix}`,
      async (env) => {
        received.push(env.payload.tag);
      },
    );

    const scheduler = new OutboxRelayScheduler();
    scheduler.start({ pollIntervalMs: 60_000, nudgeDebounceMs: 10 });

    try {
      await outboxBus.publish({
        eventId,
        eventType,
        producerContext: "wave1-test",
        aggregateType: "booking",
        aggregateId: bookingId,
        payload: { tag: "nudged-ok", companyId: companyA },
      });

      // Wait briefly for the 10ms debounced nudge to complete
      for (let i = 0; i < 30 && received.length === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      expect(received).toEqual(["nudged-ok"]);

      const [row] = await db
        .select()
        .from(scmOutboxMessages)
        .where(eq(scmOutboxMessages.eventId, eventId))
        .limit(1);
      expect(row?.status).toBe("PROCESSED");
      expect(scheduler.getStatus().running).toBe(true);
    } finally {
      await scheduler.stop();
      expect(scheduler.getStatus().running).toBe(false);
    }
  });

  it("enforces fail-closed tenant scoping in sse-outbox-bridge", async () => {
    registerSseOutboxBridge();

    const bookingEnvelope: DomainEventEnvelope<unknown> = {
      eventId: `evt_sse_bk_${runSuffix}`,
      eventType: "booking.confirmed",
      schemaVersion: 1,
      producerContext: "bookings",
      aggregateType: "booking",
      aggregateId: bookingId,
      aggregateVersion: 1,
      correlationId: `corr_${runSuffix}`,
      causationId: `caus_${runSuffix}`,
      actor: {
        ...DEFAULT_OPERATOR_ACTOR,
        organizationId: "tenant-default",
      },
      occurredAt: new Date().toISOString(),
      payload: { bookingId, status: "Confirmed" },
    };

    const resolvedOwner = await resolveEnvelopeCompanyId(bookingEnvelope);
    expect(resolvedOwner).toBe(companyA);

    const sseEvent = buildSseOperationalEvent(bookingEnvelope, resolvedOwner);
    expect(sseEvent.global).toBe(false);
    expect(sseEvent.companyId).toBe(companyA);

    // Tenant A receives it; Tenant B is strictly blocked
    expect(
      canReceiveEvent(
        { organizationId: companyA, isSuperAdmin: false },
        { companyId: sseEvent.companyId ?? null, global: false },
      ),
    ).toBe(true);
    expect(
      canReceiveEvent(
        { organizationId: companyB, isSuperAdmin: false },
        { companyId: sseEvent.companyId ?? null, global: false },
      ),
    ).toBe(false);

    // Generic placeholder with no owning resource resolves to null (fail-closed)
    const unscopedEnvelope: DomainEventEnvelope<unknown> = {
      ...bookingEnvelope,
      aggregateType: "unknown",
      aggregateId: "nonexistent-id",
      payload: { companyId: "tenant-default" },
    };
    const unscopedOwner = await resolveEnvelopeCompanyId(unscopedEnvelope);
    expect(unscopedOwner).toBeNull();
    expect(
      canReceiveEvent(
        { organizationId: companyA, isSuperAdmin: false },
        { companyId: unscopedOwner, global: false },
      ),
    ).toBe(false);
  });

  it("enforces ADMIN RBAC and supports DLQ inspection & 1-click idempotent replay", async () => {
    const eventId = `evt_w1_dlq_${runSuffix}`;
    createdEventIds.push(eventId);
    const eventType = `wave1.dlq.test_${runSuffix}`;
    let shouldFail = true;
    let deliveredCount = 0;

    outboxBus.setMaxRetries(1);
    outboxBus.subscribe<{ seq: number }>(
      eventType,
      `consumer_dlq_${runSuffix}`,
      async () => {
        if (shouldFail) {
          throw new Error("Simulated transient downstream failure");
        }
        deliveredCount += 1;
      },
    );

    await outboxBus.publish({
      eventId,
      eventType,
      producerContext: "wave1-dlq-test",
      aggregateType: "shipment",
      aggregateId: shipmentId,
      payload: { seq: 1, companyId: companyA },
    });

    await outboxBus.relayPendingEvents();

    // Non-admin must receive 403 on every /api/admin/outbox endpoint
    const opsSummaryRes = await opsApp.inject({
      method: "GET",
      url: "/api/admin/outbox/summary",
    });
    expect(opsSummaryRes.statusCode).toBe(403);

    const opsReplayRes = await opsApp.inject({
      method: "POST",
      url: `/api/admin/outbox/${eventId}/replay`,
    });
    expect(opsReplayRes.statusCode).toBe(403);

    // Admin sees the event in DLQ and summary
    const dlqRes = await adminApp.inject({
      method: "GET",
      url: "/api/admin/outbox/dlq?limit=50",
    });
    expect(dlqRes.statusCode).toBe(200);
    const dlqBody = dlqRes.json() as {
      items: Array<{ eventId: string; lastError: string }>;
    };
    const dlqEntry = dlqBody.items.find((item) => item.eventId === eventId);
    expect(dlqEntry).toBeDefined();
    expect(dlqEntry?.lastError).toContain("Simulated transient");

    const summaryRes = await adminApp.inject({
      method: "GET",
      url: "/api/admin/outbox/summary",
    });
    expect(summaryRes.statusCode).toBe(200);
    const summaryBody = summaryRes.json() as {
      summary: { failed: number };
    };
    expect(summaryBody.summary.failed).toBeGreaterThanOrEqual(1);

    // Fix subscriber and replay via Admin API
    shouldFail = false;
    const replayRes = await adminApp.inject({
      method: "POST",
      url: `/api/admin/outbox/${eventId}/replay`,
    });
    expect(replayRes.statusCode).toBe(200);
    expect(deliveredCount).toBe(1);

    // Second replay must return 404 (event is now PROCESSED, no longer in DLQ)
    const secondReplayRes = await adminApp.inject({
      method: "POST",
      url: `/api/admin/outbox/${eventId}/replay`,
    });
    expect(secondReplayRes.statusCode).toBe(404);
    expect(deliveredCount).toBe(1);
  });
});
