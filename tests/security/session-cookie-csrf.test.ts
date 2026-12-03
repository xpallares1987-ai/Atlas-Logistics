/**
 * @file session-cookie-csrf.test.ts
 * @description The SPA authenticates with the httpOnly `auth_session` cookie, so
 * (1) cookie-authenticated writes must come from a trusted origin (CSRF), (2) the
 * cookie's SameSite policy is configurable for cross-site deployments, and (3) the
 * live dashboard and notification sockets require a stream ticket or a session.
 */

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-session-cookie-test-jwt-secret-32chars-min";
}

import { describe, it, expect, beforeAll, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import app from "../../src/app.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import { issueSseTicket } from "../../src/lib/sse-ticket.js";
import {
  createSessionCookie,
  createBlankSessionCookie,
  resolveSessionCookieSameSite,
} from "../../src/lib/auth.js";
import { isCsrfSafeRequest } from "../../src/middleware/csrf-origin.js";
import {
  isPublicRoute,
  isTicketAuthStreamRoute,
  requiresGlobalApiAuth,
} from "../../src/middleware/public-routes.js";

const TRUSTED = ["https://app.atlas.test"];
const COOKIE = "auth_session=abc123";

function csrfRequest(
  method: string,
  headers: Record<string, string | undefined>,
): Parameters<typeof isCsrfSafeRequest>[0] {
  return {
    method,
    headers: { host: "api.atlas.test", ...headers },
    cookies: {},
  } as Parameters<typeof isCsrfSafeRequest>[0];
}

describe("CSRF origin guard (unit)", () => {
  it("lets safe methods and cookie-less (incl. Bearer-only) requests through", () => {
    expect(
      isCsrfSafeRequest(
        csrfRequest("GET", { cookie: COOKIE, origin: "https://evil.test" }),
        TRUSTED,
      ),
    ).toBe(true);
    expect(
      isCsrfSafeRequest(
        csrfRequest("POST", { origin: "https://evil.test" }),
        TRUSTED,
      ),
    ).toBe(true);
    expect(
      isCsrfSafeRequest(
        csrfRequest("POST", {
          origin: "https://evil.test",
          authorization: "Bearer x.y.z",
        }),
        TRUSTED,
      ),
    ).toBe(true);
  });

  it("checks the origin when a Bearer header comes with the session cookie", () => {
    // An invalid Bearer token falls back to the cookie, so it must not exempt CSRF.
    expect(
      isCsrfSafeRequest(
        csrfRequest("POST", {
          cookie: COOKIE,
          origin: "https://evil.test",
          authorization: "Bearer x.y.z",
        }),
        TRUSTED,
      ),
    ).toBe(false);
  });

  it("rejects cookie-authenticated writes from untrusted or opaque origins", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(
        isCsrfSafeRequest(
          csrfRequest(method, { cookie: COOKIE, origin: "https://evil.test" }),
          TRUSTED,
        ),
      ).toBe(false);
    }
    expect(
      isCsrfSafeRequest(
        csrfRequest("POST", { cookie: COOKIE, origin: "null" }),
        TRUSTED,
      ),
    ).toBe(false);
    expect(
      isCsrfSafeRequest(
        csrfRequest("POST", {
          cookie: COOKIE,
          referer: "https://evil.test/page",
        }),
        TRUSTED,
      ),
    ).toBe(false);
  });

  it("accepts allowlisted origins, the API's own host, and non-browser clients", () => {
    expect(
      isCsrfSafeRequest(
        csrfRequest("POST", {
          cookie: COOKIE,
          origin: "https://app.atlas.test",
        }),
        TRUSTED,
      ),
    ).toBe(true);
    expect(
      isCsrfSafeRequest(
        csrfRequest("POST", {
          cookie: COOKIE,
          referer: "https://api.atlas.test/settings",
        }),
        TRUSTED,
      ),
    ).toBe(true);
    expect(
      isCsrfSafeRequest(csrfRequest("POST", { cookie: COOKIE }), TRUSTED),
    ).toBe(true);
  });
});

