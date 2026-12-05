/**
 * @file helpers.ts
 * @description Shared request contracts, IP hashing, and constant-time dummy hash helpers for auth routes.
 * @module @atlas/api/routes/auth/helpers
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import { createHash, randomBytes } from "node:crypto";
import { hashPassword } from "../../lib/auth.js";

export function hashIp(ip?: string): string {
  if (!ip) return "";
  return createHash("sha256").update(ip).digest("hex").substring(0, 32);
}

export interface LoginBody {
  email?: string;
  password?: string;
}

let timingDummyHash: Promise<string> | null = null;
/** A scrypt hash of a random password, computed once, for constant-time misses. */
export function getTimingDummyHash(): Promise<string> {
  timingDummyHash ??= hashPassword(randomBytes(16).toString("hex"));
  return timingDummyHash;
}
