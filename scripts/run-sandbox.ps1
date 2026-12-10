# 2-Phasen-Sandbox:
# 1) Paket mit --ignore-scripts herunterladen (mit Registry-Zugriff)
# 2) Lifecycle-Skripte isoliert im sandbox-runner ausfuehren (network_mode: none)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$ErrorActionPreference = 'SilentlyContinue'
docker info 1>$null 2>$null
$ok = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($ok -ne 0) { throw "Docker laeuft nicht. Bitte Docker Desktop starten." }

$pkg = if ($args.Count) { $args[0] } else { "demo-colors" }

function Get-SinkCount {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://localhost:9000/"
        if ($r.Content -match "Bisher (\d+) Nachricht") { return [int]$Matches[1] }
    } catch { }
    return $null
}

$before = Get-SinkCount

if (Test-Path ".\sandbox-work") { Remove-Item -Recurse -Force ".\sandbox-work" }
New-Item -ItemType Directory -Path ".\sandbox-work" | Out-Null
$workDir = (Resolve-Path ".\sandbox-work").Path

Write-Host "[1/2] Lade Paket ohne Lifecycle-Skripte (mit Registry-Zugriff)..."
docker compose run --rm --no-deps `
    -v "${workDir}:/work" `
    -w /work `
    victim-a sh -lc "npm init -y >/dev/null 2>&1 || true; npm install $pkg --ignore-scripts && chown -R node:node /work"
if ($LASTEXITCODE -ne 0) { throw "Phase 1 (Download) fehlgeschlagen." }

Write-Host "[2/2] Fuehre Lifecycle-Skripte in isolierter Sandbox aus (network_mode: none)..."
docker compose --profile sandbox run --rm sandbox-runner `
    sh -lc "npm rebuild $pkg --foreground-scripts"

Start-Sleep -Seconds 1
$after = Get-SinkCount

Write-Host "`nSink: $before -> $after"
if ($null -ne $before -and $before -eq $after) {
    Write-Host "Containment ok: Hook lief isoliert (network=none), Exfil blockiert."
    Write-Host "Artefakte verfuegbar in: .\sandbox-work\node_modules\$pkg"
} elseif ($null -ne $before -and $after -gt $before) {
    Write-Host "Warnung: Exfil war NICHT blockiert."
}