#Requires -Version 7.0
<#
.SYNOPSIS
    Registers the Windows scheduled task that prunes merged local worktrees every 30 minutes.
.DESCRIPTION
    @file install-prune-task.ps1
    @module scripts/worktree/install-prune-task
    Runs `node scripts/worktree/prune.mjs --apply` from the repository root as the current user.
    Output is appended to %LOCALAPPDATA%\Atlas-Logistics\worktree-prune.log. Re-running the
    script replaces the existing task. Remove it with:
        Unregister-ScheduledTask -TaskName Atlas-Worktree-Prune -Confirm:$false
.NOTES
    Requires explicit user approval before registration (see the worktree automation plan).
#>

$ErrorActionPreference = 'Stop'

$taskName = 'Atlas-Worktree-Prune'
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$node = (Get-Command node -ErrorAction Stop).Source
$logDir = Join-Path $env:LOCALAPPDATA 'Atlas-Logistics'
$null = New-Item -ItemType Directory -Force -Path $logDir
$log = Join-Path $logDir 'worktree-prune.log'

$command = "& '$node' 'scripts/worktree/prune.mjs' '--apply' *>> '$log'"
$action = New-ScheduledTaskAction -Execute 'pwsh.exe' `
    -Argument "-NoProfile -NonInteractive -Command `"$command`"" `
    -WorkingDirectory $repoRoot

$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes 30)

$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Description 'Removes local worktrees whose PR is merged and tree is clean (scripts/worktree/prune.mjs).' `
    -Force | Out-Null

Write-Output "Registered '$taskName' every 30 min. Log: $log"
