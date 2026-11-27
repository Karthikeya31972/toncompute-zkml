<#
.SYNOPSIS
    Starts local TONCompute development services (backend, telegram-bot, frontend).
.DESCRIPTION
    Checks for root `.env`, verifies Node.js and pnpm@10 (`npx --yes pnpm@10`),
    loads environment variables cleanly into each process with
    REQUIRE_ONCHAIN_ESCROW=false, and launches or prints the 3 dev commands.
#>
[CmdletBinding()]
param(
    [Alias('PrintOnly')]
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$EnvFile = Join-Path $RepoRoot '.env'

if (-not (Test-Path -LiteralPath $EnvFile)) {
    Write-Error "Missing .env at '$EnvFile'. Copy '.env.example' to '.env' first: Copy-Item .env.example .env"
    exit 1
}

# Parse root .env into a dictionary so frontend (Next.js) inherits NEXT_PUBLIC_* cleanly too.
$EnvMap = @{}
foreach ($rawLine in Get-Content -LiteralPath $EnvFile -Encoding UTF8) {
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith('#') -or -not $line.Contains('=')) {
        continue
    }
    $eqIdx = $line.IndexOf('=')
    $key = $line.Substring(0, $eqIdx).Trim()
    $val = $line.Substring($eqIdx + 1).Trim()
    if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
        if ($val.Length -ge 2) {
            $val = $val.Substring(1, $val.Length - 2)
        }
    }
    if ($key) {
        $EnvMap[$key] = $val
    }
}

Write-Host "[check] Checking Node.js..." -ForegroundColor Cyan
$nodeVer = (& node -v 2>&1)
if ($LASTEXITCODE -ne 0) {
    Write-Error "Node.js is not installed or not on PATH."
    exit 1
}
Write-Host "[check] Node.js: $nodeVer"

Write-Host "[check] Verifying pnpm@10 via npx..." -ForegroundColor Cyan
$pnpmVer = (& npx --yes pnpm@10 --version 2>&1 | Select-Object -Last 1)
if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to verify pnpm@10 via 'npx --yes pnpm@10 --version': $pnpmVer"
    exit 1
}
Write-Host "[check] pnpm launcher: $pnpmVer"

foreach ($mod in @('backend', 'telegram-bot', 'frontend')) {
    $nm = Join-Path $RepoRoot "$mod\node_modules"
    if (-not (Test-Path -LiteralPath $nm)) {
        Write-Warning "Missing '$mod\node_modules'. Install dependencies before running dev servers."
    }
}

# Local smoke-test defaults
$LocalOverrides = @{
    PORT                     = if ($EnvMap['PORT']) { $EnvMap['PORT'] } else { '5000' }
    WEBHOOK_PORT             = if ($EnvMap['WEBHOOK_PORT']) { $EnvMap['WEBHOOK_PORT'] } else { '4000' }
    REQUIRE_ONCHAIN_ESCROW   = 'false'
    BACKEND_URL              = 'http://127.0.0.1:5000'
    TELEGRAM_BOT_WEBHOOK_URL = 'http://127.0.0.1:4000'
    FRONTEND_URL             = 'http://localhost:3000'
    NEXT_PUBLIC_API_URL      = if ($EnvMap['NEXT_PUBLIC_API_URL']) { $EnvMap['NEXT_PUBLIC_API_URL'] } else { 'http://127.0.0.1:5000' }
    NEXT_PUBLIC_WS_URL       = if ($EnvMap['NEXT_PUBLIC_WS_URL']) { $EnvMap['NEXT_PUBLIC_WS_URL'] } else { 'ws://127.0.0.1:5000' }
}

