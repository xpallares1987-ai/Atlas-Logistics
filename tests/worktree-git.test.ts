/**
 * @file worktree-git.test.ts
 * @description Tests for the parsing helpers of the worktree scripts: porcelain worktree
 * list parsing, branch-to-directory slugs, and the worktree directory builder.
 * @module tests/worktree-git
 * @see scripts/worktree/git.mjs
 */

import { describe, it, expect } from "vitest";

import { branchSlug, parseWorktreeList } from "../scripts/worktree/git.mjs";
import { worktreeDirFor } from "../scripts/worktree/new.mjs";

describe("parseWorktreeList", () => {
  it("parses path, branch and bare flag for each worktree block", () => {
    const porcelain = [
      "worktree C:/repo",
      "HEAD 1111111",
      "branch refs/heads/main",
      "",
      "worktree C:/repo/.claude/worktrees/x",
      "HEAD 2222222",
      "branch refs/heads/feat/x",
      "",
      "worktree C:/repo-bare",
      "bare",
      "",
    ].join("\n");

    expect(parseWorktreeList(porcelain)).toEqual([
      { path: "C:/repo", branch: "main", bare: false },
      { path: "C:/repo/.claude/worktrees/x", branch: "feat/x", bare: false },
      { path: "C:/repo-bare", branch: null, bare: true },
    ]);
  });

  it("returns an empty list for empty output", () => {
    expect(parseWorktreeList("")).toEqual([]);
  });
});

describe("branchSlug", () => {
  it("turns slashes into dashes so the branch maps to one folder", () => {
    expect(branchSlug("feat/einvoicing-phase-2")).toBe(
      "feat-einvoicing-phase-2",
    );
  });

  it("replaces Windows-illegal characters", () => {
    expect(branchSlug('fix/a:b*c?"d"')).toBe("fix-a-b-c-d-");
  });
});

describe("worktreeDirFor", () => {
  it("places the worktree under the external root with forward slashes", () => {
    const dir = worktreeDirFor("feat/x");
    expect(dir).toMatch(/Atlas-Logistics-wt[\\/]feat-x$/);
    expect(dir).not.toContain("\\");
  });
});
