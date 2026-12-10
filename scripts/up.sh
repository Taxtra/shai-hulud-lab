#!/usr/bin/env bash
# Lab starten.  "git" startet zusaetzlich Gitea.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${1:-}" = "git" ]; then
  docker compose --profile git up -d --build
  echo "Registry: http://localhost:4873"
  echo "Sink:     http://localhost:9000"
  echo "Gitea:    http://localhost:3000"
else
  docker compose up -d --build
  echo "Registry: http://localhost:4873"
  echo "Sink:     http://localhost:9000"
fi