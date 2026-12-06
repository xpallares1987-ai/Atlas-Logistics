/**
 * @file sessions.routes.ts
 * @description Fastify endpoints for listing and revoking active authenticated device sessions
 * (`GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`).
 * @module @atlas/api/routes/auth/sessions
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import { FastifyPluginAsync } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { sessions } from "../../db/schema/core/entities.js";
import { invalidateSession } from "../../lib/auth.js";
import { authMiddleware } from "../../middleware/auth.js";
import {
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiArray,
  openApiObject,
} from "../openapi.schemas.js";

// ============================================================================
// 1. OPENAPI SCHEMAS & SESSION FORMATTING HELPERS
// ============================================================================

const AUTH_SESSIONS_TAG = ["Authentication"] as const;

const SESSION_DEVICE_PROPERTIES = {
  id: { type: "string" },
  userAgent: { anyOf: [{ type: "string" }, { type: "null" }] },
  ipAddress: { anyOf: [{ type: "string" }, { type: "null" }] },
  createdAt: { anyOf: [{ type: "string" }, { type: "null" }] },
  lastSeenAt: { anyOf: [{ type: "string" }, { type: "null" }] },
  expiresAt: { anyOf: [{ type: "string" }, { type: "null" }] },
  isCurrent: { type: "boolean" },
};

const LIST_SESSIONS_RESPONSE_SCHEMA = openApiObject(
  {
    sessions: openApiArray(
      SESSION_DEVICE_PROPERTIES,
      "Active non-expired sessions owned by the current user.",
    ),
  },
  "Active sessions for the authenticated user.",
);

function normalizeEpochSeconds(rawExpiresAt: number): number {
  return rawExpiresAt > 10_000_000_000
    ? Math.floor(rawExpiresAt / 1000)
    : rawExpiresAt;
}

function toIsoOrNull(val: Date | null | undefined): string | null {
  return val instanceof Date ? val.toISOString() : null;
}

// ============================================================================
// 2. FASTIFY ROUTES: GET & DELETE /api/auth/sessions
// ============================================================================

const authSessionsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_SESSIONS_TAG],
        summary: "List active non-expired sessions for the authenticated user",
        response: {
          200: LIST_SESSIONS_RESPONSE_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        if (!request.user?.id) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const rows = await db
          .select({
            id: sessions.id,
            expiresAt: sessions.expiresAt,
            userAgent: sessions.userAgent,
            ipAddress: sessions.ipAddress,
            createdAt: sessions.createdAt,
            lastSeenAt: sessions.lastSeenAt,
          })
          .from(sessions)
          .where(eq(sessions.userId, request.user.id))
          .orderBy(desc(sessions.lastSeenAt), desc(sessions.createdAt));

        const activeSessions = rows
          .filter((row) => normalizeEpochSeconds(row.expiresAt) > nowSec)
          .map((row) => ({
            id: row.id,
            userAgent: row.userAgent ?? null,
            ipAddress: row.ipAddress ?? null,
            createdAt: toIsoOrNull(row.createdAt),
            lastSeenAt: toIsoOrNull(row.lastSeenAt),
            expiresAt: new Date(
              normalizeEpochSeconds(row.expiresAt) * 1000,
            ).toISOString(),
            isCurrent: Boolean(
              request.sessionIdHash && row.id === request.sessionIdHash,
            ),
          }));

        return { sessions: activeSessions };
      } catch (err: unknown) {
        request.log.error(err, "Failed to list active sessions");
        return reply
          .code(500)
          .send({ error: getErrorMessage(err, "Failed to list sessions") });
      }
    },
  );

  fastify.delete<{ Params: { id: string } }>(
    "/:id",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_SESSIONS_TAG],
        summary:
          "Revoke a specific session belonging to the authenticated user",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([401, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        if (!request.user?.id) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const { id } = request.params;
        const owned = await db
          .select({ id: sessions.id })
          .from(sessions)
          .where(and(eq(sessions.id, id), eq(sessions.userId, request.user.id)))
          .limit(1);

        if (owned.length === 0) {
          return reply.code(404).send({ error: "Session not found" });
        }

        await invalidateSession(id);

        return {
          success: true,
          message: "Session revoked successfully",
          revokedId: id,
          wasCurrent: Boolean(
            request.sessionIdHash && id === request.sessionIdHash,
          ),
        };
      } catch (err: unknown) {
        request.log.error(err, "Failed to revoke session");
        return reply
          .code(500)
          .send({ error: getErrorMessage(err, "Failed to revoke session") });
      }
    },
  );
};

export default authSessionsRoutes;
