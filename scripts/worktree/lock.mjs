/**
 * @file lock.mjs
 * @description Exclusive lock for prune.mjs --apply. The lock is an open SQLite exclusive
 * transaction on `<git-common-dir>/prune-worktrees.lock.db`, so the operating system frees it
 * when the owner exits or is killed. The file itself stays on disk (empty) and means nothing:
 * there is no pid to go stale and no takeover to race.
 * @module scripts/worktree/lock
 * @see scripts/worktree/prune.mjs
 */

import { DatabaseSync } from "node:sqlite";

export const LOCK_NAME = "prune-worktrees.lock.db";

/** SQLite primary result code for "another connection holds the lock". */
const SQLITE_BUSY = 5;

/**
 * Tries to take the lock. Waits up to one second, because simultaneous attempts can briefly
 * block each other before one of them wins.
 *
 * @param {string} lockPath Absolute path of the lock file.
 * @returns {{ acquired: boolean, path: string, db: DatabaseSync | null }} Result; db holds the lock while open.
 * @throws {Error} When the lock file cannot be used for any reason other than being held.
 */
export function acquireLock(lockPath) {
  const db = new DatabaseSync(lockPath);
  try {
    db.exec("PRAGMA busy_timeout = 1000");
    db.exec("BEGIN EXCLUSIVE");
    return { acquired: true, path: lockPath, db };
  } catch (error) {
    db.close();
    if (error.errcode === SQLITE_BUSY) return { acquired: false, path: lockPath, db: null };
    throw error;
  }
}

/**
 * Releases a lock this process acquired. Does nothing for a lock that was not acquired.
 *
 * @param {{ acquired: boolean, db: DatabaseSync | null } | null} lock Result of acquireLock.
 * @returns {void}
 */
export function releaseLock(lock) {
  if (lock?.acquired) lock.db.close();
}
