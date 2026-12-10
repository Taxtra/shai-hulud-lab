# Lab starten.  "git" startet zusaetzlich Gitea.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$ErrorActionPreference = 'SilentlyContinue'
docker info 1>$null 2>$null
$ok = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($ok -ne 0) { throw "Docker laeuft nicht. Bitte Docker Desktop starten." }

if ($args -contains 'git') {
    docker compose --profile git up -d --build
} else {
    docker compose up -d --build
}
if ($LASTEXITCODE -ne 0) { throw "docker compose up fehlgeschlagen." }

Write-Host "Registry: http://localhost:4873"
Write-Host "Sink:     http://localhost:9000"
if ($args -contains 'git') { Write-Host "Gitea:    http://localhost:3000" }
