#!/usr/bin/env node
"use strict";
/*
 * safe-install - npm install ohne fremde Skripte im Klartext.
 *
 *  1. Pakete laden mit  npm install --ignore-scripts   (es laeuft noch kein fremder Code)
 *  2. Jedes Paket mit preinstall/install/postinstall (oder binding.gyp) in bubblewrap bauen,
 *     mit den Rechten aus sandbox-policy.json (Standard: kein Netzwerk, keine Env-Variablen,
 *     nur das eigene Paketverzeichnis beschreibbar).
 *
 * Aufruf (dort, wo bwrap existiert, z.B. im Scanner-Container; Wrapper: safe-install.ps1/.sh):
 *   node safe-install.js [--project DIR] [--policy FILE] [--registry URL] [--strict] [--init] [Pakete...]
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const HOOKS = ["preinstall", "install", "postinstall"];
const DEFAULTS = { net: false, write: "package", env: [], pid: true };

function die(msg) { console.error("FEHLER: " + msg); process.exit(2); }

function parseArgs(argv) {
  const o = { project: process.cwd(), policy: null, registry: null, strict: false, verbose: false, init: false, help: false, specs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--project") o.project = path.resolve(argv[++i] || die("--project braucht ein Verzeichnis"));
    else if (a === "--policy") o.policy = path.resolve(argv[++i] || die("--policy braucht eine Datei"));
    else if (a === "--registry") o.registry = argv[++i] || die("--registry braucht eine URL");
    else if (a === "--strict") o.strict = true;
    else if (a === "--verbose") o.verbose = true;
    else if (a === "--init") o.init = true;
    else if (a === "-h" || a === "--help") o.help = true;
    else if (a.startsWith("--")) die("Unbekannte Option " + a);
    else o.specs.push(a);
  }
  if (!o.policy) o.policy = path.join(o.project, "sandbox-policy.json");
  return o;
}

function usage() {
  console.log(`safe-install: Dependencies installieren, Build-Skripte nur in bubblewrap ausfuehren

  node safe-install.js [Optionen] [Pakete...]

  --project DIR     Projektordner (Standard: aktuelles Verzeichnis)
  --policy FILE     Rechte-Datei (Standard: <Projekt>/sandbox-policy.json)
  --registry URL    npm-Registry (Standard: die von npm eingestellte)
  --strict          Fehler, wenn ein Paket mit Skripten NICHT in der Policy steht (fuer CI)
  --verbose         Ausgabe der Build-Skripte auch bei Erfolg zeigen
  --init            Leere sandbox-policy.json anlegen und beenden

Policy-Datei:
  { "default":  { "net": false, "write": "package", "env": [], "pid": true },
    "packages": { "sqlite3@5.1.6": { "net": true, "reason": "laedt Binary nach" },
                  "evil-pkg": { "skip": true } } }

  Schluessel "name@version" gilt nur fuer genau diese Version: eine neue Version muss neu
  freigegeben werden. Ein Schluessel nur mit Namen gilt fuer jede Version (--strict lehnt das ab).

  net    Netzwerk erlauben (sonst --unshare-net)
  write  "none" = nichts beschreibbar, "package" = nur das Paketverzeichnis,
         "project" = ganzes Projekt les- und schreibbar (weit, nur wenn unbedingt noetig)
         Lesbar sind sonst nur node_modules, package.json und System-Bibliotheken.
  env    Liste von Env-Variablen, die durchgereicht werden (Standard: keine)
  pid    eigener PID-Namespace
  skip   Skripte dieses Pakets nie ausfuehren`);
}

function loadPolicy(file) {
  if (!fs.existsSync(file)) return { exists: false, def: { ...DEFAULTS }, packages: {} };
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { die("Policy nicht lesbar: " + e.message); }
  const def = { ...DEFAULTS, ...(raw.default || {}) };
  validate(def, "default");
  const packages = raw.packages || {};
  for (const [n, p] of Object.entries(packages)) validate({ ...DEFAULTS, ...p }, "packages." + n);
  return { exists: true, def, packages };
}

function validate(p, where) {
  if (typeof p.net !== "boolean") die(`${where}.net muss true/false sein`);
  if (typeof p.pid !== "boolean") die(`${where}.pid muss true/false sein`);
  if (!["none", "package", "project"].includes(p.write)) die(`${where}.write muss none, package oder project sein`);
  if (!Array.isArray(p.env) || !p.env.every((x) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(x))) die(`${where}.env muss eine Liste von Variablennamen sein`);
}

// Alle installierten Pakete mit Lifecycle-Skripten finden (auch verschachtelte).
function findScriptPackages(project) {
  const found = [];
  function walkModules(nm) {
    let entries;
    try { entries = fs.readdirSync(nm, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith(".") || !(e.isDirectory() || e.isSymbolicLink())) continue;
      if (e.name.startsWith("@")) {
        let subs = [];
        try { subs = fs.readdirSync(path.join(nm, e.name), { withFileTypes: true }); } catch {}
        for (const s of subs) inspect(path.join(nm, e.name, s.name));
      } else {
        inspect(path.join(nm, e.name));
      }
    }
  }
  function inspect(dir) {
    const pj = path.join(dir, "package.json");
    if (fs.existsSync(pj)) {
      let pkg;
      try { pkg = JSON.parse(fs.readFileSync(pj, "utf8")); } catch { pkg = null; }
      if (pkg) {
        const scripts = pkg.scripts || {};
        const hooks = HOOKS.filter((h) => scripts[h]);
        const gyp = fs.existsSync(path.join(dir, "binding.gyp")) && !scripts.install && !scripts.preinstall;
        if (hooks.length || gyp) {
          found.push({ name: pkg.name || path.basename(dir), version: pkg.version || "?", dir, hooks, gyp, scripts });
        }
      }
    }
    walkModules(path.join(dir, "node_modules"));
  }
  walkModules(path.join(project, "node_modules"));
  return found;
}

// Nur das Noetigste einbinden (kein "--ro-bind / /"): weder Home, noch .env/src des Projekts,
// noch andere Mounts sind in der Sandbox sichtbar.
function systemMounts() {
  const a = [];
  for (const d of ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64"]) {
    let st;
    try { st = fs.lstatSync(d); } catch { continue; }
    if (st.isSymbolicLink()) a.push("--symlink", fs.readlinkSync(d), d);
    else a.push("--ro-bind", d, d);
  }
  for (const f of ["/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/passwd", "/etc/group",
    "/etc/ld.so.cache", "/etc/ssl", "/etc/ca-certificates", "/etc/alternatives"]) a.push("--ro-bind-try", f, f);
  // node selbst (z.B. nvm in /home/..., /opt/...) muss lesbar sein, falls es nicht unter /usr liegt
  const nodePrefix = path.resolve(path.dirname(process.execPath), "..");
  if (!nodePrefix.startsWith("/usr") && nodePrefix !== "/") a.push("--ro-bind-try", nodePrefix, nodePrefix);
  return a;
}

function bwrapArgs(project, pkgDir, perms, cmd, registry) {
  const rel = path.relative(project, pkgDir).split(path.sep).join("/");
  const a = [...systemMounts(), "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"];
  if (perms.write === "project") {
    // ausdruecklich weit: das ganze Projekt les- und schreibbar
    a.push("--bind", project, "/work");
  } else {
    // eng: nur package.json + node_modules (lesbar), optional das eigene Paket schreibbar
    a.push("--ro-bind-try", path.join(project, "package.json"), "/work/package.json");
    a.push("--ro-bind", path.join(project, "node_modules"), "/work/node_modules");
    if (perms.write === "package") a.push("--bind", pkgDir, "/work/" + rel);
  }
  a.push("--chdir", "/work/" + rel);
  if (!perms.net) a.push("--unshare-net");
  if (perms.pid) a.push("--unshare-pid");
  a.push("--die-with-parent", "--clearenv",
    "--setenv", "PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    "--setenv", "HOME", "/tmp",
    "--setenv", "NPM_CONFIG_CACHE", "/tmp/.npm");
  if (registry) a.push("--setenv", "NPM_CONFIG_REGISTRY", registry);
  for (const name of perms.env) if (process.env[name] !== undefined) a.push("--setenv", name, process.env[name]);
  a.push("--", ...cmd);
  return a;
}

function nodeGypPath() {
  const p = path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "node_modules", "node-gyp", "bin", "node-gyp.js");
  return fs.existsSync(p) ? path.resolve(p) : null;
}

function commandFor(p) {
  const parts = p.hooks.map((h) => `npm run --foreground-scripts ${h}`);
  if (p.gyp) {
    const g = nodeGypPath();
    parts.push(g ? `node ${g} rebuild` : "npm rebuild --foreground-scripts");
  }
  return ["sh", "-c", parts.join(" && ")];
}

// Policy-Eintrag suchen: erst "name@version" (gepinnt), dann "name" (gilt fuer jede Version).
function lookupPolicy(policy, name, version) {
  const pinnedKey = `${name}@${version}`;
  if (Object.prototype.hasOwnProperty.call(policy.packages, pinnedKey)) return { entry: policy.packages[pinnedKey], pinned: true, key: pinnedKey };
  if (Object.prototype.hasOwnProperty.call(policy.packages, name)) return { entry: policy.packages[name], pinned: false, key: name };
  const other = Object.keys(policy.packages).filter((k) => k.startsWith(name + "@"));
  return { entry: null, pinned: false, key: null, otherVersions: other };
}

function hintFor(output) {
  const hints = [];
  if (/(EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ENETUNREACH|fetch failed|getaddrinfo|network)/i.test(output)) hints.push({ net: true });
  if (/(EROFS|read-only file system|EACCES|EPERM)/i.test(output)) hints.push({ write: "project" });
  return hints;
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) return usage();
  if (!fs.existsSync(path.join(o.project, "package.json"))) die("Keine package.json in " + o.project);

  if (o.init) {
    if (fs.existsSync(o.policy)) die(o.policy + " existiert schon.");
    fs.writeFileSync(o.policy, JSON.stringify({ default: DEFAULTS, packages: {} }, null, 2) + "\n");
    console.log("Angelegt: " + o.policy);
    return;
  }

  if (spawnSync("bwrap", ["--version"]).status !== 0) {
    die("bubblewrap (bwrap) nicht gefunden. Unter Windows/macOS ueber scripts/safe-install.ps1 bzw. .sh im Container starten.");
  }

  const policy = loadPolicy(o.policy);
  console.log(policy.exists ? `Policy: ${o.policy}` : "Keine sandbox-policy.json gefunden -> Standard: alles gesperrt (kein Netzwerk, keine Env, nur Paketordner schreibbar).");

  // Phase 1: laden, ohne Skripte
  console.log("\n[1/2] npm install --ignore-scripts " + o.specs.join(" "));
  const env = { ...process.env };
  if (o.registry) env.NPM_CONFIG_REGISTRY = o.registry;
  const inst = spawnSync("npm", ["install", ...o.specs, "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: o.project, stdio: "inherit", env });
  if (inst.status !== 0) die("npm install ist fehlgeschlagen.");

  // Phase 2: Skripte in bwrap
  const pkgs = findScriptPackages(o.project);
  console.log(`\n[2/2] ${pkgs.length} Paket(e) mit Build-Skripten gefunden.`);
  const results = [];
  for (const p of pkgs) {
    const label = `${p.name}@${p.version}`;
    const look = lookupPolicy(policy, p.name, p.version);
    const listed = Boolean(look.entry);
    const perms = { ...policy.def, ...(look.entry || {}) };
    const stale = !listed && look.otherVersions && look.otherVersions.length
      ? ` NEUE VERSION: Freigabe gilt nur fuer ${look.otherVersions.join(", ")}`
      : "";
    const what = [...p.hooks, p.gyp ? "node-gyp" : null].filter(Boolean).join("+");

    if (perms.skip) { results.push({ label, status: "UEBERSPRUNGEN", note: "skip in Policy" }); console.log(`  - ${label} (${what}): uebersprungen`); continue; }
    if (o.strict && (!listed || (!look.pinned && !perms.skip))) {
      const why = !listed ? "nicht in Policy (--strict)" + stale : `Eintrag "${look.key}" ohne Version - bitte als "${label}" festnageln (--strict)`;
      results.push({ label, status: "NICHT ERLAUBT", note: why });
      console.log(`  x ${label} (${what}): ${why}`);
      continue;
    }

    const args = bwrapArgs(o.project, p.dir, perms, commandFor(p), o.registry);
    const r = spawnSync("bwrap", args, { encoding: "utf8", timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
    const out = ((r.stdout || "") + "\n" + (r.stderr || "")).trim();
    const rights = `net=${perms.net ? "AN" : "aus"} write=${perms.write}` + (perms.env.length ? ` env=${perms.env.join(",")}` : "");
    if (r.status === 0) {
      // Skript lief durch, wollte aber ins Netz? Verdaechtig, wenn die Policy kein Netzwerk erlaubt.
      const netTry = !perms.net && hintFor(out).some((h) => h.net);
      results.push({ label, status: netTry ? "OK (WARNUNG)" : "OK", note: rights + (listed ? (look.pinned ? "" : " (Freigabe ohne Version)") : " (Standard)" + stale) + (netTry ? " - Skript wollte ins Netzwerk (blockiert)!" : "") });
      console.log(`  ${netTry ? "~" : "+"} ${label} (${what}) OK  [${rights}]`);
      if (o.verbose && !netTry) console.log(out.split("\n").map((l) => "      " + l).join("\n"));
      if (netTry) console.log("      WARNUNG: Das Skript hat versucht, das Netzwerk zu benutzen (blockiert). Ausgabe:\n" + out.split("\n").slice(-6).map((l) => "        " + l).join("\n"));
    } else {
      const hints = hintFor(out);
      results.push({ label, status: "FEHLER", note: rights + stale, name: p.name, hints });
      console.log(`  ! ${label} (${what}) FEHLER  [${rights}]`);
      console.log(out.split("\n").slice(-8).map((l) => "      " + l).join("\n"));
    }
  }

  // Zusammenfassung
  console.log("\nZusammenfassung:");
  for (const r of results) console.log(`  ${r.status.padEnd(14)} ${r.label}  ${r.note}`);
  const failed = results.filter((r) => r.status === "FEHLER");
  const denied = results.filter((r) => r.status === "NICHT ERLAUBT");
  if (failed.length) {
    console.log("\nFehlgeschlagen. Braucht das Paket wirklich mehr Rechte? Dann bewusst in sandbox-policy.json freigeben, z.B.:");
    const sugg = {};
    for (const f of failed) if (f.hints.length) sugg[f.label] = Object.assign({}, ...f.hints, { reason: "TODO: warum?" });
    console.log(Object.keys(sugg).length ? JSON.stringify({ packages: sugg }, null, 2) : "  (keine eindeutige Ursache erkannt - Ausgabe oben pruefen)");
  }
  if (denied.length) console.log("\nNicht erlaubt (--strict): neue Pakete mit Skripten erst pruefen, dann in die Policy eintragen: " + denied.map((d) => d.label).join(", "));
  process.exit(failed.length || denied.length ? 1 : 0);
}

main();
