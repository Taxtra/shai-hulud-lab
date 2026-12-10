#!/usr/bin/env bash
# victim-a installiert demo-colors; dabei feuert der postinstall-Hook.
set -euo pipefail
cd "$(dirname "$0")/.."

docker compose exec victim-a sh -lc 'cd /work && npm init -y >/dev/null 2>&1 || true; rm -rf node_modules package-lock.json; npm install demo-colors --foreground-scripts'

echo
echo "Sink:"
curl -s http://localhost:9000/ || true
echo
