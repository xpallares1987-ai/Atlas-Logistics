/**
 * @file file-link-candidates.service.ts
 * @description Tenant-safe search of records a shipment file can link to
 * (spec 6.6). Uses the same per-type predicates as the link check, so every
 * candidate returned can be linked.
 * @module @atlas/modules/shipment-files/file-link-candidates
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { fileLinks } from "../../db/schema/index.js";
import { loadFileForCaller } from "./file-milestones.service.js";
import {
  linkTargetPredicate,
  type LinkTargetType,
} from "./file-link-ownership.js";
import {
  FileDomainError,
  type FileCaller,
  type LinkCandidatesQuery,
} from "./shipment-files.schemas.js";

// ==== 1. TYPES ====

export interface LinkCandidate {
  id: string;
  label: string;
  sublabel: string | null;
  alreadyLinked: boolean;
}

/** Hard cap on the page size (ruling 4). */
const MAX_LIMIT = 50;

// ==== 2. HELPERS ====

/**
 * Escapes LIKE wildcards so user text matches literally: `\` first, then `%`
 * and `_`. Pair with `ESCAPE '\'`.
 */
export function escapeLike(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

// ==== 3. SEARCH ====

/**
 * Lists up to `limit` (max 50) records of one type the file's company owns,
 * newest first, optionally filtered by a case-insensitive "contains" on the
 * display number.
 * @throws FileDomainError NOT_FOUND (foreign file), LINK_TYPE_OPERATOR_ONLY (AWB, tenant caller).
 */
export async function listLinkCandidates(
  fileId: string,
  query: LinkCandidatesQuery,
  caller: FileCaller,
): Promise<{ items: LinkCandidate[] }> {
  const file = await loadFileForCaller(db, caller, fileId);
  const type: LinkTargetType =
    query.type === "HOUSE_SHIPMENT" ? "SHIPMENT" : query.type;
  const target = linkTargetPredicate(type, file.companyId, caller.isSuperAdmin);
  if (!target) throw new FileDomainError("LINK_TYPE_OPERATOR_ONLY", 403);

  const limit = Math.min(Math.max(query.limit, 1), MAX_LIMIT);
  const text = query.q?.trim();
  const match = text
    ? sql`lower(${target.label}) LIKE ${`%${escapeLike(text.toLowerCase())}%`} ESCAPE '\\'`
    : undefined;

  const rows = await db
    .select({
      id: sql<string>`${target.idColumn}`,
      label: target.label,
      sublabel: target.sublabel,
    })
    .from(target.table)
    .where(and(target.where, match))
    .orderBy(desc(target.createdAtColumn), desc(target.idColumn))
    .limit(limit);

  const linked = new Set(
    (
      await db
        .select({ id: sql<string>`${target.linkColumn}` })
        .from(fileLinks)
        .where(and(eq(fileLinks.fileId, fileId), isNotNull(target.linkColumn)))
    ).map((r) => r.id),
  );

  return {
    items: rows.map((r) => ({
      id: r.id,
      label: r.label,
      sublabel: r.sublabel ?? null,
      alreadyLinked: linked.has(r.id),
    })),
  };
}
