/**
 * @file remediation.seed.ts
 * @description Orchestrator for deterministic database remediation seeding across empty, sparse, and backfilled tables.
 * @module @atlas/backend/db/seeds/remediation
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { seedEmptyTables } from "./remediation/empty-tables.js";
import { enrichSparseTables } from "./remediation/sparse-tables.js";
import { backfillNullForeignKeys } from "./remediation/foreign-key-backfill.js";

/**
 * Execute all deterministic remediation seed stages idempotently.
 */
export async function seedDatabaseRemediation(): Promise<void> {
  await seedEmptyTables();
  await enrichSparseTables();
  await backfillNullForeignKeys();
}
