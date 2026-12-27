import crypto from "crypto";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import {
  backup,
  ensureBackupDir,
  getSafeBackupDir,
  getSafeDbPath,
  isWithinDirectory,
  resolveWithinRoot,
} from "./backup-db.js";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..");

async function rmWithRetry(
  targetPath: string,
  options: { recursive?: boolean; force?: boolean } = {},
): Promise<void> {
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      await fs.rm(targetPath, options);
      return;
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: unknown }).code)
          : "";
      if (
        (code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY") &&
        attempt < 14
      ) {
        await new Promise((resolve) => setTimeout(resolve, 35));
        continue;
      }
      throw err;
    }
  }
}

describe("Database Backup & Pruning Utility", () => {
  let originalCwd: string;
  let originalEnv: Record<string, string | undefined>;
  let testBackupDir: string;
  let testDbPath: string;

  beforeEach(async () => {
    originalCwd = process.cwd();
    originalEnv = {
      ATLAS_BACKUP_DIR: process.env.ATLAS_BACKUP_DIR,
      BACKUP_DIR: process.env.BACKUP_DIR,
      LOCAL_DB_PATH: process.env.LOCAL_DB_PATH,
      MAX_LOCAL_BACKUPS: process.env.MAX_LOCAL_BACKUPS,
    };
    const runId = crypto.randomUUID().slice(0, 8);
    delete process.env.ATLAS_BACKUP_DIR;
    process.env.BACKUP_DIR = `backups-test-${runId}`;
    process.env.LOCAL_DB_PATH = `atlas-erp-test-${runId}.db`;
    process.env.MAX_LOCAL_BACKUPS = "3";
    testBackupDir = getSafeBackupDir();
    testDbPath = getSafeDbPath();

    for (const suffix of ["", "-wal", "-shm"]) {
      await rmWithRetry(`${testDbPath}${suffix}`, { force: true });
    }

    const seedClient = createClient({ url: `file:${testDbPath}` });
    try {
      await seedClient.execute(
        "CREATE TABLE IF NOT EXISTS backup_probe (id INTEGER PRIMARY KEY, v TEXT)",
      );
      await seedClient.execute("INSERT INTO backup_probe (v) VALUES ('ok')");
    } finally {
      await seedClient.close();
    }
    await fs.mkdir(testBackupDir, { recursive: true });
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    for (const [key, val] of Object.entries(originalEnv)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        await rmWithRetry(`${testDbPath}${suffix}`, { force: true });
      } catch {}
    }
    try {
      await rmWithRetry(testBackupDir, { recursive: true, force: true });
    } catch {}
  });

  it("ensureBackupDir should create directory without error", async () => {
    await expect(ensureBackupDir()).resolves.not.toThrow();
  });

  it("should reject directory traversal in BACKUP_DIR", () => {
    process.env.BACKUP_DIR = "../../outside-backups";
    expect(() => getSafeBackupDir()).toThrow(
      "Invalid BACKUP_DIR traversal attempt",
    );
  });

  it("should reject directory traversal in LOCAL_DB_PATH", () => {
    process.env.LOCAL_DB_PATH = "../../outside.db";
    expect(() => getSafeDbPath()).toThrow("Invalid DB_PATH traversal attempt");
  });

  it("should resolve BACKUP_DIR from the repository root regardless of caller cwd", async () => {
    const callerDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "atlas-backup-caller-"),
    );

    try {
      process.chdir(callerDir);

      expect(getSafeBackupDir()).toBe(testBackupDir);
    } finally {
      process.chdir(originalCwd);
      await fs.rm(callerDir, { recursive: true, force: true });
    }
  });

  it("backup fails instead of writing a placeholder when the database is missing", async () => {
    process.env.LOCAL_DB_PATH = `atlas-erp-missing-${crypto.randomUUID().slice(0, 8)}.db`;
    await expect(backup()).rejects.toThrow("Database not found");
  });

  it("backup refuses a file that is not a SQLite database", async () => {
    process.env.LOCAL_DB_PATH = `atlas-erp-corrupt-${crypto.randomUUID().slice(0, 8)}.db`;
    const corruptPath = getSafeDbPath();
    await fs.writeFile(corruptPath, "not a sqlite database");
    try {
      await expect(backup()).rejects.toThrow("not a valid SQLite database");
    } finally {
      await rmWithRetry(corruptPath, { force: true });
    }
  });

  it("backup refuses a truncated file shorter than the SQLite header", async () => {
    process.env.LOCAL_DB_PATH = `atlas-erp-truncated-${crypto.randomUUID().slice(0, 8)}.db`;
    const truncatedPath = getSafeDbPath();
    await fs.writeFile(truncatedPath, "SQLite");
    try {
      await expect(backup()).rejects.toThrow("not a valid SQLite database");
    } finally {
      await rmWithRetry(truncatedPath, { force: true });
    }
  });

  it("backup should create a copy of the database", async () => {
    const backupFilePath = await backup();
    expect(backupFilePath).toBeDefined();

    const files = await fs.readdir(testBackupDir);
    const fileName = path.basename(backupFilePath);
    expect(files).toContain(fileName);
    expect(
      files.some((f) => f.startsWith("atlas-erp-v2-") && f.endsWith(".db")),
    ).toBe(true);
  });
});

