/**
 * @file lock.mjs
 * @description Exclusive lock for prune.mjs --apply. The lock file lives in the git common
 * directory (`<git-common-dir>/prune-worktrees.lock`) and holds the owner's pid. A lock whose
 * pid is no longer alive is stale and is replaced. A lock whose pid cannot be read is treated
 * as held (conservative: another run may be writing it right now).
 * @module scripts/worktree/lock
 * @see scripts/worktree/prune.mjs
 */

import fs from "node:fs";

export const LOCK_NAME = "prune-worktrees.lock";

/**
 * Reports whether a process with this pid exists.
 *
 * @param {number} pid Process id.
 * @returns {boolean} True when the process exists (EPERM also means it exists).
 */
export function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/**
 * Tries to take the lock. Never waits.
 *
 * @param {string} lockPath Absolute path of the lock file.
 * @returns {{ acquired: boolean, path: string, holder: number | null }} Result; holder is the pid seen in a held lock.
 */
export function acquireLock(lockPath) {
  let holder = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      try {
        fs.writeSync(fd, String(process.pid));
      } finally {
        fs.closeSync(fd);
      }
      return { acquired: true, path: lockPath, holder: process.pid };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }

    let text;
    try {
      text = fs.readFileSync(lockPath, "utf8").trim();
    } catch (error) {
      if (error.code === "ENOENT") continue; // released between our open and read: try again
      throw error;
    }
    holder = Number.parseInt(text, 10);
    if (!Number.isInteger(holder) || holder <= 0 || isProcessAlive(holder)) {
      return { acquired: false, path: lockPath, holder: Number.isInteger(holder) ? holder : null };
    }
    // Stale: the owner is gone. Remove it and try again.
    try {
      fs.unlinkSync(lockPath);
    } catch (error) {
      if (error.code !== "ENOENT") return { acquired: false, path: lockPath, holder };
    }
  }
  return { acquired: false, path: lockPath, holder };
}

/**
 * Releases a lock this process acquired. Never removes a lock owned by another pid.
 *
 * @param {{ acquired: boolean, path: string }} lock Result of acquireLock.
 * @returns {void}
 */
export function releaseLock(lock) {
  if (!lock || !lock.acquired) return;
  try {
    if (fs.readFileSync(lock.path, "utf8").trim() === String(process.pid)) fs.unlinkSync(lock.path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