describe("Session cookie SameSite policy", () => {
  const original = process.env.SESSION_COOKIE_SAMESITE;
  afterEach(() => {
    if (original === undefined) delete process.env.SESSION_COOKIE_SAMESITE;
    else process.env.SESSION_COOKIE_SAMESITE = original;
  });

  it("defaults to httpOnly + Lax", () => {
    delete process.env.SESSION_COOKIE_SAMESITE;
    const cookie = createSessionCookie("t");
    expect(cookie.attributes.httpOnly).toBe(true);
    expect(cookie.attributes.sameSite).toBe("lax");
  });

  it("supports SameSite=None for cross-site deployments and forces Secure", () => {
    process.env.SESSION_COOKIE_SAMESITE = "None";
    expect(resolveSessionCookieSameSite()).toBe("none");
    expect(createSessionCookie("t").attributes).toMatchObject({
      httpOnly: true,
      sameSite: "none",
      secure: true,
    });
    expect(createBlankSessionCookie().attributes).toMatchObject({
      sameSite: "none",
      secure: true,
      maxAge: 0,
    });
  });

  it("ignores unknown values", () => {
    process.env.SESSION_COOKIE_SAMESITE = "sideways";
    expect(resolveSessionCookieSameSite()).toBe("lax");
  });
});

describe("Stream route classification", () => {
  it("authenticates the live streams instead of treating them as public", () => {
    for (const url of [
      "/api/events",
      "/api/dashboard/live",
      "/api/ws/notifications",
      "/ws/notifications",
      "/api/warehouse/ws",
      "/api/dashboard/live?ticket=x",
    ]) {
      expect(isTicketAuthStreamRoute(url), url).toBe(true);
      expect(requiresGlobalApiAuth(url), url).toBe(true);
      expect(isPublicRoute(url), url).toBe(false);
    }
    expect(isTicketAuthStreamRoute("/api/dashboard/stats")).toBe(false);
  });
});

describe("Live endpoints and CSRF (integration)", () => {
  beforeAll(async () => {
    await app.ready();
  }, 120_000);

  function accessToken(): string {
    return jwt.sign(
      { id: "usr_stream_test", role: "OPERATIONS", companyId: "c-stream" },
      getJWTConfig().secret,
      { expiresIn: "1h" },
    );
  }

  it("rejects anonymous and forged-ticket access to the live sockets", async () => {
    for (const url of [
      "/api/dashboard/live",
      "/api/ws/notifications",
      "/ws/notifications",
      "/api/warehouse/ws",
    ]) {
      const anonymous = await app.inject({ method: "GET", url });
      expect(anonymous.statusCode, `${url} anonymous`).toBe(401);

      const forged = await app.inject({
        method: "GET",
        url: `${url}?ticket=${encodeURIComponent(accessToken())}`,
      });
      expect(forged.statusCode, `${url} forged`).toBe(401);
    }
  });

  it("lets a valid ticket past authentication on every live stream", async () => {
    const ticket = encodeURIComponent(
      issueSseTicket({ id: "usr_stream_test", role: "ADMIN" }),
    );
    for (const url of [
      "/api/dashboard/live",
      "/api/ws/notifications",
      "/ws/notifications",
      "/api/warehouse/ws",
    ]) {
      // A plain GET (no upgrade) reaches the WebSocket route once authenticated;
      // only the authentication outcome matters here.
      const res = await app.inject({
        method: "GET",
        url: `${url}?ticket=${ticket}`,
      });
      expect(res.statusCode, url).not.toBe(401);
    }
  });

  it("refuses cookie-only stream handshakes from a foreign origin (CSWSH)", async () => {
    for (const url of ["/api/dashboard/live", "/api/warehouse/ws"]) {
      const foreign = await app.inject({
        method: "GET",
        url,
        headers: { cookie: COOKIE, origin: "https://evil.test" },
      });
      expect(foreign.statusCode, `${url} foreign`).toBe(403);

      // A trusted origin reaches normal session validation (bogus cookie -> 401)
      const trusted = await app.inject({
        method: "GET",
        url,
        headers: { cookie: COOKIE, origin: "http://localhost:5173" },
      });
      expect(trusted.statusCode, `${url} trusted`).toBe(401);
    }
  });

  it("refuses a cookie-authenticated write from a foreign origin", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: COOKIE, origin: "https://evil.test" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: "CSRF_ORIGIN_MISMATCH" });
  });

  it("allows the same write from an allowlisted origin", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: COOKIE, origin: "http://localhost:5173" },
    });
    expect(res.statusCode).toBe(200);
  });
});
