#!/usr/bin/env bash
# safe-install im Container starten. Im PROJEKTORDNER ausfuehren:
#   cd /pfad/zum/projekt && /pfad/zu/shai-hulud-lab/scripts/safe-install.sh [--strict] [Pakete...]
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
proj="$(pwd)"

if ! docker image inspect shai-hulud-lab-scanner-web >/dev/null 2>&1; then
  docker compose -f "$repo/docker-compose.yml" build scanner-web
fi

net=()
case " $* " in *verdaccio*) net=(--network shai-hulud-lab_lab) ;; esac

exec docker run --rm "${net[@]}" \
  --cap-add SYS_ADMIN --cap-add NET_ADMIN \
  --security-opt seccomp=unconfined --security-opt apparmor=unconfined \
  -v "$proj:/project" -v "$repo/scripts:/tools:ro" \
  shai-hulud-lab-scanner-web \
  node /tools/safe-install.js --project /project "$@"
