/**
 * @file outbox-exponential-backoff-dlq.test.ts
 * @description Fine-grained unit and integration tests verifying deterministic exponential backoff,
 * retry windows, DLQ escalation, and idempotent replay on the canonical `TransactionalOutboxBus`
 * using Vitest Fake Timers (ADR 0040, ADR 0082, ADR 0083).
 * @module @atlas/tests/outbox-exponential-backoff-dlq
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { v4 as uuidv4 } from "uuid";
import {
  TransactionalOutboxBus,
  computeBackoffDelay,
  encodeLastError,
  parseRetryAfter,
} from "../src/scm/kernel/outbox-bus.js";
import { db } from "../src/db/index.js";
import {
  scmOutboxMessages,
  scmInboxProcessedMessages,
} from "../src/db/schema/scm_foundation.js";
import { eq, inArray } from "drizzle-orm";

describe("Outbox Exponential Backoff & DLQ Escalation (Canonical TransactionalOutboxBus)", () => {
  const createdEventIds: string[] = [];

  describe("1. Pure Backoff Calculation & Error Header Encoding (Unit)", () => {
    it("computes exact powers of two with base multiplier up to maxBackoffMs", () => {
      const baseMs = 100;
      const maxMs = 5000;

      expect(computeBackoffDelay(1, baseMs, maxMs)).toBe(100);
      expect(computeBackoffDelay(2, baseMs, maxMs)).toBe(200);
      expect(computeBackoffDelay(3, baseMs, maxMs)).toBe(400);
      expect(computeBackoffDelay(4, baseMs, maxMs)).toBe(800);
      expect(computeBackoffDelay(5, baseMs, maxMs)).toBe(1600);
      expect(computeBackoffDelay(6, baseMs, maxMs)).toBe(3200);
      expect(computeBackoffDelay(7, baseMs, maxMs)).toBe(5000);
    });

    it("encodes and parses retry_after timestamp round-trip without data corruption", () => {
      const targetTs = 1795569999000;
      const rawError = "ETIMEDOUT: Connection refused by upstream GL sync";
      const encoded = encodeLastError(rawError, targetTs);

      expect(encoded).toContain("[RETRY_AFTER: 1795569999000]");
      expect(encoded).toContain(rawError);
      expect(parseRetryAfter(encoded)).toBe(targetTs);
      expect(parseRetryAfter("Standard unencoded error message")).toBeNull();
      expect(parseRetryAfter(null)).toBeNull();
      expect(parseRetryAfter(undefined)).toBeNull();
    });
  });

  describe("2. Domain Worker Resilience with Simulated Time", () => {
    let bus: TransactionalOutboxBus;

    beforeEach(() => {
      bus = new TransactionalOutboxBus({
        maxRetries: 3,
        baseBackoffMs: 200,
        maxBackoffMs: 10000,
      });
    });

    afterEach(async () => {
      bus.clearSubscribers();
      vi.useRealTimers();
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

    it("Accounting Worker: enforces backoff window before re-attempting failed GL journal sync", async () => {
      vi.useFakeTimers();
      const startTime = 1795500000000;
      vi.setSystemTime(startTime);

      const eventId = `evt-gl-${uuidv4()}`;
      createdEventIds.push(eventId);
      const eventType = `gl.sync.invoice.${uuidv4()}`;
      let attempts = 0;

      bus.subscribe(eventType, "gl-sync-worker", async () => {
        attempts++;
        if (attempts === 1) {
          throw new Error("SAP_S4_TIMEOUT: Temporary ERP downtime");
        }
      });

      await bus.publish({
        eventId,
        eventType,
        aggregateType: "Invoice",
        aggregateId: "INV-GL-1001",
        payload: { invoiceId: "INV-GL-1001", amountEur: 2500 },
      });

      // Attempt 1 fails -> PENDING with retryCount = 1 and retryAfter = startTime + 200ms
      await bus.relayPendingEvents();
      expect(attempts).toBe(1);

      const rowAfterFail = (
        await db
          .select()
          .from(scmOutboxMessages)
          .where(eq(scmOutboxMessages.eventId, eventId))
      )[0];
      expect(rowAfterFail.status).toBe("PENDING");
      expect(rowAfterFail.retryCount).toBe(1);
      expect(parseRetryAfter(rowAfterFail.lastError)).toBe(startTime + 200);

      // Before backoff expires (+100ms): relay skips row
      vi.setSystemTime(startTime + 100);
      await bus.relayPendingEvents();
      expect(attempts).toBe(1);

      // After backoff expires (+250ms): relay succeeds
      vi.setSystemTime(startTime + 250);
      await bus.relayPendingEvents();
      expect(attempts).toBe(2);

      const finalRow = (
        await db
          .select()
          .from(scmOutboxMessages)
          .where(eq(scmOutboxMessages.eventId, eventId))
      )[0];
      expect(finalRow.status).toBe("PROCESSED");
    });

    it("Customs Worker: escalates permanently failing event to FAILED (DLQ) after maxRetries", async () => {
      vi.useFakeTimers();
      const startTime = 1795500000000;
      vi.setSystemTime(startTime);

      const eventId = `evt-customs-${uuidv4()}`;
      createdEventIds.push(eventId);
      const eventType = `customs.aeat.submit.${uuidv4()}`;
      let attempts = 0;

      bus.subscribe(eventType, "aeat-gateway-worker", async () => {
        attempts++;
        throw new Error("AEAT_GATEWAY_TIMEOUT: Upstream 504");
      });

      await bus.publish({
        eventId,
        eventType,
        aggregateType: "CustomsClearance",
        aggregateId: "CLR-2026-001",
        payload: { mrn: "26ES0008010001" },
      });

      // Retry 1 (backoff 200ms)
      await bus.relayPendingEvents();
      expect(attempts).toBe(1);

      // Retry 2 (backoff 400ms)
      vi.setSystemTime(startTime + 250);
      await bus.relayPendingEvents();
      expect(attempts).toBe(2);

      // Retry 3 -> DLQ (FAILED)
      vi.setSystemTime(startTime + 700);
      const res3 = await bus.relayPendingEvents();
      expect(attempts).toBe(3);
      expect(res3.failedEventsCount).toBe(1);

      const row = (
        await db
          .select()
          .from(scmOutboxMessages)
          .where(eq(scmOutboxMessages.eventId, eventId))
      )[0];
      expect(row.status).toBe("FAILED");
      expect(row.retryCount).toBe(3);
      expect(row.lastError).toContain("AEAT_GATEWAY_TIMEOUT");
    });

    it("Carrier Telemetry Worker: allows operator replay of dead-lettered event with immediate reset", async () => {
      const eventId = `evt-carrier-${uuidv4()}`;
      createdEventIds.push(eventId);
      const eventType = `carrier.dcsa.track.${uuidv4()}`;
      let attempts = 0;

      bus.subscribe(eventType, "dcsa-track-normalizer", async () => {
        attempts++;
      });

      await db.insert(scmOutboxMessages).values({
        eventId,
        eventType,
        schemaVersion: 1,
        producerContext: "DCSAConnector",
        aggregateType: "ContainerTracking",
        aggregateId: "MSCU1234567",
        aggregateVersion: 1,
        correlationId: "c-1",
        causationId: "c-2",
        actorContextJson: "{}",
        payloadJson: JSON.stringify({ vessel: "MSC OSCAR", speedKnots: 18.2 }),
        status: "FAILED",
        retryCount: 3,
        occurredAt: new Date(),
        lastError: "[RETRY_AFTER: 9999999999999] Stale dead letter error",
      });

      const replayed = await bus.replayDeadLetterMessage(eventId);
      expect(replayed).toBe(true);
      expect(attempts).toBe(1);

      const finalRow = (
        await db
          .select()
          .from(scmOutboxMessages)
          .where(eq(scmOutboxMessages.eventId, eventId))
      )[0];
      expect(finalRow.status).toBe("PROCESSED");
    });

    it("Consumer Inbox Idempotency: prevents duplicate processing across redeliveries", async () => {
      const eventId = `evt-inbox-${uuidv4()}`;
      createdEventIds.push(eventId);
      const eventType = `customs.cbam.declaration.${uuidv4()}`;
      let processedTimes = 0;

      bus.subscribe(eventType, "cbam-audit-worker", async () => {
        processedTimes++;
      });

      await bus.publish({
        eventId,
        eventType,
        aggregateType: "CbamDeclaration",
        aggregateId: "CBAM-2026-Q4-01",
        payload: { directEmissionsTons: 450.2 },
      });

      await bus.relayPendingEvents();
      expect(processedTimes).toBe(1);

      const inboxRows = await db
        .select()
        .from(scmInboxProcessedMessages)
        .where(eq(scmInboxProcessedMessages.eventId, eventId));
      expect(inboxRows.length).toBe(1);
      expect(inboxRows[0].consumerName).toBe("cbam-audit-worker");

      // Simulate redundant redelivery
      await db
        .update(scmOutboxMessages)
        .set({ status: "PENDING", lastError: null })
        .where(eq(scmOutboxMessages.eventId, eventId));

      const res2 = await bus.relayPendingEvents();
      expect(res2.consumerDeliveriesCount).toBe(0);
      expect(processedTimes).toBe(1);
    });
  });
});
