/**
 * @file admin.service.ts
 * @description Administrative initialization services and root user provisioning.
 * @module @atlas/api/admin
 * @see {@link docs/adr/0023-native-web-crypto-session-migration.md}
 *
 * Security contract:
 * - The server NEVER resets an existing admin password on boot or seed.
 * - In production (NODE_ENV=production), the root admin is only provisioned from
 *   `ADMIN_PASSWORD`; there is no built-in default password.
 * - In production, a root admin still using the legacy default password
 *   ("admin") is disabled on boot (its hash is replaced by an unusable value).
 * - Explicit password resets go through the CLI (`pnpm admin:create`).
 */

import { randomBytes } from "crypto";
import { eq, or } from "drizzle-orm";
import {
  hashPassword,
  invalidateUserSessions,
  verifyPassword,
} from "../lib/auth.js";
import * as schema from "../db/schema/index.js";
import { db } from "../db/index.js";
import { logger } from "../config/logger.js";

export const ROOT_ADMIN_ID = "admin_user_id";
const LEGACY_DEFAULT_PASSWORD = "admin";
const MIN_ADMIN_PASSWORD_LENGTH = 12;

function rootAdminEmail(): string {
  return (process.env.ADMIN_EMAIL || "admin@atlas.com").trim().toLowerCase();
}

/** Mirrors src/config/env.ts, where an unset NODE_ENV means "development". */
function isLocalEnvironment(): boolean {
  return process.env.NODE_ENV !== "production";
}

/**
 * Resolves the password used to provision a missing root admin.
 * Returns null when no password may be used (production without ADMIN_PASSWORD).
 */
function resolveBootstrapPassword(): string | null {
  const configured = process.env.ADMIN_PASSWORD;
  if (configured) {
    if (
      !isLocalEnvironment() &&
      configured.length < MIN_ADMIN_PASSWORD_LENGTH
    ) {
      throw new Error(
        `ADMIN_PASSWORD must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters in production.`,
      );
    }
    return configured;
  }
  // Local development and the test suite keep the convenience credential.
  return isLocalEnvironment() ? LEGACY_DEFAULT_PASSWORD : null;
}

const LEGACY_ROOT_EMAIL = "admin@atlas.com";

export class RootAdminConflictError extends Error {
  constructor(email: string) {
    super(
      `ADMIN_EMAIL (${email}) belongs to an existing non-admin user. ` +
        "Choose another ADMIN_EMAIL or change that user's role explicitly.",
    );
    this.name = "RootAdminConflictError";
  }
}

/**
 * The root admin row: by stable id first, then by the configured email.
 * A row found only by email must already be an ADMIN; otherwise it is a
 * different user and is never treated as the root account.
 */
async function findRootAdmin() {
  const rows = await db
    .select()
    .from(schema.users)
    .where(
      or(
        eq(schema.users.id, ROOT_ADMIN_ID),
        eq(schema.users.email, rootAdminEmail()),
      ),
    );
  const byId = rows.find((r) => r.id === ROOT_ADMIN_ID);
  if (byId) return byId;
  const byEmail = rows[0];
  if (!byEmail) return null;
  if (byEmail.role !== "ADMIN") {
    throw new RootAdminConflictError(byEmail.email);
  }
  return byEmail;
}

/** Every row that may still carry the legacy default credential. */
async function findLegacyAdminCandidates() {
  return db
    .select()
    .from(schema.users)
    .where(
      or(
        eq(schema.users.id, ROOT_ADMIN_ID),
        eq(schema.users.email, LEGACY_ROOT_EMAIL),
        eq(schema.users.email, rootAdminEmail()),
      ),
    );
}

/**
 * In production, disables a root admin that still uses the legacy default password.
 * Returns true when the account was disabled.
 */
export async function disableLegacyDefaultAdmin(): Promise<boolean> {
  if (isLocalEnvironment()) return false;
  let disabled = false;

  for (const candidate of await findLegacyAdminCandidates()) {
    // Only the root admin row (stable id) or an ADMIN found by email; never an
    // unrelated user who happens to own ADMIN_EMAIL or the legacy address.
    if (candidate.id !== ROOT_ADMIN_ID && candidate.role !== "ADMIN") continue;
    if (!candidate.hashedPassword) continue;
    const usesDefault = await verifyPassword(
      LEGACY_DEFAULT_PASSWORD,
      candidate.hashedPassword,
    );
    if (!usesDefault) continue;

    // Unusable hash: a random secret nobody knows. Recovery = `pnpm admin:create`.
    const lockedHash = await hashPassword(randomBytes(32).toString("hex"));
    await db
      .update(schema.users)
      .set({ hashedPassword: lockedHash })
      .where(eq(schema.users.id, candidate.id));
    // Sessions opened with the legacy password must not outlive it. Stateless
    // bearer JWTs expire on their own TTL; rotating JWT_SECRET revokes them at once.
    await invalidateUserSessions(candidate.id);

    logger.error(
      { email: candidate.email },
      "SECURITY: root admin was using the default password and has been disabled. " +
        "Set ADMIN_PASSWORD and run `pnpm admin:create` to restore access.",
    );
    disabled = true;
  }
  return disabled;
}

/**
 * Boot/seed-time provisioning. Creates the root admin only if it does not exist.
 * Never overwrites an existing password.
 */
export async function createAdmin(): Promise<void> {
  await disableLegacyDefaultAdmin();

  try {
    if (await findRootAdmin()) {
      return;
    }
  } catch (err) {
    if (!(err instanceof RootAdminConflictError)) throw err;
    // Boot must not crash on a misconfigured ADMIN_EMAIL; it just skips provisioning.
    logger.error({ err }, "Root admin not provisioned.");
    return;
  }

  const password = resolveBootstrapPassword();
  if (!password) {
    logger.warn(
      "Root admin not provisioned: set ADMIN_PASSWORD (and optionally ADMIN_EMAIL) " +
        "and run `pnpm admin:create`.",
    );
    return;
  }

  const hashedPassword = await hashPassword(password);
  await db
    .insert(schema.users)
    .values({
      id: ROOT_ADMIN_ID,
      email: rootAdminEmail(),
      hashedPassword,
      role: "ADMIN",
    })
    .onConflictDoNothing();
  logger.info({ email: rootAdminEmail() }, "Root admin user provisioned.");
}

/**
 * Explicit, operator-driven password reset (CLI only).
 * Uses ADMIN_PASSWORD, or generates a random password and returns it once.
 * Existing sessions of the root admin are revoked.
 */
export async function resetAdminPassword(): Promise<{
  email: string;
  generatedPassword: string | null;
}> {
  const configured = process.env.ADMIN_PASSWORD;
  if (configured && configured.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(
      `ADMIN_PASSWORD must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`,
    );
  }
  const password = configured || randomBytes(18).toString("base64url");
  const hashedPassword = await hashPassword(password);
  const email = rootAdminEmail();

  const existing = await findRootAdmin();
  const targetEmail = existing?.email ?? email;
  if (existing) {
    await db
      .update(schema.users)
      .set({ hashedPassword })
      .where(eq(schema.users.id, existing.id));
    await invalidateUserSessions(existing.id);
  } else {
    await db
      .insert(schema.users)
      .values({ id: ROOT_ADMIN_ID, email, hashedPassword, role: "ADMIN" });
  }

  return {
    email: targetEmail,
    generatedPassword: configured ? null : password,
  };
}
