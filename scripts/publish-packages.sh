#!/usr/bin/env bash
# Veroeffentlicht die Lab-Pakete direkt ueber den victim-a Container (kein lokales npm noetig).
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

REG_HOST="http://localhost:4873"
REG_DOCKER="http://verdaccio:4873"
TOKEN="--//verdaccio:4873/:_authToken=lab-anonymous"

echo "Warte auf Registry $REG_HOST ..."
up=0
for i in $(seq 1 30); do
  if curl -sf "$REG_HOST/-/ping" >/dev/null 2>&1; then up=1; break; fi
  sleep 1
done
[ "$up" = 1 ] || { echo "Registry $REG_HOST nicht erreichbar. Laeuft up.sh?"; exit 1; }

docker compose exec -T victim-a sh -lc "rm -rf /tmp/packages"
docker compose cp ./packages victim-a:/tmp/packages

for pkg in demo-colors demo-utils demo-build; do
  echo "publish $pkg"
  docker compose exec -T victim-a sh -lc \
    "cd /tmp/packages/$pkg && npm publish --registry $REG_DOCKER $TOKEN" \
    || echo "Hinweis: $pkg ist vermutlich schon in der Registry (uebersprungen)."
done