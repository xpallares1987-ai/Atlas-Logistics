<#
.SYNOPSIS
    Runs the Atlas-Logistics Fastify backend on this workstation and publishes it
    over HTTPS with Tailscale Funnel, so the Vercel SPA can reach it at zero cost.

.DESCRIPTION
    1. Starts the backend in production mode (`tsx src/server.ts`, port 3001) with the
       cross-site settings the Vercel SPA needs (CORS_ORIGIN, SESSION_COOKIE_SAMESITE=none,
       TRUST_PROXY=loopback, ENFORCE_HTTPS=false behind Funnel's TLS). Secrets keep coming
       from the gitignored `.env.production` / `.env.local`.
    2. Waits for `GET /health`.
    3. Publishes the port with `tailscale funnel --bg` (persisted by tailscaled across reboots).
    4. Prints the public URL to use as `VITE_API_URL` in Vercel.

    -Install registers a per-user Scheduled Task that runs this script at logon.
    -Uninstall removes that task. -Stop stops the backend and the Funnel.

.NOTES
    @file scripts/tunnel/Start-PublicBackend.ps1
    @module scripts/tunnel
    @see docs/runbooks/public-backend-tailscale-funnel.md
#>
[CmdletBinding(DefaultParameterSetName = "Run")]
param(
    [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path,
    [int]$Port = 3001,
    [string[]]$AllowedOrigins = @(
        "https://atlas-logistics-xpallares1987-ais-projects.vercel.app",
        "https://atlas-logistics-git-main-xpallares1987-ais-projects.vercel.app"
    ),
    [int]$HealthTimeoutSec = 120,
    [Parameter(ParameterSetName = "Install")][switch]$Install,
    [Parameter(ParameterSetName = "Uninstall")][switch]$Uninstall,
    [Parameter(ParameterSetName = "Stop")][switch]$Stop
)

# ==== 1. CONSTANTS & HELPERS ====
$ErrorActionPreference = "Stop"
$TaskName = "Atlas-Logistics Public Backend"
$StateDir = Join-Path $env:LOCALAPPDATA "Atlas-Logistics"
$LogFile = Join-Path $StateDir "public-backend.log"
$PidFile = Join-Path $StateDir "public-backend.pid"
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

function Write-Log([string]$Message) {
    $line = "{0:u} {1}" -f (Get-Date), $Message
    Add-Content -Path $LogFile -Value $line
    Write-Host $line
}

function Get-TailscaleExe {
    $cmd = Get-Command tailscale -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $default = "C:\Program Files\Tailscale\tailscale.exe"
    if (Test-Path $default) { return $default }
    throw "tailscale.exe not found. Install it with: winget install --id Tailscale.Tailscale -e"
}

function Test-BackendHealth([string]$Url) {
    try { return (Invoke-WebRequest $Url -TimeoutSec 3 -UseBasicParsing).StatusCode -eq 200 } catch { return $false }
}

# ==== 2. SCHEDULED TASK MANAGEMENT ====
if ($Install) {
    $pwsh = (Get-Command pwsh).Source
    $action = New-ScheduledTaskAction -Execute $pwsh `
        -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -RepoRoot `"$RepoRoot`""
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
        -ExecutionTimeLimit ([TimeSpan]::Zero)
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Write-Log "Scheduled Task '$TaskName' registered (runs at logon)."
    return
}
if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Log "Scheduled Task '$TaskName' removed."
    return
}
if ($Stop) {
    & (Get-TailscaleExe) funnel --https=443 off 2>&1 | Out-Null
    if (Test-Path $PidFile) {
        $backendPid = [int](Get-Content $PidFile)
        # taskkill /T stops the whole pnpm -> node process tree.
        & taskkill.exe /PID $backendPid /T /F 2>&1 | Out-Null
        Remove-Item $PidFile -Force
    }
    Write-Log "Backend and Funnel stopped."
    return
}

# ==== 3. START BACKEND ====
$healthUrl = "http://127.0.0.1:$Port/health"
if (Test-BackendHealth $healthUrl) {
    Write-Log "Backend already answering on port $Port; reusing it."
} else {
    # Process-level values win over .env.local (dotenv runs with override: false).
    $env:NODE_ENV = "production"
    $env:BACKEND_PORT = "$Port"
    $env:CORS_ORIGIN = ($AllowedOrigins -join ",")
    $env:SESSION_COOKIE_SAMESITE = "none"
    $env:TRUST_PROXY = "loopback"
    # Funnel terminates TLS and only serves HTTPS publicly; the backend sees plain
    # HTTP on loopback, so its own HTTP->HTTPS redirect would loop.
    $env:ENFORCE_HTTPS = "false"
    # tsx is called directly: `pnpm run` may first re-verify (and reinstall) node_modules.
    $tsx = Join-Path $RepoRoot "node_modules\.bin\tsx.cmd"
    if (-not (Test-Path $tsx)) { throw "tsx not found in $RepoRoot. Run 'pnpm install --frozen-lockfile' first." }
    $proc = Start-Process -FilePath $tsx -ArgumentList "src/server.ts" -WorkingDirectory $RepoRoot `
        -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $StateDir "backend.out.log") `
        -RedirectStandardError (Join-Path $StateDir "backend.err.log")
    Set-Content -Path $PidFile -Value $proc.Id
    Write-Log "Backend starting (pid $($proc.Id)) from $RepoRoot."

    $deadline = (Get-Date).AddSeconds($HealthTimeoutSec)
    $healthy = $false
    while (-not $healthy -and (Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 2
        if ($proc.HasExited) { throw "Backend exited with code $($proc.ExitCode). See $StateDir\backend.err.log" }
        $healthy = Test-BackendHealth $healthUrl
    }
    if (-not $healthy) { throw "Backend did not answer $healthUrl within $HealthTimeoutSec s." }
    Write-Log "Backend healthy on $healthUrl."
}

# ==== 4. PUBLISH WITH TAILSCALE FUNNEL ====
$ts = Get-TailscaleExe
& $ts funnel --bg $Port 2>&1 | ForEach-Object { Write-Log "funnel: $_" }
$dnsName = ((& $ts status --json | ConvertFrom-Json).Self.DNSName).TrimEnd(".")
Write-Log "Public backend: https://$dnsName  (VITE_API_URL in Vercel, without /api suffix)"
