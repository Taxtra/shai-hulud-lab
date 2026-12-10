# Veroeffentlicht die Lab-Pakete in der lokalen Registry (braucht npm).
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$reg = "http://localhost:4873"
$token = "--//localhost:4873/:_authToken=lab-anonymous"

$up = $false
for ($i = 0; $i -lt 30; $i++) {
    try {
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "$reg/-/ping" | Out-Null
        $up = $true; break
    } catch { Start-Sleep 1 }
}
if (-not $up) { throw "Registry $reg nicht erreichbar. Laeuft up.ps1?" }

foreach ($pkg in "demo-colors", "demo-utils", "demo-build") {
    Write-Host "publish $pkg"
    Push-Location "packages\$pkg"
    try {
        npm publish --registry $reg $token
        if ($LASTEXITCODE -ne 0) {
            Write-Host "Hinweis: $pkg ist vermutlich schon in der Registry (uebersprungen)."
        }
    } finally { Pop-Location }
}