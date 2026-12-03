/**
 * @file auth-hardening.test.ts
 * @description Phase 4 audit fixes (2026-12-03): session-bound access tokens,
 * WebAuthn origin/RP binding, MFA attempt limits and code replay.
 */

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-auth-hardening-test-jwt-secret-32chars-min";
}

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHash } from "crypto";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import app from "../../src/app.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import { db } from "../../src/db/index.js";
import { users } from "../../src/db/schema/core.js";
import {
  createSession,
  hashSessionToken,
  invalidateSession,
} from "../../src/lib/auth.js";
import {
  assertOriginMatchesRpId,
  assertRpIdHash,
  resolveWebAuthnRpId,
} from "../../src/lib/webauthn.js";
import {
  claimTotpCode,
  isMfaTicketSpent,
  issueMfaTicket,
  MFA_MAX_ATTEMPTS,
  recordMfaFailure,
  spendMfaTicket,
} from "../../src/lib/mfa-ticket.js";

describe("session-bound access tokens", () => {
  const userId = "test_sid_user";

  beforeAll(async () => {
    await app.ready();
    await db
      .insert(users)
      .values({ id: userId, email: "test_sid@atlas.test", role: "SALES" })
      .onConflictDoNothing();
  }, 120_000);

  afterAll(async () => {
    await db.delete(users).where(eq(users.id, userId));
  });

  async function tokenFor(role: string) {
    const session = await createSession(userId);
    const sid = hashSessionToken(session.id);
    const token = jwt.sign(
      { id: userId, role, companyId: "c-stale", sid },
      getJWTConfig().secret,
      { expiresIn: "1h" },
    );
    return { token, sid };
  }

  async function passkeys(token: string) {
    return app.inject({
      method: "GET",
      url: "/api/auth/passkeys",
      headers: { authorization: `Bearer ${token}` },
    });
  }

  it("works while its session lives and dies with it", async () => {
    const { token, sid } = await tokenFor("SALES");
    expect((await passkeys(token)).statusCode).toBe(200);
    await invalidateSession(sid);
    expect((await passkeys(token)).statusCode).toBe(401);
  });

  it("is revoked by logout with the bearer token", async () => {
    const { token } = await tokenFor("SALES");
    const out = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(out.statusCode).toBe(200);
    expect((await passkeys(token)).statusCode).toBe(401);
  });

  it("takes the role from the user record, not the token", async () => {
    const { token } = await tokenFor("ADMIN");
    const res = await app.inject({
      method: "POST",
      url: "/api/ai/configure-key",
      headers: { authorization: `Bearer ${token}` },
      payload: { apiKey: "x" },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe("WebAuthn RP binding", () => {
  it("accepts the RP host and its subdomains over https", () => {
    expect(() =>
      assertOriginMatchesRpId("https://atlas.example", "atlas.example"),
    ).not.toThrow();
    expect(() =>
      assertOriginMatchesRpId("https://app.atlas.example", "atlas.example"),
    ).not.toThrow();
    expect(() =>
      assertOriginMatchesRpId("http://localhost:5173", "localhost"),
    ).not.toThrow();
  });

  it.each([
    "https://evil.example",
    "https://atlas.example.evil.example",
    "https://evilatlas.example",
    "http://atlas.example",
    "https://localhost.evil.example",
    "",
  ])("rejects origin %s for atlas.example", (origin) => {
    expect(() => assertOriginMatchesRpId(origin, "atlas.example")).toThrow();
  });

  it("checks the rpIdHash prefix of authenticatorData", () => {
    const good = Buffer.concat([
      createHash("sha256").update("atlas.example").digest(),
      Buffer.alloc(5),
    ]);
    const bad = Buffer.concat([
      createHash("sha256").update("evil.example").digest(),
      Buffer.alloc(5),
    ]);
    expect(() => assertRpIdHash(good, "atlas.example")).not.toThrow();
    expect(() => assertRpIdHash(bad, "atlas.example")).toThrow();
  });

  it("prefers WEBAUTHN_RP_ID over the Host header", () => {
    const prev = process.env.WEBAUTHN_RP_ID;
    process.env.WEBAUTHN_RP_ID = "atlas.example";
    try {
      expect(resolveWebAuthnRpId("evil.example")).toBe("atlas.example");
    } finally {
      if (prev === undefined) delete process.env.WEBAUTHN_RP_ID;
      else process.env.WEBAUTHN_RP_ID = prev;
    }
    expect(resolveWebAuthnRpId("127.0.0.1:3001")).toBe("localhost");
  });
});

describe("MFA attempt limits", () => {
  it("burns a ticket after too many wrong codes", () => {
    const ticket = issueMfaTicket("u-attempts");
    for (let i = 0; i < MFA_MAX_ATTEMPTS - 1; i++) recordMfaFailure(ticket);
    expect(isMfaTicketSpent(ticket)).toBe(false);
    expect(recordMfaFailure(ticket)).toBe(0);
    expect(isMfaTicketSpent(ticket)).toBe(true);
  });

  it("burns a ticket once it has been used", () => {
    const ticket = issueMfaTicket("u-spent");
    spendMfaTicket(ticket);
    expect(isMfaTicketSpent(ticket)).toBe(true);
  });

  it("refuses the same TOTP code twice for one user", () => {
    expect(claimTotpCode("u-replay", "123456")).toBe(true);
    expect(claimTotpCode("u-replay", "123456")).toBe(false);
    expect(claimTotpCode("u-other", "123456")).toBe(true);
  });
});
