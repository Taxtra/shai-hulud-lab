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

## Sandbox-Playground (bubblewrap mit eigenen Rechten)

Im Scanner-Web (`http://localhost:8080`) gibt es unten den Bereich "Sandbox-Playground".
Dort wird ein Paket aus der Lab-Registry (vorher `publish-packages` ausfuehren) per `npm install`
in bubblewrap ausgefuehrt, und man kann die Rechte einzeln geben oder nehmen:

- Lifecycle-Skripte ausfuehren (an/aus)
- Netzwerk (`--unshare-net` an/aus)
- Env-Variablen mit Canary-Tokens sichtbar
- Koeder-`~/.npmrc` sichtbar
- Projektordner beschreibbar (`--bind` vs. `--ro-bind`)
- eigener PID-Namespace (`--unshare-pid`)

Modus "2 Phasen" laedt aussen mit `--ignore-scripts` und fuehrt nur `npm rebuild` in bwrap aus,
"Alles in bwrap" fuehrt das komplette `npm install` drin aus (braucht dafuer Netzwerk).
Der erzeugte `bwrap`-Aufruf wird im Ergebnis mit angezeigt.

## safe-install (der eigentliche Schutz fuer echte Projekte)

`scripts/safe-install` ersetzt `npm install`: Pakete werden nur geladen (`--ignore-scripts`),
danach laufen die Build-Skripte jedes Pakets einzeln in bubblewrap, mit den Rechten aus
`sandbox-policy.json` (Standard: kein Netzwerk, keine Env-Variablen, nur der eigene Paketordner
beschreibbar). Unter Windows/macOS laeuft es automatisch im Scanner-Container.

Im Ordner des Projekts, das du installieren willst:

```
C:\pfad\shai-hulud-lab\scripts\safe-install.ps1            # alles aus package.json
C:\pfad\shai-hulud-lab\scripts\safe-install.ps1 --strict   # CI: Pakete mit Skripten muessen in der Policy stehen
```

Policy (`sandbox-policy.json` im Projekt, gehoert ins Git, damit ihr alle dieselben Rechte habt):

```json
{
  "default":  { "net": false, "write": "package", "env": [], "pid": true },
  "packages": { "sqlite3@5.1.6": { "net": true, "reason": "laedt Binary nach" } }
}
```

Freigaben gelten pro Version: `"sqlite3@5.1.6"` erlaubt nur genau diese Version, eine neue Version
muss neu freigegeben werden (`--strict` lehnt Eintraege ohne Version ab). In der Sandbox lesbar sind
nur `node_modules`, `package.json` und System-Bibliotheken, nicht `.env`, Quellcode oder dein Home.
`--verbose` zeigt die Ausgabe der Skripte auch bei Erfolg.

Scheitert ein Paket, schlaegt das Tool den noetigen Policy-Eintrag vor; ihr entscheidet im Team,
ob ihr ihn freigebt. `"skip": true` fuehrt die Skripte eines Pakets nie aus. Skripte, die im Install
ins Netz wollen, obwohl es gesperrt ist, werden als WARNUNG gemeldet.

Beispiele: `examples/safe-demo` (sqlite3 braucht Netz; Policy-Vorlage liegt daneben) und
`examples/worm-demo` (`--registry http://verdaccio:4873 demo-colors` -> Sink-Zaehler bleibt gleich).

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