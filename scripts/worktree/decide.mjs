/**
 * @file decide.mjs
 * @description Pure removal decision for local git worktrees. No I/O: the caller gathers
 * the facts (PR state, tree state, managed root) and this function decides. A worktree is
 * removed only when every safety condition holds; otherwise the first failing condition is
 * returned as the reason. Never-committed files are never deleted (AGENTS.md worktree rules).
 * @module scripts/worktree/decide
 * @see tests/worktree-decide.test.ts
 */

/**
 * @typedef {Object} WorktreeFacts
 * @property {boolean} isMainWorktree      True for the primary checkout.
 * @property {boolean} isManagedRoot       True when the path is under a managed worktree root.
 * @property {boolean} isValidWorktree     True when the path is its own git toplevel (not a stray folder).
 * @property {"MERGED"|"OPEN"|"CLOSED"|"NONE"} prState  State of the PR for the branch.
 * @property {boolean} isClean             No modified tracked files.
 * @property {boolean} hasUntracked        Any untracked (never-committed) file exists.
 * @property {boolean} hasUnpushedCommits  Local commits the merged PR does not contain (or unknown).
 * @property {boolean} [hasIgnoredUserFiles] Optional. Ignored files outside node_modules/ exist (they would be destroyed).
 */

/** Keys every caller must supply; a missing key is a programming error, not a guess. */
const REQUIRED_KEYS = [
  "isMainWorktree",
  "isManagedRoot",
  "isValidWorktree",
  "prState",
  "isClean",
  "hasUntracked",
  "hasUnpushedCommits",
];

/**
 * Decides whether a worktree may be removed.
 *
 * @param {WorktreeFacts} facts Facts about the worktree.
 * @returns {{ remove: boolean, reason: string }} Decision plus the first rule that decided it.
 * @throws {TypeError} When a required fact is missing.
 */
export function decideRemoval(facts) {
  for (const key of REQUIRED_KEYS) {
    if (facts === null || typeof facts !== "object" || !(key in facts)) {
      throw new TypeError(`decideRemoval: missing fact "${key}"`);
    }
  }

  if (facts.isMainWorktree) return keep("main worktree is never removed");
  if (!facts.isManagedRoot) return keep("not a managed root, left to its owner");
  if (!facts.isValidWorktree) return keep("not a valid worktree (git would judge another checkout)");
  if (facts.prState !== "MERGED") return keep(`PR state is ${facts.prState}, not MERGED`);
  if (!facts.isClean) return keep("uncommitted changes to tracked files");
  if (facts.hasUntracked) return keep("untracked files exist only in this worktree");
  if (facts.hasIgnoredUserFiles === true) return keep("ignored files outside node_modules would be destroyed");
  if (facts.hasUnpushedCommits) return keep("unpushed commits would be lost");

  return { remove: true, reason: "PR merged, tree clean, nothing unpushed" };
}

/**
 * @param {string} reason Why the worktree stays.
 * @returns {{ remove: false, reason: string }}
 */
function keep(reason) {
  return { remove: false, reason };
}
