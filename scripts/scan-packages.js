#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const targetDir = process.argv[2] || path.join(__dirname, "..", "packages");

const LIFECYCLE_HOOKS = ["preinstall", "install", "postinstall", "prepare"];
const SUSPICIOUS_PATTERNS = [
  { name: "Netzwerk-Zugriff (http/https/fetch)", regex: /\b(require\(['"]https?['"]\)|fetch\(|http\.request)/g, score: 3 },
  { name: "Umgebungsvariablen (process.env)", regex: /process\.env/g, score: 2 },
  { name: "Shell-Ausfuehrung (child_process)", regex: /child_process|execSync|spawn/g, score: 3 },
  { name: "Dynamischer Code (eval/Function)", regex: /\beval\(|new Function\(/g, score: 3 },
  { name: "Credential-Dateien (.npmrc/.ssh)", regex: /\.npmrc|\.ssh|id_rsa/g, score: 4 }
];

function scanPackage(pkgDir) {
  const pkgJsonPath = path.join(pkgDir, "package.json");
  if (!fs.existsSync(pkgJsonPath)) return;

  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
  const scripts = pkg.scripts || {};
  const foundHooks = LIFECYCLE_HOOKS.filter((h) => scripts[h]);

  if (foundHooks.length === 0) {
    console.log(`[CLEAN] ${pkg.name}: Keine Lifecycle-Hooks.`);
    return;
  }

  let riskScore = 1;
  const findings = [];

  for (const hook of foundHooks) {
    findings.push(`Hook '${hook}': ${scripts[hook]}`);
  }

  const files = fs.readdirSync(pkgDir).filter((f) => f.endsWith(".js"));
  for (const file of files) {
    const content = fs.readFileSync(path.join(pkgDir, file), "utf8");
    for (const rule of SUSPICIOUS_PATTERNS) {
      if (rule.regex.test(content)) {
        riskScore += rule.score;
        findings.push(`${file} -> ${rule.name}`);
      }
      rule.regex.lastIndex = 0;
    }
  }

  const level = riskScore >= 5 ? "HIGH" : riskScore >= 2 ? "MEDIUM" : "LOW";
  console.log(`[${level}] ${pkg.name} (Score: ${riskScore})`);
  findings.forEach((f) => console.log(`   - ${f}`));
}

for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
  if (entry.isDirectory()) {
    scanPackage(path.join(targetDir, entry.name));
  }
}