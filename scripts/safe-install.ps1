# safe-install im Container starten (bwrap gibt es nicht unter Windows).
# Im PROJEKTORDNER ausfuehren, den du installieren willst:
#   cd C:\pfad\zu\deinem\projekt
#   C:\...\shai-hulud-lab\scripts\safe-install.ps1 [--strict] [--registry URL] [Pakete...]
# Laeuft mit dem Scanner-Image (node + npm + bubblewrap). Fuer die Lab-Registry
# (--registry http://verdaccio:4873) wird automatisch das Lab-Netz benutzt.
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$proj = (Get-Location).Path

$ErrorActionPreference = 'SilentlyContinue'
docker info 1>$null 2>$null
$ok = $LASTEXITCODE
docker image inspect shai-hulud-lab-scanner-web 1>$null 2>$null
$haveImage = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = 'Stop'
if ($ok -ne 0) { throw "Docker laeuft nicht. Bitte Docker Desktop starten." }
if (-not $haveImage) { docker compose -f "$repo\docker-compose.yml" build scanner-web }

$net = @()
if (($args -join " ") -match "verdaccio") { $net = @("--network", "shai-hulud-lab_lab") }

docker run --rm @net `
  --cap-add SYS_ADMIN --cap-add NET_ADMIN `
  --security-opt seccomp=unconfined --security-opt apparmor=unconfined `
  -v "${proj}:/project" -v "$repo\scripts:/tools:ro" `
  shai-hulud-lab-scanner-web `
  node /tools/safe-install.js --project /project @args
exit $LASTEXITCODE
