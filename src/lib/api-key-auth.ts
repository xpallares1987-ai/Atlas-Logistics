/**
 * @file api-key-auth.ts
 * @description Resolves a B2B API key created in Settings (`atk_live_*`, sent as
 * `Authorization: Bearer <key>`) to its owner. Keys are matched by SHA-256 digest, revoked keys
 * are refused, and the role and company always come from the owner's current user record.
 * @module @atlas/api/lib/api-key-auth
 * @see {@link docs/adr/0018-cross-tenant-security-and-jwt-rbac-contracts.md}
 */

import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db/index.js";
import { apiKeys } from "../db/schema/api_keys.js";
import { users } from "../db/schema/core/entities.js";

export const API_KEY_PREFIX = "atk_live_";

/** Refresh lastUsedAt at most once a minute per key to spare SQLite writes. */
const LAST_USED_REFRESH_MS = 60_000;

export function hasAccessTokenPrefix(token: string): boolean {
  return token.startsWith(API_KEY_PREFIX);
}

export interface AccessTokenOwner {
  tokenId: string;
  userId: string;
  email: string;
  role: string;
  companyId: string | null;
}

/**
 * Returns the owner of a live (not revoked) API key, or null. The key acts as
 * its owner: it gets exactly the owner's current role and company.
 */
export async function lookupAccessTokenOwner(
  presentedToken: string,
): Promise<AccessTokenOwner | null> {
  if (!hasAccessTokenPrefix(presentedToken) || presentedToken.length > 200)
    return null;
  const keyHash = createHash("sha256").update(presentedToken).digest("hex");

  const rows = await db
    .select({
      tokenId: apiKeys.id,
      lastUsedAt: apiKeys.lastUsedAt,
      userId: users.id,
      email: users.email,
      role: users.role,
      companyId: users.companyId,
    })
    .from(apiKeys)
    .innerJoin(users, eq(apiKeys.userId, users.id))
    .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;

  const now = new Date();
  if (
    !row.lastUsedAt ||
    now.getTime() - row.lastUsedAt.getTime() > LAST_USED_REFRESH_MS
  ) {
    await db
      .update(apiKeys)
      .set({ lastUsedAt: now })
      .where(eq(apiKeys.id, row.tokenId));
  }

  return {
    tokenId: row.tokenId,
    userId: row.userId,
    email: row.email,
    role: row.role,
    companyId: row.companyId ?? null,
  };
}
