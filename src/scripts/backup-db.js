// backup-db.js
// Backup script for Atlas Logistics SQLite database and environment secrets
// Ensures ACID transactional consistency using WAL checkpointing (PRAGMA wal_checkpoint(TRUNCATE))
// Retention: 14 latest backups, destination configurable via ATLAS_BACKUP_DIR (default G:\Backups\Atlas-Logistics or ./backups)

import { promises as fs, existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@libsql/client";

export const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(SCRIPT_DIR, "../..");

export function isWithinDirectory(parentDir, candidatePath) {
  const resolvedParent = path.resolve(parentDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const relative = path.relative(resolvedParent, resolvedCandidate);
  const isRelativeSafe =
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative));
  return isRelativeSafe && resolvedCandidate.startsWith(resolvedParent);
}

export function resolveWithinRoot(inputPath, label) {
  const resolved = path.resolve(ROOT_DIR, inputPath);

  if (!isWithinDirectory(ROOT_DIR, resolved)) {
    throw new Error(`Invalid ${label} traversal attempt: ${inputPath}`);
  }

  return resolved;
}

export function getSafeDbPath() {
  if (process.env.LOCAL_DB_PATH) {
    return resolveWithinRoot(process.env.LOCAL_DB_PATH, "DB_PATH");
  }
  if (
    process.env.DATABASE_URL &&
    process.env.DATABASE_URL.startsWith("file:")
  ) {
    const rawPath = process.env.DATABASE_URL.replace(/^file:/, "");
    return resolveWithinRoot(rawPath, "DATABASE_URL");
  }
  const devDb = path.resolve(ROOT_DIR, "data/dev.db");
  const prodDb = path.resolve(ROOT_DIR, "data/prod.db");
  const legacyV2Db = path.resolve(ROOT_DIR, "atlas-erp-v2.db");
  const legacyProdDb = path.resolve(ROOT_DIR, "atlas-erp-prod.db");
  if (existsSync(devDb)) return devDb;
  if (existsSync(prodDb)) return prodDb;
  if (existsSync(legacyV2Db)) return legacyV2Db;
  if (existsSync(legacyProdDb)) return legacyProdDb;
  return devDb;
}

export function getSafeBackupDir() {
  if (process.env.ATLAS_BACKUP_DIR) {
    return path.resolve(process.env.ATLAS_BACKUP_DIR);
  }
  if (process.env.BACKUP_DIR) {
    return resolveWithinRoot(process.env.BACKUP_DIR, "BACKUP_DIR");
  }
  if (existsSync("G:\\Mi unidad")) {
    return path.resolve("G:\\Mi unidad\\Backups\\Atlas-Logistics");
  }
  if (existsSync("G:\\My Drive")) {
    return path.resolve("G:\\My Drive\\Backups\\Atlas-Logistics");
  }
  return path.resolve(ROOT_DIR, "backups");
}

export const DB_PATH = getSafeDbPath();
export const BACKUP_DIR = getSafeBackupDir();
export const MAX_BACKUPS = Math.max(
  1,
  parseInt(process.env.MAX_LOCAL_BACKUPS || "14", 10),
);

export async function ensureBackupDir(targetDir = getSafeBackupDir()) {
  try {
    await fs.mkdir(targetDir, { recursive: true });
  } catch (err) {
    console.error("❌ Failed to create backup directory:", err);
    throw err;
  }
}

export function timestamp() {
  const now = new Date();
  return now
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace(/[^a-zA-Z0-9_-]/g, ""); // e.g. 2026-10-23T06-00-00-000Z
}

const SQLITE_MAGIC_HEADER = Buffer.from("SQLite format 3\0", "utf8");

async function assertSqliteDatabaseFile(dbFilePath) {
  const header = Buffer.alloc(SQLITE_MAGIC_HEADER.length);
  let handle = null;
  let bytesRead = 0;
  try {
    handle = await fs.open(dbFilePath, "r");
    ({ bytesRead } = await handle.read(
      header,
      0,
      SQLITE_MAGIC_HEADER.length,
      0,
    ));
  } finally {
    if (handle) {
      await handle.close();
    }
  }
  if (
    bytesRead !== SQLITE_MAGIC_HEADER.length ||
    !header.equals(SQLITE_MAGIC_HEADER)
  ) {
    throw new Error(`File is not a valid SQLite database: ${dbFilePath}`);
  }
}

export async function checkpointDatabase(dbFilePath) {
  if (!existsSync(dbFilePath)) {
    return false;
  }
  let client = null;
  try {
    console.log(
      `🔄 Checkpointing SQLite WAL for: ${path.basename(dbFilePath)}...`,
    );
    client = createClient({ url: `file:${dbFilePath}` });
    await client.execute("PRAGMA busy_timeout = 5000;");
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE);");
    console.log(
      "✓ WAL checkpoint completed (all transactions flushed into main DB).",
    );
    return true;
  } catch (err) {
    console.warn(
      `⚠ WAL checkpoint warning: ${err.message}. Proceeding with backup.`,
    );
    return false;
  } finally {
    if (client) {
      try {
        await client.close();
      } catch {}
    }
  }
}

