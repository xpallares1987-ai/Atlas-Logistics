#!/usr/bin/env node

/**
 * @file new.mjs
 * @description Creates a git worktree for a new branch outside the repository, from the
 * latest origin/main, and installs its dependencies. Usage:
 *   node scripts/worktree/new.mjs <branch> [--no-install]
 * The worktree lands in ATLAS_WT_ROOT (default C:/Users/xpall/Source/Atlas-Logistics-wt)
 * so the main checkout never holds scratch folders.
 * @module scripts/worktree/new
 * @see scripts/worktree/prune.mjs
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

import { branchSlug, run } from "./git.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WT_ROOT = process.env.ATLAS_WT_ROOT ?? "C:/Users/xpall/Source/Atlas-Logistics-wt";

/**
 * Builds the target directory for a branch.
 *
 * @param {string} branch Branch name.
 * @returns {string} Absolute, forward-slash path under WT_ROOT.
 */
export function worktreeDirFor(branch) {
  return path.join(WT_ROOT, branchSlug(branch)).replace(/\\/g, "/");
}

/**
 * Creates the worktree and optionally installs dependencies.
 *
 * @param {string} branch New branch name (must not exist yet).
 * @param {{ install: boolean }} options Whether to run pnpm install.
 * @returns {string} The worktree directory.
 */
export function createWorktree(branch, options) {
  const dir = worktreeDirFor(branch);
  run("git", ["fetch", "--quiet", "origin", "main"], { cwd: REPO_ROOT });
  run("git", ["worktree", "add", "-b", branch, dir, "origin/main"], { cwd: REPO_ROOT });
  if (options.install) {
    run("pnpm", ["install", "--frozen-lockfile"], { cwd: dir });
  }
  return dir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const branch = process.argv[2];
  if (!branch || !/^[A-Za-z0-9][\w./-]*$/.test(branch)) {
    console.error("usage: node scripts/worktree/new.mjs <branch> [--no-install]");
    process.exit(2);
  }
  const dir = createWorktree(branch, { install: !process.argv.includes("--no-install") });
  console.log(`worktree ready: ${dir} (branch ${branch}, from origin/main)`);
}
