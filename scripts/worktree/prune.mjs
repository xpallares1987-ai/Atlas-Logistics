#!/usr/bin/env node

/**
 * @file prune.mjs
 * @description Removes local worktrees whose pull request is merged and that carry no work
 * that exists nowhere else. Dry-run by default; pass --apply to delete. Decisions come from
 * the pure decideRemoval() in decide.mjs. Long Windows paths are removed with pwsh
 * Remove-Item when git refuses ("Filename too long").
 * Usage: node scripts/worktree/prune.mjs [--apply]
 * @module scripts/worktree/prune
 * @see scripts/worktree/decide.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { decideRemoval } from "./decide.mjs";
import { parseWorktreeList, run } from "./git.mjs";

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
 * Gathers the facts decideRemoval() needs for one worktree.
 *
 * @param {{ path: string, branch: string | null }} record Parsed worktree record.
 * @returns {import("./decide.mjs").WorktreeFacts} Facts for the decision.
 */
export function gatherFacts(record) {
  const norm = normalizePath(record.path);
  // A stray folder makes `git -C` climb to the main checkout; only trust a path that is its own toplevel.
  const toplevel = fs.existsSync(record.path)
    ? run("git", ["-C", record.path, "rev-parse", "--show-toplevel"], { allowFailure: true })
    : "";
  const isValidWorktree = toplevel !== "" && normalizePath(toplevel) === norm;
  // No allowFailure here: an unreadable status must abort the decision, never read as "clean".
  // --ignored makes ignored files visible (`!!`): they exist only here too, so they count as work to keep.
  const status = (isValidWorktree ? run("git", ["-C", record.path, "status", "--porcelain", "-uall", "--ignored"]) : "")
    .split(/\r?\n/)
    .filter(Boolean);
  const untracked = status.filter((line) => line.startsWith("??") || line.startsWith("!!"));
  const modified = status.filter((line) => !line.startsWith("??") && !line.startsWith("!!"));

  // No upstream means the branch was deleted or never pushed; a merged PR is the evidence then.
  const ahead = isValidWorktree
    ? run("git", ["-C", record.path, "rev-list", "--count", "@{u}..HEAD"], { allowFailure: true })
    : "";
  const hasUnpushedCommits = ahead !== "" && Number(ahead) > 0;

  let prState = "NONE";
  if (record.branch) {
    const prs = JSON.parse(
      run("gh", ["pr", "list", "--head", record.branch, "--state", "all", "--json", "state", "--limit", "1"], {
        cwd: REPO_ROOT,
        allowFailure: true,
      }) || "[]",
    );
    if (prs.length > 0) prState = prs[0].state;
  }

  return {
    isMainWorktree: norm === normalizePath(REPO_ROOT),
    isManagedRoot: MANAGED_ROOTS.some((root) => norm.startsWith(`${normalizePath(root)}/`)),
    isValidWorktree,
    prState,
    isClean: modified.length === 0,
    hasUntracked: untracked.length > 0,
    hasUnpushedCommits,
  };
}

/**
 * Deletes a worktree directory. Falls back to pwsh Remove-Item when git hits MAX_PATH.
 *
 * @param {string} dir Worktree directory.
 * @returns {void}
 */
export function removeDirectory(dir) {
  // Park first: the rename fails while any process holds the folder (cwd or open file), so an
  // in-use folder is never half-deleted. Only the parked copy is ever deleted.
  const parked = `${dir}.prune-${process.pid}-${Date.now()}`;
  fs.renameSync(dir, parked);
  try {
    fs.rmSync(parked, { recursive: true, force: true });
  } catch {
    // Long Windows paths (MAX_PATH) fall back to pwsh Remove-Item.
    if (fs.existsSync(parked)) {
      run("pwsh", ["-NoProfile", "-Command", `Remove-Item -LiteralPath '${parked.replace(/'/g, "''")}' -Recurse -Force`]);
    }
  }
  run("git", ["worktree", "prune"], { cwd: REPO_ROOT });
}

/**
 * Lists worktrees, decides each one, and (with apply) removes the approved ones.
 *
 * @param {{ apply: boolean }} options Dry-run unless apply is true.
 * @returns {{ path: string, remove: boolean, reason: string, done: boolean }[]} One row per worktree.
 */
export function pruneWorktrees(options) {
  const records = parseWorktreeList(run("git", ["worktree", "list", "--porcelain"], { cwd: REPO_ROOT }));
  return records.map((record) => {
    let decision;
    try {
      decision = decideRemoval(gatherFacts(record));
    } catch (error) {
      // Could not inspect: keep it. Deleting on an unknown state is the failure this guards against.
      decision = { remove: false, reason: `could not inspect (${error.message})` };
    }
    let done = false;
    let reason = decision.reason;
    if (decision.remove && options.apply) {
      // A locked or unremovable folder must not abort the whole run: keep it and report.
      try {
        removeDirectory(record.path);
        done = true;
      } catch (error) {
        reason = ["EBUSY", "EPERM"].includes(error.code)
          ? "in use by another process, kept, nothing deleted"
          : `removal failed, kept (${error.message.split(/\r?\n/)[0]})`;
      }
      if (done && record.branch) {
        run("git", ["branch", "-D", record.branch], { cwd: REPO_ROOT, allowFailure: true });
        const remote = run("git", ["ls-remote", "--heads", "origin", record.branch], { cwd: REPO_ROOT, allowFailure: true });
        if (remote !== "") run("git", ["push", "origin", "--delete", record.branch], { cwd: REPO_ROOT, allowFailure: true });
      }
    }
    return { path: record.path, remove: decision.remove, reason, done };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const apply = process.argv.includes("--apply");
  for (const row of pruneWorktrees({ apply })) {
    const verdict = row.done ? "REMOVED" : row.remove ? (apply ? "KEPT (failed)" : "would remove") : "keep";
    console.log(`${verdict.padEnd(13)} ${row.path} — ${row.reason}`);
  }
  if (!apply) console.log("dry-run: pass --apply to delete the approved worktrees.");
}
