/**
 * @file git.d.mts
 * @description Type declarations for git.mjs (argument-array git/gh/pwsh wrappers).
 * @module scripts/worktree/git
 */

export interface WorktreeRecord {
  path: string;
  branch: string | null;
  bare: boolean;
}

export function run(file: string, args: string[], options?: { cwd?: string; allowFailure?: boolean }): string;
export function parseWorktreeList(porcelain: string): WorktreeRecord[];
export function branchSlug(branch: string): string;
