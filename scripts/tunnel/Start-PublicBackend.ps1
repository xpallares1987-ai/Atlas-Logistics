<#
.SYNOPSIS
    Runs the Atlas-Logistics Fastify backend on this workstation and publishes it
    over HTTPS with Tailscale Funnel as the private upstream for the Cloudflare Worker proxy.

.DESCRIPTION
    1. Resolves `ATLAS_ORIGIN_SECRET` (>= 32 chars, fail-closed) from the process environment,
       `.env.production`, or `.env.local` without logging its value.
    2. Starts the backend in production mode (`tsx src/server.ts`, port 3001) with same-origin
       Worker proxy defaults (`CORS_ORIGIN=https://atlas-logistics.x-pallares1987.workers.dev`,
       `SESSION_COOKIE_SAMESITE=lax`, `TRUST_PROXY=loopback`, `ENFORCE_HTTPS=false`,
       `USE_REDIS_MOCK=true` when `REDIS_URL` is unset, and `WEBAUTHN_RP_ID`).
    3. Waits for `GET /health` authenticated with `X-Atlas-Origin-Secret`.
    4. Publishes the port with `tailscale funnel --bg` (persisted by tailscaled across reboots).
    5. Prints the public Funnel URL to configure as the `ORIGIN_BASE_URL` Cloudflare Worker secret.

    -Install registers a per-user Scheduled Task that runs this script at logon.
    -Uninstall removes that task. -Stop stops the backend and the Funnel.
    -Status reports port, authenticated /health, Funnel, active DATABASE_URL source,
    Redis mode, and Scheduled Task state without printing any secrets.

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
        "https://atlas-logistics.x-pallares1987.workers.dev"
    ),
    [ValidateSet("lax", "strict", "none")]
    [string]$SameSite = "lax",
    [string]$WebAuthnRpId = "atlas-logistics.x-pallares1987.workers.dev",
    [int]$HealthTimeoutSec = 120,
    [Parameter(ParameterSetName = "Install")][switch]$Install,
    [Parameter(ParameterSetName = "Uninstall")][switch]$Uninstall,
    [Parameter(ParameterSetName = "Stop")][switch]$Stop,
    [Parameter(ParameterSetName = "Status")][switch]$Status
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

function Resolve-EnvFileEntry([string]$Root, [string]$Key) {
    foreach ($file in @(".env.production", ".env.local", ".env")) {
        $fullPath = Join-Path $Root $file
        if (-not (Test-Path $fullPath)) { continue }
        foreach ($line in (Get-Content $fullPath)) {
            if ($line -match "^\s*$Key\s*=\s*(.+)\s*$") {
                $val = $Matches[1].Trim()
                if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
                    $val = $val.Substring(1, $val.Length - 2)
                }
                if ($val.Length -gt 0) {
                    return [PSCustomObject]@{ Value = $val; Source = $file }
                }
            }
        }
    }
    return $null
}

function Resolve-EnvFileKey([string]$Root, [string]$Key) {
    $entry = Resolve-EnvFileEntry -Root $Root -Key $Key
    if ($entry) { return $entry.Value }
    return $null
}

function Get-ListeningPids([int]$LocalPort) {
    $conns = Get-NetTCPConnection -LocalPort $LocalPort -State Listen -ErrorAction SilentlyContinue
    if (-not $conns) { return @() }
    return @($conns | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 })
}

function Get-FunnelState([string]$TailscaleExe) {
    $raw = (& $TailscaleExe funnel status 2>&1 | Out-String)
    $enabled = $raw -match "\(Funnel on\)"
    $url = if ($raw -match "(https://[^\s\(\)]+\.ts\.net)") { $Matches[1] } else { $null }
    $target = if ($raw -match "\|--\s+/\s+proxy\s+(\S+)") { $Matches[1] } else { $null }
    return [PSCustomObject]@{
        Enabled = $enabled
        Url     = $url
        Target  = $target
    }
}

function Test-IsAtlasBackendProcess([int]$TargetPid, [string]$Root) {
    if ($TargetPid -le 0) { return $false }
    $cimProc = Get-CimInstance Win32_Process -Filter "ProcessId = $TargetPid" -ErrorAction SilentlyContinue
    if (-not $cimProc) { return $false }
    $cmdLine = "$($cimProc.CommandLine)"
    return ($cmdLine -match "src[\\/]server\.ts" -or $cmdLine -match [regex]::Escape($Root))
}

function Stop-ProcessTreeSafe([int]$TargetPid, [string]$Reason) {
    if ($TargetPid -le 0) { return $false }
    & taskkill.exe /PID $TargetPid /T /F 2>&1 | Out-Null
    Write-Log "Stopped process tree pid $TargetPid ($Reason)."
    return $true
}

