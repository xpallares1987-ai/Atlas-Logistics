/**
 * @file auth-me-sid-parity.test.ts
 * @description Verifies GET /api/auth/me enforces the same session (`sid`) binding,
 * user-id matching, and live-DB user-claim sourcing as src/middleware/auth.ts.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies, users, sessions } from "../src/db/schema/core.js";
import {
  createSession,
  hashPassword,
  hashSessionToken,
} from "../src/lib/auth.js";
import { getJWTConfig } from "../src/config/jwt.js";

describe("GET /api/auth/me session (sid) parity", () => {
  const testCompanyId = "test_auth_me_co";
  const testUserId = "test_auth_me_user";
  const otherUserId = "test_auth_me_other";
  const testEmail = "test_auth_me_user@example.invalid";
  const otherEmail = "test_auth_me_other@example.invalid";
  const originalNodeEnv = process.env.NODE_ENV;
  let validSessionHash = "";

  beforeAll(async () => {
    await app.ready();

    await db
      .insert(companies)
      .values({
        id: testCompanyId,
        name: "Test Auth Me Company",
        taxId: "ESTEST0001",
      })
      .onConflictDoNothing();

    const pwHash = await hashPassword("TestPassword!123");
    await db
      .insert(users)
      .values([
        {
          id: testUserId,
          email: testEmail,
          hashedPassword: pwHash,
          role: "VIEWER",
          companyId: testCompanyId,
        },
        {
          id: otherUserId,
          email: otherEmail,
          hashedPassword: pwHash,
          role: "OPERATIONS",
          companyId: testCompanyId,
        },
      ])
      .onConflictDoNothing();

    const created = await createSession(testUserId, {
      userAgent: "vitest",
      ipAddress: "127.0.0.1",
    });
    validSessionHash = hashSessionToken(created.id);
  });

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  afterAll(async () => {
    await db.delete(sessions).where(eq(sessions.userId, testUserId));
    await db.delete(sessions).where(eq(sessions.userId, otherUserId));
    await db.delete(users).where(eq(users.id, testUserId));
    await db.delete(users).where(eq(users.id, otherUserId));
    await db.delete(companies).where(eq(companies.id, testCompanyId));
  });

  it("rejects Bearer tokens without sid outside NODE_ENV=test", async () => {
    const token = jwt.sign(
      {
        id: testUserId,
        email: testEmail,
        role: "VIEWER",
        companyId: testCompanyId,
      },
      getJWTConfig().secret,
      { algorithm: "HS256", expiresIn: "1h" },
    );

    process.env.NODE_ENV = "development";
    const res = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(401);
  });

  it("rejects Bearer tokens whose sid belongs to a different user", async () => {
    const token = jwt.sign(
      {
        id: otherUserId,
        email: otherEmail,
        role: "OPERATIONS",
        companyId: testCompanyId,
        sid: validSessionHash,
      },
      getJWTConfig().secret,
      { algorithm: "HS256", expiresIn: "1h" },
    );

    const res = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(401);
  });

  it("rejects Bearer tokens with an unknown or revoked sid", async () => {
    const token = jwt.sign(
      {
        id: testUserId,
        email: testEmail,
        role: "VIEWER",
        companyId: testCompanyId,
        sid: "0".repeat(64),
      },
      getJWTConfig().secret,
      { algorithm: "HS256", expiresIn: "1h" },
    );

    const res = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(401);
  });

  it("returns live DB user claims instead of stale/forged JWT claims and omits sid", async () => {
    const token = jwt.sign(
      {
        id: testUserId,
        email: "forged@example.invalid",
        role: "SUPER_ADMIN",
        companyId: "c-forged",
        sid: validSessionHash,
      },
      getJWTConfig().secret,
      { algorithm: "HS256", expiresIn: "1h" },
    );

    const res = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      success: boolean;
      authenticated: boolean;
      user: Record<string, unknown>;
    };
    expect(body.success).toBe(true);
    expect(body.authenticated).toBe(true);
    expect(body.user.id).toBe(testUserId);
    expect(body.user.email).toBe(testEmail);
    expect(body.user.role).toBe("VIEWER");
    expect(body.user.companyId).toBe(testCompanyId);
    expect("sid" in body.user).toBe(false);
    expect("iat" in body.user).toBe(false);
    expect("exp" in body.user).toBe(false);
  });
});
