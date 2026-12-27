# Run-PruneTests.ps1
# Runs the prune.mjs Pester 5 suite under the shell that launches it (pwsh 7 or Windows PowerShell 5.1).
# Loads Pester 5 explicitly so the built-in Pester 3.4.0 is never used. Exits 1 when any test fails.
#
# Usage:
#   pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\worktree\tests\Run-PruneTests.ps1
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\worktree\tests\Run-PruneTests.ps1
# Optional: -PesterRoot <folder that contains a Pester\5.x.y\Pester.psd1 tree>
#           (default: %TEMP%\pester-tools, filled by Save-Module -Name Pester -MaximumVersion 5.99.99)

[CmdletBinding()]
param(
    [string]$PesterRoot = (Join-Path $env:TEMP 'pester-tools')
)

$ErrorActionPreference = 'Stop'

$manifest = Get-ChildItem -LiteralPath $PesterRoot -Recurse -Filter 'Pester.psd1' -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '[\\/]Pester[\\/]5\.' } |
    Sort-Object FullName -Descending |
    Select-Object -First 1
if ($null -eq $manifest) {
    Write-Error ('Pester 5 not found under ' + $PesterRoot + '. Run: Save-Module -Name Pester -MinimumVersion 5.5.0 -MaximumVersion 5.99.99 -Path ' + $PesterRoot + ' -Repository PSGallery')
    exit 1
}
Import-Module -Name $manifest.FullName -MinimumVersion 5.5.0 -Force

$config = New-PesterConfiguration
$config.Run.Path = Join-Path $PSScriptRoot 'prune.Tests.ps1'
$config.Run.PassThru = $true
$config.Output.Verbosity = 'Detailed'
$config.TestResult.Enabled = $true
$config.TestResult.OutputPath = Join-Path $env:TEMP ('prune-tests-' + $PSVersionTable.PSVersion.ToString() + '.xml')

Write-Host ('Shell: PowerShell ' + $PSVersionTable.PSVersion.ToString() + ' (' + $PSVersionTable.PSEdition + ')')
Write-Host ('Pester: ' + (Get-Module Pester).Version.ToString())

$result = Invoke-Pester -Configuration $config

Write-Host ''
Write-Host ('RESULT: passed=' + $result.PassedCount + ' failed=' + $result.FailedCount + ' skipped=' + $result.SkippedCount)
if ($result.FailedCount -gt 0) { exit 1 }
exit 0
