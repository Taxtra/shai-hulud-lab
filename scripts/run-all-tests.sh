#!/usr/bin/env bash
# Fuehrt das komplette Shai-Hulud-Lab (Reset, Start, Publish) und alle 4 Tests aus.
set -euo pipefail
export MSYS_NO_PATHCONV=1

# Funktioniert egal ob die Datei direkt in shai-hulud-lab/ oder in scripts/ liegt
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SCRIPT_DIR/docker-compose.yml" ]; then
  cd "$SCRIPT_DIR"
elif [ -f "$SCRIPT_DIR/../docker-compose.yml" ]; then
  cd "$SCRIPT_DIR/.."
else
  echo "Fehler: docker-compose.yml nicht gefunden. Bitte im Ordner shai-hulud-lab oder scripts/ ablegen."
  exit 1
fi

echo "=========================================="
echo "0. Vorbereitung: Lab sauber starten & Pakete veroeffentlichen"
echo "=========================================="
chmod +x scripts/*.sh
./scripts/down.sh clean
./scripts/up.sh
./scripts/publish-packages.sh

echo ""
echo "=========================================="
echo "1. Test 1 (Ausnutzen): Ungeschuetzter Angriff"
echo "=========================================="
./scripts/demo.sh

echo ""
echo "=========================================="
echo "2. Test 2 (Schuetzen - Sicherheit): Sandbox blockiert Wurm"
echo "=========================================="
./scripts/run-sandbox.sh demo-colors

echo ""
echo "=========================================="
echo "3. Test 3 (Schuetzen - Nutzbarkeit): Legitimer Build in Sandbox"
echo "=========================================="
./scripts/run-sandbox.sh demo-build
echo "Pruefe erzeugtes Build-Artefakt:"
docker compose --profile sandbox run --rm sandbox-runner \
  sh -lc "node -e \"console.log(require('/work/node_modules/demo-build').getBuildInfo())\""

echo ""
echo "=========================================="
echo "4. Test 4 (Finden): Statischer Paket-Scanner"
echo "=========================================="
docker compose cp ./scripts/scan-packages.js victim-a:/tmp/scan-packages.js
docker compose exec -T victim-a sh -lc "node /tmp/scan-packages.js /tmp/packages"

echo ""
echo "=========================================="
echo "Alle 4 Tests abgeschlossen."
echo "Sink im Browser: http://localhost:9000"
echo "Zum Stoppen:     ./scripts/down.sh"
echo "=========================================="
