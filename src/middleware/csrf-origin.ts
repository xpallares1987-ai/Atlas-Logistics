/**
 * @file csrf-origin.ts
 * @description CSRF defence for cookie-authenticated requests. The SPA authenticates
 * with the httpOnly `auth_session` cookie, which the browser attaches on its own, so a
 * state-changing request that relies on that cookie must come from a trusted origin.
 * Requests that carry a Bearer token are not exposed to CSRF (a foreign page cannot
 * set that header) and are not checked.
 * @module @atlas/api/middleware/csrf-origin
 * @see {@link docs/adr/0023-native-web-crypto-session-migration.md}
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { SESSION_COOKIE_NAME } from "../lib/auth.js";

const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

function originOf(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function hasSessionCookie(request: FastifyRequest): boolean {
  if (request.cookies?.[SESSION_COOKIE_NAME]) return true;
  const raw = request.headers.cookie;
  if (typeof raw !== "string") return false;
  return raw
    .split(";")
    .some((part) => part.trim().startsWith(`${SESSION_COOKIE_NAME}=`));
}

/**
 * Decides whether a cookie-authenticated, state-changing request may proceed.
 *
 * - Safe methods, requests without the session cookie, and requests with a Bearer
 *   token pass.
 * - Otherwise the `Origin` header (or, when absent, the origin of `Referer`) must be
 *   in `trustedOrigins` or equal the API's own host. `Origin: null` is rejected.
 * - A request with neither header passes: browsers always send `Origin` on
 *   cross-origin requests, so its absence means a non-browser client.
 */
export function isCsrfSafeRequest(
  request: Pick<FastifyRequest, "method" | "headers" | "cookies">,
  trustedOrigins: readonly string[],
): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
  const authHeader = request.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return true;
  }
  if (!hasSessionCookie(request as FastifyRequest)) return true;
  return hasTrustedOrigin(request, trustedOrigins);
}

/**
 * True when the request's `Origin` (or, when absent, the origin of `Referer`) is in
 * `trustedOrigins` or equals the API's own host, or when neither header is present
 * (non-browser client). `Origin: null` is never trusted.
 */
export function hasTrustedOrigin(
  request: Pick<FastifyRequest, "headers">,
  trustedOrigins: readonly string[],
): boolean {
  const originHeader = request.headers.origin;
  const refererHeader = request.headers.referer;
  let origin: string | null;
  if (typeof originHeader === "string" && originHeader.length > 0) {
    if (originHeader === "null") return false;
    origin = originOf(originHeader);
  } else if (typeof refererHeader === "string" && refererHeader.length > 0) {
    origin = originOf(refererHeader);
  } else {
    return true;
  }
  if (!origin) return false;
  if (trustedOrigins.includes(origin)) return true;

  const host = request.headers.host;
  return typeof host === "string" && new URL(origin).host === host;
}

/** Builds the global `onRequest` hook that enforces {@link isCsrfSafeRequest}. */
export function createCsrfOriginGuard(trustedOrigins: readonly string[]) {
  return async function csrfOriginGuard(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | void> {
    if (!isCsrfSafeRequest(request, trustedOrigins)) {
      return reply.code(403).send({
        error: "Cross-site request rejected",
        code: "CSRF_ORIGIN_MISMATCH",
      });
    }
  };
}
