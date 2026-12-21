/**
 * @file origin-secret-guard.test.ts
 * @description TDD tests for mandatory constant-time Worker-to-origin authentication (`X-Atlas-Origin-Secret`) across `/api/*`, health/readiness probes, and `/ws/*` WebSocket upgrades.
 * @module @atlas/tests/origin-secret-guard
 * @see {@link docs/runbooks/public-backend-tailscale-funnel.md}
 */

import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify from "fastify";
import fastifyRateLimit from "@fastify/rate-limit";
import fastifyWebsocket from "@fastify/websocket";
import {
  ORIGIN_SECRET_HEADER_LOWER,
  createOriginSecretGuard,
  verifyOriginSecretConstantTime,
} from "../src/middleware/origin-secret.js";

const VALID_SECRET = "atlas-origin-shared-secret-minimum-32-characters-2026";

describe("origin-secret constant-time verifier and Fastify guard", () => {
  it("verifies secrets in constant time across length mismatches, duplicates, and empty inputs", () => {
    expect(verifyOriginSecretConstantTime(VALID_SECRET, VALID_SECRET)).toBe(
      true,
    );
    // Different length must reject without throwing
    expect(verifyOriginSecretConstantTime("short", VALID_SECRET)).toBe(false);
    expect(
      verifyOriginSecretConstantTime(`${VALID_SECRET}-extra`, VALID_SECRET),
    ).toBe(false);
    // Same length, 1-bit difference
    expect(
      verifyOriginSecretConstantTime(
        `${VALID_SECRET.slice(0, -1)}7`,
        VALID_SECRET,
      ),
    ).toBe(false);
    // Duplicate headers (string[]), undefined, or empty values always reject
    expect(
      verifyOriginSecretConstantTime(
        [VALID_SECRET, VALID_SECRET],
        VALID_SECRET,
      ),
    ).toBe(false);
    expect(verifyOriginSecretConstantTime(undefined, VALID_SECRET)).toBe(false);
    expect(verifyOriginSecretConstantTime("", VALID_SECRET)).toBe(false);
    expect(verifyOriginSecretConstantTime(VALID_SECRET, "")).toBe(false);
  });

  describe("Fastify onRequest enforcement across API, probes, and WebSocket upgrades", () => {
    let envState: Record<string, string | undefined> = {};
    const server = Fastify();
    let baseHttpUrl = "";

    beforeAll(async () => {
      await server.register(fastifyRateLimit, {
        max: 1000,
        timeWindow: "1 minute",
      });
      await server.register(fastifyWebsocket);
      server.addHook(
        "onRequest",
        createOriginSecretGuard(() => envState),
      );
      server.get("/api/health", async () => ({ status: "healthy" }));
      server.get("/health", async () => ({ status: "healthy" }));
      server.get("/readyz", async () => ({ ready: true }));
      server.get("/api/shipments", async () => ({ items: [] }));
      server.get(
        "/ws/notifications",
        { websocket: true },
        (socket, _request) => {
          socket.send(JSON.stringify({ type: "CONNECTED" }));
        },
      );

      baseHttpUrl = await server.listen({ port: 0, host: "127.0.0.1" });
    });

    afterAll(async () => {
      await server.close();
    });

    it("fails closed (503 ORIGIN_AUTH_UNCONFIGURED) in production when ATLAS_ORIGIN_SECRET is unset, with zero exemption for /api/health or /health", async () => {
      envState = { NODE_ENV: "production", ATLAS_ORIGIN_SECRET: undefined };

      for (const path of [
        "/api/health",
        "/health",
        "/readyz",
        "/api/shipments",
      ]) {
        const res = await server.inject({ method: "GET", url: path });
        expect(res.statusCode).toBe(503);
        expect(res.json()).toEqual({
          statusCode: 503,
          error: "Service Unavailable",
          code: "ORIGIN_AUTH_UNCONFIGURED",
          message:
            "Origin authentication secret (ATLAS_ORIGIN_SECRET) is required in production.",
        });
      }
    });

    it("rejects direct requests without or with wrong X-Atlas-Origin-Secret (403 ORIGIN_AUTH_REQUIRED), including /api/health and /health", async () => {
      envState = {
        NODE_ENV: "production",
        ATLAS_ORIGIN_SECRET: VALID_SECRET,
      };

      for (const path of [
        "/api/health",
        "/health",
        "/readyz",
        "/api/shipments",
      ]) {
        const missing = await server.inject({ method: "GET", url: path });
        expect(missing.statusCode).toBe(403);
        expect(missing.json()).toMatchObject({
          statusCode: 403,
          code: "ORIGIN_AUTH_REQUIRED",
        });

        const wrong = await server.inject({
          method: "GET",
          url: path,
          headers: { [ORIGIN_SECRET_HEADER_LOWER]: "wrong-secret" },
        });
        expect(wrong.statusCode).toBe(403);

        const valid = await server.inject({
          method: "GET",
          url: path,
          headers: { [ORIGIN_SECRET_HEADER_LOWER]: VALID_SECRET },
        });
        expect(valid.statusCode).toBe(200);
      }
    });

    it("rejects WebSocket /ws/notifications upgrade without X-Atlas-Origin-Secret and upgrades cleanly when valid", async () => {
      envState = {
        NODE_ENV: "production",
        ATLAS_ORIGIN_SECRET: VALID_SECRET,
      };

      const sendWsUpgrade = (
        extraHeaders: Record<string, string>,
      ): Promise<{ upgraded: boolean; statusCode: number; payload: string }> =>
        new Promise((resolve, reject) => {
          const req = http.request(`${baseHttpUrl}/ws/notifications`, {
            method: "GET",
            headers: {
              Connection: "Upgrade",
              Upgrade: "websocket",
              "Sec-WebSocket-Version": "13",
              "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
              ...extraHeaders,
            },
          });
          req.on("response", (res) => {
            let body = "";
            res.on("data", (chunk: Buffer) => {
              body += chunk.toString("utf8");
            });
            res.on("end", () => {
              resolve({
                upgraded: false,
                statusCode: res.statusCode ?? 0,
                payload: body,
              });
            });
          });
          req.on("upgrade", (res, socket, head: Buffer) => {
            if (head && head.length > 0) {
              socket.destroy();
              resolve({
                upgraded: true,
                statusCode: res.statusCode ?? 101,
                payload: head.toString("utf8"),
              });
              return;
            }
            socket.once("data", (frame: Buffer) => {
              socket.destroy();
              resolve({
                upgraded: true,
                statusCode: res.statusCode ?? 101,
                payload: frame.toString("utf8"),
              });
            });
          });
          req.on("error", reject);
          req.end();
        });

      // 1. Direct WS connection without origin secret -> rejected with HTTP 403 before upgrade
      const denied = await sendWsUpgrade({});
      expect(denied.upgraded).toBe(false);
      expect(denied.statusCode).toBe(403);
      expect(denied.payload).toContain("ORIGIN_AUTH_REQUIRED");

      // 2. Worker-authenticated WS connection with valid X-Atlas-Origin-Secret -> 101 Switching Protocols & CONNECTED frame
      const accepted = await sendWsUpgrade({
        "X-Atlas-Origin-Secret": VALID_SECRET,
      });
      expect(accepted.upgraded).toBe(true);
      expect(accepted.statusCode).toBe(101);
      expect(accepted.payload).toContain("CONNECTED");
    });

    it("allows local development/test traffic when ATLAS_ORIGIN_SECRET is unset, but enforces it in development when configured", async () => {
      envState = { NODE_ENV: "development", ATLAS_ORIGIN_SECRET: undefined };
      const devOpen = await server.inject({
        method: "GET",
        url: "/api/health",
      });
      expect(devOpen.statusCode).toBe(200);

      envState = {
        NODE_ENV: "development",
        ATLAS_ORIGIN_SECRET: VALID_SECRET,
      };
      const devBlocked = await server.inject({
        method: "GET",
        url: "/api/health",
      });
      expect(devBlocked.statusCode).toBe(403);
    });
  });
});
