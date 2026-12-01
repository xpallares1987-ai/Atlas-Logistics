/**
 * @file endpoint-hardening.test.ts
 * @description Unit tests for /metrics access, EDI webhook HMAC and 5xx sanitization.
 */

import { describe, it, expect } from "vitest";
import { isMetricsRequestAllowed } from "../../src/middleware/metrics-access.js";
import {
  EDI_SIGNATURE_TOLERANCE_SECONDS,
  EdiReplayCache,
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

  it("signs the timestamp together with the payload", () => {
    expect(sig).not.toBe(computeEdiSignature(secret, `${ts}1`, payload));
  });

  it("accepts a valid signature, with or without the sha256= prefix", () => {
    expect(verify()).toEqual({ ok: true });
    expect(verify({ signatureHeader: `sha256=${sig}` })).toEqual({ ok: true });
  });

  it("rejects tampered payloads, bad signatures and a missing secret", () => {
    expect(verify({ rawPayload: `${payload}X` })).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
    expect(verify({ signatureHeader: "deadbeef" })).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
    expect(verify({ secret: "" })).toEqual({
      ok: false,
      reason: "missing_secret",
    });
  });

  it("requires a numeric timestamp inside the tolerance window", () => {
    expect(verify({ timestampHeader: undefined })).toEqual({
      ok: false,
      reason: "missing_timestamp",
    });
    expect(verify({ timestampHeader: "2026-12-01T00:00:00Z" })).toEqual({
      ok: false,
      reason: "invalid_timestamp",
    });
    const window = EDI_SIGNATURE_TOLERANCE_SECONDS * 1000;
    expect(verify({ nowMs: nowMs + window })).toEqual({ ok: true });
    expect(verify({ nowMs: nowMs + window + 1 })).toEqual({
      ok: false,
      reason: "timestamp_out_of_window",
    });
    expect(verify({ nowMs: nowMs - window - 1 })).toEqual({
      ok: false,
      reason: "timestamp_out_of_window",
    });
  });

  it("accepts each signed request only once", () => {
    const replayCache = new EdiReplayCache();
    expect(verify({ replayCache })).toEqual({ ok: true });
    expect(verify({ replayCache, nowMs: nowMs + 1000 })).toEqual({
      ok: false,
      reason: "replayed",
    });
    const freshTs = String(nowMs / 1000 + 1);
    expect(
      verify({
        replayCache,
        timestampHeader: freshTs,
        signatureHeader: computeEdiSignature(secret, freshTs, payload),
        nowMs: nowMs + 1000,
      }),
    ).toEqual({ ok: true });
  });

  it("does not record rejected requests and bounds its memory", () => {
    const replayCache = new EdiReplayCache(2);
    verify({ replayCache, signatureHeader: "deadbeef" });
    expect(replayCache.size).toBe(0);
    for (let i = 0; i < 5; i++) {
      replayCache.remember(`sig-${i}`, nowMs + 60_000, nowMs);
    }
    expect(replayCache.size).toBe(2);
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
