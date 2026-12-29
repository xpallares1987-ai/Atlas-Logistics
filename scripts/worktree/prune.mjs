#!/usr/bin/env node

/**
 * @file prune.mjs
 * @description Removes local worktrees whose pull request is merged and that carry no work
 * that exists nowhere else. Dry-run by default; pass --apply to delete. Decisions come from
 * the pure decideRemoval() in decide.mjs. Long Windows paths are removed with pwsh
 * Remove-Item only when git reports a path-length error.
 *
 * Exit codes: 0 ok (keeps by policy included); 1 fatal (uncaught, e.g. git unavailable);
 * 2 partial (a removal failed, or a managed worktree's state could not be determined);
 * 3 another --apply run holds the lock (nothing deleted).
 *
 * Usage: node scripts/worktree/prune.mjs [--apply] [--whatif] [--dry-run]
 * @module scripts/worktree/prune
 * @see scripts/worktree/decide.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { decideRemoval } from "./decide.mjs";
import { parseWorktreeList, run } from "./git.mjs";
import { LOCK_NAME, acquireLock, releaseLock } from "./lock.mjs";

export const EXIT_OK = 0;
export const EXIT_PARTIAL = 2;
export const EXIT_LOCKED = 3;

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WT_ROOT = process.env.ATLAS_WT_ROOT ?? "C:/Users/xpall/Source/Atlas-Logistics-wt";
const MANAGED_ROOTS = [path.join(REPO_ROOT, ".claude", "worktrees"), WT_ROOT];

/**
 * Normalizes a path for comparison: forward slashes, no trailing slash, lower case on Windows.
 *
 * @param {string} p Any path.
 * @returns {string} Comparable path.
 */
