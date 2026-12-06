/**
 * @file settings-api-keys-sessions.test.ts
 * @description Integration tests for B2B API keys (`/api/settings/api-keys`) and
 * active device sessions (`/api/auth/sessions`), verifying one-time secret reveal,
 * SHA-256 storage, cross-user isolation, and `invalidateSession` revocation.
 * @module @atlas/tests/settings-api-keys-sessions
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import Fastify, { FastifyInstance } from "fastify";
import fastifyCookie from "@fastify/cookie";
import fastifyJwt from "@fastify/jwt";
import jwt from "jsonwebtoken";
import { eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { apiKeys } from "../src/db/schema/api_keys.js";
import { companies, sessions, users } from "../src/db/schema/core/entities.js";
import { getJWTConfig } from "../src/config/jwt.js";
import {
  SESSION_COOKIE_NAME,
  createSession,
  hashPassword,
  hashSessionToken,
  validateSession,
} from "../src/lib/auth.js";
import { authMiddleware } from "../src/middleware/auth.js";
import apiKeysRoutes, {
  hashApiKey,
} from "../src/routes/settings/api-keys.routes.js";
import authSessionsRoutes from "../src/routes/auth/sessions.routes.js";

describe("T-120: Account Settings API Keys & Active Device Sessions", () => {
  let app: FastifyInstance;
  const testCompanyId = `comp_t120_${Date.now()}`;
  const userAId = `usr_t120_a_${Date.now()}`;
  const userBId = `usr_t120_b_${Date.now()}`;
  const userAEmail = `t120-a-${Date.now()}@atlas-test.local`;
  const userBEmail = `t120-b-${Date.now()}@atlas-test.local`;
  const createdUserIds = [userAId, userBId];

  beforeAll(async () => {
    app = Fastify({ trustProxy: "loopback" });
    await app.register(fastifyCookie, { secret: getJWTConfig().secret });
    await app.register(fastifyJwt, { secret: getJWTConfig().secret });

    app.addHook("onRequest", async (request, reply) => {
      if (request.url.startsWith("/api/settings/")) {
        await authMiddleware(request, reply);
        if (reply.sent) return reply;
      }
    });

    await app.register(apiKeysRoutes, { prefix: "/api/settings/api-keys" });
    await app.register(authSessionsRoutes, { prefix: "/api/auth/sessions" });
    await app.ready();

    const hashedPassword = await hashPassword("StrongTestPass2026!");
    await db
      .insert(companies)
      .values({
        id: testCompanyId,
        name: "T120 Integration Test Freight Ltd.",
        taxId: "ES-T120-001",
      })
      .onConflictDoNothing();

    await db.insert(users).values([
      {
        id: userAId,
        companyId: testCompanyId,
        email: userAEmail,
        hashedPassword,
        role: "OPERATIONS",
      },
      {
        id: userBId,
        companyId: testCompanyId,
        email: userBEmail,
        hashedPassword,
        role: "OPERATIONS",
      },
    ]);
  });

  afterAll(async () => {
    await db.delete(apiKeys).where(inArray(apiKeys.userId, createdUserIds));
    await db.delete(sessions).where(inArray(sessions.userId, createdUserIds));
    await db.delete(users).where(inArray(users.id, createdUserIds));
    await db.delete(companies).where(eq(companies.id, testCompanyId));
    await app.close();
  });

  it("enforces authentication on both /api/settings/api-keys and /api/auth/sessions", async () => {
    const resKeys = await app.inject({
      method: "GET",
      url: "/api/settings/api-keys",
    });
    expect(resKeys.statusCode).toBe(401);

    const resSessions = await app.inject({
      method: "GET",
      url: "/api/auth/sessions",
    });
    expect(resSessions.statusCode).toBe(401);
  });

  it("creates, lists without plaintext/hash, isolates per user, and revokes B2B API keys", async () => {
    const sessionA = await createSession(userAId, {
      userAgent: "Vitest/1.0",
      ipAddress: "198.51.100.10",
    });
    const sessionB = await createSession(userBId, {
      userAgent: "Vitest/1.0",
      ipAddress: "198.51.100.11",
    });

    // 1. Create API key as User A
    const createRes = await app.inject({
      method: "POST",
      url: "/api/settings/api-keys",
      cookies: { [SESSION_COOKIE_NAME]: sessionA.id },
      payload: { name: "SAP S/4HANA Sync" },
    });
    expect(createRes.statusCode).toBe(201);
    const createdBody = createRes.json();
    expect(createdBody.success).toBe(true);
    expect(createdBody.plaintextKey).toMatch(/^atk_live_[0-9a-f]{48}$/);
    expect(createdBody.key.name).toBe("SAP S/4HANA Sync");
    expect(createdBody.key.prefix).toBe(createdBody.plaintextKey.slice(0, 17));
    expect(createdBody.key.revokedAt).toBeNull();

    // 2. Verify SHA-256 hash in SQLite (never plaintext)
    const [storedRow] = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.id, createdBody.key.id))
      .limit(1);
    expect(storedRow).toBeDefined();
    expect(storedRow.keyHash).toBe(hashApiKey(createdBody.plaintextKey));
    expect(storedRow.keyHash).not.toBe(createdBody.plaintextKey);

    // 3. List as User A excludes keyHash & plaintextKey
    const listARes = await app.inject({
      method: "GET",
      url: "/api/settings/api-keys",
      cookies: { [SESSION_COOKIE_NAME]: sessionA.id },
    });
    expect(listARes.statusCode).toBe(200);
    const listABody = listARes.json();
    expect(listABody.keys).toHaveLength(1);
    expect(listABody.keys[0].keyHash).toBeUndefined();
    expect(listABody.keys[0].plaintextKey).toBeUndefined();

    // 4. User B sees empty list and cannot revoke User A's key
    const listBRes = await app.inject({
      method: "GET",
      url: "/api/settings/api-keys",
      cookies: { [SESSION_COOKIE_NAME]: sessionB.id },
    });
    expect(listBRes.statusCode).toBe(200);
    expect(listBRes.json().keys).toHaveLength(0);

    const crossRevoke = await app.inject({
      method: "DELETE",
      url: `/api/settings/api-keys/${createdBody.key.id}`,
      cookies: { [SESSION_COOKIE_NAME]: sessionB.id },
    });
    expect(crossRevoke.statusCode).toBe(404);

    // 5. User A revokes their own key cleanly
    const revokeRes = await app.inject({
      method: "DELETE",
      url: `/api/settings/api-keys/${createdBody.key.id}`,
      cookies: { [SESSION_COOKIE_NAME]: sessionA.id },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json().success).toBe(true);

    const listAAfter = await app.inject({
      method: "GET",
      url: "/api/settings/api-keys",
      cookies: { [SESSION_COOKIE_NAME]: sessionA.id },
    });
    expect(listAAfter.json().keys[0].revokedAt).not.toBeNull();
  });

  it("lists own active sessions with isCurrent flag and revokes target session via invalidateSession", async () => {
    // Clean prior sessions for crisp isolation
    await db.delete(sessions).where(inArray(sessions.userId, createdUserIds));

    const desktopSession = await createSession(userAId, {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0",
      ipAddress: "203.0.113.20",
    });
    const mobileSession = await createSession(userAId, {
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605.1.15",
      ipAddress: "198.51.100.77",
    });
    const otherUserSession = await createSession(userBId, {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X) Firefox/132.0",
      ipAddress: "192.0.2.5",
    });

    // Also insert an expired session for User A to confirm it is filtered out
    const expiredId = hashSessionToken(randomBytes(16).toString("hex"));
    await db.insert(sessions).values({
      id: expiredId,
      userId: userAId,
      expiresAt: Math.floor(Date.now() / 1000) - 60,
      userAgent: "ExpiredAgent/1.0",
      ipAddress: "192.0.2.99",
      createdAt: new Date(Date.now() - 120_000),
      lastSeenAt: new Date(Date.now() - 120_000),
    });

    // 1. Authenticate via session cookie on desktopSession
    const listViaCookie = await app.inject({
      method: "GET",
      url: "/api/auth/sessions",
      cookies: { [SESSION_COOKIE_NAME]: desktopSession.id },
    });
    expect(listViaCookie.statusCode).toBe(200);
    const cookieSessions = listViaCookie.json().sessions as Array<{
      id: string;
      userAgent: string | null;
      ipAddress: string | null;
      isCurrent: boolean;
    }>;
    expect(cookieSessions).toHaveLength(2);

    const desktopHash = hashSessionToken(desktopSession.id);
    const mobileHash = hashSessionToken(mobileSession.id);
    const otherHash = hashSessionToken(otherUserSession.id);

    const desktopEntry = cookieSessions.find((s) => s.id === desktopHash);
    const mobileEntry = cookieSessions.find((s) => s.id === mobileHash);
    expect(desktopEntry?.isCurrent).toBe(true);
    expect(desktopEntry?.ipAddress).toBe("203.0.113.20");
    expect(mobileEntry?.isCurrent).toBe(false);
    expect(mobileEntry?.ipAddress).toBe("198.51.100.77");

    // 2. Authenticate via Bearer JWT bound to desktopSession sid
    const jwtToken = jwt.sign(
      {
        id: userAId,
        email: userAEmail,
        role: "OPERATIONS",
        sid: desktopHash,
      },
      getJWTConfig().secret,
      { expiresIn: "1h" },
    );
    const listViaJwt = await app.inject({
      method: "GET",
      url: "/api/auth/sessions",
      headers: { authorization: `Bearer ${jwtToken}` },
    });
    expect(listViaJwt.statusCode).toBe(200);
    expect(
      listViaJwt
        .json()
        .sessions.find((s: { id: string }) => s.id === desktopHash)?.isCurrent,
    ).toBe(true);

    // 3. Cannot revoke User B's session
    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/auth/sessions/${otherHash}`,
      cookies: { [SESSION_COOKIE_NAME]: desktopSession.id },
    });
    expect(crossDelete.statusCode).toBe(404);

    // 4. Revoke User A's mobile session via DELETE /api/auth/sessions/:id
    const revokeMobile = await app.inject({
      method: "DELETE",
      url: `/api/auth/sessions/${mobileHash}`,
      cookies: { [SESSION_COOKIE_NAME]: desktopSession.id },
    });
    expect(revokeMobile.statusCode).toBe(200);
    expect(revokeMobile.json().success).toBe(true);

    const mobileAfter = await validateSession(mobileSession.id);
    expect(mobileAfter.session).toBeNull();

    const listAfter = await app.inject({
      method: "GET",
      url: "/api/auth/sessions",
      cookies: { [SESSION_COOKIE_NAME]: desktopSession.id },
    });
    expect(listAfter.json().sessions).toHaveLength(1);
    expect(listAfter.json().sessions[0].id).toBe(desktopHash);
  });
});
