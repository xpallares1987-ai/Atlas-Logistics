/**
 * @file pooled-connection-pragmas.test.ts
 * @description ADR-0009: busy_timeout and foreign_keys must hold on every pooled
 * libSQL connection, including the extra one opened while a transaction holds the first.
 */

import { describe, it, expect, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  createConfiguredSqliteClient,
  ensureSqlitePragmas,
  SQLITE_BUSY_TIMEOUT_MS,
} from "../index.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pragmas-"));
const client = createConfiguredSqliteClient(`file:${path.join(dir, "p.db")}`);

afterAll(() => {
  client.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("pooled connection PRAGMAs", () => {
  it("keeps busy_timeout and foreign_keys on a second connection", async () => {
    await ensureSqlitePragmas(client);
    const tx = await client.transaction("write");
    try {
      // The transaction holds the first connection, so this runs on another.
      const busy = await client.execute("PRAGMA busy_timeout");
      const fk = await client.execute("PRAGMA foreign_keys");
      expect(Object.values(busy.rows[0])[0]).toBe(SQLITE_BUSY_TIMEOUT_MS);
      expect(Object.values(fk.rows[0])[0]).toBe(1);
    } finally {
      await tx.rollback();
    }
  });
});
