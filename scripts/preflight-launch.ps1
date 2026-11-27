<#
.SYNOPSIS
    Pre-push Git safety and TON Testnet readiness check for TONCompute zkML.
.DESCRIPTION
    1. Verifies `.env` exists and is NOT tracked in Git.
    2. Verifies `inference_node/dist/inference_node.exe` exists and is ignored by Git.
    3. Runs `npx tsx scripts/deployEscrow.ts --check` in `contracts/` when DEPLOYER_MNEMONIC is populated.
    4. Prints the exact next Git push and GitHub Release commands.
#>
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$EnvFile = Join-Path $RepoRoot '.env'
$WorkerExe = Join-Path $RepoRoot 'inference_node\dist\inference_node.exe'
$GitIgnoreFile = Join-Path $RepoRoot '.gitignore'
$HasGit = [bool](Get-Command git -ErrorAction SilentlyContinue)
$IsGitRepo = $HasGit -and (Test-Path -LiteralPath (Join-Path $RepoRoot '.git'))

Write-Host "=== TONCompute zkML Launch Preflight ===" -ForegroundColor Cyan

# 1. Check .env exists and is NOT tracked by Git
if (-not (Test-Path -LiteralPath $EnvFile)) {
    Write-Error "Missing '$EnvFile'. Copy '.env.example' to '.env' first: Copy-Item .env.example .env"
    exit 1
}
Write-Host "[ok] Found .env" -ForegroundColor Green

if ($IsGitRepo) {
    $trackedEnv = (& git -C $RepoRoot ls-files '.env' 2>&1)
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed checking git index for .env: $trackedEnv"
        exit 1
    }
    if ($trackedEnv) {
        Write-Error "DANGER: '.env' is tracked by Git! Run 'git rm --cached .env' before pushing."
        exit 1
    }
    Write-Host "[ok] .env is untracked by Git" -ForegroundColor Green
} else {
    $giLines = if (Test-Path -LiteralPath $GitIgnoreFile) { Get-Content -LiteralPath $GitIgnoreFile } else { @() }
    if ($giLines -notcontains '.env') {
        Write-Error ".gitignore does not list '.env'!"
        exit 1
    }
    Write-Host "[ok] Repository not yet initialized with git; confirmed '.env' is ignored in .gitignore" -ForegroundColor Yellow
}

# 2. Check inference_node.exe exists and is ignored by Git
if (-not (Test-Path -LiteralPath $WorkerExe)) {
    Write-Error "Missing '$WorkerExe'. Run 'python inference_node/build_node.py' first."
    exit 1
}
$exeSizeMb = [math]::Round((Get-Item -LiteralPath $WorkerExe).Length / 1MB, 1)
Write-Host "[ok] Found inference_node.exe ($exeSizeMb MB)" -ForegroundColor Green

if ($IsGitRepo) {
    $trackedExe = (& git -C $RepoRoot ls-files 'inference_node/dist/inference_node.exe' 2>&1)
    if ($trackedExe) {
        Write-Error "DANGER: 'inference_node/dist/inference_node.exe' is tracked by Git! Run 'git rm --cached inference_node/dist/inference_node.exe'."
        exit 1
    }
    & git -C $RepoRoot check-ignore -q 'inference_node/dist/inference_node.exe'
    if ($LASTEXITCODE -ne 0) {
        Write-Error "inference_node/dist/inference_node.exe is NOT ignored by .gitignore!"
        exit 1
    }
    Write-Host "[ok] inference_node.exe is ignored by Git (safe for GitHub Releases)" -ForegroundColor Green
} else {
    $giLines = if (Test-Path -LiteralPath $GitIgnoreFile) { Get-Content -LiteralPath $GitIgnoreFile } else { @() }
    if (($giLines -notcontains 'inference_node/dist/') -and ($giLines -notcontains 'dist/')) {
        Write-Error ".gitignore does not ignore 'inference_node/dist/'!"
        exit 1
    }
    Write-Host "[ok] Confirmed 'inference_node/dist/' is ignored in .gitignore" -ForegroundColor Yellow
}

# 3. Parse .env and run deployEscrow --check if DEPLOYER_MNEMONIC is set
$EnvMap = @{}
foreach ($rawLine in Get-Content -LiteralPath $EnvFile -Encoding UTF8) {
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith('#') -or -not $line.Contains('=')) { continue }
    $idx = $line.IndexOf('=')
    $k = $line.Substring(0, $idx).Trim()
    $v = $line.Substring($idx + 1).Trim()
    if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
        if ($v.Length -ge 2) { $v = $v.Substring(1, $v.Length - 2) }
    }
    if ($k) { $EnvMap[$k] = $v }
}

if ($EnvMap['DEPLOYER_MNEMONIC']) {
    Write-Host "[run] DEPLOYER_MNEMONIC found - running SurgeEscrow preflight (--check)..." -ForegroundColor Cyan
    Push-Location (Join-Path $RepoRoot 'contracts')
    try {
        if (-not (Test-Path -LiteralPath 'build\SurgeEscrow\SurgeEscrow_SurgeEscrow.ts')) {
            & npm.cmd run build
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
        & npx.cmd tsx scripts/deployEscrow.ts --check
        if ($LASTEXITCODE -ne 0) {
            Write-Error "SurgeEscrow preflight check failed."
            exit $LASTEXITCODE
        }
    }
    finally {
        Pop-Location
    }
} else {
    Write-Host "[skip] DEPLOYER_MNEMONIC is blank in .env - skipped SurgeEscrow Testnet preflight." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "Preflight passed. Next steps:" -ForegroundColor Green
if ($IsGitRepo) {
    Write-Host "  git push -u origin main"
} else {
    Write-Host "  git init -b main && git add . && git commit -m `"Initial release`" && git remote add origin <repo-url> && git push -u origin main"
}
Write-Host "  gh release create v1.0.0 inference_node/dist/inference_node.exe --title `"TONCompute Worker v1.0.0`" --notes `"Standalone Windows inference worker`""

