/**
 * @file mfa-and-portal-auth.test.ts
 * @description Regression tests for the critical audit findings of 2026-12-03:
 * an MFA ticket is not an access token, removing a second factor needs the
 * password, and a bare company id is not a vendor portal credential.
 */

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-mfa-portal-test-jwt-secret-32chars-minimum";
}

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import app from "../../src/app.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import { issueMfaTicket, verifyMfaTicket } from "../../src/lib/mfa-ticket.js";
import { resolveVendorAuth } from "../../src/services/portal-vendor.service.js";

describe("MFA ticket", () => {
  beforeAll(async () => {
    await app.ready();
  }, 120_000);

  it("round-trips the user id", () => {
    expect(verifyMfaTicket(issueMfaTicket("u-mfa"))).toEqual({ id: "u-mfa" });
  });

  it("does not accept an access token as an MFA ticket", () => {
    const access = jwt.sign({ id: "u-mfa" }, getJWTConfig().secret, {
      expiresIn: "1h",
    });
    expect(verifyMfaTicket(access)).toBeNull();
  });

  it("does not accept an MFA ticket as a bearer token", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: "/api/auth/totp",
      headers: { authorization: `Bearer ${issueMfaTicket("u-mfa")}` },
      payload: {},
    });
    expect(res.statusCode).toBe(401);
  });

  it("refuses a legacy mfa_pending token signed with the access key", async () => {
    const legacy = jwt.sign(
      { id: "u-mfa", step: "mfa_pending" },
      getJWTConfig().secret,
      { expiresIn: "5m" },
    );
    const res = await app.inject({
      method: "GET",
      url: "/api/auth/passkeys",
      headers: { authorization: `Bearer ${legacy}` },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("Vendor portal credentials", () => {
  it.each(["c-1", "company_acme", "anything"])(
    "rejects bare value %s as a vendor identity",
    async (value) => {
      expect(await resolveVendorAuth(`Bearer ${value}`)).toBeNull();
    },
  );

  it("rejects GET /api/portal/vendor/pos with a bare company id", async () => {
    await app.ready();
    const res = await app.inject({
      method: "GET",
      url: "/api/portal/vendor/pos",
      headers: { authorization: "Bearer c-1" },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("Second-factor removal step-up", () => {
  const userId = "test_stepup_user";

  beforeAll(async () => {
    await app.ready();
    const { db } = await import("../../src/db/index.js");
    const { users } = await import("../../src/db/schema/core.js");
    const { hashPassword } = await import("../../src/lib/auth.js");
    await db
      .insert(users)
      .values({
        id: userId,
        email: "test_stepup@atlas.test",
        role: "OPERATIONS",
        hashedPassword: await hashPassword("Correct-Horse-9"),
      })
      .onConflictDoNothing();
  }, 120_000);

  afterAll(async () => {
    const { db } = await import("../../src/db/index.js");
    const { users } = await import("../../src/db/schema/core.js");
    const { eq } = await import("drizzle-orm");
    await db.delete(users).where(eq(users.id, userId));
  });

  function bearer(): string {
    return `Bearer ${jwt.sign({ id: userId, role: "OPERATIONS" }, getJWTConfig().secret, { expiresIn: "1h" })}`;
  }

  it.each(["/api/auth/totp", "/api/auth/passkeys/pk_missing"])(
    "DELETE %s without a password is refused",
    async (url) => {
      const res = await app.inject({
        method: "DELETE",
        url,
        headers: { authorization: bearer() },
        payload: {},
      });
      expect(res.statusCode).toBe(400);
    },
  );

  it("DELETE /api/auth/totp with a wrong password is refused", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: "/api/auth/totp",
      headers: { authorization: bearer() },
      payload: { password: "wrong-password" },
    });
    expect(res.statusCode).toBe(401);
  });
});
