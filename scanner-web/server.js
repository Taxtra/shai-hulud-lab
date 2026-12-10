const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");

const PORT = 8080;
const SCANS_ROOT = "/app/scans";
const LAB_PACKAGES_DIR = "/lab-packages";
const LIFECYCLE_HOOKS = ["preinstall", "install", "postinstall", "prepare"];

const RULES = [
  { name: "Netzwerk-Zugriff (http/https/fetch/curl)", regex: /\b(https?|fetch|net\.connect|axios|curl|wget)\b/i, weight: 3 },
  { name: "Umgebungsvariablen (process.env)", regex: /\b(process\.env|printenv)\b/, weight: 2 },
  { name: "Prozess-/Shell-Ausfuehrung (child_process/exec)", regex: /\b(child_process|execSync|execFile|spawnSync?)\b/, weight: 3 },
  { name: "Dynamische Code-Ausfuehrung (eval/Function)", regex: /\b(eval\s*\(|new\s+Function)\b/, weight: 3 },
  { name: "Zugriff auf Credentials (.npmrc/.ssh/.aws)", regex: /(\.npmrc|\.ssh|\.gitconfig|\.aws)/, weight: 4 }
];

function runCmd(cmd, args, options = {}) {
  return new Promise((resolve) => {
    const start = Date.now();
    const timeoutMs = options.timeoutMs || 30000;
    const child = spawn(cmd, args, {
      cwd: options.cwd,
      env: options.env || process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });

    child.on("close", (code) => {
      clearTimeout(timer);
      const output = (stdout + (stderr ? "\n" + stderr : "")).trim();
      resolve({
        exitCode: timedOut ? 124 : (code ?? -1),
        timedOut,
        durationMs: Date.now() - start,
        output: output.slice(0, 8000)
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: -1,
        timedOut: false,
        durationMs: Date.now() - start,
        output: err.message
      });
    });
  });
}

function collectFiles(rootDir, maxFiles = 150) {
  const result = [];
  function walk(dir) {
    if (result.length >= maxFiles) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (result.length >= maxFiles) break;
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        result.push(full);
      }
    }
  }
  walk(rootDir);
  return result;
}

function snapshotFiles(rootDir) {
  const map = new Map();
  for (const full of collectFiles(rootDir, 500)) {
    const rel = path.relative(rootDir, full);
    try {
      const st = fs.statSync(full);
      map.set(rel, `${st.size}:${st.mtimeMs}`);
    } catch {}
  }
  return map;
}

