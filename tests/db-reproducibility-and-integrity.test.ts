/**
 * @file db-reproducibility-and-integrity.test.ts
 * @description Automated CI contract test verifying sequential SQLite migrations, foreign key integrity, and fresh reproducibility.
 * @module @atlas/tests/db-reproducibility-and-integrity
 * @see {@link docs/reference/database-schema-full-inventory-and-relational-map.md}
 */

import { describe, it, expect, afterAll } from "vitest";
import { client } from "../src/db/index.js";
import { runMigrations } from "../src/db/migrate.js";
import { createClient } from "@libsql/client";
import { readMigrationFiles } from "drizzle-orm/migrator";
import fs from "node:fs";
import path from "node:path";

describe("Database Integrity, DDL Parity & Migration Reproducibility Contract", () => {
  const scratchDbPath = "./data/test-scratch-reproducibility.db";
  const upgradeDbPath = "./data/test-scratch-upgrade.db";
  const rebuildDbPath = "./data/test-scratch-rebuild.db";

  afterAll(async () => {
    // Clean up temporary test databases and WAL files
    for (const p of [scratchDbPath, upgradeDbPath, rebuildDbPath]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
        if (fs.existsSync(`${p}-wal`)) fs.unlinkSync(`${p}-wal`);
        if (fs.existsSync(`${p}-shm`)) fs.unlinkSync(`${p}-shm`);
      } catch {
        // Ignored
      }
    }
  });

  it("verifies Drizzle migration folder snapshots exist and are well-formed", () => {
    const drizzleDir = path.resolve("./drizzle");
    expect(fs.existsSync(drizzleDir)).toBe(true);

    const migrationDirs = fs
      .readdirSync(drizzleDir)
      .filter((f) => fs.statSync(path.join(drizzleDir, f)).isDirectory());

    expect(migrationDirs.length).toBeGreaterThanOrEqual(30);

    for (const dir of migrationDirs) {
      const migrationFile = path.join(drizzleDir, dir, "migration.sql");
      expect(
        fs.existsSync(migrationFile),
        `Migration snapshot file missing in folder '${dir}'`,
      ).toBe(true);
      const sqlContent = fs.readFileSync(migrationFile, "utf8");
      expect(sqlContent.length).toBeGreaterThan(0);
    }
  });

  it("verifies PRAGMA integrity_check passes with 'ok' on active database", async () => {
    const res = await client.execute("PRAGMA integrity_check;");
    expect(res.rows.length).toBe(1);
    const row = res.rows[0] as any;
    const status = row.integrity_check || Object.values(row)[0];
    expect(status).toBe("ok");
  }, 60000);

  it("verifies PRAGMA foreign_key_check reports zero violations across all 237 tables", async () => {
    const res = await client.execute("PRAGMA foreign_key_check;");
    if (res.rows.length > 0) {
      console.error("Detected foreign key violations:", res.rows);
    }
    expect(res.rows.length).toBe(0);
  });

  it("verifies operational table count matches canonical schema inventory", async () => {
    const res = await client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle_%' ORDER BY name;",
    );
    const tables = res.rows.map((r: any) => String(r.name));
    // 324 operational domain tables (+ 1 __drizzle_migrations table = 325 total physical tables)
    expect(tables.length).toBe(324);
    expect(tables).toContain("einvoicing_documents");
    expect(tables).toContain("einvoicing_outbox");
    expect(tables).toContain("einvoicing_status_events");

    // Assert canonical core bounded context tables exist
    expect(tables).toContain("companies");
    expect(tables).toContain("consolidation_capacity_units");
    expect(tables).toContain("consolidation_master_costs");
    expect(tables).toContain("consolidation_cost_allocations");
    expect(tables).toContain("ar_dunning_notices");
    expect(tables).toContain("engine_evaluations");
    expect(tables).toContain("users");
    expect(tables).toContain("api_keys");
    expect(tables).toContain("user_passkeys");
    expect(tables).toContain("user_totp_credentials");
    expect(tables).toContain("auth_audit_logs");
    expect(tables).toContain("branch_offices");
    expect(tables).toContain("departments");
    expect(tables).toContain("financial_clearing_entries");
    expect(tables).toContain("banking_transmissions");
    expect(tables).toContain("bank_statement_entries");
    expect(tables).toContain("bilateral_netting_cycles");
    expect(tables).toContain("cass_reconciliation_batches");
    expect(tables).toContain("cass_reconciliation_items");
    expect(tables).toContain("user_station_assignments");
    expect(tables).toContain("roles");
    expect(tables).toContain("permissions");
    expect(tables).toContain("carrier_allocation_contracts");
    expect(tables).toContain("addresses");
    expect(tables).toContain("shipments");
    expect(tables).toContain("container_iso_types");
    expect(tables).toContain("shipment_containers");
    expect(tables).toContain("containers");
    expect(tables).toContain("demurrage_accruals");
    expect(tables).toContain("carrier_services");
    expect(tables).toContain("vessels");
    expect(tables).toContain("voyages");
    expect(tables).toContain("port_calls");
    expect(tables).toContain("customs_clearances");
    expect(tables).toContain("customs_clearance_shipments");
    expect(tables).toContain("customs_disbursements");
    expect(tables).toContain("air_cargo_messages");
    expect(tables).toContain("agent_clearing_ledger");
    expect(tables).toContain("spot_rate_requests");
    expect(tables).toContain("spot_carrier_bids");
    expect(tables).toContain("dynamic_fuel_indexes");
    expect(tables).toContain("spot_rate_surcharges");
    expect(tables).toContain("op_intelligence_cockpit_items_v2");
    expect(tables).toContain("shipment_exec_shipments_v2");
    expect(tables).toContain("dcsa_event_subscriptions");
    expect(tables).toContain("edifact_message_types");
    expect(tables).toContain("uncefact_xml_schemas");
    expect(tables).toContain("unece_transport_statistics");
  });

  it("proves complete migration reproducibility on a fresh SQLite database from scratch", async () => {
    // Ensure clean slate
    if (fs.existsSync(scratchDbPath)) fs.unlinkSync(scratchDbPath);

    const scratchClient = createClient({
      url: `file:${scratchDbPath}`,
    });

    await scratchClient.execute("PRAGMA journal_mode = WAL;");
    await scratchClient.execute("PRAGMA foreign_keys = ON;");
    await scratchClient.execute("PRAGMA busy_timeout = 5000;");

    // Execute full sequential migrations
    await runMigrations(scratchClient, `file:${scratchDbPath}`);

    // Verify integrity of fresh database
    const integrityRes = await scratchClient.execute("PRAGMA integrity_check;");
    const status =
      (integrityRes.rows[0] as any).integrity_check ||
      Object.values(integrityRes.rows[0])[0];
    expect(status).toBe("ok");

    // Verify foreign key integrity of fresh database
    const fkRes = await scratchClient.execute("PRAGMA foreign_key_check;");
    expect(fkRes.rows.length).toBe(0);

    // Verify tables were created (324 domain tables)
    const tablesRes = await scratchClient.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle_%' ORDER BY name;",
    );
    expect(tablesRes.rows.length).toBe(324);
  }, 30000);

  it("proves forward migration upgrade continuity and data preservation from an earlier baseline snapshot (E4 verification)", async () => {
    // Ensure clean slate
    if (fs.existsSync(upgradeDbPath)) fs.unlinkSync(upgradeDbPath);

    const upgradeClient = createClient({
      url: `file:${upgradeDbPath}`,
    });

    await upgradeClient.execute("PRAGMA journal_mode = WAL;");
    await upgradeClient.execute("PRAGMA foreign_keys = ON;");
    await upgradeClient.execute("PRAGMA busy_timeout = 5000;");

    // 1. Setup __drizzle_migrations table
    await upgradeClient.execute(`
      CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        hash text NOT NULL,
        created_at numeric,
        name text,
        applied_at TEXT
      );
    `);

    // 2. Apply only the first 30 historical migrations (simulating an existing pre-governance production database)
    const migrations = readMigrationFiles({ migrationsFolder: "./drizzle" });
    const baselineMigrations = migrations.slice(0, 30);
    expect(baselineMigrations.length).toBe(30);

    for (const m of baselineMigrations) {
      for (const rawStmt of m.sql) {
        const stmt = rawStmt.trim();
        if (!stmt) continue;
        try {
          await upgradeClient.execute(stmt);
        } catch (e: any) {
          const msg = e?.message || String(e);
          if (
            msg.includes("duplicate column name") ||
            msg.includes("already exists")
          )
            continue;
          throw e;
        }
      }
      await upgradeClient.execute({
        sql: `INSERT INTO "__drizzle_migrations" ("hash", "created_at", "name", "applied_at") VALUES (?, ?, ?, ?)`,
        args: [m.hash, m.folderMillis, m.name, new Date().toISOString()],
      });
    }

    // 3. Insert baseline data (companies, users) to simulate historical active usage
    await upgradeClient.execute({
      sql: `INSERT INTO "companies" ("id", "name", "created_at") VALUES (?, ?, ?)`,
      args: [
        "comp-upgrade-test",
        "Historical Shipping Corp",
        new Date().toISOString(),
      ],
    });

    await upgradeClient.execute({
      sql: `INSERT INTO "users" ("id", "company_id", "email", "role", "created_at") VALUES (?, ?, ?, ?, ?)`,
      args: [
        "usr-upgrade-test",
        "comp-upgrade-test",
        "upgrade@atlas.test",
        "FORWARDER",
        Math.floor(Date.now() / 1000),
      ],
    });

    // Verify baseline state
    const preCount = await upgradeClient.execute(
      "SELECT count(*) as c FROM companies WHERE id = 'comp-upgrade-test';",
    );
    expect(Number((preCount.rows[0] as any).c)).toBe(1);

    // 4. Now execute runMigrations against the historical database to simulate forward upgrade to latest
    await runMigrations(upgradeClient, `file:${upgradeDbPath}`);

    // 5. Verify data preservation
    const postCount = await upgradeClient.execute(
      "SELECT name FROM companies WHERE id = 'comp-upgrade-test';",
    );
    expect(postCount.rows.length).toBe(1);
    expect(String((postCount.rows[0] as any).name)).toBe(
      "Historical Shipping Corp",
    );

    const postUser = await upgradeClient.execute(
      "SELECT email FROM users WHERE id = 'usr-upgrade-test';",
    );
    expect(postUser.rows.length).toBe(1);
    expect(String((postUser.rows[0] as any).email)).toBe("upgrade@atlas.test");

    // 6. Verify integrity & foreign keys on upgraded database
    const integrityRes = await upgradeClient.execute("PRAGMA integrity_check;");
    const status =
      (integrityRes.rows[0] as any).integrity_check ||
      Object.values(integrityRes.rows[0])[0];
    expect(status).toBe("ok");

    const fkRes = await upgradeClient.execute("PRAGMA foreign_key_check;");
    expect(fkRes.rows.length).toBe(0);

    // 7. Verify all 324 domain tables exist after forward upgrade
    const tablesRes = await upgradeClient.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle_%' ORDER BY name;",
    );
    expect(tablesRes.rows.length).toBe(324);

    // 8. Verify all Drizzle migrations are recorded in __drizzle_migrations
    const migCount = await upgradeClient.execute(
      "SELECT count(*) as c FROM __drizzle_migrations;",
    );
    expect(Number((migCount.rows[0] as any).c)).toBe(migrations.length);
  }, 45000);
  it("keeps populated shipment-file children through the phase 2 shipment_files rebuild (ADR 0091)", async () => {
    if (fs.existsSync(rebuildDbPath)) fs.unlinkSync(rebuildDbPath);
    const rebuildClient = createClient({ url: `file:${rebuildDbPath}` });
    await rebuildClient.execute("PRAGMA journal_mode = WAL;");
    await rebuildClient.execute("PRAGMA foreign_keys = ON;");
    await rebuildClient.execute("PRAGMA busy_timeout = 5000;");
    await rebuildClient.execute(`
      CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        hash text NOT NULL,
        created_at numeric,
        name text,
        applied_at TEXT
      );
    `);

    // 1. Apply every migration before the phase 2 one (local helper: the
    // production runner has no "stop at" option).
    const migrations = readMigrationFiles({ migrationsFolder: "./drizzle" });
    const phase2Index = migrations.findIndex((m) =>
      m.name.endsWith("_shipment_file_phase_2"),
    );
    expect(phase2Index).toBeGreaterThan(0);
    for (const m of migrations.slice(0, phase2Index)) {
      for (const rawStmt of m.sql) {
        const stmt = rawStmt.trim();
        if (stmt) await rebuildClient.execute(stmt);
      }
      await rebuildClient.execute({
        sql: `INSERT INTO "__drizzle_migrations" ("hash", "created_at", "name", "applied_at") VALUES (?, ?, ?, ?)`,
        args: [m.hash, m.folderMillis, m.name, new Date().toISOString()],
      });
    }

    // 2. A populated file: parents first, then one row in every child table.
    const t = Math.floor(Date.now() / 1000);
    const inserts: Array<[string, unknown[]]> = [
      [
        `INSERT INTO companies (id, name, created_at) VALUES ('test_rb_co', 'Test Rebuild Co', ?)`,
        [t],
      ],
      [
        `INSERT INTO purchase_orders (id, buyer_id, supplier_id, po_number, incoterm, expected_cargo_ready_date) VALUES ('test_rb_po', 'test_rb_co', 'test_rb_co', 'PO-RB-1', 'FOB', '2026-12-01')`,
        [],
      ],
      [
        `INSERT INTO shipment_files (id, company_id, file_number, user_role, primary_mode) VALUES ('test_rb_file', 'test_rb_co', 'FILE-RB-1', 'SELLER', 'SEA')`,
        [],
      ],
      [
        `INSERT INTO file_phase_segments (id, file_id, segment_code, sequence) VALUES ('test_rb_seg1', 'test_rb_file', 'ORIGIN_LOADING', 1), ('test_rb_seg2', 'test_rb_file', 'MAIN_CARRIAGE', 2)`,
        [],
      ],
      [
        `INSERT INTO file_milestones (id, file_id, segment_id, scope_type, code, owner_side) VALUES ('test_rb_ms1', 'test_rb_file', 'test_rb_seg1', 'SEGMENT', 'LOADED', 'SELLER'), ('test_rb_ms2', 'test_rb_file', 'test_rb_seg2', 'SEGMENT', 'DEPARTED', 'SELLER')`,
        [],
      ],
      [
        `INSERT INTO file_milestone_estimates (id, milestone_id, estimated_at, source) VALUES ('test_rb_est1', 'test_rb_ms1', ?, 'MANUAL')`,
        [t],
      ],
      [
        `INSERT INTO file_links (id, file_id, company_id, link_role, purchase_order_id) VALUES ('test_rb_link1', 'test_rb_file', 'test_rb_co', 'PURCHASE_ORDER', 'test_rb_po')`,
        [],
      ],
    ];
    for (const [sql, args] of inserts) {
      await rebuildClient.execute({ sql, args: args as number[] });
    }
    const children = [
      "file_phase_segments",
      "file_milestones",
      "file_milestone_estimates",
      "file_links",
    ];
    const countOf = async (table: string) =>
      Number(
        (
          await rebuildClient.execute(
            `SELECT count(*) AS c FROM ${table} WHERE ${table === "file_milestone_estimates" ? "milestone_id IN (SELECT id FROM file_milestones WHERE file_id = 'test_rb_file')" : "file_id = 'test_rb_file'"}`,
          )
        ).rows[0]!.c,
      );
    const before: Record<string, number> = {};
    for (const table of children) before[table] = await countOf(table);
    expect(before).toEqual({
      file_phase_segments: 2,
      file_milestones: 2,
      file_milestone_estimates: 1,
      file_links: 1,
    });

    // 3. Apply the remaining migrations (phase 2 rebuilds shipment_files).
    await runMigrations(rebuildClient, `file:${rebuildDbPath}`);

    // 4. Children survive the rebuild's DROP TABLE (no ON DELETE CASCADE fired).
    for (const table of children) {
      expect(await countOf(table), table).toBe(before[table]);
    }
    const fileRes = await rebuildClient.execute(
      "SELECT id FROM shipment_files WHERE id = 'test_rb_file'",
    );
    expect(fileRes.rows.length).toBe(1);
    const fkRes = await rebuildClient.execute("PRAGMA foreign_key_check;");
    expect(fkRes.rows.length).toBe(0);
  }, 45000);
});