export function normalizePath(p) {
  return path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * @param {string} p Any path.
 * @returns {boolean} True when the path lies under a managed worktree root.
 */
function isManagedPath(p) {
  const norm = normalizePath(p);
  return MANAGED_ROOTS.some((root) => norm.startsWith(`${normalizePath(root)}/`));
}

/**
 * @param {unknown} error Any thrown value.
 * @returns {string} First line of its message, so a reason always fits on one output line.
 */
function firstLine(error) {
  return String(error?.message ?? error).split(/\r?\n/)[0];
}

/**
 * Blocks this process for a moment (the script is synchronous on purpose).
 *
 * @param {number} ms Milliseconds to wait.
 * @returns {void}
 */
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Reports whether the merged pull request already contains every local commit. The PR head is
 * the reference, not the upstream branch: squash merges never reach origin/main, GitHub deletes
 * the branch on merge, and commits pushed after the merge are not part of the PR.
 * Commits rewritten by "Update branch" with rebase count as contained when their patch is equal.
 *
 * @param {string} dir Worktree directory.
 * @param {string} prHeadOid Head commit of the merged PR, or "" when unknown.
 * @returns {boolean} False when anything is missing or unknown.
 */
function isContainedInPr(dir, prHeadOid) {
  if (!/^[0-9a-f]{40,64}$/.test(prHeadOid)) return false;
  const hasCommit = () => run("git", ["-C", dir, "rev-parse", "--verify", "--quiet", `${prHeadOid}^{commit}`], { allowFailure: true }) !== "";
  if (!hasCommit()) {
    run("git", ["-C", dir, "fetch", "--quiet", "--no-tags", "origin", prHeadOid], { allowFailure: true });
    if (!hasCommit()) return false;
  }
  const missing = run("git", ["-C", dir, "rev-list", "--count", "--cherry-pick", "--right-only", `${prHeadOid}...HEAD`], {
    allowFailure: true,
  });
  return missing === "0";
}

/**
 * Gathers the facts decideRemoval() needs for one worktree. Any state git cannot report
 * throws, so the caller keeps the worktree (unknown state is unsafe).
 *
 * @param {{ path: string, branch: string | null }} record Parsed worktree record.
 * @returns {import("./decide.mjs").WorktreeFacts & { prHeadOid: string }} Facts for the decision, plus the PR head commit.
 */
export function gatherFacts(record) {
  const norm = normalizePath(record.path);
  const isMainWorktree = norm === normalizePath(REPO_ROOT);
  const isManagedRoot = isManagedPath(record.path);
  // A stray folder makes `git -C` climb to the main checkout; only trust a path that is its own toplevel.
  const toplevel = fs.existsSync(record.path)
    ? run("git", ["-C", record.path, "rev-parse", "--show-toplevel"], { allowFailure: true })
    : "";
  const isValidWorktree = toplevel !== "" && normalizePath(toplevel) === norm;

  const facts = {
    isMainWorktree,
    isManagedRoot,
    isValidWorktree,
    prState: "NONE",
    isClean: true,
    hasUntracked: false,
    hasIgnoredUserFiles: false,
    hasUnpushedCommits: true, // until the merged PR proves otherwise
    prHeadOid: "",
  };
  if (!isValidWorktree || !isManagedRoot || isMainWorktree) return facts;

  // No allowFailure: an unreadable status must abort the decision, never read as "clean".
  const status = run("git", ["-C", record.path, "status", "--porcelain", "--ignored", "-uall"])
    .split(/\r?\n/)
    .filter(Boolean);
  const untracked = status.filter((line) => line.startsWith("?? "));
  const ignored = status.filter((line) => line.startsWith("!! "));
  const modified = status.filter((line) => !line.startsWith("?? ") && !line.startsWith("!! "));
  facts.isClean = modified.length === 0;
  facts.hasUntracked = untracked.length > 0;
  // Ignored files block removal, except node_modules/ at any depth (workspaces), which is rebuildable.
  facts.hasIgnoredUserFiles = ignored.some((line) => !/^"?(?:.*\/)?node_modules\//.test(line.slice(3)));

  // Remote state must be known: without origin, nothing can be verified as pushed.
  const origin = run("git", ["-C", record.path, "remote", "get-url", "origin"], { allowFailure: true });
  if (origin === "") throw new Error("remote state unknown: no origin remote");

  if (record.branch) {
    // No allowFailure: a gh failure must not read as "no PR".
    const prs = JSON.parse(
      run("gh", ["pr", "list", "--head", record.branch, "--state", "all", "--json", "state,headRefOid", "--limit", "1"], {
        cwd: REPO_ROOT,
      }) || "[]",
    );
    if (prs.length > 0) {
      facts.prState = prs[0].state;
      facts.prHeadOid = prs[0].headRefOid ?? "";
    }
  }
  if (facts.prState === "MERGED") facts.hasUnpushedCommits = !isContainedInPr(record.path, facts.prHeadOid);
  return facts;
}

/**
 * Drops the administrative entry under <git-common-dir>/worktrees/ whose gitdir points at dir.
 * Only that entry is touched: other stale entries (e.g. an interrupted worktree) stay visible.
 * Best effort: a leftover entry is harmless, so failures here are ignored.
 *
 * @param {string} dir Worktree directory that no longer exists.
 * @returns {void}
 */
function forgetWorktreeMetadata(dir) {
  try {
    const common = path.resolve(REPO_ROOT, run("git", ["rev-parse", "--git-common-dir"], { cwd: REPO_ROOT }));
    const entries = path.join(common, "worktrees");
    if (!fs.existsSync(entries)) return;
    for (const name of fs.readdirSync(entries)) {
      const gitdirFile = path.join(entries, name, "gitdir");
      if (!fs.existsSync(gitdirFile)) continue;
      const target = fs.readFileSync(gitdirFile, "utf8").trim();
      if (normalizePath(path.dirname(target)) === normalizePath(dir)) {
        fs.rmSync(path.join(entries, name), { recursive: true, force: true });
      }
    }
  } catch {
    // Best effort, see above.
  }
}

/**
 * Throws when another process uses the directory, before anything is deleted. `git worktree
 * remove` deletes files until it meets the one in use, which would leave an empty shell.
 * Windows refuses to rename a directory that has an open handle or is a working directory, so
 * renaming it away and back is the probe. Other systems allow both the rename and the removal.
 *
 * @param {string} dir Worktree directory.
 * @returns {void}
 * @throws {Error} When the directory is in use, or could not be renamed back.
 */
function assertNotInUse(dir) {
  const probe = `${dir}.prune-probe`;
  if (fs.existsSync(probe)) throw new Error(`leftover probe folder ${probe}`);
  try {
    fs.renameSync(dir, probe);
  } catch (error) {
    throw new Error(`folder in use: ${error.code}`, { cause: error });
  }
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(probe, dir);
      return;
    } catch (error) {
      if (attempt === 20) throw new Error(`folder left at ${probe}, rename it back by hand: ${error.code}`, { cause: error });
      sleep(250);
    }
  }
}

/**
 * Deletes the remote branch only while it still points at the merged PR head, so commits pushed
 * later by anyone survive. The lease makes the server check it again at deletion time.
 *
 * @param {string} branch Branch name.
 * @param {string} prHeadOid Head commit of the merged PR.
 * @returns {void}
 */
