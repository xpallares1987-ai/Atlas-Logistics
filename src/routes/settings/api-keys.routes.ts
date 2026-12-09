/**
 * @file api-keys.routes.ts
 * @description Fastify endpoints for listing, generating, and revoking user-owned B2B API keys.
 * Plaintext keys (`atk_live_*`) are returned once at creation; only SHA-256 digests are persisted.
 * @module @atlas/api/routes/settings/api-keys
 * @see {@link docs/adr/0018-cross-tenant-security-and-jwt-rbac-contracts.md}
 */

import { createHash, randomBytes } from "node:crypto";
import { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/index.js";
import { apiKeys } from "../../db/schema/api_keys.js";
import { users } from "../../db/schema/core/entities.js";
import { authMiddleware } from "../../middleware/auth.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiArray,
  openApiObject,
} from "../openapi.schemas.js";

// ============================================================================
// 1. VALIDATION & TOKEN GENERATION HELPERS
// ============================================================================

const SETTINGS_API_KEYS_TAG = ["Account Settings"] as const;

const createApiKeyBodySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "API key name is required")
    .max(100, "API key name must be at most 100 characters"),
});

const API_KEY_ITEM_PROPERTIES = {
  id: { type: "string" },
  name: { type: "string" },
  prefix: { type: "string" },
  createdAt: { anyOf: [{ type: "string" }, { type: "null" }] },
  lastUsedAt: { anyOf: [{ type: "string" }, { type: "null" }] },
  revokedAt: { anyOf: [{ type: "string" }, { type: "null" }] },
};

const API_KEY_ITEM_SCHEMA = openApiObject(
  API_KEY_ITEM_PROPERTIES,
  "Sanitized B2B API key metadata record (keyHash omitted).",
);

const LIST_API_KEYS_RESPONSE_SCHEMA = openApiObject(
  {
    keys: openApiArray(
      API_KEY_ITEM_PROPERTIES,
      "User-owned B2B integration API keys.",
    ),
  },
  "List of API keys owned by the authenticated user.",
);

const CREATE_API_KEY_RESPONSE_SCHEMA = openApiObject(
  {
    success: { type: "boolean" },
    key: API_KEY_ITEM_SCHEMA,
    plaintextKey: { type: "string" },
  },
  "Created API key with one-time plaintext token.",
);

/**
 * Computes deterministic SHA-256 digest for API key verification and storage.
 */
export function hashApiKey(plaintextKey: string): string {
  return createHash("sha256").update(plaintextKey).digest("hex");
}

function toIsoOrNull(val: Date | null | undefined): string | null {
  return val instanceof Date ? val.toISOString() : null;
}

async function resolveUserRecord(user: {
  id?: string;
  email?: string;
  companyId?: string | null;
}): Promise<{ id: string; companyId: string | null } | null> {
  if (user.id) {
    const byId = await db
      .select({ id: users.id, companyId: users.companyId })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);
    if (byId[0]) return byId[0];
  }
  if (user.email) {
    const byEmail = await db
      .select({ id: users.id, companyId: users.companyId })
      .from(users)
      .where(eq(users.email, user.email))
      .limit(1);
    if (byEmail[0]) return byEmail[0];
  }
  return null;
}

/**
 * An API key may not list, mint or revoke keys: a leaked key must not be able
 * to create a replacement that survives its own revocation.
 */
