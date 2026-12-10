#!/usr/bin/env bash
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

pkg="${1:-demo-colors}"

sink_count() {
  curl -s --max-time 5 http://localhost:9000/ 2>/dev/null \
    | sed -n 's/.*Bisher \([0-9]\+\) Nachricht.*/\1/p' | head -n1
}

before="$(sink_count)"

rm -rf ./sandbox-work && mkdir -p ./sandbox-work
chmod 777 ./sandbox-work || true
HOST_WORK="$(pwd -W 2>/dev/null || pwd)/sandbox-work"

echo "[1/2] Lade Paket ohne Lifecycle-Skripte (mit Registry-Zugriff)..."
docker compose run --rm --no-deps \
  -v "${HOST_WORK}:/work" \
  -w /work \
  victim-a sh -lc "npm init -y >/dev/null 2>&1 || true; npm install $pkg --ignore-scripts && (chown -R node:node /work || true)"

echo "[2/2] Fuehre Lifecycle-Skripte in isolierter Sandbox aus (network_mode: none)..."
docker compose --profile sandbox run --rm sandbox-runner \
  sh -lc "npm rebuild $pkg --foreground-scripts" || true

sleep 1
after="$(sink_count)"

echo
echo "Sink: ${before:-?} -> ${after:-?}"
if [ -n "$before" ] && [ "$before" = "$after" ]; then
  echo "Containment ok: Hook lief isoliert (network=none), Exfil blockiert."
  echo "Artefakte verfuegbar in: ./sandbox-work/node_modules/$pkg"
elif [ -n "$before" ] && [ "${after:-0}" -gt "${before:-0}" ]; then
  echo "Warnung: Exfil war NICHT blockiert."
fi