describe("isWithinDirectory", () => {
  const parent = path.resolve(REPO_ROOT, "backups-test");

  it("returns true for the directory itself", () => {
    expect(isWithinDirectory(parent, parent)).toBe(true);
  });

  it("returns true for a nested descendant path", () => {
    const nested = path.resolve(parent, "nested", "deep", "file.db");
    expect(isWithinDirectory(parent, nested)).toBe(true);
  });

  it("returns false for a parent traversal path", () => {
    const outside = path.resolve(parent, "..", "outside.db");
    expect(isWithinDirectory(parent, outside)).toBe(false);
  });

  it("returns false for a sibling directory sharing a name prefix", () => {
    // "backups-test-evil" is not inside "backups-test" despite the shared prefix
    const sibling = `${parent}-evil`;
    expect(isWithinDirectory(parent, sibling)).toBe(false);
  });

  it("returns false for an unrelated absolute path", () => {
    const unrelated = path.resolve(os.tmpdir(), "outside-root.db");
    expect(isWithinDirectory(parent, unrelated)).toBe(false);
  });
});

describe("resolveWithinRoot", () => {
  it("resolves a safe nested relative path within the repo root", () => {
    const resolved = resolveWithinRoot(
      path.join("backups-test", "nested", "dir"),
      "TEST_PATH",
    );
    expect(resolved).toBe(
      path.resolve(REPO_ROOT, "backups-test", "nested", "dir"),
    );
  });

  it("rejects a relative traversal path (../..)", () => {
    expect(() => resolveWithinRoot("../../etc/passwd", "TEST_PATH")).toThrow(
      "Invalid TEST_PATH traversal attempt",
    );
  });

  it("rejects an absolute path outside the repo root", () => {
    const outsideAbsolute = path.resolve(os.tmpdir(), "outside-root.db");
    expect(() => resolveWithinRoot(outsideAbsolute, "TEST_PATH")).toThrow(
      "Invalid TEST_PATH traversal attempt",
    );
  });

  it("accepts an absolute path that is within the repo root", () => {
    const insideAbsolute = path.resolve(REPO_ROOT, "backups-test", "in.db");
    expect(resolveWithinRoot(insideAbsolute, "TEST_PATH")).toBe(insideAbsolute);
  });

  it("rejects a leading-dot directory name (conservative '..' prefix check)", () => {
    // isWithinDirectory flags any relative path starting with ".." as
    // escaping the root, so literal names like "..backups" are also
    // rejected even though they don't actually traverse upward.
    expect(() => resolveWithinRoot("..backups", "TEST_PATH")).toThrow(
      "Invalid TEST_PATH traversal attempt",
    );
  });

  it("rejects a leading-dot name whose resolved path still escapes the root", () => {
    const escapingPath = path.join("..backups", "..", "..", "outside");
    expect(() => resolveWithinRoot(escapingPath, "TEST_PATH")).toThrow(
      "Invalid TEST_PATH traversal attempt",
    );
  });
});
