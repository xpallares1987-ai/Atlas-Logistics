/**
 * @file endpoint-hardening.test.ts
 * @description Unit tests for /metrics access, EDI webhook HMAC and 5xx sanitization.
 */

import crypto from "crypto";
import { describe, it, expect } from "vitest";
import { isMetricsRequestAllowed } from "../../src/middleware/metrics-access.js";
import { isValidEdiSignature } from "../../src/routes/edi.routes.js";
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

describe("EDI inbound HMAC", () => {
  const secret = "edi-test-secret";
  const payload = "UNA:+.? 'UNB+UNOC:3+SENDER+RECEIVER'";
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("hex");

  it("accepts a valid signature, with or without the sha256= prefix", () => {
    expect(isValidEdiSignature(payload, sig, secret)).toBe(true);
    expect(isValidEdiSignature(payload, `sha256=${sig}`, secret)).toBe(true);
  });

  it("rejects tampered payloads, bad signatures and a missing secret", () => {
    expect(isValidEdiSignature(`${payload}X`, sig, secret)).toBe(false);
    expect(isValidEdiSignature(payload, "deadbeef", secret)).toBe(false);
    expect(isValidEdiSignature(payload, sig, undefined)).toBe(false);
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
