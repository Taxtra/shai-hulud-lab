// Lab-Sink: Ersatz fuer webhook.site.
// Nimmt POST-Anfragen entgegen und schreibt sie als JSONL mit, damit ein
// "Datenabfluss" im Labor sichtbar wird. Null Abhaengigkeiten -> laeuft offline.

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 9000;
const DATA_DIR = path.join(__dirname, "data");
const LOG_FILE = path.join(DATA_DIR, "collected.jsonl");

fs.mkdirSync(DATA_DIR, { recursive: true });

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/collect") {
    let body = "";
    req.on("data", (c) => {
      body += c;
      if (body.length > 1e6) req.destroy(); // simpler Schutz gegen Riesen-Payloads
    });
    req.on("end", () => {
      const entry = {
        ts: new Date().toISOString(),
        from: req.socket.remoteAddress,
        body: safeParse(body),
      };
      fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + "\n");
      console.log("[sink] empfangen:", JSON.stringify(entry.body));
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
    return;
  }

  if (req.method === "GET" && req.url === "/") {
    // kleine Uebersicht im Browser: was wurde bisher "abgefangen"?
    const lines = fs.existsSync(LOG_FILE)
      ? fs.readFileSync(LOG_FILE, "utf8").trim().split("\n").filter(Boolean)
      : [];
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(
      `Lab-Sink laeuft.\nBisher ${lines.length} Nachricht(en) empfangen.\n\n` +
        lines.slice(-50).join("\n")
    );
    return;
  }

  res.writeHead(404);
  res.end("not found");
});

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return { raw: s };
  }
}

server.listen(PORT, () => console.log(`[sink] hoert auf Port ${PORT}`));
