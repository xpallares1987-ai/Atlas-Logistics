/**
 * @file origin-secret.ts
 * @description Mandatory constant-time Worker-to-origin authentication guard (`X-Atlas-Origin-Secret`).
 * Prevents direct bypass of Cloudflare Access when Fastify is published on a public Tailscale Funnel
 * hostname: fails closed in production if `ATLAS_ORIGIN_SECRET` is missing, and enforces constant-time
 * secret validation across `/api/*`, health/readiness probes (no `/api/health` exemption), and `/ws/*` upgrades.
 * @module @atlas/api/middleware/origin-secret
 * @see {@link docs/runbooks/public-backend-tailscale-funnel.md}
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

// ============================================================================
// 1. CONSTANTS & CONSTANT-TIME SECRET VERIFICATION
// ============================================================================

export const ORIGIN_SECRET_HEADER = "X-Atlas-Origin-Secret";
export const ORIGIN_SECRET_HEADER_LOWER = "x-atlas-origin-secret";

/**
 * Compares a caller-supplied `X-Atlas-Origin-Secret` header against the expected
 * `ATLAS_ORIGIN_SECRET` in fixed 32-byte constant time (SHA-256 digest comparison),
 * eliminating both byte-content and secret-length timing side channels.
 *
 * Rejects missing, empty, or duplicate (`string[]`) header values.
 */
export function verifyOriginSecretConstantTime(
  providedHeader: string | string[] | undefined,
  expectedSecret: string,
): boolean {
  if (
    !expectedSecret ||
    typeof providedHeader !== "string" ||
    !providedHeader
  ) {
    return false;
  }

  const providedDigest = createHash("sha256")
    .update(providedHeader, "utf8")
    .digest();
  const expectedDigest = createHash("sha256")
    .update(expectedSecret, "utf8")
    .digest();

  return timingSafeEqual(providedDigest, expectedDigest);
}

// ============================================================================
// 2. FASTIFY ON-REQUEST GUARD
// ============================================================================

/**
 * Builds the global Fastify `onRequest` hook enforcing Worker-to-origin authentication.
 *
 * - Production (`NODE_ENV === "production"`): fails closed (`503 ORIGIN_AUTH_UNCONFIGURED`)
 *   when `ATLAS_ORIGIN_SECRET` is unset, and requires a valid `X-Atlas-Origin-Secret` on
 *   every request (`403 ORIGIN_AUTH_REQUIRED`), with zero exemptions for `/api/health` or `/health`.
 * - Non-production (`development` / `test`): passes through when `ATLAS_ORIGIN_SECRET` is unset
 *   so local Vite dev and test suites work without Funnel, and enforces `X-Atlas-Origin-Secret`
 *   whenever `ATLAS_ORIGIN_SECRET` is configured.
 */
export function createOriginSecretGuard(
  getEnv: () => NodeJS.ProcessEnv = () => process.env,
) {
  return async function originSecretGuard(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | void> {
    const env = getEnv();
    const expectedSecret = (env.ATLAS_ORIGIN_SECRET ?? "").trim();
    const isProduction = env.NODE_ENV === "production";

    if (!expectedSecret) {
      if (isProduction) {
        return reply.code(503).send({
          statusCode: 503,
          error: "Service Unavailable",
          code: "ORIGIN_AUTH_UNCONFIGURED",
          message:
            "Origin authentication secret (ATLAS_ORIGIN_SECRET) is required in production.",
        });
      }
      return;
    }

    const providedHeader = request.headers[ORIGIN_SECRET_HEADER_LOWER];
    if (!verifyOriginSecretConstantTime(providedHeader, expectedSecret)) {
      return reply.code(403).send({
        statusCode: 403,
        error: "Forbidden",
        code: "ORIGIN_AUTH_REQUIRED",
        message: "Direct origin access is forbidden.",
      });
    }
  };
}
