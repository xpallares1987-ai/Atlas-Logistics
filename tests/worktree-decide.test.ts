/**
 * @file worktree-decide.test.ts
 * @description Unit tests for the pure removal decision of the local worktree pruner
 * (scripts/worktree/decide.mjs). A worktree is removed only when its pull request is
 * merged, its tree is clean, nothing is unpushed, and it lives under a managed root.
 * @module tests/worktree-decide
 * @see scripts/worktree/prune.mjs
 */

import { describe, it, expect } from "vitest";

import {
  decideRemoval,
  type WorktreeFacts,
} from "../scripts/worktree/decide.mjs";

const SAFE: WorktreeFacts = {
  isMainWorktree: false,
  isManagedRoot: true,
  isValidWorktree: true,
  prState: "MERGED",
  isClean: true,
  hasUntracked: false,
  hasUnpushedCommits: false,
};

describe("decideRemoval", () => {
  it("removes a managed worktree whose PR is merged and tree is clean", () => {
    expect(decideRemoval(SAFE)).toEqual({
      remove: true,
      reason: "PR merged, tree clean, nothing unpushed",
    });
  });

  it("keeps the main worktree even when everything else is safe", () => {
    const result = decideRemoval({ ...SAFE, isMainWorktree: true });
    expect(result.remove).toBe(false);
    expect(result.reason).toMatch(/main worktree/);
  });

  it("keeps worktrees outside the managed roots", () => {
    const result = decideRemoval({ ...SAFE, isManagedRoot: false });
    expect(result.remove).toBe(false);
    expect(result.reason).toMatch(/not a managed root/);
  });

  it("keeps a folder that is not its own valid worktree, so git cannot judge the main checkout instead", () => {
    const result = decideRemoval({ ...SAFE, isValidWorktree: false });
    expect(result.remove).toBe(false);
    expect(result.reason).toMatch(/not a valid worktree/);
  });

  it("keeps a worktree whose state could not be inspected", () => {
    const { isValidWorktree: _unused, ...rest } = SAFE;
    expect(() => decideRemoval(rest as never)).toThrow(TypeError);
  });

  it.each(["OPEN", "CLOSED", "NONE"] as const)(
    "keeps worktrees whose PR state is %s",
    (prState) => {
      const result = decideRemoval({ ...SAFE, prState });
      expect(result.remove).toBe(false);
    },
  );

  it("keeps a worktree with modified tracked files", () => {
    const result = decideRemoval({ ...SAFE, isClean: false });
    expect(result.remove).toBe(false);
    expect(result.reason).toMatch(/uncommitted/);
  });

  it("keeps a worktree with untracked files, which exist nowhere else", () => {
    const result = decideRemoval({ ...SAFE, hasUntracked: true });
    expect(result.remove).toBe(false);
    expect(result.reason).toMatch(/untracked/);
  });

  it("keeps a worktree with commits that were never pushed", () => {
    const result = decideRemoval({ ...SAFE, hasUnpushedCommits: true });
    expect(result.remove).toBe(false);
    expect(result.reason).toMatch(/unpushed/);
  });

  it("rejects input missing a required field instead of guessing", () => {
    const { prState: _omit, ...partial } = SAFE;
    expect(() => decideRemoval(partial as never)).toThrow(TypeError);
  });
});
