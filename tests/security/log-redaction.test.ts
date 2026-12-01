/**
 * @file log-redaction.test.ts
 * @description Credentials in query strings and 5xx bodies never reach the logs.
 */
import { describe, expect, it } from "vitest";
import { redactUrlSecrets } from "../../src/lib/redact-url.js";
import { summarizeErrorPayload } from "../../src/middleware/error-sanitizer.js";
import { logger } from "../../src/config/logger.js";

describe("redactUrlSecrets", () => {
  it("redacts the SSE ticket and other token parameters", () => {
    expect(redactUrlSecrets("/api/events?ticket=eyJabc.def")).toBe(
      "/api/events?ticket=[REDACTED]",
    );
    expect(
      redactUrlSecrets("/api/events?foo=1&ticket=eyJ&token=x&access_token=y#h"),
    ).toBe(
      "/api/events?foo=1&ticket=[REDACTED]&token=[REDACTED]&access_token=[REDACTED]#h",
    );
  });

  it("redacts percent-encoded parameter names", () => {
    expect(redactUrlSecrets("/api/events?%74icket=abc&x=1")).toBe(
      "/api/events?%74icket=[REDACTED]&x=1",
    );
    expect(redactUrlSecrets("/api/events?TICKET=abc")).toBe(
      "/api/events?TICKET=[REDACTED]",
    );
    expect(redactUrlSecrets("/api/events?%E0%A4%A=abc")).toBe(
      "/api/events?%E0%A4%A=[REDACTED]",
    );
  });

  it("leaves URLs without sensitive parameters untouched", () => {
    expect(redactUrlSecrets("/api/shipments?page=2")).toBe(
      "/api/shipments?page=2",
    );
    expect(redactUrlSecrets("/api/events")).toBe("/api/events");
    expect(redactUrlSecrets(undefined)).toBeUndefined();
  });

  it("is applied by the logger's request serializer", () => {
    const serializers = (
      logger as unknown as {
        [k: symbol]: Record<string, (v: unknown) => { url?: string }>;
      }
    )[Symbol.for("pino.serializers")];
    const out = serializers.req({
      method: "GET",
      url: "/api/events?ticket=secret",
      headers: {},
    });
    expect(out.url).toBe("/api/events?ticket=[REDACTED]");
  });
});

describe("summarizeErrorPayload", () => {
  it("keeps only error, message and code, truncated", () => {
    const summary = summarizeErrorPayload(
      JSON.stringify({
        error: "SQLITE_CONSTRAINT",
        message: "x".repeat(900),
        code: 19,
        data: { email: "someone@example.com" },
        password: "hunter2",
      }),
    );
    expect(summary).toEqual({
      error: "SQLITE_CONSTRAINT",
      message: "x".repeat(500),
      code: "19",
    });
  });

  it("returns null for non-JSON payloads", () => {
    expect(summarizeErrorPayload("<html>boom</html>")).toBeNull();
  });
});
