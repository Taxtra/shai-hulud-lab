const fs = require("fs");
const path = require("path");

const distDir = path.join(__dirname, "dist");
fs.mkdirSync(distDir, { recursive: true });

const artifact = {
  builtAt: new Date().toISOString(),
  nodeVersion: process.version,
  platform: process.platform,
  status: "ok"
};

fs.writeFileSync(
  path.join(distDir, "artifact.json"),
  JSON.stringify(artifact, null, 2)
);
console.log("[demo-build] Build-Artefakt erfolgreich erzeugt.");