function Resolve-OriginSecret([string]$Root) {
    $secret = if ($env:ATLAS_ORIGIN_SECRET) { $env:ATLAS_ORIGIN_SECRET.Trim() } else { Resolve-EnvFileKey -Root $Root -Key "ATLAS_ORIGIN_SECRET" }
    if (-not $secret -or $secret.Length -lt 32) {
        throw "ATLAS_ORIGIN_SECRET (>= 32 chars) is required in .env.local or .env.production before publishing Fastify via Tailscale Funnel."
    }
    return $secret
}

function Test-BackendHealth([string]$Url, [string]$OriginSecret) {
    try {
        $headers = @{ "X-Atlas-Origin-Secret" = $OriginSecret }
        return (Invoke-WebRequest -Uri $Url -Headers $headers -TimeoutSec 3 -UseBasicParsing).StatusCode -eq 200
    } catch {
        return $false
    }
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
if ($Status) {
    $ts = Get-TailscaleExe
    $funnel = Get-FunnelState -TailscaleExe $ts
    $listeningPids = Get-ListeningPids -LocalPort $Port
    $pidFileState = "missing"
    if (Test-Path $PidFile) {
        $rawPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        $parsedPid = 0
        if ([int]::TryParse("$rawPid".Trim(), [ref]$parsedPid) -and (Test-IsAtlasBackendProcess -TargetPid $parsedPid -Root $RepoRoot)) {
            $pidFileState = "running (pid $parsedPid)"
        } elseif ($parsedPid -gt 0 -and (Get-Process -Id $parsedPid -ErrorAction SilentlyContinue)) {
            $pidFileState = "stale (pid $parsedPid reused by another process)"
        } else {
            $pidFileState = "stale ($rawPid)"
        }
    }

    $secretEntry = if ($env:ATLAS_ORIGIN_SECRET) {
        [PSCustomObject]@{ Value = $env:ATLAS_ORIGIN_SECRET.Trim(); Source = "process env" }
    } else {
        Resolve-EnvFileEntry -Root $RepoRoot -Key "ATLAS_ORIGIN_SECRET"
    }
    $healthStatus = "unknown (ATLAS_ORIGIN_SECRET missing)"
    if ($secretEntry -and $secretEntry.Value.Length -ge 32) {
        $healthy = Test-BackendHealth -Url "http://127.0.0.1:$Port/health" -OriginSecret $secretEntry.Value
        $healthStatus = if ($healthy) { "200 OK (origin secret source: $($secretEntry.Source))" } else { "unreachable / unhealthy" }
    }

    $dbEntry = if ($env:DATABASE_URL) {
        [PSCustomObject]@{ Value = $env:DATABASE_URL; Source = "process env" }
    } else {
        Resolve-EnvFileEntry -Root $RepoRoot -Key "DATABASE_URL"
    }
    $dbDisplay = if ($dbEntry) { "$($dbEntry.Value) (from $($dbEntry.Source))" } else { "file:./data/dev.db (default fallback)" }

    $redisMockEntry = if ($null -ne $env:USE_REDIS_MOCK -and $env:USE_REDIS_MOCK.Trim().Length -gt 0) {
        [PSCustomObject]@{ Value = $env:USE_REDIS_MOCK.Trim(); Source = "process env" }
    } else {
        Resolve-EnvFileEntry -Root $RepoRoot -Key "USE_REDIS_MOCK"
    }
    $redisEntry = if ($env:REDIS_URL) {
        [PSCustomObject]@{ Value = "configured"; Source = "process env" }
    } else {
        Resolve-EnvFileEntry -Root $RepoRoot -Key "REDIS_URL"
    }
    $redisMode = if ($redisMockEntry -and $redisMockEntry.Value -eq "false") {
        if ($redisEntry) { "REDIS_URL (from $($redisEntry.Source); USE_REDIS_MOCK=false)" }
        else { "real Redis required (USE_REDIS_MOCK=false from $($redisMockEntry.Source), no REDIS_URL set)" }
    } elseif ($redisMockEntry -and $redisMockEntry.Value -eq "true") {
        $note = if ($redisEntry) { "; overrides REDIS_URL from $($redisEntry.Source)" } else { "" }
        "USE_REDIS_MOCK=true (from $($redisMockEntry.Source)$note)"
    } elseif ($redisEntry) {
        "REDIS_URL (from $($redisEntry.Source))"
    } else {
        "USE_REDIS_MOCK=true (default when REDIS_URL and USE_REDIS_MOCK are unset)"
    }

    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    $taskState = if ($task) { "$($task.State)" } else { "not registered" }

    Write-Host "Atlas-Logistics Public Backend Status"
    Write-Host "  Port $Port listeners : $(if ($listeningPids.Count -gt 0) { $listeningPids -join ', ' } else { 'none' })"
    Write-Host "  PID file             : $pidFileState"
    Write-Host "  Authenticated /health: $healthStatus"
    Write-Host "  Tailscale Funnel     : $(if ($funnel.Enabled) { "on ($($funnel.Url) -> $($funnel.Target))" } else { 'off' })"
    Write-Host "  Active DATABASE_URL  : $dbDisplay"
    Write-Host "  Redis mode           : $redisMode"
    Write-Host "  Scheduled Task       : $taskState"
    if ($funnel.Enabled -and $listeningPids.Count -eq 0) {
        Write-Warning "Tailscale Funnel is ON while port $Port has no listener. Run -Stop to close Funnel or start the backend."
    }
    return
}
if ($Stop) {
    & (Get-TailscaleExe) funnel --https=443 off 2>&1 | Out-Null
    $stoppedAny = $false
    if (Test-Path $PidFile) {
        $rawPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        $backendPid = 0
        if ([int]::TryParse("$rawPid".Trim(), [ref]$backendPid) -and (Test-IsAtlasBackendProcess -TargetPid $backendPid -Root $RepoRoot)) {
            $stoppedAny = (Stop-ProcessTreeSafe -TargetPid $backendPid -Reason "pid file") -or $stoppedAny
        } else {
            Write-Log "Ignoring stale, invalid, or unrelated pid file entry '$rawPid'."
        }
        Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
    }
    # Fallback when the pid file is missing or stale but the Atlas backend still holds the port.
    foreach ($listenPid in (Get-ListeningPids -LocalPort $Port)) {
        if (Test-IsAtlasBackendProcess -TargetPid $listenPid -Root $RepoRoot) {
            $stoppedAny = (Stop-ProcessTreeSafe -TargetPid $listenPid -Reason "port $Port fallback") -or $stoppedAny
        } else {
            $cimProc = Get-CimInstance Win32_Process -Filter "ProcessId = $listenPid" -ErrorAction SilentlyContinue
            Write-Log "Warning: port $Port is held by unrelated pid $listenPid ($($cimProc.Name)); leaving it running."
        }
    }
    if ($stoppedAny) {
        Write-Log "Backend and Funnel stopped."
    } else {
        Write-Log "Funnel disabled; no running Atlas backend process found on port $Port."
    }
    return
}

# ==== 3. START BACKEND ====
$originSecret = Resolve-OriginSecret -Root $RepoRoot
$healthUrl = "http://127.0.0.1:$Port/health"
if (Test-BackendHealth -Url $healthUrl -OriginSecret $originSecret) {
    Write-Log "Backend already answering on port $Port with valid origin secret; reusing it."
} else {
    # Process-level values win over .env.local (dotenv runs with override: false).
    $env:NODE_ENV = "production"
    $env:BACKEND_PORT = "$Port"
    $env:ATLAS_ORIGIN_SECRET = $originSecret
    $env:CORS_ORIGIN = ($AllowedOrigins -join ",")
    $env:SESSION_COOKIE_SAMESITE = $SameSite
    $env:TRUST_PROXY = "loopback"
    # Funnel terminates TLS and only serves HTTPS publicly; the backend sees plain
    # HTTP on loopback, so its own HTTP->HTTPS redirect would loop.
    $env:ENFORCE_HTTPS = "false"
    if (-not $env:WEBAUTHN_RP_ID -and $WebAuthnRpId) {
        $env:WEBAUTHN_RP_ID = $WebAuthnRpId
    }
    $hasRedisUrl = [bool]($env:REDIS_URL -or (Resolve-EnvFileKey -Root $RepoRoot -Key "REDIS_URL"))
    if (-not $hasRedisUrl -and -not $env:USE_REDIS_MOCK) {
        $env:USE_REDIS_MOCK = "true"
    }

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
        $healthy = Test-BackendHealth -Url $healthUrl -OriginSecret $originSecret
    }
    if (-not $healthy) { throw "Backend did not answer $healthUrl within $HealthTimeoutSec s." }
    Write-Log "Backend healthy on $healthUrl."
}

# ==== 4. PUBLISH WITH TAILSCALE FUNNEL ====
$ts = Get-TailscaleExe
& $ts funnel --bg $Port 2>&1 | ForEach-Object { Write-Log "funnel: $_" }
$dnsName = ((& $ts status --json | ConvertFrom-Json).Self.DNSName).TrimEnd(".")
Write-Log "Funnel origin ready: https://$dnsName  (configure as Cloudflare Worker secret ORIGIN_BASE_URL, without /api suffix)"
