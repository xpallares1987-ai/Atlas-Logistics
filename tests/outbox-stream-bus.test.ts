/**
 * @file outbox-stream-bus.test.ts
 * @description Integration tests for transactional outbox publishing, batch enqueueing,
 * consumer idempotency, DLQ inspection, and replay on the canonical `TransactionalOutboxBus`
 * (ADR 0040, ADR 0082, ADR 0083).
 * @module @atlas/tests/outbox-stream-bus
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { TransactionalOutboxBus } from "../src/scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../src/scm/kernel/primitives.js";
import { db } from "../src/db/index.js";
import {
  scmOutboxMessages,
  scmInboxProcessedMessages,
} from "../src/db/schema/scm_foundation.js";
import { eq, inArray } from "drizzle-orm";

describe("Canonical TransactionalOutboxBus & Idempotent Consumer (ADR 0040 / ADR 0082)", () => {
  let bus: TransactionalOutboxBus;
  const createdEventIds: string[] = [];

  beforeEach(() => {
    bus = new TransactionalOutboxBus({ maxRetries: 3 });
  });

  afterEach(async () => {
    bus.clearSubscribers();
    if (createdEventIds.length > 0) {
      const ids = createdEventIds.splice(0, createdEventIds.length);
      await db
        .delete(scmInboxProcessedMessages)
        .where(inArray(scmInboxProcessedMessages.eventId, ids));
      await db
        .delete(scmOutboxMessages)
        .where(inArray(scmOutboxMessages.eventId, ids));
    }
  });

  it("enqueues a domain event into scmOutboxMessages with PENDING status", async () => {
    const eventId = `test-evt-${uuidv4()}`;
    createdEventIds.push(eventId);

    await bus.publish({
      eventId,
      eventType: "financial.clearing.netted",
      aggregateType: "SettlementCycle",
      aggregateId: "SETTLE-2026-001",
      payload: { netAmountEur: 14500.5, currency: "EUR" },
    });

    const rows = await db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.eventId, eventId));

    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe("PENDING");
    expect(rows[0].eventType).toBe("financial.clearing.netted");
    expect(JSON.parse(rows[0].payloadJson)).toEqual({
      netAmountEur: 14500.5,
      currency: "EUR",
    });
  });

  it("enqueues a batch of events atomically via enqueueEvents", async () => {
    const id1 = `test-batch-${uuidv4()}`;
    const id2 = `test-batch-${uuidv4()}`;
    createdEventIds.push(id1, id2);
    const nowIso = new Date().toISOString();

    await bus.enqueueEvents([
      {
        eventId: id1,
        eventType: "customs.cbam.declaration_submitted",
        schemaVersion: 1,
        producerContext: "cbam",
        aggregateType: "CbamDeclaration",
        aggregateId: "CBAM-2026-Q3-01",
        aggregateVersion: 1,
        correlationId: id1,
        causationId: id1,
        actor: DEFAULT_OPERATOR_ACTOR,
        occurredAt: nowIso,
        payload: { declarationNumber: "CBAM-2026-Q3-01" },
      },
      {
        eventId: id2,
        eventType: "fueleu.pooling.settled",
        schemaVersion: 1,
        producerContext: "fueleu",
        aggregateType: "CompliancePool",
        aggregateId: "POOL-2026-A",
        aggregateVersion: 1,
        correlationId: id2,
        causationId: id2,
        actor: DEFAULT_OPERATOR_ACTOR,
        occurredAt: nowIso,
        payload: { balanceMj: 1200000 },
      },
    ]);

    const rows = await db
      .select()
      .from(scmOutboxMessages)
      .where(inArray(scmOutboxMessages.eventId, [id1, id2]));
    expect(rows.length).toBe(2);
  });

  it("dispatches events to registered subscribers, marks PROCESSED, and skips duplicates via inbox", async () => {
    const eventId = `test-disp-${uuidv4()}`;
    createdEventIds.push(eventId);
    const eventType = `treasury.invoice.cleared.${uuidv4()}`;
    const received: Array<{ eventId: string; payload: unknown }> = [];

    bus.subscribe(eventType, "accounting-sync-worker", async (event) => {
      received.push({ eventId: event.eventId, payload: event.payload });
    });

    await bus.publish({
      eventId,
      eventType,
      aggregateType: "Invoice",
      aggregateId: "INV-9901",
      payload: { amountEur: 5000 },
    });

    const first = await bus.relayPendingEvents();
    expect(first.relayedEventsCount).toBeGreaterThanOrEqual(1);
    expect(received).toHaveLength(1);

    // Re-queue same eventId to prove inbox deduplication
    await db
      .update(scmOutboxMessages)
      .set({ status: "PENDING" })
      .where(eq(scmOutboxMessages.eventId, eventId));

    const second = await bus.relayPendingEvents();
    expect(second.consumerDeliveriesCount).toBe(0);
    expect(received).toHaveLength(1);
  });

  it("exposes dead-lettered events via getDeadLetterQueue and replays them cleanly", async () => {
    const eventId = `test-dlq-${uuidv4()}`;
    createdEventIds.push(eventId);
    const eventType = `settlement.wire.failed.${uuidv4()}`;
    let shouldFail = true;

    bus.setMaxRetries(2);
    bus.subscribe(eventType, "wire-worker", async () => {
      if (shouldFail) throw new Error("BANK_BIC_UNREACHABLE");
    });

    await bus.publish({
      eventId,
      eventType,
      aggregateType: "Payment",
      aggregateId: "PAY-001",
      payload: { amount: 1200 },
    });

    await bus.relayPendingEvents();
    await bus.relayPendingEvents();

    const dlq = await bus.getDeadLetterQueue({ limit: 50 });
    expect(dlq.some((item) => item.eventId === eventId)).toBe(true);

    shouldFail = false;
    const replayed = await bus.replayDeadLetterMessage(eventId);
    expect(replayed).toBe(true);

    const finalRow = (
      await db
        .select()
        .from(scmOutboxMessages)
        .where(eq(scmOutboxMessages.eventId, eventId))
    )[0];
    expect(finalRow.status).toBe("PROCESSED");
  });
});
