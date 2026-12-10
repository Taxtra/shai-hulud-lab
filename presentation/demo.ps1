# Praesentations-Demo: Shai-Hulud-Angriff vs. safe-install
#
#   .\presentation\demo.ps1              # alle Szenen, mit Pausen (Enter = weiter)
#   .\presentation\demo.ps1 -Scene 2     # nur eine Szene (1-5)
#   .\presentation\demo.ps1 -NoPause     # ohne Pausen durchlaufen lassen
#
# Szenen: 1 Angriff (normales npm install)   2 safe-install   3 --strict
#         4 Policy zu grosszuegig (Env)      5 Policy viel zu grosszuegig (Env + Netz)
param(
    [int]$Scene = 0,
    [switch]$NoPause
)
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$victim = "lab-victim-a"
$safe   = "demo-victim-safe"

function Title($text) {
    Write-Host ""
    Write-Host ("=" * 70) -ForegroundColor DarkCyan
    Write-Host "  $text" -ForegroundColor Cyan
    Write-Host ("=" * 70) -ForegroundColor DarkCyan
}
function Say($text)  { Write-Host $text -ForegroundColor Yellow }
function Cmd($text)  { Write-Host "> $text" -ForegroundColor DarkGray }
function Wait-Enter($msg = "Weiter mit Enter") {
    if (-not $NoPause) { Write-Host ""; Read-Host $msg | Out-Null }
}
function Get-SinkCount {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://localhost:9000/"
        if ($r.Content -match "Bisher (\d+) Nachricht") { return [int]$Matches[1] }
    } catch { }
    return -1
}
function Show-SinkResult($before) {
    $after = Get-SinkCount
    if ($after -gt $before) {
        Write-Host "SINK: $before -> $after Nachricht(en)  =>  DIEBSTAHL, Tokens sind abgeflossen!" -ForegroundColor Red
        try {
            $last = ((Invoke-WebRequest -UseBasicParsing "http://localhost:9000/").Content -split "`n" | Where-Object { $_ -match '^\{' } | Select-Object -Last 1)
            Write-Host "Letzter Eintrag im Sink: $last" -ForegroundColor Red
        } catch { }
    } else {
        Write-Host "SINK: $before -> $after Nachricht(en)  =>  nichts abgeflossen." -ForegroundColor Green
    }
}
function Reset-App($container) {
    docker exec $container sh -c "rm -rf /work/shop" | Out-Null
    docker cp "$PSScriptRoot\app" "${container}:/work/shop" | Out-Null
}
function Run-SafeInstall($policy, [string[]]$extra = @()) {
    Reset-App $safe
    $c = "node /tools/safe-install.js --project /work/shop --policy /policies/$policy $($extra -join ' ')"
    Cmd "docker exec $safe $c"
    docker exec -w /work/shop $safe sh -c $c
}

# ---------------------------------------------------------------- Vorbereitung
Title "Vorbereitung"
docker info 1>$null 2>$null
if ($LASTEXITCODE -ne 0) { throw "Docker laeuft nicht. Bitte Docker Desktop starten." }
$running = docker ps --format "{{.Names}}"
foreach ($n in "lab-sink", "lab-verdaccio", $victim) {
    if ($running -notcontains $n) { throw "Container $n laeuft nicht. Erst .\scripts\up.ps1 ausfuehren." }
}
docker compose -f "$PSScriptRoot\docker-compose.yml" up -d --build 2>&1 | Select-Object -Last 3
try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://localhost:4873/demo-colors" | Out-Null }
catch { Write-Host "Hinweis: Lab-Pakete fehlen in der Registry. Erst .\scripts\publish-packages.ps1 ausfuehren." -ForegroundColor Red }
Write-Host "Sink aktuell: $(Get-SinkCount) Nachricht(en). Browser: http://localhost:9000" -ForegroundColor Green
Wait-Enter "Bereit? Enter startet die Demo"

