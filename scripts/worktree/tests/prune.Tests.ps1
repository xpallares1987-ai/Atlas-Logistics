# prune.Tests.ps1
# Pester 5 integration tests for scripts/worktree/prune.mjs (TDD red phase).
# Every scenario builds real git repos and worktrees under $env:TEMP and runs a COPY of the scripts.
# Exit codes asserted: 0 ok, 1 fatal (git unavailable), 2 partial (removal failed or state unknown), 3 lock held.

BeforeAll {
    Import-Module (Join-Path $PSScriptRoot 'helpers\PruneSandbox.psm1') -Force
    $script:ExitOk = 0
    $script:ExitFatal = 1
    $script:ExitPartial = 2
    $script:ExitLocked = 3
}

Describe 'prune.mjs safety and hardening' {

    AfterEach {
        Remove-AllPruneSandboxes
    }

    It 'a. positive control: merged, clean, pushed worktree is removed under --apply with a merged reason' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'

        $r = Invoke-Prune -Sandbox $sb -Apply

        $r.ExitCode | Should -Be $script:ExitOk
        Test-Path -LiteralPath $wt.Path | Should -BeFalse
        Test-BranchExists -Sandbox $sb -Branch $wt.Branch | Should -BeFalse
        Test-RemoteBranchExists -Sandbox $sb -Branch $wt.Branch | Should -BeFalse
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-ok')
        $lines.Count | Should -Be 1
        $lines[0] | Should -Match '^REMOVED'
        $lines[0] | Should -Match 'merged'
    }

    It 'b. dry-run (<Label>) removes nothing, prints "would remove" for the positive control, exits 0' -ForEach @(
        @{ Label = 'no flag'; Flags = @() },
        @{ Label = '--whatif'; Flags = @('--whatif') },
        @{ Label = '--dry-run'; Flags = @('--dry-run') }
    ) {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'

        $r = Invoke-Prune -Sandbox $sb -ExtraArgs $Flags

        $r.ExitCode | Should -Be $script:ExitOk
        Test-Path -LiteralPath $wt.Path | Should -BeTrue
        Test-BranchExists -Sandbox $sb -Branch $wt.Branch | Should -BeTrue
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-ok')
        $lines[0] | Should -Match '^would remove'
    }

    It 'c. corrupted worktree (.git file points at a missing gitdir) is kept as not-a-valid-worktree, the rest is still processed, exit 2' {
        $sb = New-PruneSandbox
        $bad = New-ManagedWorktree -Sandbox $sb -Name 'wt-corrupt'
        $ok = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'
        Set-Content -LiteralPath (Join-Path $bad.Path '.git') -Value 'gitdir: C:/does/not/exist/worktrees/wt-corrupt' -Encoding ASCII

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $bad.Path | Should -BeTrue
        $badLines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-corrupt')
        $badLines.Count | Should -Be 1
        $badLines[0] | Should -Match '^keep'
        $badLines[0] | Should -Match 'not a valid worktree'
        Test-Path -LiteralPath $ok.Path | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitPartial
    }

    It 'd. folder in use by another process is kept (removal failed), the other merged worktree is removed, its branch is kept, exit 2' {
        $sb = New-PruneSandbox
        $locked = New-ManagedWorktree -Sandbox $sb -Name 'wt-locked'
        $ok = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'
        $proc = Start-LockingProcess -Sandbox $sb -Dir $locked.Path
        try {
            $r = Invoke-Prune -Sandbox $sb -Apply
        } finally {
            Stop-LockingProcess -Process $proc
        }

        Test-CrashFree -Result $r | Should -BeTrue
        Test-Path -LiteralPath $locked.Path | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $locked.Path '.git') | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $locked.Path ($locked.Branch + '.txt')) | Should -BeTrue
        Test-BranchExists -Sandbox $sb -Branch $locked.Branch | Should -BeTrue
        $lockedLines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-locked')
        $lockedLines[0] | Should -Not -Match '^REMOVED'
        Test-Path -LiteralPath $ok.Path | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitPartial
    }

    It 'e. uncommitted change to a tracked file keeps the worktree' {
        $sb = New-PruneSandbox
        $dirty = New-ManagedWorktree -Sandbox $sb -Name 'wt-dirty'
        $ok = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'
        Add-Content -LiteralPath (Join-Path $dirty.Path ($dirty.Branch + '.txt')) -Value 'uncommitted edit' -Encoding ASCII

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $dirty.Path | Should -BeTrue
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-dirty')
        $lines[0] | Should -Match '^keep'
        $lines[0] | Should -Match 'uncommitted'
        Test-Path -LiteralPath $ok.Path | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'f. untracked file keeps the worktree' {
        $sb = New-PruneSandbox
        $untracked = New-ManagedWorktree -Sandbox $sb -Name 'wt-untracked'
        $ok = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'
        Set-Content -LiteralPath (Join-Path $untracked.Path 'notes.txt') -Value 'never committed' -Encoding ASCII

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $untracked.Path | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $untracked.Path 'notes.txt') | Should -BeTrue
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-untracked')
        $lines[0] | Should -Match '^keep'
        $lines[0] | Should -Match 'untracked'
        Test-Path -LiteralPath $ok.Path | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'g. ignored file outside node_modules (secret.env) keeps the worktree, because removal would destroy it' {
        $sb = New-PruneSandbox
        $ignored = New-ManagedWorktree -Sandbox $sb -Name 'wt-ignored-env'
        $ok = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'
        Set-Content -LiteralPath (Join-Path $ignored.Path 'secret.env') -Value 'FAKE_VALUE=1' -Encoding ASCII

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $ignored.Path | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $ignored.Path 'secret.env') | Should -BeTrue
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-ignored-env')
        $lines[0] | Should -Match '^keep'
        Test-Path -LiteralPath $ok.Path | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'g. ignored file under node_modules/ does NOT block removal (rule: node_modules is rebuildable; other ignored files block)' {
        $sb = New-PruneSandbox
        $deps = New-ManagedWorktree -Sandbox $sb -Name 'wt-node-modules'
        New-Item -ItemType Directory -Force -Path (Join-Path $deps.Path 'node_modules\pkg') | Out-Null
        Set-Content -LiteralPath (Join-Path $deps.Path 'node_modules\pkg\index.js') -Value 'module.exports = 1' -Encoding ASCII

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $deps.Path | Should -BeFalse
        Test-BranchExists -Sandbox $sb -Branch $deps.Branch | Should -BeFalse
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-node-modules')
        $lines[0] | Should -Match '^REMOVED'
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'h. unpushed commit on a branch WITH upstream keeps the worktree' {
        $sb = New-PruneSandbox
        $unpushed = New-ManagedWorktree -Sandbox $sb -Name 'wt-unpushed'
        $ok = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'
        Set-Content -LiteralPath (Join-Path $unpushed.Path 'extra.txt') -Value 'local only' -Encoding ASCII
        Invoke-Git -Dir $unpushed.Path -GitArgs @('add', '--', 'extra.txt') | Out-Null
        Invoke-Git -Dir $unpushed.Path -GitArgs @('commit', '-q', '-m', 'local only commit') | Out-Null

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $unpushed.Path | Should -BeTrue
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-unpushed')
        $lines[0] | Should -Match '^keep'
        $lines[0] | Should -Match 'unpushed'
        Test-Path -LiteralPath $ok.Path | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'i. branch with NO upstream (never pushed) and a MERGED PR keeps the worktree (unknown state is unsafe)' {
        $sb = New-PruneSandbox
        $noUp = New-ManagedWorktree -Sandbox $sb -Name 'wt-noupstream' -NoPush
        $ok = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $noUp.Path | Should -BeTrue
        Test-BranchExists -Sandbox $sb -Branch $noUp.Branch | Should -BeTrue
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-noupstream')
        $lines[0] | Should -Match '^keep'
        Test-Path -LiteralPath $ok.Path | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'j. missing remote (no origin): nothing crashes, every worktree is kept with a reason, exit 2 (remote state cannot be determined)' {
        $sb = New-PruneSandbox -NoOrigin
        $a = New-ManagedWorktree -Sandbox $sb -Name 'wt-no-origin-a' -NoPush
        $b = New-ManagedWorktree -Sandbox $sb -Name 'wt-no-origin-b' -NoPush

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-CrashFree -Result $r | Should -BeTrue
        Test-Path -LiteralPath $a.Path | Should -BeTrue
        Test-Path -LiteralPath $b.Path | Should -BeTrue
        $aLines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-no-origin-a')
        $aLines[0] | Should -Match '^keep'
        $bLines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-no-origin-b')
        $bLines[0] | Should -Match '^keep'
        $r.ExitCode | Should -Be $script:ExitPartial
    }

    It 'k. paths with spaces in repo root AND ATLAS_WT_ROOT: positive control is still removed' {
        $sb = New-PruneSandbox -WithSpaces
        $sb.Repo | Should -Match ' '
        $sb.WtRoot | Should -Match ' '
        $inWtRoot = New-ManagedWorktree -Sandbox $sb -Name 'feature wt' -Location 'wt'
        $inRepo = New-ManagedWorktree -Sandbox $sb -Name 'repo feature wt'

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $inWtRoot.Path | Should -BeFalse
        Test-Path -LiteralPath $inRepo.Path | Should -BeFalse
        $wtLines = @(Get-LinesFor -Text $r.Stdout -Leaf 'feature wt')
        $wtLines[0] | Should -Match '^REMOVED'
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'l. interrupted run: worktree whose .git entry was removed is kept and reported; a second run does not crash' {
        $sb = New-PruneSandbox
        $half = New-ManagedWorktree -Sandbox $sb -Name 'wt-half'
        $ok = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'
        Remove-Item -LiteralPath (Join-Path $half.Path '.git') -Force

        $first = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $half.Path | Should -BeTrue
        $halfLines = @(Get-LinesFor -Text $first.Stdout -Leaf 'wt-half')
        $halfLines[0] | Should -Match '^keep'
        Test-Path -LiteralPath $ok.Path | Should -BeFalse
        $first.ExitCode | Should -Be $script:ExitPartial

        $second = Invoke-Prune -Sandbox $sb -Apply
        Test-CrashFree -Result $second | Should -BeTrue
        Test-Path -LiteralPath $half.Path | Should -BeTrue
        $second.ExitCode | Should -Be $script:ExitPartial
    }

    It 'm. two simultaneous --apply runs: no folder is reported REMOVED by both, no crash, and one run exits 3 (lock held) or both exit 0 without double deletion' {
        $sb = New-PruneSandbox
        $names = @('wt-race-1', 'wt-race-2', 'wt-race-3')
        foreach ($n in $names) { New-ManagedWorktree -Sandbox $sb -Name $n | Out-Null }

        $h1 = Start-PruneProcess -Sandbox $sb -Apply
        $h2 = Start-PruneProcess -Sandbox $sb -Apply
        $r1 = Wait-PruneProcess -Handle $h1
        $r2 = Wait-PruneProcess -Handle $h2

        Test-CrashFree -Result $r1 | Should -BeTrue
        Test-CrashFree -Result $r2 | Should -BeTrue

        $both = @()
        foreach ($n in $names) {
            $removedBy1 = @(Get-LinesFor -Text $r1.Stdout -Leaf $n | Where-Object { $_ -match '^REMOVED' }).Count
            $removedBy2 = @(Get-LinesFor -Text $r2.Stdout -Leaf $n | Where-Object { $_ -match '^REMOVED' }).Count
            if ($removedBy1 -gt 0 -and $removedBy2 -gt 0) { $both += $n }
        }
        $both.Count | Should -Be 0

        $lockHeldOrCleanExit = (($r1.ExitCode -eq $script:ExitLocked) -or ($r2.ExitCode -eq $script:ExitLocked) -or ($r1.ExitCode -eq $script:ExitOk -and $r2.ExitCode -eq $script:ExitOk))
        $lockHeldOrCleanExit | Should -BeTrue

        foreach ($n in $names) {
            Test-Path -LiteralPath (Join-Path $sb.Repo ('.claude\worktrees\' + $n)) | Should -BeFalse
        }
    }

    It 'n. one failing folder does not stop the rest: locked folder kept, two other merged worktrees removed, exit 2' {
        $sb = New-PruneSandbox
        $locked = New-ManagedWorktree -Sandbox $sb -Name 'wt-n-locked'
        $a = New-ManagedWorktree -Sandbox $sb -Name 'wt-n-a'
        $b = New-ManagedWorktree -Sandbox $sb -Name 'wt-n-b'
        $proc = Start-LockingProcess -Sandbox $sb -Dir $locked.Path
        try {
            $r = Invoke-Prune -Sandbox $sb -Apply
        } finally {
            Stop-LockingProcess -Process $proc
        }

        Test-CrashFree -Result $r | Should -BeTrue
        Test-Path -LiteralPath $locked.Path | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $locked.Path '.git') | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $locked.Path ($locked.Branch + '.txt')) | Should -BeTrue
        Test-Path -LiteralPath $a.Path | Should -BeFalse
        Test-Path -LiteralPath $b.Path | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitPartial
    }

    It 'o. decision log: every worktree gets exactly one output line that contains its path and a non-empty reason' {
        $sb = New-PruneSandbox
        $names = @('wt-log-ok', 'wt-log-dirty', 'wt-log-open', 'wt-log-none')
        New-ManagedWorktree -Sandbox $sb -Name 'wt-log-ok' | Out-Null
        $dirty = New-ManagedWorktree -Sandbox $sb -Name 'wt-log-dirty'
        New-ManagedWorktree -Sandbox $sb -Name 'wt-log-open' -PrState 'OPEN' | Out-Null
        New-ManagedWorktree -Sandbox $sb -Name 'wt-log-none' -PrState 'NONE' | Out-Null
        Add-Content -LiteralPath (Join-Path $dirty.Path ($dirty.Branch + '.txt')) -Value 'edit' -Encoding ASCII

        $r = Invoke-Prune -Sandbox $sb

        foreach ($n in $names) {
            $lines = @(Get-LinesFor -Text $r.Stdout -Leaf $n)
            $lines.Count | Should -Be 1
            $after = $lines[0].Substring($lines[0].IndexOf($n) + $n.Length)
            $after | Should -Match '[A-Za-z]'
        }
    }

    It 'p. exit 0 when every decision succeeded, including keeps by policy' {
        $sb = New-PruneSandbox
        $dirty = New-ManagedWorktree -Sandbox $sb -Name 'wt-p-dirty'
        New-ManagedWorktree -Sandbox $sb -Name 'wt-p-open' -PrState 'OPEN' | Out-Null
        Add-Content -LiteralPath (Join-Path $dirty.Path ($dirty.Branch + '.txt')) -Value 'edit' -Encoding ASCII

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $dirty.Path | Should -BeTrue
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'p. exit 1 (fatal) when git is unavailable: PATH holds only an empty directory; nothing is removed' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'

        $r = Invoke-Prune -Sandbox $sb -Apply -PathOverride $sb.EmptyBin

        $r.ExitCode | Should -Be $script:ExitFatal
        $r.Stderr | Should -Match 'ENOENT'
        Test-Path -LiteralPath $wt.Path | Should -BeTrue
        @(Get-VerdictLines -Text $r.Stdout | Where-Object { $_ -match '^REMOVED' }).Count | Should -Be 0
    }

    It 'q. lost-branch guard: a folder still on disk after a "successful" removal keeps its local branch and is not reported REMOVED' {
        $sb = New-PruneSandbox
        $fault = New-ManagedWorktree -Sandbox $sb -Name 'wt-q-fault'
        $ok = New-ManagedWorktree -Sandbox $sb -Name 'wt-q-ok'

        $r = Invoke-Prune -Sandbox $sb -Apply -Env @{ FAKE_FAULT = 'remove-noop'; FAKE_FAULT_TARGET = 'wt-q-fault' }

        Test-Path -LiteralPath $fault.Path | Should -BeTrue
        Test-BranchExists -Sandbox $sb -Branch $fault.Branch | Should -BeTrue
        $faultLines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-q-fault')
        $faultLines[0] | Should -Not -Match '^REMOVED'
        Test-Path -LiteralPath $ok.Path | Should -BeFalse
        Test-BranchExists -Sandbox $sb -Branch $ok.Branch | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitPartial
    }

    It 'r. default run without flags states dry-run in its output and removes nothing' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'

        $r = Invoke-Prune -Sandbox $sb

        $r.Stdout | Should -Match 'dry-run'
        Test-Path -LiteralPath $wt.Path | Should -BeTrue
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 's. <Flag> overrides --apply: nothing is removed' -ForEach @(
        @{ Flag = '--whatif' },
        @{ Flag = '--dry-run' }
    ) {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'

        $r = Invoke-Prune -Sandbox $sb -Apply -ExtraArgs @($Flag)

        Test-Path -LiteralPath $wt.Path | Should -BeTrue
        Test-BranchExists -Sandbox $sb -Branch $wt.Branch | Should -BeTrue
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-ok')
        $lines[0] | Should -Match '^would remove'
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 't. node_modules of a nested workspace package does not block removal' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-nested'
        New-Item -ItemType Directory -Force -Path (Join-Path $wt.Path 'packages\ui\node_modules\pkg') | Out-Null
        Set-Content -LiteralPath (Join-Path $wt.Path 'packages\ui\node_modules\pkg\index.js') -Value 'module.exports = 1' -Encoding ASCII

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $wt.Path | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 't. ignored file in a folder whose name only ends in node_modules still blocks removal' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-lookalike'
        New-Item -ItemType Directory -Force -Path (Join-Path $wt.Path 'my_node_modules') | Out-Null
        Set-Content -LiteralPath (Join-Path $wt.Path 'my_node_modules\secret.env') -Value 'FAKE_VALUE=1' -Encoding ASCII

        Invoke-Prune -Sandbox $sb -Apply | Out-Null

        Test-Path -LiteralPath (Join-Path $wt.Path 'my_node_modules\secret.env') | Should -BeTrue
    }

    It 'u. squash-merged PR whose remote branch is deleted and pruned: worktree is removed' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-squashed'
        Invoke-Git -Dir $sb.Repo -GitArgs @('push', '-q', 'origin', '--delete', $wt.Branch) | Out-Null
        Invoke-Git -Dir $sb.Repo -GitArgs @('fetch', '-q', '--prune', 'origin') | Out-Null

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $wt.Path | Should -BeFalse
        Test-BranchExists -Sandbox $sb -Branch $wt.Branch | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'u. PR head rewritten on GitHub by a rebase of the same changes: worktree is removed' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-rebased'
        $clone = New-OtherClone -Sandbox $sb
        Add-Commit -Dir $clone -File 'main-moved.txt' | Out-Null
        Invoke-Git -Dir $clone -GitArgs @('checkout', '-q', $wt.Branch) | Out-Null
        Invoke-Git -Dir $clone -GitArgs @('rebase', '-q', 'main') | Out-Null
        Invoke-Git -Dir $clone -GitArgs @('push', '-q', '--force', 'origin', $wt.Branch) | Out-Null
        $sb.PrStates[$wt.Branch].headRefOid = (Invoke-Git -Dir $clone -GitArgs @('rev-parse', 'HEAD')).Text

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $wt.Path | Should -BeFalse
        Test-RemoteBranchExists -Sandbox $sb -Branch $wt.Branch | Should -BeFalse
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'v. commit pushed after the PR was merged keeps the worktree and both branches' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-followup'
        Add-Commit -Dir $wt.Path -File 'followup.txt' | Out-Null
        Invoke-Git -Dir $wt.Path -GitArgs @('push', '-q') | Out-Null

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $wt.Path | Should -BeTrue
        Test-BranchExists -Sandbox $sb -Branch $wt.Branch | Should -BeTrue
        Test-RemoteBranchExists -Sandbox $sb -Branch $wt.Branch | Should -BeTrue
        $lines = @(Get-LinesFor -Text $r.Stdout -Leaf 'wt-followup')
        $lines[0] | Should -Match '^keep'
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'v. remote branch that someone else moved after the merge is not deleted' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-remote-moved'
        $clone = New-OtherClone -Sandbox $sb
        Invoke-Git -Dir $clone -GitArgs @('checkout', '-q', $wt.Branch) | Out-Null
        Add-Commit -Dir $clone -File 'by-other.txt' | Out-Null
        Invoke-Git -Dir $clone -GitArgs @('push', '-q') | Out-Null

        $r = Invoke-Prune -Sandbox $sb -Apply

        Test-Path -LiteralPath $wt.Path | Should -BeFalse
        Test-RemoteBranchExists -Sandbox $sb -Branch $wt.Branch | Should -BeTrue
        $r.ExitCode | Should -Be $script:ExitOk
    }

    It 'v. MERGED PR without a head commit id keeps the worktree' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-no-oid'
        $sb.PrStates[$wt.Branch] = @{ state = 'MERGED' }

        Invoke-Prune -Sandbox $sb -Apply | Out-Null

        Test-Path -LiteralPath $wt.Path | Should -BeTrue
    }

    It 'w. leftover pid lock file (<Label>) does not block a run' -ForEach @(
        @{ Label = 'empty'; Content = '' },
        @{ Label = 'pid reused by a live process'; Content = [string]$PID }
    ) {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'
        [System.IO.File]::WriteAllText((Join-Path $sb.Repo '.git\prune-worktrees.lock'), $Content)

        $r = Invoke-Prune -Sandbox $sb -Apply

        $r.ExitCode | Should -Be $script:ExitOk
        Test-Path -LiteralPath $wt.Path | Should -BeFalse
    }

    It 'x. a live lock holder blocks the run with exit 3; killing it frees the lock' {
        $sb = New-PruneSandbox
        $wt = New-ManagedWorktree -Sandbox $sb -Name 'wt-ok'
        $holder = Start-LockHolder -Sandbox $sb
        $holder.StandardOutput.ReadLine() | Should -Be 'acquired'

        $blocked = Invoke-Prune -Sandbox $sb -Apply
        $blocked.ExitCode | Should -Be $script:ExitLocked
        $blocked.Stdout | Should -Match '^LOCKED'
        Test-Path -LiteralPath $wt.Path | Should -BeTrue

        Stop-LockingProcess -Process $holder
        $after = Invoke-Prune -Sandbox $sb -Apply
        $after.ExitCode | Should -Be $script:ExitOk
        Test-Path -LiteralPath $wt.Path | Should -BeFalse
    }

    It 'x. of several simultaneous acquirers exactly one gets the lock' {
        $sb = New-PruneSandbox
        $holders = @(1..5 | ForEach-Object { Start-LockHolder -Sandbox $sb })

        $answers = @($holders | ForEach-Object { $_.StandardOutput.ReadLine() })

        @($answers | Where-Object { $_ -eq 'acquired' }).Count | Should -Be 1
        @($answers | Where-Object { $_ -eq 'busy' }).Count | Should -Be 4
    }
}
