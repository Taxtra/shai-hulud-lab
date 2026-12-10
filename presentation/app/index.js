// "shop-api": die App, die wir installieren. Sie nutzt alle drei Abhaengigkeiten.
const utils = require("demo-utils");
const colors = require("demo-colors");
const build = require("demo-build");

console.log(utils.greet("Praesentation"));
console.log("Farbe:", colors.toUpper("#ff8800"));
try {
  const info = build.getBuildInfo();
  console.log("Build-Artefakt von demo-build vorhanden:", info.status, "(" + info.builtAt + ")");
} catch (e) {
  console.log("FEHLER:", e.message);
  process.exitCode = 1;
}
