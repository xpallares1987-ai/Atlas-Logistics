/**
 * @file dcsa-webhook-auth.test.ts
 * @description Regression tests for the public DCSA carrier webhook (ADR 0079): fail-closed HMAC
 * over the raw body, active-subscription requirement, idempotent replays, exact shipment linking,
 * and a CORS allowlist that holds only the configured origins.
 * @module @atlas/tests/security/dcsa-webhook-auth
 * @see {@link docs/adr/0079-dcsa-carrier-webhook-authentication.md}
 */

import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, inArray, like } from "drizzle-orm";

const hoistedEnv = vi.hoisted(() => {
  const originalCors = process.env.CORS_ORIGIN;
  process.env.CORS_ORIGIN = "https://app.atlas.example.test";
  return { originalCors };
});

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import {
  dcsaEventSubscriptions,
  dcsaEventsLog,
} from "../../src/db/schema/index.js";
import { DcsaHubService } from "../../src/services/dcsa/dcsa-hub.service.js";
import { createOperationalShipment } from "../../src/scm/contexts/operational-core/operational-core.context.js";
import { listOperationalExceptionsForShipment } from "../../src/scm/contexts/operational-intelligence/operational-exceptions.context.js";

const RUN = crypto.randomBytes(4).toString("hex");
const CARRIER = `T${RUN.toUpperCase()}`;
const SECRET = `test-dcsa-secret-${RUN}`;
const EVENT_PREFIX = `test_dcsa_${RUN}`;

function baseEvent(overrides: Record<string, unknown> = {}) {
  return {
    eventId: `${EVENT_PREFIX}_${crypto.randomUUID()}`,
    eventType: "EQUIPMENT",
    eventClassifierCode: "ACT",
    eventDateTime: new Date().toISOString(),
    eventTypeCode: "LOAD",
    location: { unLocationCode: "ESVLC" },
    ...overrides,
  };
}

function sign(raw: string, secret = SECRET): string {
  return `sha256=${crypto.createHmac("sha256", secret).update(raw, "utf8").digest("hex")}`;
}

async function post(raw: string, headers: Record<string, string>) {
  return app.inject({
    method: "POST",
    url: "/api/dcsa/v3/events",
    headers: { "content-type": "application/json", ...headers },
    payload: raw,
  });
}

describe("DCSA carrier webhook authentication (ADR 0079)", () => {
  let subscriptionId: string;

  beforeAll(async () => {
    await app.ready();
    const sub = await DcsaHubService.createSubscription({
      carrierCode: CARRIER,
      callbackUrl: "https://carrier.example.test/dcsa",
      secretToken: SECRET,
    });
    subscriptionId = sub.subscriptionId;
  }, 30000);

  afterAll(async () => {
    await db
      .delete(dcsaEventsLog)
      .where(like(dcsaEventsLog.eventId, `${EVENT_PREFIX}%`));
    await db
      .delete(dcsaEventSubscriptions)
      .where(eq(dcsaEventSubscriptions.carrierCode, CARRIER));
    if (hoistedEnv.originalCors === undefined) {
      delete process.env.CORS_ORIGIN;
    } else {
      process.env.CORS_ORIGIN = hoistedEnv.originalCors;
    }
  });

  it("rejects a forged signature when no carrier code is sent", async () => {
    const raw = JSON.stringify(baseEvent({ eventTypeCode: "HOLD" }));
    const res = await post(raw, { "x-dcsa-signature": "forged" });
    expect(res.statusCode).toBe(401);
  });

  it("rejects a signature for a carrier with no subscription", async () => {
    const raw = JSON.stringify(baseEvent());
    const res = await post(raw, {
      "x-dcsa-signature": sign(raw),
      "x-carrier-code": `NOPE${RUN}`,
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects a wrong signature for a subscribed carrier", async () => {
    const raw = JSON.stringify(baseEvent());
    const res = await post(raw, {
      "x-dcsa-signature": sign(raw, "not-the-secret"),
      "x-carrier-code": CARRIER,
    });
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body).error).toContain(
      "Cryptographic signature check failed",
    );
  });

  it("verifies the raw body bytes, not a re-serialization", async () => {
    const event = baseEvent();
    // Extra whitespace: a signature over JSON.stringify(body) would not match.
    const raw = JSON.stringify(event, null, 2);
    const res = await post(raw, {
      "notification-signature": sign(raw),
      "x-carrier-code": CARRIER,
    });
    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body).data.eventId).toBe(event.eventId);
  });

  it("ignores a replayed event without raising a second exception", async () => {
    const reference = `test_dcsa_roll_${RUN}`;
    const shipment = await createOperationalShipment({
      shipmentReference: reference,
      serviceType: "OCEAN_FCL",
      customerPartyId: "pty_mediterranean_shipper",
    });
    const raw = JSON.stringify(
      baseEvent({ eventTypeCode: "ROLL", carrierBookingReference: reference }),
    );
    const headers = {
      "x-dcsa-signature": sign(raw),
      "x-carrier-code": CARRIER,
    };

    const first = await post(raw, headers);
    expect(first.statusCode).toBe(201);
    expect(JSON.parse(first.body).data.exceptionRaised).toBe(true);
    const countAfterFirst = (
      await listOperationalExceptionsForShipment(shipment.shipmentId)
    ).filter((e) => e.category === "CARRIER_ROLL").length;

    const replay = await post(raw, headers);
    expect(replay.statusCode).toBe(201);
    expect(JSON.parse(replay.body).data.duplicate).toBe(true);
    const countAfterReplay = (
      await listOperationalExceptionsForShipment(shipment.shipmentId)
    ).filter((e) => e.category === "CARRIER_ROLL").length;
    expect(countAfterReplay).toBe(countAfterFirst);
  });

  it("does not link an event whose reference only partly matches a shipment", async () => {
    const raw = JSON.stringify(
      baseEvent({ carrierBookingReference: "BK-2026" }),
    );
    const res = await post(raw, {
      "x-dcsa-signature": sign(raw),
      "x-carrier-code": CARRIER,
    });
    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body).data.shipmentLinked).toBeUndefined();
  });

  it("rejects events for a paused subscription", async () => {
    await db
      .update(dcsaEventSubscriptions)
      .set({ status: "PAUSED" })
      .where(inArray(dcsaEventSubscriptions.subscriptionId, [subscriptionId]));
    try {
      const raw = JSON.stringify(baseEvent());
      const res = await post(raw, {
        "x-dcsa-signature": sign(raw),
        "x-carrier-code": CARRIER,
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await db
        .update(dcsaEventSubscriptions)
        .set({ status: "ACTIVE" })
        .where(eq(dcsaEventSubscriptions.subscriptionId, subscriptionId));
    }
  });
});

describe("CORS allowlist", () => {
  it("allows the configured origin with credentials", async () => {
    const res = await app.inject({
      method: "OPTIONS",
      url: "/api/health",
      headers: {
        origin: "https://app.atlas.example.test",
        "access-control-request-method": "GET",
      },
    });
    expect(res.headers["access-control-allow-origin"]).toBe(
      "https://app.atlas.example.test",
    );
  });

  it.each([
    "https://atlas-logistics.web.app",
    "https://atlas-logistics.firebaseapp.com",
  ])("does not add %s when CORS_ORIGIN is set", async (origin) => {
    const res = await app.inject({
      method: "OPTIONS",
      url: "/api/health",
      headers: { origin, "access-control-request-method": "GET" },
    });
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

afterAll(async () => {
  await app.close();
});
