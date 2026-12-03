-- Restore the composite index declared in src/db/schema/operations.ts.
-- Migration 20261114004658_catalogs_and_governance rebuilt customs_declarations
-- (create _new, copy, drop, rename) without recreating it, so freshly migrated
-- databases were missing it. The SCM outbox bus then tried to create it lazily
-- on its first publish, which fails with SQLITE_BUSY when that publish runs
-- inside a db.transaction.
CREATE INDEX IF NOT EXISTS `customs_decl_shipment_created_idx` ON `customs_declarations` (`shipment_id`,`created_at`);
