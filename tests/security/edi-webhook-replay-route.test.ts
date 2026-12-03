/**
 * @file edi-webhook-replay-route.test.ts
 * @description Route-level checks that POST /api/edi/inbound rejects unsigned-timestamp,
 * stale and replayed signed webhooks (ADR 0073).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import app from "../../src/app.js";
import { computeEdiSignature } from "../../src/lib/edi-webhook-signature.js";

const SECRET = "edi-route-test-secret";
const RAW =
  "UNA:+.? 'UNB+UNOC:3+CARRIER+ATLAS+261201:0100+REPLAY1'UNH+1+IFTSTA:D:01B:UN'UNT+2+1'UNZ+1+REPLAY1'";

function signedHeaders(timestamp: string, payload = RAW) {
  return {
    "content-type": "application/json",
    "x-edi-timestamp": timestamp,
    "x-edi-signature": computeEdiSignature(SECRET, timestamp, payload),
  };
}

describe("POST /api/edi/inbound signed webhook replay protection", () => {
  const previous = process.env.EDI_WEBHOOK_SECRET;

  beforeAll(async () => {
    process.env.EDI_WEBHOOK_SECRET = SECRET;
    await app.ready();
  });

  afterAll(() => {
    if (previous === undefined) delete process.env.EDI_WEBHOOK_SECRET;
    else process.env.EDI_WEBHOOK_SECRET = previous;
  });

  it("rejects a signed request without x-edi-timestamp", async () => {
    const headers: Record<string, string> = signedHeaders("1");
    delete headers["x-edi-timestamp"];
    const res = await app.inject({
      method: "POST",
      url: "/api/edi/inbound",
      headers,
      payload: { rawPayload: RAW },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: "missing_timestamp" });
  });

  it("rejects a stale timestamp", async () => {
    const stale = String(Math.floor(Date.now() / 1000) - 3600);
    const res = await app.inject({
      method: "POST",
      url: "/api/edi/inbound",
      headers: signedHeaders(stale),
      payload: { rawPayload: RAW },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: "timestamp_out_of_window" });
  });

  it("lets a fresh signed request through once and answers 409 to its replay", async () => {
    const now = String(Math.floor(Date.now() / 1000));
    const first = await app.inject({
      method: "POST",
      url: "/api/edi/inbound",
      headers: signedHeaders(now),
      payload: { rawPayload: RAW },
    });
    expect([401, 409]).not.toContain(first.statusCode);

    const replay = await app.inject({
      method: "POST",
      url: "/api/edi/inbound",
      headers: signedHeaders(now),
      payload: { rawPayload: RAW },
    });
    expect(replay.statusCode).toBe(409);
    expect(replay.json()).toMatchObject({ code: "replayed" });
  });
});