# ---------------------------------------------------------------- Szene 1
if ($Scene -eq 0 -or $Scene -eq 1) {
    Title "Szene 1: Angriff - ein ganz normales 'npm install'"
    Say "Unser Projekt 'shop-api' hat drei Abhaengigkeiten. Eine davon (demo-colors) ist kompromittiert."
    Cmd "cat package.json"
    Get-Content "$PSScriptRoot\app\package.json"
    Say "`nIm Opfer-Container liegen 'Geheimnisse' in den Umgebungsvariablen (hier nur Koeder):"
    Cmd "docker exec $victim sh -c 'env | grep CANARY'"
    docker exec $victim sh -c "env | grep CANARY"
    Wait-Enter
    Reset-App $victim
    $before = Get-SinkCount
    Cmd "docker exec $victim npm install --foreground-scripts   # ganz normal, wie jeden Tag"
    docker exec -w /work/shop $victim npm install --foreground-scripts --no-audit --no-fund
    Write-Host ""
    Show-SinkResult $before
    Say "`nDas war nur ein 'npm install'. Der postinstall-Hook lief mit allen Rechten des Entwicklers."
    Wait-Enter
}

# ---------------------------------------------------------------- Szene 2
if ($Scene -eq 0 -or $Scene -eq 2) {
    Title "Szene 2: safe-install - gleiches Projekt, gleiche Geheimnisse"
    Say "Gleiche Umgebungsvariablen im Container, gleiches Projekt. Einziger Unterschied: safe-install."
    Cmd "docker exec $safe sh -c 'env | grep CANARY'"
    docker exec $safe sh -c "env | grep CANARY"
    $before = Get-SinkCount
    Say "`n1. Pakete nur laden (--ignore-scripts)   2. Skripte jedes Pakets einzeln in bubblewrap, ohne Netz, ohne Env"
    Run-SafeInstall "streng.json"
    Write-Host ""
    Show-SinkResult $before
    Say "`nUnd die App funktioniert trotzdem - demo-build hat sein Artefakt in der Sandbox gebaut:"
    Cmd "node index.js"
    docker exec -w /work/shop $safe node index.js
    Wait-Enter
}

# ---------------------------------------------------------------- Szene 3
if ($Scene -eq 0 -or $Scene -eq 3) {
    Title "Szene 3: --strict (fuer CI): neue Skripte muessen erst durchs Review"
    Say "Mit --strict laeuft kein Skript, das nicht ausdruecklich in sandbox-policy.json steht."
    Run-SafeInstall "streng.json" @("--strict")
    Say "`nEin neues Paket mit Install-Skript faellt so im Pull Request auf, bevor es irgendwo laeuft."
    Wait-Enter
}

# ---------------------------------------------------------------- Szene 4
if ($Scene -eq 0 -or $Scene -eq 4) {
    Title "Szene 4: Policy zu grosszuegig - Tokens durchgereicht, Netz gesperrt"
    Say "Jemand erlaubt demo-colors die Env-Variablen (siehe policies\zu-grosszuegig-env.json)."
    Cmd "cat policies\zu-grosszuegig-env.json"
    Get-Content "$PSScriptRoot\policies\zu-grosszuegig-env.json"
    $before = Get-SinkCount
    Run-SafeInstall "zu-grosszuegig-env.json"
    Write-Host ""
    Show-SinkResult $before
    Say "`nDer Wurm kennt jetzt die Tokens, kommt aber nicht raus - und safe-install meldet den Versuch als WARNUNG."
    Wait-Enter
}

# ---------------------------------------------------------------- Szene 5
if ($Scene -eq 0 -or $Scene -eq 5) {
    Title "Szene 5: Policy viel zu grosszuegig - Tokens UND Netzwerk"
    Say "Die Schutzwirkung ist nur so gut wie die Policy. Mit Netz + Env geht der Diebstahl wieder:"
    Cmd "cat policies\zu-grosszuegig-alles.json"
    Get-Content "$PSScriptRoot\policies\zu-grosszuegig-alles.json"
    $before = Get-SinkCount
    Run-SafeInstall "zu-grosszuegig-alles.json"
    Write-Host ""
    Show-SinkResult $before
    Say "`nDeshalb gehoert sandbox-policy.json ins Git und Aenderungen daran ins Code-Review."
}

Title "Ende"
Write-Host "Sink: http://localhost:9000   |   Aufraeumen: .\scripts\down.ps1 clean" -ForegroundColor Green