async function refuseApiKeyCaller(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | void> {
  if (request.user?.accessTokenId) {
    return reply.code(403).send({
      error: "API keys cannot manage API keys; sign in to do this",
    });
  }
}

// ============================================================================
// 2. FASTIFY ROUTES: GET / POST / DELETE /api/settings/api-keys
// ============================================================================

const apiKeysRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/",
    {
      preHandler: [authMiddleware, refuseApiKeyCaller],
      schema: {
        tags: [...SETTINGS_API_KEYS_TAG],
        summary: "List B2B API keys belonging to the authenticated user",
        response: {
          200: LIST_API_KEYS_RESPONSE_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        if (!request.user?.id) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const rows = await db
          .select({
            id: apiKeys.id,
            name: apiKeys.name,
            prefix: apiKeys.prefix,
            createdAt: apiKeys.createdAt,
            lastUsedAt: apiKeys.lastUsedAt,
            revokedAt: apiKeys.revokedAt,
          })
          .from(apiKeys)
          .where(eq(apiKeys.userId, request.user.id))
          .orderBy(desc(apiKeys.createdAt));

        return {
          keys: rows.map((row) => ({
            id: row.id,
            name: row.name,
            prefix: row.prefix,
            createdAt: toIsoOrNull(row.createdAt),
            lastUsedAt: toIsoOrNull(row.lastUsedAt),
            revokedAt: toIsoOrNull(row.revokedAt),
          })),
        };
      } catch (err: unknown) {
        request.log.error(err, "Failed to list API keys");
        return reply
          .code(500)
          .send({ error: getErrorMessage(err, "Failed to list API keys") });
      }
    },
  );

  fastify.post(
    "/",
    {
      preHandler: [authMiddleware, refuseApiKeyCaller],
      schema: {
        tags: [...SETTINGS_API_KEYS_TAG],
        summary:
          "Generate a new B2B API key and return the plaintext secret once",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: CREATE_API_KEY_RESPONSE_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        if (!request.user?.id) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const parsed = createApiKeyBodySchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: parsed.error.issues[0]?.message || "Invalid API key request",
          });
        }

        const owner = await resolveUserRecord(request.user);
        if (!owner) {
          return reply
            .code(401)
            .send({ error: "Authenticated user not found" });
        }

        const now = new Date();
        const rawSecret = randomBytes(24).toString("hex");
        const plaintextKey = `atk_live_${rawSecret}`;
        const prefix = plaintextKey.slice(0, 17);
        const keyHash = hashApiKey(plaintextKey);
        const id = `ak_${randomBytes(12).toString("hex")}`;

        await db.insert(apiKeys).values({
          id,
          userId: owner.id,
          companyId: owner.companyId ?? null,
          name: parsed.data.name,
          prefix,
          keyHash,
          createdAt: now,
          lastUsedAt: null,
          revokedAt: null,
        });

        return reply.code(201).send({
          success: true,
          plaintextKey,
          key: {
            id,
            name: parsed.data.name,
            prefix,
            createdAt: now.toISOString(),
            lastUsedAt: null,
            revokedAt: null,
          },
        });
      } catch (err: unknown) {
        request.log.error(err, "Failed to generate API key");
        return reply
          .code(500)
          .send({ error: getErrorMessage(err, "Failed to generate API key") });
      }
    },
  );

  fastify.delete<{ Params: { id: string } }>(
    "/:id",
    {
      preHandler: [authMiddleware, refuseApiKeyCaller],
      schema: {
        tags: [...SETTINGS_API_KEYS_TAG],
        summary: "Revoke an existing B2B API key owned by the user",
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
        const existing = await db
          .select({ id: apiKeys.id, revokedAt: apiKeys.revokedAt })
          .from(apiKeys)
          .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, request.user.id)))
          .limit(1);

        if (existing.length === 0) {
          return reply.code(404).send({ error: "API key not found" });
        }

        const now = existing[0].revokedAt ?? new Date();
        if (!existing[0].revokedAt) {
          await db
            .update(apiKeys)
            .set({ revokedAt: now })
            .where(
              and(eq(apiKeys.id, id), eq(apiKeys.userId, request.user.id)),
            );
        }

        return {
          success: true,
          message: "API key revoked successfully",
          revokedAt: now.toISOString(),
        };
      } catch (err: unknown) {
        request.log.error(err, "Failed to revoke API key");
        return reply
          .code(500)
          .send({ error: getErrorMessage(err, "Failed to revoke API key") });
      }
    },
  );
};

export default apiKeysRoutes;
