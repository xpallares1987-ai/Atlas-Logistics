/**
 * @file einvoicing.ts
 * @description Drizzle ORM SQLite WAL schema of the per-company e-invoicing profile: the inputs the applicability rules need (prior-year VAT turnover and entity kind). One row per company; no value is assumed when absent.
 * @module @atlas/db/schema/einvoicing
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import { sql } from "drizzle-orm";
import { check, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { companies } from "./core/entities.js";

export const einvoicingProfiles = sqliteTable(
  "einvoicing_profiles",
  {
    companyId: text("company_id")
      .primaryKey()
      .references(() => companies.id, { onDelete: "cascade" }),
    /** Prior-year VAT turnover in EUR; NULL until the company enters it. */
    priorYearVatTurnoverEur: real("prior_year_vat_turnover_eur"),
    /** LEGAL_ENTITY | INDIVIDUAL | INCOME_ATTRIBUTION; NULL until entered. */
    entityKind: text("entity_kind"),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedBy: text("updated_by"),
  },
  (table) => [
    check(
      "einvoicing_profiles_turnover_nonnegative",
      sql`${table.priorYearVatTurnoverEur} IS NULL OR ${table.priorYearVatTurnoverEur} >= 0`,
    ),
    check(
      "einvoicing_profiles_entity_kind_enum",
      sql`${table.entityKind} IS NULL OR ${table.entityKind} IN ('LEGAL_ENTITY', 'INDIVIDUAL', 'INCOME_ATTRIBUTION')`,
    ),
  ],
);