if (-not $EnvMap['NEXT_PUBLIC_TONCONNECT_MANIFEST_URL'] -or $EnvMap['NEXT_PUBLIC_TONCONNECT_MANIFEST_URL'] -eq 'http://127.0.0.1:5173/tonconnect-manifest.json') {
    $LocalOverrides['NEXT_PUBLIC_TONCONNECT_MANIFEST_URL'] = 'http://localhost:3000/tonconnect-manifest.json'
}
if (-not $EnvMap['TONCONNECT_MANIFEST_URL'] -or $EnvMap['TONCONNECT_MANIFEST_URL'] -eq 'http://127.0.0.1:5173/tonconnect-manifest.json') {
    $LocalOverrides['TONCONNECT_MANIFEST_URL'] = 'http://localhost:3000/tonconnect-manifest.json'
}

$Services = @(
    @{
        Name    = 'backend'
        Port    = $LocalOverrides['PORT']
        WorkDir = (Join-Path $RepoRoot 'backend')
        File    = 'npm.cmd'
        Args    = @('run', 'dev')
    },
    @{
        Name    = 'telegram-bot'
        Port    = $LocalOverrides['WEBHOOK_PORT']
        WorkDir = (Join-Path $RepoRoot 'telegram-bot')
        File    = 'npm.cmd'
        Args    = @('run', 'dev')
    },
    @{
        Name    = 'frontend'
        Port    = '3000'
        WorkDir = (Join-Path $RepoRoot 'frontend')
        File    = 'npx.cmd'
        Args    = @('--yes', 'pnpm@10', 'dev')
    }
)

if (-not $EnvMap['TELEGRAM_BOT_TOKEN'] -or -not $EnvMap['ESCROW_CONTRACT_ADDRESS']) {
    Write-Warning "TELEGRAM_BOT_TOKEN or ESCROW_CONTRACT_ADDRESS is blank in .env; telegram-bot will exit until both are configured."
}

Write-Host ""
Write-Host "Local dev configuration (REQUIRE_ONCHAIN_ESCROW=false):" -ForegroundColor Green
foreach ($svc in $Services) {
    Write-Host ("  - {0,-13} http://127.0.0.1:{1,-5} ({2} {3})" -f $svc.Name, $svc.Port, $svc.File, ($svc.Args -join ' '))
}

if ($DryRun) {
    Write-Host ""
    Write-Host "[dry-run] Verified prerequisites. Re-run without -DryRun to start all 3 dev processes." -ForegroundColor Yellow
    exit 0
}

foreach ($pair in $EnvMap.GetEnumerator()) {
    [Environment]::SetEnvironmentVariable($pair.Key, $pair.Value, 'Process')
}
foreach ($pair in $LocalOverrides.GetEnumerator()) {
    [Environment]::SetEnvironmentVariable($pair.Key, $pair.Value, 'Process')
}

$Procs = @()
try {
    foreach ($svc in $Services) {
        Write-Host "[start] Launching $($svc.Name) on :$($svc.Port)..." -ForegroundColor Cyan
        $proc = Start-Process `
            -FilePath $svc.File `
            -ArgumentList $svc.Args `
            -WorkingDirectory $svc.WorkDir `
            -NoNewWindow `
            -PassThru
        $Procs += @{ Name = $svc.Name; Proc = $proc }
    }

    Write-Host ""
    Write-Host "All services started. Press Ctrl+C to stop all processes." -ForegroundColor Green
    while ($true) {
        Start-Sleep -Seconds 2
        foreach ($entry in $Procs) {
            if ($entry.Proc.HasExited) {
                Write-Warning "Service '$($entry.Name)' exited with code $($entry.Proc.ExitCode)."
            }
        }
        if (($Procs | Where-Object { -not $_.Proc.HasExited }).Count -eq 0) {
            break
        }
    }
}
finally {
    Write-Host ""
    Write-Host "[stop] Stopping child processes..." -ForegroundColor Yellow
    foreach ($entry in $Procs) {
        if (-not $entry.Proc.HasExited) {
            & taskkill /F /T /PID $entry.Proc.Id 2>$null | Out-Null
        }
    }
}
