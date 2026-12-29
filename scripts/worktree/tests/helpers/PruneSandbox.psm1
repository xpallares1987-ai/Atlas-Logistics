# PruneSandbox.psm1
# Test-only helpers for scripts/worktree/prune.mjs. Every directory this module creates lives
# under $env:TEMP, and every node run is pointed at a COPY of the scripts inside that sandbox.
# Compatible with Windows PowerShell 5.1 and PowerShell 7 (no ternary, no ??, no -Parallel).

$script:PreloadPath = Join-Path $PSScriptRoot 'fake-gh-preload.cjs'
$script:HoldLockPath = Join-Path $PSScriptRoot 'hold-lock.mjs'
$script:WorktreeSource = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$script:AllSandboxes = New-Object System.Collections.ArrayList
$script:Utf8 = New-Object System.Text.UTF8Encoding($false)

function Assert-InTemp {
    param([Parameter(Mandatory = $true)][string]$Path)
    $full = [System.IO.Path]::GetFullPath($Path).TrimEnd('\')
    $tmp = [System.IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
    if (-not $full.StartsWith($tmp, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw ('SAFETY GUARD: refusing to touch ' + $full + ' because it is outside TEMP (' + $tmp + ')')
    }
    return $full
}

function Invoke-Git {
    param(
        [Parameter(Mandatory = $true)][string]$Dir,
        [Parameter(Mandatory = $true)][string[]]$GitArgs,
        [switch]$AllowFail
    )
    $ErrorActionPreference = 'Continue'
    $output = & git -C $Dir @GitArgs 2>&1
    $code = $LASTEXITCODE
    $text = (@($output) | ForEach-Object { [string]$_ }) -join "`n"
    if ($code -ne 0 -and -not $AllowFail) {
        throw ('git ' + ($GitArgs -join ' ') + ' failed in ' + $Dir + ': ' + $text)
    }
    return [pscustomobject]@{ ExitCode = $code; Text = $text.Trim() }
}

function New-PruneSandbox {
    param([switch]$WithSpaces, [switch]$NoOrigin)

    $tag = [guid]::NewGuid().ToString('N').Substring(0, 10)
    if ($WithSpaces) { $folder = 'prune test root ' + $tag } else { $folder = 'prune-test-' + $tag }
    $root = Assert-InTemp (Join-Path $env:TEMP $folder)
    New-Item -ItemType Directory -Force -Path $root | Out-Null

    $origin = Join-Path $root 'origin.git'
    $repo = Join-Path $root 'repo'
    if ($WithSpaces) { $wtRoot = Join-Path $root 'atlas wt root' } else { $wtRoot = Join-Path $root 'wt' }
    $emptyBin = Join-Path $root 'empty-bin'
    New-Item -ItemType Directory -Force -Path $emptyBin | Out-Null
    New-Item -ItemType Directory -Force -Path $wtRoot | Out-Null

    Invoke-Git -Dir $root -GitArgs @('init', '--bare', '-q', $origin) | Out-Null
    Invoke-Git -Dir $root -GitArgs @('init', '-q', '-b', 'main', $repo) | Out-Null
    Invoke-Git -Dir $repo -GitArgs @('config', 'user.name', 'Prune Tester') | Out-Null
    Invoke-Git -Dir $repo -GitArgs @('config', 'user.email', 'prune-tester@example.invalid') | Out-Null

    $scriptDir = Join-Path $repo 'scripts\worktree'
    New-Item -ItemType Directory -Force -Path $scriptDir | Out-Null
    Get-ChildItem -LiteralPath $script:WorktreeSource -Filter '*.mjs' -File | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $scriptDir $_.Name)
    }

    [System.IO.File]::WriteAllText((Join-Path $repo 'README.md'), "sandbox repo`n", $script:Utf8)
    [System.IO.File]::WriteAllText((Join-Path $repo '.gitignore'), "*.env`nnode_modules/`n.claude/`n", $script:Utf8)
    Invoke-Git -Dir $repo -GitArgs @('add', '--', '.gitignore', 'README.md', 'scripts') | Out-Null
    Invoke-Git -Dir $repo -GitArgs @('commit', '-q', '-m', 'sandbox init') | Out-Null

    if (-not $NoOrigin) {
        Invoke-Git -Dir $repo -GitArgs @('remote', 'add', 'origin', $origin) | Out-Null
        Invoke-Git -Dir $repo -GitArgs @('push', '-q', '-u', 'origin', 'main') | Out-Null
    }

    $sandbox = [pscustomobject]@{
        Root = $root
        Repo = $repo
        Origin = $origin
        WtRoot = $wtRoot
        EmptyBin = $emptyBin
        PruneScript = (Join-Path $scriptDir 'prune.mjs')
        NodeExe = (Get-Command node -CommandType Application).Source
        PrStates = @{}
        Processes = (New-Object System.Collections.ArrayList)
    }
    [void]$script:AllSandboxes.Add($sandbox)
    return $sandbox
}

function New-ManagedWorktree {
    param(
        [Parameter(Mandatory = $true)]$Sandbox,
        [Parameter(Mandatory = $true)][string]$Name,
        [ValidateSet('repo', 'wt')][string]$Location = 'repo',
        [ValidateSet('MERGED', 'OPEN', 'NONE')][string]$PrState = 'MERGED',
        [switch]$NoPush
    )
    $branch = $Name -replace ' ', '-'
    if ($Location -eq 'repo') {
        $parent = Join-Path $Sandbox.Repo '.claude\worktrees'
    } else {
        $parent = $Sandbox.WtRoot
    }
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    $path = Join-Path $parent $Name

    Invoke-Git -Dir $Sandbox.Repo -GitArgs @('worktree', 'add', '-q', '-b', $branch, $path, 'main') | Out-Null
    $file = $branch + '.txt'
    [System.IO.File]::WriteAllText((Join-Path $path $file), ('work of ' + $branch + "`n"), $script:Utf8)
    Invoke-Git -Dir $path -GitArgs @('add', '--', $file) | Out-Null
    Invoke-Git -Dir $path -GitArgs @('commit', '-q', '-m', ('work on ' + $branch)) | Out-Null
    if (-not $NoPush) {
        Invoke-Git -Dir $path -GitArgs @('push', '-q', '-u', 'origin', $branch) | Out-Null
    }
    # The PR head is what GitHub merged: the pushed commit, or one this repo never saw with -NoPush.
    if ($NoPush) { $headOid = '1' * 40 } else { $headOid = (Invoke-Git -Dir $path -GitArgs @('rev-parse', 'HEAD')).Text }
    # "NONE" means gh returns no PR at all, so the branch is left out of the fake map.
    if ($PrState -ne 'NONE') { $Sandbox.PrStates[$branch] = @{ state = $PrState; headRefOid = $headOid } }
    return [pscustomobject]@{ Name = $Name; Path = $path; Branch = $branch }
}

function Quote-Arg {
    param([string]$Value)
    return '"' + $Value + '"'
}

function Start-PruneProcess {
    param(
        [Parameter(Mandatory = $true)]$Sandbox,
        [switch]$Apply,
        [string[]]$ExtraArgs = @(),
        [hashtable]$Env = @{},
        [string]$PathOverride = ''
    )
    if (-not $Sandbox.WtRoot.StartsWith($Sandbox.Root, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'SAFETY GUARD: ATLAS_WT_ROOT is outside the sandbox'
    }
    $argString = '--require ' + (Quote-Arg $script:PreloadPath) + ' ' + (Quote-Arg $Sandbox.PruneScript)
    if ($Apply) { $argString += ' --apply' }
    foreach ($extra in $ExtraArgs) { $argString += ' ' + $extra }

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Sandbox.NodeExe
    $psi.Arguments = $argString
    $psi.WorkingDirectory = $Sandbox.Repo
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = $script:Utf8
    $psi.StandardErrorEncoding = $script:Utf8
    if ($PathOverride -ne '') { $psi.EnvironmentVariables['PATH'] = $PathOverride }
    $psi.EnvironmentVariables['ATLAS_WT_ROOT'] = $Sandbox.WtRoot
    $psi.EnvironmentVariables['FAKE_GH_JSON'] = ($Sandbox.PrStates | ConvertTo-Json -Compress)
    foreach ($key in $Env.Keys) { $psi.EnvironmentVariables[$key] = [string]$Env[$key] }

    $proc = [System.Diagnostics.Process]::Start($psi)
    return [pscustomobject]@{
        Process = $proc
        StdoutTask = $proc.StandardOutput.ReadToEndAsync()
        StderrTask = $proc.StandardError.ReadToEndAsync()
    }
}

function Wait-PruneProcess {
    param([Parameter(Mandatory = $true)]$Handle, [int]$TimeoutMs = 120000)
    if (-not $Handle.Process.WaitForExit($TimeoutMs)) {
        $Handle.Process.Kill()
        throw 'prune.mjs did not finish within the timeout'
    }
    $Handle.Process.WaitForExit()
    return [pscustomobject]@{
        ExitCode = $Handle.Process.ExitCode
        Stdout = $Handle.StdoutTask.Result
        Stderr = $Handle.StderrTask.Result
    }
}

function Invoke-Prune {
    param(
        [Parameter(Mandatory = $true)]$Sandbox,
        [switch]$Apply,
        [string[]]$ExtraArgs = @(),
        [hashtable]$Env = @{},
        [string]$PathOverride = ''
    )
    $handle = Start-PruneProcess -Sandbox $Sandbox -Apply:$Apply -ExtraArgs $ExtraArgs -Env $Env -PathOverride $PathOverride
    return Wait-PruneProcess -Handle $handle
}

function Start-LockingProcess {
    param([Parameter(Mandatory = $true)]$Sandbox, [Parameter(Mandatory = $true)][string]$Dir)
    if (-not $Dir.StartsWith($Sandbox.Root, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'SAFETY GUARD: locking process must run inside the sandbox'
    }
    $shell = (Get-Process -Id $PID).Path
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $shell
    $psi.Arguments = '-NoProfile -NonInteractive -Command "Start-Sleep -Seconds 600"'
    $psi.WorkingDirectory = $Dir
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    [void]$Sandbox.Processes.Add($proc)
    Start-Sleep -Milliseconds 1500
    return $proc
}

function Add-Commit {
    # Commits one new file in a worktree and returns the new commit id.
    param([Parameter(Mandatory = $true)][string]$Dir, [Parameter(Mandatory = $true)][string]$File)
    [System.IO.File]::WriteAllText((Join-Path $Dir $File), ('content of ' + $File + "`n"), $script:Utf8)
    Invoke-Git -Dir $Dir -GitArgs @('add', '--', $File) | Out-Null
    Invoke-Git -Dir $Dir -GitArgs @('commit', '-q', '-m', ('add ' + $File)) | Out-Null
    return (Invoke-Git -Dir $Dir -GitArgs @('rev-parse', 'HEAD')).Text
}

function New-OtherClone {
    # A second clone of origin: commits pushed from it are unknown to the sandbox repo.
    param([Parameter(Mandatory = $true)]$Sandbox)
    $clone = Join-Path $Sandbox.Root 'other-clone'
    Invoke-Git -Dir $Sandbox.Root -GitArgs @('clone', '-q', '-b', 'main', $Sandbox.Origin, $clone) | Out-Null
    Invoke-Git -Dir $clone -GitArgs @('config', 'user.name', 'Other Tester') | Out-Null
    Invoke-Git -Dir $clone -GitArgs @('config', 'user.email', 'other-tester@example.invalid') | Out-Null
    return $clone
}

function Start-LockHolder {
    # Starts a process that takes the prune lock through the sandbox copy of lock.mjs.
    param([Parameter(Mandatory = $true)]$Sandbox)
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Sandbox.NodeExe
    $lockModule = Join-Path (Split-Path -Parent $Sandbox.PruneScript) 'lock.mjs'
    $psi.Arguments = (Quote-Arg $script:HoldLockPath) + ' ' + (Quote-Arg $lockModule) + ' ' + (Quote-Arg (Join-Path $Sandbox.Repo '.git'))
    $psi.WorkingDirectory = $Sandbox.Root
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    [void]$Sandbox.Processes.Add($proc)
    return $proc
}

function Stop-LockingProcess {
    param([Parameter(Mandatory = $true)]$Process)
    try {
        if (-not $Process.HasExited) {
            $Process.Kill()
            [void]$Process.WaitForExit(5000)
        }
    } catch {
        # already gone
    }
}

function Remove-PruneSandbox {
    param([Parameter(Mandatory = $true)]$Sandbox)
    foreach ($proc in @($Sandbox.Processes)) { Stop-LockingProcess -Process $proc }
    $root = Assert-InTemp $Sandbox.Root
    for ($i = 0; $i -lt 5 -and (Test-Path -LiteralPath $root); $i++) {
        try {
            Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    if (Test-Path -LiteralPath $root) {
        Write-Warning ('could not fully delete sandbox ' + $root + ' (still locked)')
    }
    [void]$script:AllSandboxes.Remove($Sandbox)
}

function Remove-AllPruneSandboxes {
    foreach ($sandbox in @($script:AllSandboxes)) { Remove-PruneSandbox -Sandbox $sandbox }
}

function Test-BranchExists {
    param([Parameter(Mandatory = $true)]$Sandbox, [Parameter(Mandatory = $true)][string]$Branch)
    $result = Invoke-Git -Dir $Sandbox.Repo -GitArgs @('branch', '--list', $Branch)
    return ($result.Text -ne '')
}

function Test-RemoteBranchExists {
    param([Parameter(Mandatory = $true)]$Sandbox, [Parameter(Mandatory = $true)][string]$Branch)
    $result = Invoke-Git -Dir $Sandbox.Repo -GitArgs @('ls-remote', '--heads', 'origin', $Branch) -AllowFail
    return ($result.Text -ne '')
}

function Get-LinesFor {
    param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text, [Parameter(Mandatory = $true)][string]$Leaf)
    $pattern = '(^|[\\/\s])' + [regex]::Escape($Leaf) + '(\s|$)'
    return @($Text -split "`r?`n" | Where-Object { $_ -match $pattern })
}

function Get-VerdictLines {
    param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text)
    return @($Text -split "`r?`n" | Where-Object { $_ -match '^(REMOVED|would remove|keep)\s' })
}

function Test-CrashFree {
    # True when stderr has no Node stack frames or uncaught-exception markers.
    param([Parameter(Mandatory = $true)]$Result)
    return (-not [regex]::IsMatch($Result.Stderr, '(?m)^\s+at\s|Uncaught|UnhandledPromise|TypeError|ReferenceError'))
}

Export-ModuleMember -Function Assert-InTemp, Invoke-Git, New-PruneSandbox, New-ManagedWorktree,
    Start-PruneProcess, Wait-PruneProcess, Invoke-Prune, Start-LockingProcess, Stop-LockingProcess,
    Remove-PruneSandbox, Remove-AllPruneSandboxes, Test-BranchExists, Test-RemoteBranchExists,
    Get-LinesFor, Get-VerdictLines, Test-CrashFree, Add-Commit, New-OtherClone, Start-LockHolder
