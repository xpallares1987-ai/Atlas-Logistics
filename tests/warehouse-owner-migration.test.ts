/**
 * @file warehouse-owner-migration.test.ts
 * @description Checks the migration that gives warehouse stock and fulfillment
 * orders an owner company: existing rows keep their data, rows whose customer
 * name matches a company go to that company, and every other row goes to the
 * operator company, so no customer gains rows by the change.
 * @module @atlas/tests/warehouse-owner-migration
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { describe, it, expect, afterAll } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { readMigrationFiles } from "drizzle-orm/migrator";
import fs from "node:fs";

const DB_PATH = "./data/test-scratch-warehouse-owner.db";
const MIGRATION_TAG = "warehouse_owner_company";

async function apply(client: Client, statements: string[]): Promise<void> {
  for (const raw of statements) {
    const stmt = raw.trim();
    if (stmt) await client.execute(stmt);
  }
}

async function removeDb(): Promise<void> {
  for (const p of [
    DB_PATH,
    `${DB_PATH}-wal`,
    `${DB_PATH}-shm`,
    `${DB_PATH}-journal`,
  ]) {
    if (!fs.existsSync(p)) continue;
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        fs.unlinkSync(p);
        break;
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err
            ? String((err as { code?: unknown }).code)
            : "";
        if ((code === "EBUSY" || code === "EPERM") && attempt < 14) {
          await new Promise((resolve) => setTimeout(resolve, 35));
          continue;
        }
        throw err;
      }
    }
  }
}

describe("Warehouse owner company migration (ADR 0076)", () => {
  afterAll(async () => {
    await removeDb();
  });

  it("backfills company_id from the customer name, else the operator company", async () => {
    await removeDb();
    const client = createClient({ url: `file:${DB_PATH}` });
    try {
      await client.execute("PRAGMA foreign_keys = ON;");

      const migrations = readMigrationFiles({ migrationsFolder: "./drizzle" });
      const index = migrations.findIndex((m) =>
        m.sql.join("\n").includes("__new_warehouse_inventory"),
      );
      expect(index, `migration ${MIGRATION_TAG} not found`).toBeGreaterThan(0);

      for (const m of migrations.slice(0, index)) await apply(client, m.sql);

      await client.execute(
        "INSERT OR IGNORE INTO companies (id, name) VALUES ('c-1', 'Atlas Operator'), ('test_wh_cust', 'Acme Retail SL');",
      );
      await client.execute(
        "INSERT INTO locations (id, name, type) VALUES ('test_wh_loc', 'Test DC', 'WAREHOUSE');",
      );
      await client.execute(`INSERT INTO warehouse_inventory
      (id, location_id, customer, item_description, quantity, weight)
      VALUES ('test_inv_match', 'test_wh_loc', '  acme retail sl ', 'Pallets', 4, 10.5),
             ('test_inv_other', 'test_wh_loc', 'Unknown Buyer', 'Boxes', 2, NULL),
             ('test_inv_null', 'test_wh_loc', NULL, 'Drums', 1, NULL);`);
      await client.execute(`INSERT INTO orders (id, customer_name, total_amount)
      VALUES ('test_ord_match', 'Acme Retail SL', 120.5),
             ('test_ord_other', 'Somebody Else', NULL);`);
      await client.execute(
        "INSERT INTO fulfillment_tasks (id, order_id) VALUES ('test_task_1', 'test_ord_match');",
      );

      for (const m of migrations.slice(index)) await apply(client, m.sql);

      const inventory = await client.execute(
        "SELECT id, company_id, quantity, weight FROM warehouse_inventory ORDER BY id;",
      );
      expect(
        inventory.rows.map((r) => [r.id, r.company_id, r.quantity, r.weight]),
      ).toEqual([
        ["test_inv_match", "test_wh_cust", 4, 10.5],
        ["test_inv_null", "c-1", 1, null],
        ["test_inv_other", "c-1", 2, null],
      ]);

      const orders = await client.execute(
        "SELECT id, company_id, total_amount FROM orders ORDER BY id;",
      );
      expect(
        orders.rows.map((r) => [r.id, r.company_id, r.total_amount]),
      ).toEqual([
        ["test_ord_match", "test_wh_cust", 120.5],
        ["test_ord_other", "c-1", null],
      ]);

      const tasks = await client.execute(
        "SELECT order_id FROM fulfillment_tasks WHERE id = 'test_task_1';",
      );
      expect(tasks.rows[0]?.order_id).toBe("test_ord_match");

      const fk = await client.execute("PRAGMA foreign_key_check;");
      expect(fk.rows).toEqual([]);

      const occupancy = await client.execute(
        "SELECT total_items FROM warehouse_occupancy WHERE id = 'test_wh_loc';",
      );
      expect(occupancy.rows[0]?.total_items).toBe(7);

      await expect(
        client.execute(
          "INSERT INTO orders (id, customer_name) VALUES ('test_ord_ownerless', 'X');",
        ),
      ).rejects.toThrow(/NOT NULL/);
    } finally {
      await client.close();
    }
  }, 60000);
});