function staticScan(workdir) {
  const pkgPath = path.join(workdir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    return {
      hasPackageJson: false,
      packageName: path.basename(workdir),
      score: 0,
      level: "CLEAN",
      hooks: [],
      findings: ["Keine package.json im Repository-Hauptverzeichnis gefunden."]
    };
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const scripts = pkg.scripts || {};
  const hooks = [];
  let score = 0;
  const findings = [];

  for (const h of LIFECYCLE_HOOKS) {
    if (scripts[h]) {
      hooks.push({ name: h, command: scripts[h] });
      findings.push(`Hook '${h}': ${scripts[h]}`);
      score += 1;
    }
  }

  const files = collectFiles(workdir).filter((f) => /\.(js|cjs|mjs|sh)$/i.test(f));
  for (const file of files) {
    let stat;
    try { stat = fs.statSync(file); } catch { continue; }
    if (stat.size > 512 * 1024) continue;
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(workdir, file);
    for (const rule of RULES) {
      if (rule.regex.test(content)) {
        findings.push(`${rel} -> ${rule.name}`);
        score += rule.weight;
      }
    }
  }

  let level = "CLEAN";
  if (score >= 6) level = "HIGH";
  else if (score >= 3) level = "MEDIUM";
  else if (score >= 1) level = "LOW";

  return {
    hasPackageJson: true,
    packageName: pkg.name || path.basename(workdir),
    hasDeps: Boolean(
      (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) ||
      (pkg.devDependencies && Object.keys(pkg.devDependencies).length > 0)
    ),
    score,
    level,
    hooks,
    findings
  };
}

// Rechte, die man der Sandbox geben/nehmen kann. Defaults = bisheriges, strenges Verhalten.
const DEFAULT_PERMS = {
  net: false,       // Netzwerk erlauben (kein --unshare-net)
  pid: true,        // eigener PID-Namespace (--unshare-pid)
  env: true,        // Koeder-Tokens/SINK_URL als Env-Variablen sichtbar
  writeWork: true,  // Projektordner /work beschreibbar (--bind statt --ro-bind)
  decoy: false      // Koeder-.npmrc unter $HOME (/tmp/.npmrc) sichtbar
};
const PERM_KEYS = Object.keys(DEFAULT_PERMS);

function normalizePerms(input) {
  const out = { ...DEFAULT_PERMS };
  if (input && typeof input === "object") {
    for (const k of PERM_KEYS) {
      if (typeof input[k] === "boolean") out[k] = input[k];
    }
  }
  return out;
}

function buildBwrapArgs(workdir, cmdArgs, permsIn = {}, opts = {}) {
  const p = normalizePerms(permsIn);
  const args = [
    "--ro-bind", "/", "/",
    "--dev", "/dev",
    "--proc", "/proc",
    "--tmpfs", "/tmp",
    "--tmpfs", "/app",
    p.writeWork ? "--bind" : "--ro-bind", workdir, "/work"
  ];
  if (p.decoy && opts.decoyFile) args.push("--ro-bind", opts.decoyFile, "/tmp/.npmrc");
  args.push("--chdir", "/work");
  if (!p.net) args.push("--unshare-net");
  if (p.pid) args.push("--unshare-pid");
  args.push(
    "--die-with-parent",
    "--clearenv",
    "--setenv", "PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    "--setenv", "HOME", "/tmp",
    "--setenv", "NPM_CONFIG_CACHE", "/tmp/.npm"
  );
  if (p.env) {
    args.push(
      "--setenv", "SINK_URL", "http://sink:9000/collect",
      "--setenv", "CANARY_NPM_TOKEN", "CANARY-npm-bwrap-0000-DO-NOT-USE",
      "--setenv", "CANARY_GIT_TOKEN", "CANARY-git-bwrap-0000-DO-NOT-USE"
    );
  }
  for (const [k, v] of Object.entries(opts.extraEnv || {})) args.push("--setenv", k, v);
  args.push("--", ...cmdArgs);
  return args;
}

const LAB_REGISTRY = "http://verdaccio:4873";
const NPM_REGISTRY = "https://registry.npmjs.org/";
const PKG_SPEC_RE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(@[a-zA-Z0-9._-]+)?$/;

// Sandbox-Playground: ein Paket aus der Lab-Registry installieren, mit frei waehlbaren Rechten.
async function runSandboxPlayground({ pkg, registry, mode, scripts, testCode, perms: permsIn }) {
  testCode = typeof testCode === "string" ? testCode.trim().slice(0, 1000) : "";
  const specs = String(pkg || "").split(/[\s,]+/).filter(Boolean);
  if (specs.length === 0 || specs.length > 10 || !specs.every((x) => PKG_SPEC_RE.test(x))) {
    throw new Error("Ungueltige Paketliste (max. 10, z.B. express esbuild@0.25.0 oder demo-colors).");
  }
  pkg = specs.join(" ");
  const registryUrl = registry === "npm" ? NPM_REGISTRY : LAB_REGISTRY;
  if (mode !== "twophase" && mode !== "full") throw new Error("Unbekannter Ausfuehrungsmodus.");
  const perms = normalizePerms(permsIn);
  const runScripts = scripts !== false;

  const id = crypto.randomBytes(6).toString("hex");
  const workdir = path.join(SCANS_ROOT, `play-${id}`);
  const decoyDir = path.join(SCANS_ROOT, `decoy-${id}`);
  fs.mkdirSync(workdir, { recursive: true });
  fs.mkdirSync(decoyDir, { recursive: true });
  fs.writeFileSync(path.join(workdir, "package.json"), JSON.stringify({ name: "sandbox-play", version: "1.0.0", private: true }));
  const decoyFile = path.join(decoyDir, ".npmrc");
  fs.writeFileSync(decoyFile, "//verdaccio:4873/:_authToken=CANARY-npmrc-decoy-0000-DO-NOT-USE\n");

  try {
    const extraEnv = { NPM_CONFIG_REGISTRY: registryUrl };
    const scriptFlags = runScripts ? ["--foreground-scripts"] : ["--ignore-scripts"];
    const steps = [];
    let phase1 = null;

    let sandboxCmd;
    if (mode === "twophase") {
      // Download ausserhalb (braucht Registry), Skripte danach in bwrap
      phase1 = await runCmd("npm", ["install", ...specs, "--ignore-scripts", "--no-audit", "--no-fund"], {
        cwd: workdir,
        timeoutMs: 180000,
        env: { ...process.env, NPM_CONFIG_REGISTRY: registryUrl }
      });
      sandboxCmd = ["npm", "rebuild", ...scriptFlags];
    } else {
      sandboxCmd = ["npm", "install", ...specs, "--no-audit", "--no-fund", ...scriptFlags];
    }

    const beforeSnap = snapshotFiles(workdir);
    const bwrapArgs = buildBwrapArgs(workdir, sandboxCmd, perms, { decoyFile, extraEnv });
    const res = await runCmd("bwrap", bwrapArgs, { timeoutMs: 180000 });

    // Lade-Test: laesst sich jedes Paket unter denselben Rechten noch require()n?
    const loadChecks = [];
    const checkCmds = testCode
      ? [{ name: "Eigener Test-Code", cmd: ["node", "-e", testCode] }]
      : specs.map((spec) => {
          const name = spec.replace(/^(@?[^@]+).*$/, "$1");
          return { name, cmd: ["node", "-e", "require(process.argv[1]); console.log('geladen')", name] };
        });
    for (const c of checkCmds) {
      const chk = await runCmd("bwrap", buildBwrapArgs(workdir, c.cmd, perms, { decoyFile, extraEnv }), { timeoutMs: 30000 });
      loadChecks.push({ name: c.name, ok: chk.exitCode === 0, output: chk.output.split("\n").slice(0, 6).join("\n") });
    }
    const afterSnap = snapshotFiles(workdir);

    const artifactsCreated = [];
    for (const rel of afterSnap.keys()) {
      if (!beforeSnap.has(rel) && !rel.startsWith("node_modules" + path.sep) ) artifactsCreated.push(rel);
    }

    return {
      pkg,
      registry: registry === "npm" ? "npm" : "lab",
      loadChecks,
      mode,
      perms,
      scripts: runScripts,
      commandLine: "bwrap " + bwrapArgs.join(" "),
      phase1,
      sandbox: res,
      artifactsCreated
    };
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
    fs.rmSync(decoyDir, { recursive: true, force: true });
  }
}

async function runScan({ mode, url, pkg }) {
  const id = crypto.randomBytes(6).toString("hex");
  const workdir = path.join(SCANS_ROOT, `scan-${id}`);
  fs.mkdirSync(workdir, { recursive: true });

  try {
    let targetLabel = "";

    // 0. Quelle laden (Git-Repo oder lokales Lab-Paket)
    if (mode === "local") {
      if (!pkg || !/^[a-zA-Z0-9._-]+$/.test(pkg)) {
        throw new Error("Ungueltiger Paketname.");
      }
      const srcDir = path.join(LAB_PACKAGES_DIR, pkg);
      if (!fs.existsSync(srcDir)) {
        throw new Error(`Lokales Paket '${pkg}' nicht gefunden.`);
      }
      fs.cpSync(srcDir, workdir, { recursive: true });
      targetLabel = `local://${pkg}`;
    } else if (mode === "git") {
      if (!url || !/^https?:\/\/[^\s]+$/i.test(url.trim())) {
        throw new Error("Bitte eine gueltige http:// oder https:// Git-URL eingeben.");
      }
      targetLabel = url.trim();
      const cloneRes = await runCmd("git", ["clone", "--depth", "1", "--", targetLabel, workdir], {
        timeoutMs: 45000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
      });
      if (cloneRes.exitCode !== 0) {
        throw new Error(`git clone fehlgeschlagen: ${cloneRes.output}`);
      }
    } else {
      throw new Error("Unbekannter Modus.");
    }

    // 1. Statische Analyse
    const staticResult = staticScan(workdir);

    // 2. Phase 1: Dependencies ohne Lifecycle-Skripte laden
    let phase1 = { ran: false, exitCode: 0, durationMs: 0, output: "Keine externen Dependencies in package.json (uebersprungen)." };
    if (staticResult.hasPackageJson && staticResult.hasDeps) {
      const installRes = await runCmd(
        "npm",
        ["install", "--ignore-scripts", "--no-audit", "--no-fund"],
        { cwd: workdir, timeoutMs: 60000 }
      );
      phase1 = { ran: true, ...installRes };
    }

    // Snapshot vor der Sandbox-Ausfuehrung (fuer Artefakt-Nachweis)
    const beforeSnap = snapshotFiles(workdir);

    // 3. Phase 2: Lifecycle-Skripte in bubblewrap (--unshare-net) ausfuehren
    const executions = [];
    const rootHooks = staticResult.hooks.filter((h) => ["preinstall", "install", "postinstall"].includes(h.name));

    for (const hook of rootHooks) {
      const bwrapArgs = buildBwrapArgs(workdir, ["npm", "run", hook.name]);
      const res = await runCmd("bwrap", bwrapArgs, { timeoutMs: 20000 });
      executions.push({ label: `Root-Hook: ${hook.name}`, ...res });
    }

    if (fs.existsSync(path.join(workdir, "node_modules"))) {
      const bwrapArgs = buildBwrapArgs(workdir, ["npm", "rebuild", "--foreground-scripts"]);
      const res = await runCmd("bwrap", bwrapArgs, { timeoutMs: 30000 });
      executions.push({ label: "Dependencies: npm rebuild", ...res });
    }

    // Snapshot nach der Sandbox-Ausfuehrung
    const afterSnap = snapshotFiles(workdir);
    const artifactsCreated = [];
    const artifactsModified = [];
    for (const [rel, meta] of afterSnap.entries()) {
      if (!beforeSnap.has(rel)) artifactsCreated.push(rel);
      else if (beforeSnap.get(rel) !== meta) artifactsModified.push(rel);
    }

    const combinedOut = executions.map((e) => e.output).join("\n");
    const networkAttemptDetected = /(ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|timeout|fehlgeschlagen|network|fetch failed)/i.test(combinedOut);

    let verdict = staticResult.level;
    if (networkAttemptDetected && verdict !== "HIGH") verdict = "HIGH";

    return {
      target: targetLabel,
      verdict,
      staticAnalysis: staticResult,
      sandbox: {
        isolationFlags: "--unshare-net --unshare-pid --ro-bind / / --bind <repo> /work --clearenv",
        phase1Install: phase1,
        phase2Executions: executions,
        artifactsCreated,
        artifactsModified,
        networkAttemptDetected
      }
    };
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
  }
}

const HTML_PAGE = `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Shai-Hulud Lab – Bubblewrap Package Scanner</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 920px; margin: 2rem auto; padding: 0 1rem; background: #0f172a; color: #e2e8f0; }
    h1 { margin-bottom: 0.25rem; }
    .sub { color: #94a3b8; margin-top: 0; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 1.25rem; margin-bottom: 1rem; }
    .row { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    input[type=text] { flex: 1; min-width: 260px; padding: 0.65rem 0.85rem; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #fff; font-size: 0.95rem; }
    button { padding: 0.65rem 1rem; border-radius: 6px; border: none; background: #3b82f6; color: #fff; font-weight: 600; cursor: pointer; }
    button:hover { background: #2563eb; }
    button.sec { background: #334155; }
    button.sec:hover { background: #475569; }
    button:disabled { opacity: 0.5; cursor: wait; }
    .badge { display: inline-block; padding: 0.25rem 0.65rem; border-radius: 999px; font-weight: 700; font-size: 0.85rem; }
    .CLEAN { background: #14532d; color: #86efac; }
    .LOW { background: #1e3a8a; color: #93c5fd; }
    .MEDIUM { background: #78350f; color: #fcd34d; }
    .HIGH { background: #7f1d1d; color: #fca5a5; }
    pre { background: #020617; border: 1px solid #334155; border-radius: 6px; padding: 0.85rem; overflow-x: auto; font-size: 0.85rem; white-space: pre-wrap; }
    ul { margin: 0.5rem 0; padding-left: 1.25rem; }
    .hint { color: #fca5a5; font-weight: 600; }
    .ok { color: #86efac; font-weight: 600; }
    select { padding: 0.65rem 0.85rem; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #fff; font-size: 0.95rem; }
    .perms { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 0.4rem 1rem; margin: 0.9rem 0 0.4rem; }
    .perms label { cursor: pointer; }
  </style>
</head>
<body>
  <h1>npm Lifecycle Scanner (Bubblewrap Sandbox)</h1>
  <p class="sub">Prueft beliebige Git-Repos oder lokale Lab-Pakete statisch und fuehrt Lifecycle-Skripte isoliert mit <code>bwrap --unshare-net</code> aus.</p>

  <div class="card">
    <div class="row">
      <input id="gitUrl" type="text" placeholder="https://github.com/user/repo.git" />
      <button id="scanGitBtn" onclick="scanGit()">Git-Repo pruefen</button>
    </div>
    <p style="margin: 0.9rem 0 0.4rem; color:#94a3b8; font-size:0.9rem;">Oder lokale Testpakete direkt testen (offline):</p>
    <div class="row">
      <button class="sec" onclick="scanLocal('demo-colors')">demo-colors (Wurm)</button>
      <button class="sec" onclick="scanLocal('demo-build')">demo-build (Legitimer Build)</button>
      <button class="sec" onclick="scanLocal('demo-utils')">demo-utils (Clean)</button>
    </div>
  </div>

  <div class="card">
    <h2 style="margin-top:0;">Sandbox-Playground: npm install mit eigenen Rechten</h2>
    <p class="sub" style="margin-bottom:0.75rem;">Installiert ein Paket aus der Lab-Registry (erst <code>publish-packages</code> ausfuehren) in bubblewrap. Rechte per Haken geben oder nehmen und vergleichen, was passiert.</p>
    <div class="row">
      <input id="pgPkg" type="text" value="demo-colors" placeholder="Pakete, durch Leerzeichen getrennt, z.B. express esbuild" />
      <select id="pgReg">
        <option value="lab">Lab-Registry (demo-colors, demo-build, demo-utils)</option>
        <option value="npm">npmjs.org (echte Pakete)</option>
      </select>
      <select id="pgMode">
        <option value="twophase">2 Phasen: Download aussen, Skripte in bwrap</option>
        <option value="full">Alles in bwrap (npm install komplett)</option>
      </select>
    </div>
    <input id="pgTest" type="text" style="margin-top:0.6rem; width:100%; box-sizing:border-box;" placeholder="Optional: Test-Code, z.B. new (require('better-sqlite3'))(':memory:'); console.log('ok')" />
    <div class="perms">
      <label><input type="checkbox" id="pgScripts" checked> Lifecycle-Skripte ausfuehren</label>
      <label><input type="checkbox" id="pgNet"> Netzwerk erlauben (sonst <code>--unshare-net</code>)</label>
      <label><input type="checkbox" id="pgEnv" checked> Env-Variablen sichtbar (Canary-Tokens, SINK_URL)</label>
      <label><input type="checkbox" id="pgDecoy"> Koeder-<code>~/.npmrc</code> sichtbar</label>
      <label><input type="checkbox" id="pgWrite" checked> Projektordner beschreibbar</label>
      <label><input type="checkbox" id="pgPid" checked> Eigener PID-Namespace (<code>--unshare-pid</code>)</label>
    </div>
    <p class="sub" style="margin:0.5rem 0;">Hinweis: im Modus „Alles in bwrap“ braucht <code>npm install</code> selbst das Netzwerk, sonst scheitert schon der Download.</p>
    <button onclick="runPlayground()">Sandbox ausfuehren</button>
  </div>

  <div id="pgOut"></div>

  <div id="status"></div>
  <div id="output"></div>

  <script>
    async function runPlayground() {
      const payload = {
        pkg: document.getElementById('pgPkg').value.trim(),
        registry: document.getElementById('pgReg').value,
        testCode: document.getElementById('pgTest').value,
        mode: document.getElementById('pgMode').value,
        scripts: document.getElementById('pgScripts').checked,
        perms: {
          net: document.getElementById('pgNet').checked,
          env: document.getElementById('pgEnv').checked,
          decoy: document.getElementById('pgDecoy').checked,
          writeWork: document.getElementById('pgWrite').checked,
          pid: document.getElementById('pgPid').checked
        }
      };
      setBusy(true, 'Sandbox laeuft...');
      document.getElementById('pgOut').innerHTML = '';
      try {
        const res = await fetch('/api/sandbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || 'Unbekannter Fehler');
        const p1 = d.phase1
          ? '<p><strong>Phase 1 (Download, --ignore-scripts):</strong> Exit ' + d.phase1.exitCode + '</p>' + (d.phase1.exitCode !== 0 ? '<pre>' + esc(d.phase1.output) + '</pre>' : '')
          : '';
        const checks = (d.loadChecks || []).map(c =>
          '<li>' + (c.ok ? '<span class="ok">OK</span>' : '<span class="hint">FEHLER</span>') +
          ' <code>' + esc(c.name) + '</code>' + (c.ok ? '' : '<pre>' + esc(c.output) + '</pre>') + '</li>').join('');
        const checksHtml = checks ? '<p><strong>Funktionstest (unter denselben Rechten):</strong></p><ul>' + checks + '</ul>' : '';
        const arts = d.artifactsCreated.length
          ? '<p class="ok">Neue Dateien: ' + d.artifactsCreated.map(a => '<code>' + esc(a) + '</code>').join(', ') + '</p>'
          : '';
        document.getElementById('pgOut').innerHTML =
          '<div class="card"><h3 style="margin-top:0;">Playground: ' + esc(d.pkg) + '</h3>' +
          '<p>bwrap-Aufruf:</p><pre>' + esc(d.commandLine) + '</pre>' +
          p1 +
          '<p><strong>Sandbox-Lauf:</strong> Exit ' + d.sandbox.exitCode + ', ' + d.sandbox.durationMs + ' ms' + (d.sandbox.timedOut ? ' (Timeout)' : '') + '</p>' +
          '<pre>' + esc(d.sandbox.output || '(keine Ausgabe)') + '</pre>' +
          checksHtml + arts +
          '<p class="sub">Ob etwas beim Sink angekommen ist, siehst du unter <code>http://localhost:9000</code>.</p></div>';
        setBusy(false, '');
      } catch (err) {
        setBusy(false, '<span class="hint">Fehler: ' + esc(err.message) + '</span>');
      }
    }

    function setBusy(busy, msg) {
      document.querySelectorAll('button').forEach(b => b.disabled = busy);
      document.getElementById('status').innerHTML = msg ? '<div class="card">' + msg + '</div>' : '';
    }

    function esc(s) {
      return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
    }

    async function runRequest(payload) {
      setBusy(true, 'Laeuft: Repository wird geladen, statisch gescannt und in bubblewrap isoliert ausgefuehrt...');
      document.getElementById('output').innerHTML = '';
      try {
        const res = await fetch('/api/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unbekannter Fehler');
        renderResult(data);
        setBusy(false, '');
      } catch (err) {
        setBusy(false, '<span class="hint">Fehler: ' + esc(err.message) + '</span>');
      }
    }

    function scanGit() {
      const url = document.getElementById('gitUrl').value.trim();
      if (!url) return alert('Bitte eine Git-URL eingeben.');
      runRequest({ mode: 'git', url });
    }

    function scanLocal(pkg) {
      runRequest({ mode: 'local', pkg });
    }

    function renderResult(d) {
      const s = d.staticAnalysis;
      const sb = d.sandbox;
      const findingsHtml = s.findings.length
        ? '<ul>' + s.findings.map(f => '<li>' + esc(f) + '</li>').join('') + '</ul>'
        : '<p class="ok">Keine Auffaelligkeiten gefunden.</p>';

      const execHtml = sb.phase2Executions.length
        ? sb.phase2Executions.map(e =>
            '<p><strong>' + esc(e.label) + '</strong> (Exit-Code: ' + e.exitCode + ', ' + e.durationMs + ' ms)</p>' +
            '<pre>' + esc(e.output || '(keine Ausgabe)') + '</pre>'
          ).join('')
        : '<p class="ok">Keine Lifecycle-Hooks vorhanden – Sandbox-Ausfuehrung nicht noetig.</p>';

      const artHtml = sb.artifactsCreated.length
        ? '<p class="ok">Erzeugte Build-Artefakte: ' + sb.artifactsCreated.map(a => '<code>' + esc(a) + '</code>').join(', ') + '</p>'
        : '<p style="color:#94a3b8;">Keine neuen Dateien im Repo erzeugt.</p>';

      const netHtml = sb.networkAttemptDetected
        ? '<p class="hint">Netzwerk-Verbindungsversuch erkannt und durch bwrap (--unshare-net) blockiert!</p>'
        : '';

      document.getElementById('output').innerHTML =
        '<div class="card">' +
          '<h2 style="margin-top:0;">Ergebnis: ' + esc(d.target) + ' <span class="badge ' + esc(d.verdict) + '">' + esc(d.verdict) + '</span></h2>' +
          '<p>Paket: <code>' + esc(s.packageName) + '</code> | Statischer Risiko-Score: <strong>' + s.score + '</strong></p>' +
          netHtml +
        '</div>' +
        '<div class="card">' +
          '<h3 style="margin-top:0;">1. Statische Analyse</h3>' +
          findingsHtml +
        '</div>' +
        '<div class="card">' +
          '<h3 style="margin-top:0;">2. Dynamische Bubblewrap-Sandbox</h3>' +
          '<p><code>bwrap ' + esc(sb.isolationFlags) + '</code></p>' +
          '<p><strong>Phase 1 (Download mit --ignore-scripts):</strong> ' + (sb.phase1Install.ran ? ('Exit ' + sb.phase1Install.exitCode + ', ' + sb.phase1Install.durationMs + ' ms') : esc(sb.phase1Install.output)) + '</p>' +
          execHtml +
          artHtml +
        '</div>';
    }
  </script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(HTML_PAGE);
  }

  if (req.method === "POST" && req.url === "/api/scan") {
    let body = "";
    req.on("data", (chunk) => { body += chunk.toString(); });
    req.on("end", async () => {
      try {
        const payload = JSON.parse(body || "{}");
        const report = await runScan(payload);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(report));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (req.method === "POST" && req.url === "/api/sandbox") {
    let body = "";
    req.on("data", (chunk) => { body += chunk.toString(); });
    req.on("end", async () => {
      try {
        const payload = JSON.parse(body || "{}");
        const report = await runSandboxPlayground(payload);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(report));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Scanner-Webserver laeuft auf http://localhost:${PORT}`);
});