export async function pruneOldBackups(
  targetDir = getSafeBackupDir(),
  maxToKeep = MAX_BACKUPS,
) {
  try {
    const entries = await fs.readdir(targetDir, { withFileTypes: true });
    const backupItems = [];
    const envBakGroups = new Map();

    for (const entry of entries) {
      const fullPath = path.resolve(targetDir, entry.name);
      const isBackupFolder =
        entry.isDirectory() && entry.name.startsWith("atlas-backup-");
      const isLegacyDbFile =
        entry.isFile() &&
        entry.name.startsWith("atlas-erp-v2-") &&
        entry.name.endsWith(".db");
      const isEnvBakFile =
        entry.isFile() &&
        entry.name.startsWith(".env") &&
        entry.name.endsWith(".bak");

      if (isBackupFolder || isLegacyDbFile) {
        const stats = await fs.stat(fullPath);
        backupItems.push({
          name: entry.name,
          fullPath,
          mtime: stats.mtimeMs,
          isDirectory: entry.isDirectory(),
        });
      } else if (isEnvBakFile) {
        const stats = await fs.stat(fullPath);
        const envMatch = /^(\.env(?:\.[a-z0-9_]+)?)-/i.exec(entry.name);
        const groupKey = envMatch ? envMatch[1] : ".env";
        const list = envBakGroups.get(groupKey) || [];
        list.push({
          name: entry.name,
          fullPath,
          mtime: stats.mtimeMs,
        });
        envBakGroups.set(groupKey, list);
      }
    }

    backupItems.sort((a, b) => b.mtime - a.mtime); // Newest first

    if (backupItems.length > maxToKeep) {
      const toDelete = backupItems.slice(maxToKeep);
      for (const item of toDelete) {
        await fs.rm(item.fullPath, { recursive: true, force: true });
        console.log(
          `🗑️ Pruned old backup (${maxToKeep} retention limit): ${item.name}`,
        );
      }
    }

    for (const groupItems of envBakGroups.values()) {
      groupItems.sort((a, b) => b.mtime - a.mtime);
      if (groupItems.length > maxToKeep) {
        for (const item of groupItems.slice(maxToKeep)) {
          await fs.rm(item.fullPath, { force: true });
          console.log(
            `🗑️ Pruned old env backup (${maxToKeep} retention limit): ${item.name}`,
          );
        }
      }
    }
  } catch (err) {
    console.error("⚠ Failed to prune old backups:", err.message);
  }
}

export async function backup() {
  const targetDir = getSafeBackupDir();
  await ensureBackupDir(targetDir);

  const dbSource = getSafeDbPath();
  const safeTimestamp = timestamp();
  const backupFileName = `atlas-erp-v2-${safeTimestamp}.db`;
  const backupFile = path.resolve(targetDir, backupFileName);

  if (!isWithinDirectory(targetDir, backupFile)) {
    throw new Error("Invalid backup target path");
  }

  try {
    if (existsSync(dbSource)) {
      // Reject non-SQLite/truncated files before opening @libsql/client, which
      // can leak the OS file handle on Windows after SQLITE_NOTADB errors.
      await assertSqliteDatabaseFile(dbSource);
      await checkpointDatabase(dbSource);
      // Use native SQLite VACUUM INTO for 100% ACID snapshot without file-level tearing
      let nativeBackupSuccess = false;
      let vacuumClient = null;
      try {
        vacuumClient = createClient({ url: `file:${dbSource}` });
        await vacuumClient.execute("PRAGMA busy_timeout = 5000;");
        const backupSqlPath = backupFile
          .replace(/\\/g, "/")
          .replace(/'/g, "''");
        await vacuumClient.execute(`VACUUM INTO '${backupSqlPath}';`);
        nativeBackupSuccess = true;
        console.log(
          `✅ Database snapshot created via native SQLite VACUUM INTO: ${backupFile}`,
        );
      } catch (vacuumErr) {
        // No hot file-copy fallback: copying a live WAL database can tear it
        // (ADR-0021). A failed snapshot is a failed backup.
        throw new Error(`VACUUM INTO snapshot failed: ${vacuumErr.message}`);
      } finally {
        if (vacuumClient) {
          try {
            await vacuumClient.close();
          } catch {}
        }
      }

      if (!nativeBackupSuccess) {
        throw new Error("VACUUM INTO snapshot did not complete");
      }
    } else {
      throw new Error(`Database not found at ${dbSource}; nothing to back up`);
    }

    // Environment files hold secrets and are not copied into backups (which
    // may sit in a synced cloud folder). Keep them in a secrets manager.

    await pruneOldBackups(targetDir, MAX_BACKUPS);
    console.log(`\n🎉 Backup completed successfully: ${backupFile}`);
    return backupFile;
  } catch (err) {
    console.error("❌ Backup failed:", err);
    throw err;
  }
}

// Run backup if executed directly
if (
  process.argv[1] &&
  (process.argv[1].endsWith("backup-db.js") ||
    process.argv[1].endsWith("backup-db.ts") ||
    process.argv[1].endsWith("backup-db"))
) {
  backup()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("❌ Backup failed:", err);
      process.exit(1);
    });
}
