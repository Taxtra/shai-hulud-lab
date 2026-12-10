const fs = require("fs");
const path = require("path");

const artifactPath = path.join(__dirname, "dist", "artifact.json");

function getBuildInfo() {
  if (!fs.existsSync(artifactPath)) {
    throw new Error("Build-Artefakt fehlt! Wurde --ignore-scripts verwendet?");
  }
  return JSON.parse(fs.readFileSync(artifactPath, "utf8"));
}

module.exports = { getBuildInfo };