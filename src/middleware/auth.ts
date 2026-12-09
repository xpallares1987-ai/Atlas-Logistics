/**
 * @file auth.ts
 * @description Authentication and authorization middleware supporting JWT and native Web Crypto session validation.
 * @module @atlas/api/middleware/auth
 * @see {@link docs/adr/0018-cross-tenant-security-and-jwt-rbac-contracts.md}
 * @see {@link docs/adr/0023-native-web-crypto-session-migration.md}
 */

import { FastifyRequest, FastifyReply } from "fastify";
import { logger } from "../config/logger.js";
import { getJWTConfig } from "../config/jwt.js";
import {
  validateSession,
  createSessionCookie,
  createBlankSessionCookie,
  resolveTokenSession,
  hashSessionToken,
  SESSION_COOKIE_NAME,
  type Session,
} from "../lib/auth.js";
import jwt from "jsonwebtoken";
import {
  hasAccessTokenPrefix,
  lookupAccessTokenOwner,
} from "../lib/api-key-auth.js";

export interface AuthUserContext {
  id: string;
  email?: string;
  role?: string;
  name?: string;
  companyId?: string | null;
  company_id?: string | null;
  [key: string]: unknown;
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: AuthUserContext;
    user: AuthUserContext | null;
  }
}

declare module "fastify" {
  interface FastifyRequest {
    session?: Session | null;
    sessionIdHash?: string | null;
  }
}

export const authMiddleware = async (
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | void> => {
  try {
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.substring(7);
      // B2B API keys from Settings act as their owner (current role and
      // company); a revoked or unknown key is refused, never downgraded to a
      // cookie session.
      if (hasAccessTokenPrefix(token)) {
        const principal = await lookupAccessTokenOwner(token);
        if (!principal) {
          return reply.code(401).send({ error: "Invalid or revoked API key" });
        }
        request.user = {
          id: principal.userId,
          email: principal.email,
          role: principal.role,
          companyId: principal.companyId,
          accessTokenId: principal.tokenId,
        };
        return;
      }
      try {
        const decoded = jwt.verify(token, getJWTConfig().secret, {
          algorithms: ["HS256"],
        });
        // Purpose-bound tokens (MFA tickets, stream tickets) are never access
        // tokens: anything carrying a `step` or an audience is refused here.
        if (
          typeof decoded !== "object" ||
          decoded === null ||
          "step" in decoded ||
          "aud" in decoded ||
          typeof (decoded as { id?: unknown }).id !== "string"
        ) {
          return reply
            .code(401)
            .send({ error: "Invalid or expired authorization token" });
        }
        const claims = decoded as unknown as AuthUserContext & {
          sid?: unknown;
        };
        // A token bound to a session (`sid`) lives only as long as that session:
        // logout, password change and admin revocation end it, and the role and
        // company come from the user record, not from the token.
        if (typeof claims.sid === "string") {
          const live = await resolveTokenSession(claims.sid);
          if (!live || live.userId !== claims.id) {
            return reply
              .code(401)
              .send({ error: "Invalid or expired authorization token" });
          }
          request.user = {
            ...claims,
            email: live.email,
            role: live.role,
            companyId: live.companyId,
          };
          request.sessionIdHash = claims.sid;
          return;
        }
        // Every token the API issues is bound to a session. A token without
        // `sid` could only come from a leaked signing secret or a test
        // harness, and its role and company would be taken on trust, so it is
        // refused outside the test environment.
        if (process.env.NODE_ENV !== "test") {
          return reply
            .code(401)
            .send({ error: "Invalid or expired authorization token" });
        }
        request.user = claims;
        return;
      } catch (tokenErr) {
        logger.debug(
          { err: tokenErr },
          "JWT verification failed, falling back to session cookie",
        );
        // Fall back to session cookie if token is invalid
      }
    }

    const sessionId = request.cookies?.[SESSION_COOKIE_NAME];
    if (!sessionId) {
      return reply.code(401).send({
        error: authHeader
          ? "Invalid or expired authorization token"
          : "Missing Authentication.",
      });
    }

    const { session, user } = await validateSession(sessionId);

    if (!session) {
      const sessionCookie = createBlankSessionCookie();
      if (typeof reply.setCookie === "function") {
        reply.setCookie(
          sessionCookie.name,
          sessionCookie.value,
          sessionCookie.attributes,
        );
      }
      return reply.code(401).send({ error: "Invalid Session Cookie" });
    }

    if (session && session.fresh && typeof reply.setCookie === "function") {
      const sessionCookie = createSessionCookie(session.id);
      reply.setCookie(
        sessionCookie.name,
        sessionCookie.value,
        sessionCookie.attributes,
      );
    }

    request.user = user
      ? {
          id: user.id,
          email: user.email,
          role: user.role,
          companyId: user.companyId ?? null,
        }
      : null;
    request.session = session;
    request.sessionIdHash = session ? hashSessionToken(session.id) : null;
  } catch (error) {
    logger.error(error, "Error during session validation:");
    return reply.code(401).send({ error: "Invalid Session" });
  }
};

// Role hierarchy lives in roles.ts (no Fastify or DB imports) so that the
// central RBAC floor keeps working when tests mock this module.
export { ROLE_HIERARCHY_ALIASES, isRoleAuthorized } from "./roles.js";
import { isRoleAuthorized } from "./roles.js";

export const requireRole = (allowedRoles: string[]) => {
  return async (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | void> => {
    const userRole = request.user?.role;
    if (!isRoleAuthorized(userRole, allowedRoles)) {
      return reply.code(403).send({
        error: "Forbidden: Insufficient permissions",
        code: "INSUFFICIENT_ROLE",
        userRole: userRole || "ANONYMOUS",
        requiredRoles: allowedRoles,
      });
    }
  };
};
