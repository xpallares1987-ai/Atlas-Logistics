/**
 * @file endpoint-hardening.test.ts
 * @description Unit tests for /metrics access, EDI webhook HMAC and 5xx sanitization.
 */

import { describe, it, expect } from "vitest";
import { isMetricsRequestAllowed } from "../../src/middleware/metrics-access.js";
import RedisMock from "ioredis-mock";
import {
  EDI_REPLAY_KEY_PREFIX,
  EDI_SIGNATURE_TOLERANCE_SECONDS,
  EdiReplayCache,
  RedisEdiReplayStore,
  computeEdiSignature,
  verifyEdiWebhook,
} from "../../src/lib/edi-webhook-signature.js";
import { sanitizeServerErrorPayload } from "../../src/middleware/error-sanitizer.js";

describe("/metrics access policy", () => {
  it("accepts only the configured bearer token", () => {
    expect(isMetricsRequestAllowed("Bearer s3cret", "s3cret")).toBe(true);
    expect(isMetricsRequestAllowed("Bearer nope", "s3cret")).toBe(false);
    expect(isMetricsRequestAllowed(undefined, "s3cret")).toBe(false);
  });

  it("is closed when METRICS_TOKEN is not configured", () => {
    expect(isMetricsRequestAllowed("Bearer anything", undefined)).toBe(false);
    expect(isMetricsRequestAllowed(undefined, undefined)).toBe(false);
  });
});

describe("EDI inbound HMAC with replay protection", () => {
  const secret = "edi-test-secret";
  const payload = "UNA:+.? 'UNB+UNOC:3+SENDER+RECEIVER'";
  const nowMs = 1_796_000_000_000;
  const ts = String(nowMs / 1000);
  const sig = computeEdiSignature(secret, ts, payload);

  function verify(
    overrides: Partial<Parameters<typeof verifyEdiWebhook>[0]> = {},
  ) {
    return verifyEdiWebhook({
      rawPayload: payload,
      signatureHeader: sig,
      timestampHeader: ts,
      secret,
      nowMs,
      replayCache: new EdiReplayCache(),
      ...overrides,
    });
  }

  it("signs the timestamp together with the payload", async () => {
    expect(sig).not.toBe(computeEdiSignature(secret, `${ts}1`, payload));
  });

  it("accepts a valid signature, with or without the sha256= prefix", async () => {
    expect(await verify()).toEqual({ ok: true });
    expect(await verify({ signatureHeader: `sha256=${sig}` })).toEqual({
      ok: true,
    });
  });

  it("rejects tampered payloads, bad signatures and a missing secret", async () => {
    expect(await verify({ rawPayload: `${payload}X` })).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
    expect(await verify({ signatureHeader: "deadbeef" })).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
    expect(await verify({ secret: "" })).toEqual({
      ok: false,
      reason: "missing_secret",
    });
  });

  it("requires a numeric timestamp inside the tolerance window", async () => {
    expect(await verify({ timestampHeader: undefined })).toEqual({
      ok: false,
      reason: "missing_timestamp",
    });
    expect(await verify({ timestampHeader: "2026-12-01T00:00:00Z" })).toEqual({
      ok: false,
      reason: "invalid_timestamp",
    });
    const window = EDI_SIGNATURE_TOLERANCE_SECONDS * 1000;
    expect(await verify({ nowMs: nowMs + window })).toEqual({ ok: true });
    expect(await verify({ nowMs: nowMs + window + 1 })).toEqual({
      ok: false,
      reason: "timestamp_out_of_window",
    });
    expect(await verify({ nowMs: nowMs - window - 1 })).toEqual({
      ok: false,
      reason: "timestamp_out_of_window",
    });
  });

  it("accepts each signed request only once", async () => {
    const replayCache = new EdiReplayCache();
    expect(await verify({ replayCache })).toEqual({ ok: true });
    expect(await verify({ replayCache, nowMs: nowMs + 1000 })).toEqual({
      ok: false,
      reason: "replayed",
    });
    const freshTs = String(nowMs / 1000 + 1);
    expect(
      await verify({
        replayCache,
        timestampHeader: freshTs,
        signatureHeader: computeEdiSignature(secret, freshTs, payload),
        nowMs: nowMs + 1000,
      }),
    ).toEqual({ ok: true });
  });

  it("does not record rejected requests and bounds its memory", async () => {
    const replayCache = new EdiReplayCache(2);
    await verify({ replayCache, signatureHeader: "deadbeef" });
    expect(replayCache.size).toBe(0);
    for (let i = 0; i < 5; i++) {
      replayCache.remember(`sig-${i}`, nowMs + 60_000, nowMs);
    }
    expect(replayCache.size).toBe(2);
  });
  it("shares replay state through Redis across replicas", async () => {
    const shared = new RedisMock();
    const podA = new RedisEdiReplayStore(shared);
    const podB = new RedisEdiReplayStore(shared);
    expect(await verify({ replayCache: podA })).toEqual({ ok: true });
    expect(await verify({ replayCache: podB })).toEqual({
      ok: false,
      reason: "replayed",
    });
    const ttl = await shared.pttl(`${EDI_REPLAY_KEY_PREFIX}${sig}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(EDI_SIGNATURE_TOLERANCE_SECONDS * 1000);
  });

  it("fails closed when Redis does not answer in time", async () => {
    const hanging = new RedisEdiReplayStore(
      { set: () => new Promise<string | null>(() => {}) },
      20,
    );
    expect(await verify({ replayCache: hanging })).toEqual({
      ok: false,
      reason: "replay_store_unavailable",
    });
  });

  it("fails closed when the replay store is unavailable", async () => {
    const broken = {
      remember: () => Promise.reject(new Error("redis down")),
    };
    expect(await verify({ replayCache: broken })).toEqual({
      ok: false,
      reason: "replay_store_unavailable",
    });
  });
});

describe("5xx sanitization", () => {
  it("replaces JSON 5xx bodies with a generic message", () => {
    const leaked = JSON.stringify({
      message: 'Failed query: insert into "users"',
    });
    const out = sanitizeServerErrorPayload(
      500,
      "application/json; charset=utf-8",
      leaked,
      "req-1",
    );
    expect(out).not.toContain("Failed query");
    expect(JSON.parse(out as string)).toMatchObject({
      statusCode: 500,
      requestId: "req-1",
    });
  });

  it("leaves 4xx bodies and non-JSON payloads untouched", () => {
    const body = JSON.stringify({ error: "Invalid payload" });
    expect(sanitizeServerErrorPayload(400, "application/json", body, "r")).toBe(
      body,
    );
    expect(sanitizeServerErrorPayload(500, "application/pdf", "raw", "r")).toBe(
      "raw",
    );
  });
});
