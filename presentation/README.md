# Praesentation: Shai-Hulud und safe-install

Live-Demo in 5 Szenen (ca. 10 Minuten). Alles laeuft lokal in Docker, es fliessen nur Koeder-Tokens.

## Vorher einmal vorbereiten

```
.\scripts\up.ps1                  # Lab starten
.\scripts\publish-packages.ps1    # Lab-Pakete in die Registry (falls noch nicht geschehen)
```

Browser-Tab mit dem Sink offen lassen: http://localhost:9000 (Zaehler aktualisiert sich beim Neuladen).

## Starten

```
.\presentation\demo.ps1            # alle Szenen, mit Enter weiter
.\presentation\demo.ps1 -Scene 2   # nur eine Szene
```

## Ablauf und Sprechzettel

| Szene | Was passiert | Kernaussage |
|---|---|---|
| 1 Angriff | Normales `npm install` im Opfer-Container. `demo-colors` liest die Tokens aus der Umgebung und schickt sie an den Sink. Zaehler +1. | Ein einziges `npm install` reicht. Der `postinstall`-Hook laeuft mit allen Rechten des Entwicklers. |
| 2 safe-install | Gleiches Projekt, gleiche Tokens im Container, aber mit `safe-install`. Zaehler bleibt gleich. `node index.js` laeuft trotzdem. | Pakete werden nur geladen (`--ignore-scripts`), die Skripte laufen einzeln in bubblewrap ohne Netz und ohne Env. Legitime Build-Skripte (`demo-build`) funktionieren weiter. |
| 3 `--strict` | Ohne Eintrag in der Policy laeuft kein Skript. | Neue Pakete mit Install-Skripten fallen im Review auf, bevor irgendwo Code laeuft (CI). |
| 4 Policy mit Env | Tokens werden durchgereicht, Netz bleibt gesperrt. Wurm scheitert, `safe-install` zeigt WARNUNG. | Mehrere Schutzschichten: auch bei einem Fehler in der Policy kommt nichts raus, und der Versuch faellt auf. |
| 5 Policy mit Env + Netz | Beides freigegeben. Zaehler +1. | Der Schutz ist so gut wie die Policy. Policy ins Git, Aenderungen ins Code-Review. |

## Inhalt

- `app/` - Beispielprojekt "shop-api" mit drei Abhaengigkeiten (`demo-colors` ist die kompromittierte)
- `policies/` - die drei Policies fuer die Szenen (`streng`, `zu-grosszuegig-env`, `zu-grosszuegig-alles`)
- `victim-safe/` + `docker-compose.yml` - zusaetzlicher Opfer-Container **mit** bubblewrap (die normalen Opfer-Container sind Alpine ohne bwrap)
- `demo.ps1` - spielt die Szenen ab

Danach aufraeumen: `.\scripts\down.ps1 clean`, zusaetzlich `docker compose -f presentation\docker-compose.yml down`.

## Grenzen (ehrlich sagen)

- Die Pakete sind selbst gebaute Demonstratoren. Echte Pakete, die ihr Skript wirklich brauchen, zeigt `examples/safe-demo` (sqlite3 braucht Netz).
- bubblewrap schuetzt nur die Skripte beim Installieren, nicht den Code, den die App spaeter zur Laufzeit ausfuehrt.
