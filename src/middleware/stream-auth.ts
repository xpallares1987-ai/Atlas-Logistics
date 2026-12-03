/**
 * @file stream-auth.ts
 * @description Authentication guard for real-time streams (SSE and WebSocket).
 * Browsers cannot send an Authorization header from EventSource or WebSocket, and
 * the session cookie does not travel cross-site, so these routes accept a
 * short-lived `?ticket=` (POST /api/events/ticket) or the regular credentials.
 * @module @atlas/api/middleware/stream-auth
 * @see {@link docs/adr/0074-sse-ticket-authentication-contract.md}
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { authMiddleware } from "./auth.js";
import { hasTrustedOrigin } from "./csrf-origin.js";
import { verifySseTicket } from "../lib/sse-ticket.js";

/**
 * Builds the guard for real-time streams. It accepts a valid `?ticket=`, or falls
 * back to `authMiddleware` (session cookie or Bearer header). A ticket that is
 * present but invalid is rejected and never falls back to another credential.
 *
 * Browsers attach the session cookie to cross-site WebSocket handshakes and apply
 * no CORS check to them, so a cookie-only connection must come from a trusted
 * origin (cross-site WebSocket hijacking).
 */
export function createStreamAuthGuard(trustedOrigins: readonly string[]) {
  return async function requireStreamAuth(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | void> {
    const ticket = (request.query as { ticket?: unknown } | undefined)?.ticket;
    if (ticket !== undefined) {
      const subject = verifySseTicket(ticket);
      if (subject) {
        request.user = {
          id: subject.id,
          role: subject.role,
          companyId: subject.companyId,
        };
        return;
      }
      return reply
        .code(401)
        .send({ error: "Invalid or expired stream ticket" });
    }
    const authHeader = request.headers.authorization;
    const hasBearer =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ");
    if (!hasBearer && !hasTrustedOrigin(request, trustedOrigins)) {
      return reply.code(403).send({
        error: "Cross-site stream request rejected",
        code: "CSRF_ORIGIN_MISMATCH",
      });
    }
    return authMiddleware(request, reply);
  };
}
