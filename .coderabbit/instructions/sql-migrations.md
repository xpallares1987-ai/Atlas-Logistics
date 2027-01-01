# SQL Migrations Review Guidelines (`drizzle/**/migration.sql`)

When reviewing files matching `drizzle/**/migration.sql`:

- Flag destructive operations (`DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, or `ALTER TABLE` statements that drop data).
- Flag non-nullable column additions that lack a `DEFAULT` value or backfill strategy.
- Verify that foreign keys and `tenant_id` columns have supporting indexes.
- Check for SQLite/PostgreSQL compatibility invariants and WAL/foreign-key constraints defined in the repository ADRs.
