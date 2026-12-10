# victim-a installiert demo-colors; dabei feuert der postinstall-Hook.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$ErrorActionPreference = 'SilentlyContinue'
docker info 1>$null 2>$null
$ok = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($ok -ne 0) { throw "Docker laeuft nicht. Bitte Docker Desktop starten." }

docker compose exec victim-a sh -lc 'cd /work && npm init -y >/dev/null 2>&1 || true; rm -rf node_modules package-lock.json; npm install demo-colors --foreground-scripts'
if ($LASTEXITCODE -ne 0) { throw "Installation fehlgeschlagen." }

Write-Host "`nSink:"
try { Invoke-RestMethod http://localhost:9000/ } catch { Write-Host "Sink nicht erreichbar." }
