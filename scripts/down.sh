#!/usr/bin/env bash
# Lab stoppen.  "clean" loescht auch Volumes und Sink-Log.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${1:-}" = "clean" ]; then
  docker compose --profile git --profile sandbox down -v
  rm -f sink/data/collected.jsonl
  echo "Gestoppt, Daten geloescht."
else
  docker compose --profile git --profile sandbox down
  echo "Gestoppt."
fi
