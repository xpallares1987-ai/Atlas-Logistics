/**
 * @file helpers.ts
 * @description Fuzzy normalization, UN/LOCODE verification, similarity scoring, and role helpers for addresses.
 * @module @atlas/api/routes/addresses/helpers
 * @see {@link docs/adr/0022-enterprise-freight-forwarding-organization-schema-and-governance.md}
 */

import { FastifyRequest } from "fastify";
import { db } from "../../db/index.js";
import { unlocodeLocations } from "../../db/schema/index.js";
import { eq } from "drizzle-orm";
import { searchUnlocodes } from "@atlas/shared";

/**
 * Clean & normalize string for fuzzy duplicate comparison
 */
export function normalizeString(str: string): string {
  if (!str) return "";
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()]/g, " ")
    .replace(/\b(s\.?l\.?|s\.?a\.?|ltd|llc|gmbh|inc|corp|co)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Validates a 5-character UN/LOCODE against SQLite unlocode_locations and the in-memory fallback index.
 */
export async function isValidUnLocode(
  rawCode?: string | null,
): Promise<boolean> {
  if (!rawCode || typeof rawCode !== "string") return false;
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z]{2}[A-Z0-9]{3}$/.test(code)) return false;

  try {
    const dbMatch = await db
      .select({ unLocode: unlocodeLocations.unLocode })
      .from(unlocodeLocations)
      .where(eq(unlocodeLocations.unLocode, code))
      .limit(1);
    if (dbMatch.length > 0) return true;
  } catch {
    // Table may not exist in isolated unit tests; fall through to in-memory index
  }

  const memResults = searchUnlocodes(code, undefined, 10);
  return memResults.some((item) => item.location.toUpperCase() === code);
}

/**
 * Trigram / Token Jaccard similarity between two normalized strings
 */
export function calculateSimilarity(str1: string, str2: string): number {
  const norm1 = normalizeString(str1);
  const norm2 = normalizeString(str2);

  if (norm1 === norm2) return 1.0;
  if (!norm1 || !norm2) return 0.0;

  const tokens1 = new Set(norm1.split(" "));
  const tokens2 = new Set(norm2.split(" "));

  let intersection = 0;
  for (const t of tokens1) {
    if (tokens2.has(t)) intersection++;
  }

  const union = new Set([...tokens1, ...tokens2]).size;
  return union === 0 ? 0 : intersection / union;
}

// Helper to resolve caller role for Corporate Group Accounting/Controlling RBAC
export const resolveCallerRole = (request: FastifyRequest): string => {
  if (request.user?.role) {
    return request.user.role;
  }
  if (process.env.NODE_ENV === "test" && request.headers?.["x-user-role"]) {
    return String(request.headers["x-user-role"]).trim();
  }
  return "USER";
};