function deleteMergedRemoteBranch(branch, prHeadOid) {
  const ref = `refs/heads/${branch}`;
  const remote = run("git", ["ls-remote", "origin", ref], { cwd: REPO_ROOT, allowFailure: true });
  if (remote.split(/\s/)[0] !== prHeadOid) return;
  run("git", ["push", `--force-with-lease=${ref}:${prHeadOid}`, "origin", `:${ref}`], { cwd: REPO_ROOT, allowFailure: true });
}

/**
 * Deletes a worktree directory, then verifies the directory is gone. Falls back to pwsh
 * Remove-Item only for path-length failures reported by git.
 *
 * @param {string} dir Worktree directory.
 * @returns {void}
 * @throws {Error} When the directory is in use (nothing deleted) or still exists afterwards.
 */
export function removeDirectory(dir) {
  assertNotInUse(dir);
  try {
    run("git", ["worktree", "remove", dir]);
  } catch (error) {
    if (fs.existsSync(dir)) {
      const detail = `${error.stderr ?? ""} ${error.message}`;
      // Only MAX_PATH failures use the fallback. "Permission denied" usually means the folder is
      // in use; deleting its contents then would be partial and destructive.
      if (!/Filename too long/i.test(detail)) throw error;
      run("pwsh", ["-NoProfile", "-Command", `Remove-Item -LiteralPath '${dir.replace(/'/g, "''")}' -Recurse -Force`]);
    }
  }
  if (fs.existsSync(dir)) throw new Error("removal failed: directory still exists");
  forgetWorktreeMetadata(dir);
}

/**
 * Lists worktrees, decides each one, and (with apply) removes the approved ones. One folder's
 * failure never stops the rest.
 *
 * @param {{ apply: boolean }} options Dry-run unless apply is true.
 * @returns {{ path: string, remove: boolean, reason: string, done: boolean, failed: boolean, unknown: boolean }[]}
 *   One row per worktree. failed: removal was attempted and did not succeed. unknown: a managed
 *   worktree whose state could not be determined.
 */
export function pruneWorktrees(options) {
  const records = parseWorktreeList(run("git", ["worktree", "list", "--porcelain"], { cwd: REPO_ROOT }));
  return records.map((record) => {
    const managed = isManagedPath(record.path);
    let unknown = false;
    let facts = null;
    let decision;
    try {
      facts = gatherFacts(record);
      decision = decideRemoval(facts);
    } catch (error) {
      // Could not inspect: keep it. Deleting on an unknown state is the failure this guards against.
      decision = { remove: false, reason: `could not inspect (${firstLine(error)})` };
      unknown = managed;
    }
    if (facts && managed && !facts.isValidWorktree) unknown = true;

    let done = false;
    let failed = false;
    let reason = decision.reason;
    if (decision.remove && options.apply) {
      try {
        removeDirectory(record.path);
        done = true;
      } catch (error) {
        failed = true;
        reason = `removal failed, kept (${firstLine(error)})`;
      }
      if (done && record.branch) {
        run("git", ["branch", "-D", record.branch], { cwd: REPO_ROOT, allowFailure: true });
        deleteMergedRemoteBranch(record.branch, facts.prHeadOid);
      }
    }
    return { path: record.path, remove: decision.remove, reason, done, failed, unknown };
  });
}

/**
 * CLI body. Apply mode holds the exclusive lock for the whole run.
 *
 * @param {string[]} argv Command-line arguments after the script name.
 * @returns {number} Process exit code.
 */
export function main(argv) {
  const apply = argv.includes("--apply") && !argv.includes("--whatif") && !argv.includes("--dry-run");
  let lock = null;
  if (apply) {
    const gitCommonDir = run("git", ["rev-parse", "--git-common-dir"], { cwd: REPO_ROOT });
    lock = acquireLock(path.resolve(REPO_ROOT, gitCommonDir, LOCK_NAME));
    if (!lock.acquired) {
      console.log(`LOCKED        another prune run holds ${lock.path}; nothing deleted`);
      return EXIT_LOCKED;
    }
  }
  let rows;
  try {
    rows = pruneWorktrees({ apply });
  } finally {
    releaseLock(lock);
  }
  for (const row of rows) {
    const verdict = row.done ? "REMOVED" : row.failed ? "FAILED" : row.remove ? "would remove" : "keep";
    console.log(`${verdict.padEnd(13)} ${row.path} — ${row.reason}`);
  }
  if (!apply) console.log("dry-run: pass --apply to delete the approved worktrees.");
  return rows.some((row) => row.failed || row.unknown) ? EXIT_PARTIAL : EXIT_OK;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
