/**
 * @file hold-lock.mjs
 * @description Test-only process that takes the prune lock through the real lock.mjs, prints
 * "acquired" or "busy", then stays alive until it is killed or its stdin closes.
 *
 * Usage: node hold-lock.mjs <path to lock.mjs> <git common dir>
 * @module scripts/worktree/tests/helpers/hold-lock
 * @see scripts/worktree/lock.mjs
 */

import path from "node:path";
import { pathToFileURL } from "node:url";

const [lockModule, commonDir] = process.argv.slice(2);
const { LOCK_NAME, acquireLock } = await import(pathToFileURL(lockModule).href);

const lock = acquireLock(path.join(commonDir, LOCK_NAME));
console.log(lock.acquired ? "acquired" : "busy");
process.stdin.resume();
process.stdin.on("end", () => process.exit(lock.acquired ? 0 : 1));
