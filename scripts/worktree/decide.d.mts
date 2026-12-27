/**
 * @file decide.d.mts
 * @description Type declarations for decide.mjs (pure worktree removal decision).
 * @module scripts/worktree/decide
 */

export interface WorktreeFacts {
  isMainWorktree: boolean;
  isManagedRoot: boolean;
  isValidWorktree: boolean;
  prState: "MERGED" | "OPEN" | "CLOSED" | "NONE";
  isClean: boolean;
  hasUntracked: boolean;
  hasUnpushedCommits: boolean;
  /** Optional; defaults to false. */
  hasIgnoredUserFiles?: boolean;
}

export function decideRemoval(facts: WorktreeFacts): { remove: boolean; reason: string };
