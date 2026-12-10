# Lab stoppen.  "clean" loescht auch Volumes und Sink-Log.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$ErrorActionPreference = 'SilentlyContinue'
docker info 1>$null 2>$null
$ok = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($ok -ne 0) { throw "Docker laeuft nicht. Bitte Docker Desktop starten." }

if ($args -contains 'clean') {
    docker compose --profile git --profile sandbox down -v
    Remove-Item -Force -ErrorAction SilentlyContinue "sink\data\collected.jsonl"
    Write-Host "Gestoppt, Daten geloescht."
} else {
    docker compose --profile git --profile sandbox down
    Write-Host "Gestoppt."
}
