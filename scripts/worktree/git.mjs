/**
 * @file git.mjs
 * @description Thin, argument-array wrappers around git, gh and pwsh used by the worktree
 * scripts. Never builds shell strings, so branch names cannot inject commands.
 * @module scripts/worktree/git
 * @see scripts/worktree/prune.mjs
 */

import { execFileSync } from "node:child_process";

/**
 * Runs a command and returns trimmed stdout.
 *
 * @param {string} file Executable name.
 * @param {string[]} args Argument vector.
 * @param {{ cwd?: string, allowFailure?: boolean }} [options] Working directory and failure policy.
 * @returns {string} Trimmed stdout, or "" when failure is allowed and the command failed.
 */
export function run(file, args, options = {}) {
  try {
    return execFileSync(file, args, {
      cwd: options.cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      // `status --ignored` in a checkout with node_modules exceeds the 1 MiB default and throws ENOBUFS.
      maxBuffer: 256 * 1024 * 1024,
    }).trim();
  } catch (error) {
    if (options.allowFailure) return "";
    throw error;
  }
}

/**
 * Parses `git worktree list --porcelain` into records.
 *
 * @param {string} porcelain Raw porcelain output.
 * @returns {{ path: string, branch: string | null, bare: boolean }[]} One record per worktree.
 */
export function parseWorktreeList(porcelain) {
  return porcelain
    .split(/\r?\n\r?\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const record = { path: "", branch: null, bare: false };
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith("worktree ")) record.path = line.slice("worktree ".length);
        else if (line.startsWith("branch refs/heads/")) record.branch = line.slice("branch refs/heads/".length);
        else if (line === "bare") record.bare = true;
      }
      return record;
    })
    .filter((record) => record.path !== "");
}

/**
 * Converts a branch name into a directory-safe slug (`feat/x` → `feat-x`).
 *
 * @param {string} branch Branch name.
 * @returns {string} Filesystem-safe slug.
 */
export function branchSlug(branch) {
  return branch.replace(/[\\/:*?"<>|\s]+/g, "-");
}
