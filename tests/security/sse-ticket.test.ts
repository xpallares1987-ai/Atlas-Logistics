/**
 * @file sse-ticket.test.ts
 * @description The SSE stream (/api/events) is reachable by EventSource only with
 * a short-lived ticket or a session. Tickets and access tokens are not interchangeable.
 */

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-sse-ticket-test-jwt-secret-32chars-minimum";
}

import { describe, it, expect, beforeAll, vi } from "vitest";
import jwt from "jsonwebtoken";
import app from "../../src/app.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import { issueSseTicket, verifySseTicket } from "../../src/lib/sse-ticket.js";
import { withSseTicket } from "../../packages/shared/src/sse-ticket.js";

function accessToken(): string {
  return jwt.sign(
    { id: "usr_sse_test", role: "OPERATIONS", companyId: "c-sse" },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  );
}

describe("SSE ticket", () => {
  beforeAll(async () => {
    await app.ready();
  }, 120_000);

  it("round-trips the subject", () => {
    const ticket = issueSseTicket({
      id: "u-1",
      role: "ADMIN",
      companyId: "c-1",
    });
    expect(verifySseTicket(ticket)).toEqual({
      id: "u-1",
      role: "ADMIN",
      companyId: "c-1",
    });
  });

  it("rejects access tokens, garbage and expired tickets as tickets", () => {
    expect(verifySseTicket(accessToken())).toBeNull();
    expect(verifySseTicket("not-a-jwt")).toBeNull();
    expect(verifySseTicket(undefined)).toBeNull();
    vi.useFakeTimers();
    try {
      const ticket = issueSseTicket({ id: "u-1" });
      vi.setSystemTime(Date.now() + 61_000);
      expect(verifySseTicket(ticket)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not accept a ticket as an API bearer token", async () => {
    const ticket = issueSseTicket({ id: "u-1", role: "ADMIN" });
    const res = await app.inject({
      method: "POST",
      url: "/api/events/ticket",
      headers: { authorization: `Bearer ${ticket}` },
      payload: {},
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects anonymous ticket issuance and anonymous or forged stream access", async () => {
    const issue = await app.inject({
      method: "POST",
      url: "/api/events/ticket",
      payload: {},
    });
    expect(issue.statusCode).toBe(401);

    const anonymous = await app.inject({ method: "GET", url: "/api/events" });
    expect(anonymous.statusCode).toBe(401);

    const forged = await app.inject({
      method: "GET",
      url: `/api/events?ticket=${encodeURIComponent(accessToken())}`,
    });
    expect(forged.statusCode).toBe(401);
  });

  it("issues a valid ticket to an authenticated user", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/events/ticket",
      headers: { authorization: `Bearer ${accessToken()}` },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { ticket: string; expiresIn: number };
    expect(body.expiresIn).toBe(60);
    expect(verifySseTicket(body.ticket)?.id).toBe("usr_sse_test");
  });
});

describe("withSseTicket (client)", () => {
  it("appends the ticket to the stream URL", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ ticket: "a.b c" }), { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(
      withSseTicket("/api/events", "/api/events/ticket", fetchImpl),
    ).resolves.toBe("/api/events?ticket=a.b%20c");
  });

  it("falls back to the bare URL when no ticket is available", async () => {
    const denied = vi.fn(
      async () => new Response("{}", { status: 401 }),
    ) as unknown as typeof fetch;
    await expect(
      withSseTicket("/api/events", "/api/events/ticket", denied),
    ).resolves.toBe("/api/events");
  });
});
