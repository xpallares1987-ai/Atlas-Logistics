/**
 * @file audit-phase2-hardening.test.ts
 * @description Regression tests for phase 2 of the 2026-12-08 audit: session-less JWTs refused
 * outside tests, prototype-poisoned JSON rejected, AI key input limited to one safe token,
 * runtime DDL closed in production, and a bounded pre-auth station header.
 * @module @atlas/tests/security/audit-phase2-hardening
 * @see {@link docs/adr/0018-cross-tenant-security-and-jwt-rbac-contracts.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import jwt from "jsonwebtoken";
import app from "../../src/app.js";
import { authMiddleware } from "../../src/middleware/auth.js";
import { stationContextHook } from "../../src/middleware/station-context.js";
import { configureKeySchema } from "../../src/routes/ai/schemas.js";
import adminDbRoutes from "../../src/routes/admin-db.routes.js";
import { getJWTConfig } from "../../src/config/jwt.js";

function withNodeEnv<T>(value: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = value;
  return fn().finally(() => {
    process.env.NODE_ENV = previous;
  });
}

function fakeReply() {
  const state: { code?: number; body?: unknown; sent: boolean } = {
    sent: false,
  };
  const reply = {
    code(c: number) {
      state.code = c;
      return reply;
    },
    send(b: unknown) {
      state.body = b;
      state.sent = true;
      return reply;
    },
    setCookie() {
      return reply;
    },
  };
  return { reply: reply as unknown as FastifyReply, state };
}

describe("session-less JWTs", () => {
  const token = () =>
    jwt.sign(
      { id: "test_forged_admin", role: "ADMIN", companyId: "c-1" },
      getJWTConfig().secret,
      { expiresIn: "5m" },
    );

  it("are refused outside the test environment", async () => {
    await withNodeEnv("development", async () => {
      const request = {
        headers: { authorization: `Bearer ${token()}` },
        cookies: {},
      } as unknown as FastifyRequest;
      const { reply, state } = fakeReply();
      await authMiddleware(request, reply);
      expect(state.code).toBe(401);
      expect(request.user).toBeUndefined();
    });
  });

  it("are refused in production", async () => {
    await withNodeEnv("production", async () => {
      const request = {
        headers: { authorization: `Bearer ${token()}` },
        cookies: {},
      } as unknown as FastifyRequest;
      const { reply, state } = fakeReply();
      await authMiddleware(request, reply);
      expect(state.code).toBe(401);
    });
  });
});

describe("JSON body parsing", () => {
  beforeAll(async () => {
    await app.ready();
  }, 30000);

  afterAll(async () => {
    await app.close();
  });

  it("rejects a __proto__ key with 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { "content-type": "application/json" },
      payload: '{"email":"a@b.c","password":"x","__proto__":{"role":"ADMIN"}}',
    });
    expect(res.statusCode).toBe(400);
  });

  it("still accepts an empty JSON body", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { "content-type": "application/json" },
      payload: "",
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toBe("Email and password are required");
  });
});

describe("AI key configuration input", () => {
  it.each([
    "AIzaSyValidKey\nJWT_SECRET=attacker",
    "AIzaSyValidKey JWT_SECRET=x",
    "AIzaSy=ValidKey123",
  ])("rejects %j", (apiKey) => {
    expect(configureKeySchema.safeParse({ apiKey }).success).toBe(false);
  });

  it("accepts a plain key", () => {
    expect(
      configureKeySchema.safeParse({ apiKey: "AIzaSy_valid-key.123" }).success,
    ).toBe(true);
  });
});

describe("runtime DDL", () => {
  const adminApp = Fastify();

  beforeAll(async () => {
    adminApp.addHook("onRequest", async (request) => {
      request.user = { id: "test_admin", role: "ADMIN" };
    });
    await adminApp.register(adminDbRoutes, { prefix: "/api/admin/db" });
    await adminApp.ready();
  });

  afterAll(async () => {
    await adminApp.close();
  });

  it("is refused in production", async () => {
    await withNodeEnv("production", async () => {
      const res = await adminApp.inject({
        method: "POST",
        url: "/api/admin/db/tables",
        payload: {
          tableName: "test_runtime_ddl",
          columns: [{ name: "id", type: "TEXT", pk: true }],
        },
      });
      expect(res.statusCode).toBe(403);
      expect(JSON.parse(res.body).code).toBe("RUNTIME_DDL_DISABLED");
    });
  });
});

describe("station context header", () => {
  it("does not resolve an oversized header", async () => {
    const request = {
      headers: { "x-station-context": "X".repeat(4096) },
    } as unknown as FastifyRequest;
    await stationContextHook(request);
    expect(request.stationContext).toBeNull();
    expect(request.stationResolutionFailed).toBe(true);
  });
});
