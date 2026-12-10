# Shai-Hulud Lab

Lab zum Shai-Hulud npm-Wurm (Lifecycle-Skripte testen, sandboxen und scannen).

## Starten

Docker Desktop an, dann im Projektordner (PowerShell):

```
.\scripts\up.ps1                 # Container hochfahren
.\scripts\publish-packages.ps1   # Lab-Pakete in die lokale Registry pushen
.\scripts\demo.ps1               # Angriff am Opfer vorführen
```

Unter Linux/mac/WSL/Git Bash einfach die gleichen Skripte als `.sh` nehmen (ggf. vorher `chmod +x scripts/*.sh`).

Falls PowerShell meckert, einmal pro Fenster:
`Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass`

## Was passiert

`demo-colors` hat nen `postinstall`-Hook. Beim normalen `npm install` liest der die
Köder-Tokens aus den Envs und schickt sie an den Sink. Angucken im Browser:

```
http://localhost:9000
```

Wer selbst drin rumprobieren will: `docker compose exec victim-a sh`, dann da drin
`npm install demo-colors`.

## Sandbox (2-Phasen)

Die Sandbox trennt jetzt Download und Skript-Ausführung:
1. `victim-a` lädt das Paket mit `--ignore-scripts` in `./sandbox-work` (braucht ja die Registry).
2. `sandbox-runner` führt danach `npm rebuild` komplett ohne Netzwerk (`network_mode: none`, non-root, read-only) aus.

Böses Paket testen:

```
.\scripts\run-sandbox.ps1 demo-colors
```

Hook feuert, kommt aber nicht an den Sink (und nicht an die Registry) -> Zahl bleibt gleich.

Legitimes Build-Paket testen (um zu zeigen, dass es im Gegensatz zu `--ignore-scripts` trotzdem funktioniert):

```
.\scripts\run-sandbox.ps1 demo-build
node -e "console.log(require('./sandbox-work/node_modules/demo-build').getBuildInfo())"
```

Das Build-Skript erzeugt `dist/artifact.json` in der Sandbox und gibt es über `./sandbox-work` zurück.

## Scanner

Kleines Skript, das Pakete statisch nach Lifecycle-Hooks und verdächtigen Aufrufen (`http`, `process.env`, `child_process` etc.) durchsucht:

```
node scripts/scan-packages.js ./packages
```

## Stoppen

```
.\scripts\down.ps1        # Container stoppen
.\scripts\down.ps1 clean  # räumt auch Volumes und Sink-Log weg
```

## Dateien

- `docker-compose.yml` – Container, Netze (`lab`, `edge`) und gehärteter `sandbox-runner`
- `verdaccio/` – lokale Offline-Registry
- `sink/` – Einsammel-Server (`localhost:9000`)
- `victim/` – Opfer-Container
- `packages/` – Lab-Pakete (`demo-utils` harmlos, `demo-build` mit Build-Hook, `demo-colors` mit Exfil-Hook)
- `scripts/` – `up` / `publish-packages` / `demo` / `run-sandbox` / `down` + `scan-packages.js`