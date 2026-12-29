# Repository Maintenance and E-Invoicing Phase 0 Closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clear the open repository debt found in the 2026-12-29 audit, and record the B2B e-invoicing phase 0 role decision. Phase 0 stays partially open until the SPFE specification version is recorded in #292 (roadmap §3).

**Architecture:** Five independent tasks, each on its own branch and draft PR (Task 4 works on the existing branch, Task 5 creates none). No product code changes except recovering the worktree-prune hardening work left after PR #329 was closed. The e-invoicing work is documentation and issue triage only; it records decisions that are already made and invents no regulatory content.

**Tech Stack:** GitHub Actions (OpenSSF Scorecard), `gh` CLI, Markdown ADRs, Node 22 + Pester 5 (worktree scripts).

**Spec:** [docs/superpowers/specs/2026-12-26-b2b-einvoicing-roadmap.md](../specs/2026-12-26-b2b-einvoicing-roadmap.md) §3 (Phase 0) for Tasks 2–3. Tasks 1, 4 and 5 come from the audit findings listed below.

### Audit findings (2026-12-29)

| Finding | Evidence |
| :- | :- |
| 8 open code-scanning alerts (Scorecard) | #284–#290: PinnedDependencies and TokenPermissions in `claude.yml`, `claude-code-review.yml`, `worktree-pester.yml`; #101: Maintained |
| These 7 workflow alerts predate the fix | Last Scorecard run: 2026-12-28 02:33 UTC. #331 (pins actions to SHAs, read-only top-level token) merged: 2026-12-28 19:47 UTC. The files now show SHA pins and `permissions: contents: read` |
| Phase 0 role decision has no ADR | #293 closed as `NOT_PLANNED` on 2026-12-26 (Atlas is not a PPI), but no file under `docs/adr/` records it, which roadmap §3 requires |
| Phase 1 (#288) implemented but still open | PRs #309 and #310 merged (`src/modules/einvoicing/*`, `Einvoicing/Notice.tsx`); none of the boxes in #288 are ticked |
| Uncommitted work recovered from closed #329 | Branch `backup/worktree-prune-review-2026-12-28`, 2 WIP commits (prune.mjs/lock.mjs hardening + Pester tests) |
| Stale local branches | `chore/repo-audit-2026-12-28` (no commits beyond `main`), `fix/worktree-prune-review` (2 behind, none ahead) |
| Antigravity-IPC | Clean: `main` in sync, no open PRs, issues or failed runs. No task |

## Global Constraints

- Technical English, Conventional Commits, explicit `git add <files>` (never `git add -A`).
- Every `uses:` in `.github/workflows/*.yml` stays pinned to a full commit SHA with a `# vX` comment (PR #331).
- Top-level `permissions:` in every workflow stays `contents: read`. Write scopes only at job level.
- Root hygiene: only the 6 canonical markdown files at the repo root. ADRs go in `docs/adr/NNNN-kebab-title.md` using `docs/adr/template.md`.
- No invented data: do not write regulatory text or dates that are not already in issues #288–#293 or in an official source opened during the task.
- VeriFactu stays out of scope (roadmap §7).
- Outward actions (dismissing alerts, editing or closing issues, deleting remote branches) need the owner's explicit yes in chat before they run.

## Review Focus

1. **Scorecard re-run does not close an alert** → the executor must read the alert's current state and the remediation text and fix the flagged line, not dismiss it. Pinned in Task 1, Step 3.
2. **Rebasing the #329 work brings back a non-SHA action or an older SHA** → the rebased `worktree-pester.yml` must still pass the SHA-pin check. Pinned in Task 4, Step 3.
3. **ADR number collision** with a concurrent PR → recheck the highest number in `origin/main` just before committing. Pinned in Task 2, Step 4.
4. **Deleting a branch that has unique work** → use `git branch -d` only after `git log main..<branch>` comes back empty, never `-D`. Pinned in Task 5, Step 1.
5. **Ticking #288 boxes the code does not cover** (exceptions in arts. 3–4, recipient establishment) → those stay unticked and are listed as the remainder. Pinned in Task 3, Step 2.

---

### Task 1: Close the stale Scorecard alerts

**Files:**
- Modify (only if Step 3 finds a live alert): `.github/workflows/claude.yml`, `.github/workflows/claude-code-review.yml`, `.github/workflows/worktree-pester.yml`

**Interfaces:**
- Consumes: none.
- Produces: alerts #284–#290 in state `fixed`.

- [ ] **Step 1: Re-run Scorecard on `main`**

Run: `gh workflow run scorecard.yml --ref main`, then `gh run watch (gh run list --workflow scorecard.yml --limit 1 --json databaseId --jq '.[0].databaseId')`
Expected: run concludes `success`.

- [ ] **Step 2: Check alert state**

Run: `gh api "repos/xpallares1987-ai/Atlas-Logistics/code-scanning/alerts?state=open&per_page=50" --jq '.[] | "\(.number) \(.rule.id) \(.most_recent_instance.location.path)"'`
Expected: only `101 MaintainedID` remains. Analysis upload can lag; check again after 15 min before going on to Step 3.

- [ ] **Step 3: For any of #284–#290 still open, fix the flagged line**

Read the remediation with `gh api repos/xpallares1987-ai/Atlas-Logistics/code-scanning/alerts/<n> --jq '.most_recent_instance.message.text'`. PinnedDependencies: replace the tag with the full SHA and a `# vX` comment. TokenPermissions: move the write scope from top level to the single job that needs it. Commit on `ci/scorecard-followup`, open a draft PR, re-run Step 1 after merge.

- [ ] **Step 4: Alert #101 (Maintained): owner decision**

This check scores repository activity, not code, so no change fixes it. Ask the owner whether to dismiss it as `won't fix`. Only on a yes: `gh api -X PATCH repos/xpallares1987-ai/Atlas-Logistics/code-scanning/alerts/101 -f state=dismissed -f dismissed_reason="won't fix" -f dismissed_comment="Repository-activity heuristic; not code-actionable."`

---

### Task 2: ADR 0093 for the phase 0 role decision

**Files:**
- Create: `docs/adr/0093-einvoicing-role-spfe-consumer.md`
- Modify: `docs/superpowers/specs/2026-12-26-b2b-einvoicing-roadmap.md` (§3 and §6.1: link the ADR, mark the role decision as resolved)
- Modify: `docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-5-ppi-design.md` (status line: `Not planned — see ADR 0093`)

**Interfaces:**
- Consumes: issue #293 (closed `NOT_PLANNED`, 2026-12-26).
- Produces: an ADR path that phases 3 and 4 cite as the channel decision.

- [ ] **Step 1: Write the ADR from `docs/adr/template.md`**

Status `Accepted`, date 2026-12-26 (the day #293 was closed). Decision: Atlas consumes the public SPFE; it does not act as a private exchange platform (as executed: SPFE only, because #293's closing comment names only the SPFE; third-party platforms appear only as a possible later adapter), so the obligations in art. 13 of RD 238/2026 do not apply. Consequences: phase 5 is dropped; phase 3 builds a provider-neutral channel port (roadmap §5). References: #293, roadmap, BOE links copied from #288.

- [ ] **Step 2: Record the SPFE specification version (#292)**

Open the AEAT e-invoicing page linked in #292. If a versioned technical specification is published, write its title, version and retrieval date in the ADR's References. If not, write `SPFE technical specification: not yet published as of <date>` and leave #292 open. Do not guess a version.

- [ ] **Step 3: Update the roadmap and phase 5 spec as listed under Files**

- [ ] **Step 4: Verify**

Run: `git fetch origin main; git ls-tree --name-only origin/main docs/adr/ | Select-Object -Last 3` (confirm 0093 is still free; otherwise renumber), then `pnpm run audit:links` and `pnpm run audit:naming`.
Expected: both pass.

- [ ] **Step 5: Commit and open a draft PR**

```powershell
git switch -c docs/adr-0093-einvoicing-role
git add docs/adr/0093-einvoicing-role-spfe-consumer.md docs/superpowers/specs/2026-12-26-b2b-einvoicing-roadmap.md docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-5-ppi-design.md
git commit -m "docs(adr): record e-invoicing phase 0 role decision (ADR 0093, closes roadmap phase 0 role item)"
```

---

### Task 3: Phase 1 (#288) closure triage

**Files:** none in the repo (issue update only).

**Interfaces:**
- Consumes: `evaluateEinvoicingApplicability`, `obligationsOn`, `VOLUME_THRESHOLD_EUR` in `src/modules/einvoicing/applicability.ts`; tests in `applicability.test.ts`; PRs #309 and #310.
- Produces: an up-to-date #288 checklist and an explicit remainder list for the next phase 1 spec revision.

- [ ] **Step 1: Confirm the implementation is green**

Run: `pnpm vitest run src/modules/einvoicing`
Expected: all tests pass, including `treats exactly EUR 8,000,000 as the rest group` and `ends the companion PDF after 2028-10-05`.

- [ ] **Step 2: Map each #288 checkbox to evidence**

| #288 item | Evidence | Tick? |
| :- | :- | :- |
| Data model: prior-year VAT turnover, entity kind | `einvoicing_profiles` (PR #309) | yes |
| Data model: recipient establishment | not implemented | no |
| Computed, traceable date | `ruleId` + dates in `ApplicabilityResult` | yes |
| Scope rules and tests by date and threshold (8M exactly = rest) | `applicability.test.ts` | yes |
| Exceptions in RD 238/2026 arts. 3–4 | not implemented | no |
| Companion PDF only for the 2027 group, 2027-10-06 to 2028-10-05 | `pdfCompanionUntil`, `OVER_PDF_UNTIL` | yes |
| Per-tenant notice, no assumed turnover | `Einvoicing/Notice.tsx` (PR #310) | yes |

- [ ] **Step 3: Owner decision, then update #288**

Show the table to the owner. On a yes, edit the issue body with `gh issue edit 288 --body-file <file>` to tick the confirmed boxes and add a "Remaining" section (recipient establishment; exceptions in arts. 3–4). Keep #288 open while anything remains.

---

### Task 4: Recover the worktree-prune hardening from closed #329

**Files (from the branch):**
- Modify: `scripts/worktree/prune.mjs`, `scripts/worktree/lock.mjs`, `scripts/worktree/decide.mjs`, `scripts/worktree/tests/helpers/PruneSandbox.psm1`, `scripts/worktree/tests/helpers/fake-gh-preload.cjs`, `.github/workflows/worktree-pester.yml`
- Create: `scripts/worktree/tests/helpers/hold-lock.mjs`
- Test: `scripts/worktree/tests/prune.Tests.ps1`

**Interfaces:**
- Consumes: branch `backup/worktree-prune-review-2026-12-28` (commits `030012499`, `40b4f2224`).
- Produces: a draft PR, or (owner decision) deletion of the branch.

- [ ] **Step 1: Owner decision**

Ask: recover into a PR, or discard. If discard, stop here, and add the branch to Task 5 once the owner confirms.

- [ ] **Step 2: Rebase onto `main`**

```powershell
git switch -c fix/worktree-prune-hardening backup/worktree-prune-review-2026-12-28
git rebase main
```
In a conflict in `worktree-pester.yml`, keep the SHA-pinned form. Keep the new `actions/setup-node` step, pinned to its SHA.

- [ ] **Step 3: Verify the pins and the script safety rules**

Run: `Select-String .github/workflows/worktree-pester.yml -Pattern 'uses:' | Where-Object { $_.Line -notmatch '@[0-9a-f]{40} # v' }`
Expected: no output.
Check that `prune.mjs` keeps a dry-run flag, treats unknown worktree state as "do not touch", and survives a locked folder (CLAUDE.md "Script Safety"). Each of the three needs a case in `prune.Tests.ps1`; add the ones that are missing.

- [ ] **Step 4: Run the tests**

Run: `pwsh -NoProfile -File scripts/worktree/tests/Run-PruneTests.ps1`
Expected: all Pester tests pass. Then run `pnpm run lint` and `pnpm run type-check`; both must pass.

- [ ] **Step 5: Squash the WIP commits, push and open a draft PR**

Commit message: `fix(worktree): harden prune with dry-run, lock and Pester coverage (recovers #329)`. After the PR is open, ask the owner before deleting `backup/worktree-prune-review-2026-12-28`.

---

### Task 5: Delete stale local branches

**Files:** none.

- [ ] **Step 1: Prove they hold no unique work**

Run: `git log --oneline main..chore/repo-audit-2026-12-28; git log --oneline main..fix/worktree-prune-review`
Expected: no output for either branch.

- [ ] **Step 2: Delete them locally**

Run: `git branch -d chore/repo-audit-2026-12-28 fix/worktree-prune-review`
Expected: `Deleted branch ...` twice. If git refuses, stop and report; do not use `-D`.

- [ ] **Step 3: Remote**

Run: `git ls-remote --heads origin chore/repo-audit-2026-12-28 fix/worktree-prune-review`. Delete any remote branch that shows up only after the owner says yes.

---

## Next (outside this plan)

- **E-invoicing phase 2 (#289), structured formats:** the spec is a draft and says it needs brainstorming. Phase 2 depends on phase 0, which stays open until #292 records the SPFE specification version. Run `superpowers:brainstorming` on it once #292 is resolved, or earlier if the owner waives #292 for phase 2 (UBL / EN 16931 do not depend on the SPFE specification). The open choice is approach A (in-house validator) vs B (library), decided by licence and offline CI use.
- **E-invoicing phase 1 remainder:** revise the phase 1 spec for recipient establishment and the exceptions in arts. 3–4 after Task 3.
