// App Inventory: part of the Personal suite, served at /app-inventory/ on port 8780 (personal/tray/server.mjs mounts `handler`).
// Serves the web app and the shared design folder, and the JSON API. Run alone (below) only for testing.
// Run:   double-click "Start App Inventory.cmd" (its own window, restarts after a crash, opens the page)
//   or:  node server.mjs [--open]      alone, for testing (port 8781)
// No dependencies beyond Node's built-in modules. Scanning needs Windows and PowerShell.
import { createServer } from "node:http";
import { shield } from "../../shared/node/guard.mjs";
import { spawn } from "node:child_process";
import { HOST, PORT, ROOT, SHARED, HOSTED, PUBLIC_URL, configProblem } from "./server/config.mjs";
import { send, serveFile } from "./server/http.mjs";
import { serveAppFile } from "../../shared/node/asset-links.mjs";
import { checkAccess } from "./server/access.mjs";
import { matchRoute } from "./server/routes.mjs";
import { log, LOG_DIR } from "./server/log.mjs";

// Only these files and folders are served as static files. Profiles, scans, scripts and server code never are.
const PUBLIC = /^(index\.html|css\/[\w.-]+\.css|js\/[\w./-]+\.mjs|rules\/[\w.-]+\.json)$/;
const SHARED_PUBLIC = /^(design\/(themes\/)?[\w.-]+\.css|js\/[\w./-]+\.mjs|js\/[\w-]+\.js|vendor\/lit-html\/[\w/-]+\.js|apps\.json)$/;
const PAGE = HOSTED ? PUBLIC_URL : `http://${HOST}:${PORT}/`;   // the bind address from server/config.mjs
// Calls the page makes on its own every few seconds; only their failures are logged.
const QUIET = new Set(["/api/health", "/api/progress"]);
// Exit codes the launcher reads: 0 = stopped on purpose, 1 = crashed (restart), 3 = another server already runs.
const EXIT_ALREADY_RUNNING = 3;

// A crash is written to the log before the process ends, so the reason can be read back later.
// The launcher ("Start App Inventory.cmd") starts the server again after a crash.

/** Opens the page in the default browser (only with --open, which the launcher passes). */
function openPage() {
  if (!process.argv.includes("--open") || process.platform !== "win32") return;
  spawn("cmd.exe", ["/d", "/c", "start", "", PAGE], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
}

// Settings that cannot work (for example a domain without an access key) stop the server before it listens.
export const handler = async (req, res) => {
  if (shield(req, res)) return;   // privacy headers, robots.txt, no scrapers, human-pace limit for anyone but this PC
  try {
    const url = new URL(req.url, "http://x");
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { return send(res, 400, { error: "Bad address" }); }
    const blocked = checkAccess(req, path);
    if (blocked) {
      if (blocked.status !== 401 || req.headers["x-app-key"]) log(`refused ${req.method} ${path}: ${blocked.error}`, "warn");
      return send(res, blocked.status, { error: blocked.error, needKey: blocked.status === 401 });
    }
    // An encoded "..", such as %2e%2e, must never walk out of an allowed folder.
    if (path.split("/").includes("..") || path.includes("\\") || path.includes("\0")) return send(res, 400, { error: "Bad address" });
    if (path.startsWith("/api/")) {
      const hit = matchRoute(req.method, path);
      if (!hit) return send(res, 404, { error: "Not found" });
      // Every API call is logged with its result and how long it took (in the window and in data/logs).
      // A call that ends without a reply (the page was closed or reloaded) is logged too. The page's regular
      // checks (health, progress) are left out when they succeed, so the window shows what you did.
      const t0 = Date.now();
      const quiet = req.method === "GET" && QUIET.has(path);
      res.on("close", () => {
        const ms = Date.now() - t0;
        if (res.writableFinished && quiet && res.statusCode < 400) return;
        if (res.writableFinished) log(`${req.method} ${path} -> ${res.statusCode} (${ms} ms)`, res.statusCode >= 400 ? "warn" : "info");
        else log(`${req.method} ${path}: the page closed the connection before the reply (${ms} ms)`, "warn");
      });
      return await hit.handler(req, res, hit.params);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", "text/plain; charset=utf-8");
    const p = (path === "/" ? "/index.html" : path).replace(/^\//, "");
    if (p.startsWith("shared/")) {
      const rel = p.slice("shared/".length);
      return SHARED_PUBLIC.test(rel) ? await serveFile(res, SHARED, rel) : send(res, 404, "Not found", "text/plain; charset=utf-8");
    }
    return PUBLIC.test(p) ? await serveAppFile(req, res, ROOT, p, SHARED) : send(res, 404, "Not found", "text/plain; charset=utf-8");
  } catch (err) {
    if (err.status) { if (!res.headersSent) send(res, err.status, { error: err.message }); return; }
    if (!res.headersSent) send(res, err.code === "ENOENT" ? 404 : 500, { error: err.code === "ENOENT" ? "Not found" : "Something went wrong on the server; it is in the log." });
    if (err.code !== "ENOENT") log(`error: ${err.stack || err.message}`, "error");
  }
};

if (import.meta.main) standalone();

function standalone() {
const problem = configProblem();
if (problem) {
  log(`not started: ${problem}`, "error");
  process.exit(2);
}
process.on("uncaughtException", (err) => {
  log(`crash: ${err.stack || err.message}`, "error");
  process.exit(1);
});
process.on("unhandledRejection", (err) => log(`unhandled promise rejection: ${/** @type {any} */ (err)?.stack || err}`, "error"));
const server = createServer(handler);
server.on("error", (/** @type {NodeJS.ErrnoException} */ err) => {
  if (err.code === "EADDRINUSE") {
    // Usually App Inventory is already running in another window: use that one.
    log(`Port ${PORT} is already in use, so App Inventory is probably running in another window. Opening ${PAGE}.`, "warn");
    openPage();
    setTimeout(() => process.exit(EXIT_ALREADY_RUNNING), 500);
    return;
  }
  log(`server error: ${err.stack || err.message}`, "error");
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  if (HOSTED) log(`App Inventory is running in hosted mode on ${HOST}:${PORT}, for ${PUBLIC_URL}. The page asks for the access key. Logs: ${LOG_DIR}`, "ok");
  else log(`App Inventory is running: ${PAGE} (this PC only). Keep this window open while you use the page. Logs: ${LOG_DIR}`, "ok");
  openPage();
});
}
