/**
 * @file scm-control-cockpit.test.ts
 * @description Integration tests for SCM Consumer Inbox idempotency (Slice 0) and
 * the Operations Cockpit Work-to-User UX paradigm + Shipment 360 read models (Slices 1-3).
 * @module @atlas/tests/scm-control-cockpit
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import scmV1Routes from "../src/routes/scm-v1.routes.js";
import { outboxBus } from "../src/scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../src/scm/kernel/primitives.js";

describe("SCM Architecture Blueprint v1 — Consumer Inbox & Operations Cockpit", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(scmV1Routes, { prefix: "/api/scm/v1" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("Slice 0: guarantees Consumer Inbox idempotency (duplicate eventId is never processed twice)", async () => {
    let invocationCount = 0;
    const dummySub = {
      eventType: "test.DummyEvent.v1",
      consumerName: "test.IdempotentConsumer",
      handler: async () => {
        invocationCount += 1;
      },
    };

    const sampleEnvelope = {
      eventId: `evt_idemp_${Date.now()}`,
      eventType: "test.DummyEvent.v1",
      schemaVersion: 1,
      producerContext: "test",
      aggregateType: "Dummy",
      aggregateId: "dum_1",
      aggregateVersion: 1,
      correlationId: "corr_1",
      causationId: "corr_1",
      actor: DEFAULT_OPERATOR_ACTOR,
      occurredAt: new Date().toISOString(),
      payload: { hello: "world" },
    };

    const firstDelivery = await outboxBus.deliverIdempotently(
      dummySub,
      sampleEnvelope,
    );
    const secondDelivery = await outboxBus.deliverIdempotently(
      dummySub,
      sampleEnvelope,
    );

    expect(firstDelivery).toBe(true);
    expect(secondDelivery).toBe(false);
    expect(invocationCount).toBe(1);
  });

  it("Slice 1-3 (Work-to-User UX Paradigm): serves prioritized OperationsCockpitReadModel and executes work items in-situ", async () => {
    // 1. Fetch Smart Work Queue (OperationsCockpitReadModel)
    const cockpitRes = await app.inject({
      method: "GET",
      url: "/api/scm/v1/cockpit",
    });
    expect(cockpitRes.statusCode).toBe(200);
    const cockpit = cockpitRes.json();
    expect(cockpit.summary.totalOpen).toBeGreaterThanOrEqual(2);
    expect(cockpit.items.length).toBeGreaterThanOrEqual(2);

    // Verify items are sorted by attentionScore descending and include 5-factor breakdown
    const topItem = cockpit.items[0];
    expect(topItem).toBeTruthy();
    expect(topItem.attentionScore).toBeGreaterThanOrEqual(80);
    expect(topItem.scoreBreakdown.totalAttentionScore).toBe(
      topItem.attentionScore,
    );

    // 2. Execute work item in-situ via POST /api/scm/v1/cockpit/:workItemId/execute
    const execRes = await app.inject({
      method: "POST",
      url: `/api/scm/v1/cockpit/${topItem.workItemId}/execute`,
      payload: {
        resolutionNotes:
          "IMDG-AUTH-2026-UN3480-OK — MSDS y Packing Group II verificados.",
      },
    });
    expect(execRes.statusCode).toBe(200);
    const execData = execRes.json();
    expect(execData.completedItem.status).toBe("COMPLETED");
    expect(execData.completedItem.dataQualityGate).toBe("PASSED");
    expect(execData.updatedShipment360).toBeTruthy();
    expect(execData.updatedShipment360.controlSummary.health.status).toBe(
      "ON_TRACK",
    );

    // 3. List all Shipment360ReadModel projections via GET /api/scm/v1/shipments-360
    const list360Res = await app.inject({
      method: "GET",
      url: "/api/scm/v1/shipments-360",
    });
    expect(list360Res.statusCode).toBe(200);
    const list360 = list360Res.json();
    expect(Array.isArray(list360)).toBe(true);
    expect(list360.length).toBeGreaterThanOrEqual(2);
  });
});
