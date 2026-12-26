/**
 * @file new.d.mts
 * @description Type declarations for new.mjs (creates a worktree from origin/main).
 * @module scripts/worktree/new
 */

export function worktreeDirFor(branch: string): string;
export function createWorktree(branch: string, options: { install: boolean }): string;
