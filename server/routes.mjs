// The JSON API. Each route is one line in the table: method, path pattern, handler. Errors carry a status and a message.
import { readFile, unlink } from "node:fs/promises";
import { send, readJson } from "./http.mjs";
import { runCollector } from "./scan.mjs";
import { startScript, runScript } from "./jobs.mjs";
import { listProfiles, saveScan, deleteScans, listScans, readJsonFile, writeAtomic, profileFile, dataFile } from "./store.mjs";
import { planFor, runPlan } from "./cleanup.mjs";
import { jobList } from "./progress.mjs";
import { readHistory } from "./history.mjs";
import { verifyRun } from "./verify.mjs";
import { localRules } from "./rules.mjs";
import { HOSTED } from "./config.mjs";
import { createScanKit, scanKitScript, scanKitProgress, scanKitUpload, createCleanupKit, cleanupReport } from "./kits.mjs";

const json = (res, v) => send(res, 200, v);
const fail = (status, error) => Object.assign(new Error(error), { status });

/** On a hosted server nothing runs on the server itself: the page uses the kits (scripts run on the PC) instead. */
const notHosted = (what) => { if (HOSTED) throw fail(400, `${what} runs on your PC: this App Inventory is hosted, so use the script the page offers instead.`); };
/** What this server can do, for the page: on this PC it runs scans and scripts itself; hosted, it hands out kits. */
const MODE = { mode: HOSTED ? "hosted" : "local", runsHere: !HOSTED && process.platform === "win32" };

/** Text of a JSON file in data/, or the fallback when it does not exist yet. */
const dataJson = (name, fallback) => readJsonFile(dataFile(name), fallback);

/** An app key as the build makes it (lower case, up to 200 characters); empty keys and control characters are refused. */
function appKey(k) {
  const key = String(k || "").trim().slice(0, 200);
  if (!key || /[\u0000-\u001f\u007f]/.test(key) || key === "__proto__") throw fail(400, "Missing or invalid app key");
  return key;
}

// Read-change-write of one data file, one save at a time, so two saves do not lose one.
let saving = Promise.resolve();
const inTurn = (work) => { const run = saving.then(work); saving = run.catch(() => {}); return run; };

// One scan at a time: a second click while a scan window is open gets a clear answer instead of a second window.
let scanning = null;

/** A user-given URL must be a web address; anything else is refused. */
function checkUrl(u) {
  if (!u) return "";
  let parsed;
  try { parsed = new URL(String(u)); } catch { throw fail(400, "The source is not a valid web address"); }
  if (!/^https?:$/.test(parsed.protocol)) throw fail(400, "The source must start with http:// or https://");
  return parsed.href.slice(0, 500);
}

const startedAt = new Date().toISOString();

/** @type {Array<[string, string, (req: any, res: any, params?: any) => any]>} */
const routes = [
  // The page asks this to know the server is running (and whether a scan is busy).
  ["GET", "/api/health", async (req, res) => json(res, { ok: true, startedAt, scanning, ...MODE })],

  // ---- Kits: scripts that run on a PC and report back with a one-time code (hosted mode, or another PC) ----
  ["POST", "/api/scan-kit", async (req, res) => {
    const body = await readJson(req);
    const kit = createScanKit(req, body.name);
    json(res, { command: kit.command, url: kit.url, expires: kit.expires });
  }],
  ["GET", "/api/kit/:code", async (req, res, p) => send(res, 200, await scanKitScript(req, p.code), "text/plain; charset=utf-8")],
  ["POST", "/api/upload/:code/progress", async (req, res, p) => { scanKitProgress(p.code, (await readJson(req, 256 * 1024)).lines); json(res, { ok: true }); }],
  ["POST", "/api/upload/:code", async (req, res, p) => json(res, await scanKitUpload(p.code, await readJson(req)))],
  ["POST", "/api/cleanup/kit", async (req, res) => {
    const body = await readJson(req);
    const kit = await createCleanupKit(req, String(body.profile || ""), body.items, { dryRun: body.dryRun === true, noRestorePoint: body.noRestorePoint === true, allowReinstall: body.allowReinstall === true, removeRemains: body.removeRemains === true });
    json(res, { script: kit.script, steps: kit.steps, rejected: kit.rejected, updatesOnly: kit.updatesOnly });
  }],
  ["POST", "/api/report/:code", async (req, res, p) => { cleanupReport(p.code, await readJson(req, 512 * 1024)); json(res, { ok: true }); }],

  ["GET", "/api/profiles", async (req, res) => json(res, await listProfiles())],

  ["GET", "/api/profiles/:id", async (req, res, p) => {
    try { return send(res, 200, await readFile(profileFile(p.id), "utf8")); }
    catch { throw fail(404, "No such profile"); }
  }],

  ["GET", "/api/scans/:id", async (req, res, p) => json(res, await listScans(p.id))],

  ["POST", "/api/scan", async (req, res) => {
    notHosted("Scanning");
    const body = await readJson(req);
    const name = String(body.name || process.env.COMPUTERNAME || "Desktop").trim().slice(0, 80) || "Desktop";
    if (scanning) throw fail(409, `A scan of "${scanning}" is already running in its own window. Wait for it to finish.`);
    scanning = name;
    let scan;
    try { scan = await runCollector(name); } finally { scanning = null; }
    const id = await saveScan(scan);
    startScript("inspect.mjs");
    // The online lookups send program names out: the page can switch them off.
    if (body.lookups !== false) for (const s of ["lookup.mjs", "steam.mjs", "research-system.mjs"]) startScript(s);
    json(res, { id, machine: scan.machine, scannedAt: scan.scannedAt });
  }],

  ["POST", "/api/profiles", async (req, res) => {
    const scan = await readJson(req);
    if (!scan || !Array.isArray(scan.registry) || !scan.machine) throw fail(400, "Not an inventory scan");
    const lookups = scan.lookups !== false;
    delete scan.lookups;
    const id = await saveScan(scan);
    if (lookups) startScript("lookup.mjs");
    json(res, { id, machine: scan.machine });
  }],

  ["DELETE", "/api/profiles/:id", async (req, res, p) => {
    try { await unlink(profileFile(p.id)); }
    catch { throw fail(404, "No such profile"); }
    await deleteScans(p.id);
    json(res, { ok: true });
  }],

  // Update and Update all: the same script as the clean-up, with update steps only and no restore point, in a
  // visible PowerShell window (it handles winget's answers; the page follows its progress and reads its results).
  ["POST", "/api/update", async (req, res) => {
    notHosted("Updating");
    const body = await readJson(req);
    const keys = (Array.isArray(body.keys) ? body.keys : []).map(String).slice(0, 100);
    if (!keys.length) throw fail(400, "Choose at least one program to update.");
    json(res, await runPlan(String(body.profile || ""), keys.map((key) => ({ key, action: "update" })), { noRestorePoint: true, allowReinstall: body.allowReinstall === true }));
  }],

  // What is running now (scans, updates, lookups), with the step and percentage, for the page's progress panel.
  ["GET", "/api/progress", async (req, res) => json(res, { jobs: await jobList() })],

  ["GET", "/api/local-rules", async (req, res) => json(res, await localRules())],

  ["GET", "/api/enrich", async (req, res) => json(res, await dataJson("enrich.json", {}))],
  ["POST", "/api/enrich", async (req, res) => { notHosted("Looking up winget details"); json(res, await runScript("enrich.mjs")); }],
  ["GET", "/api/lookup", async (req, res) => json(res, await dataJson("lookup.json", {}))],
  ["GET", "/api/catalogue", async (req, res) => json(res, await dataJson("catalogue.json", {}))],
  ["GET", "/api/steam", async (req, res) => json(res, await dataJson("steam.json", {}))],
  // What is inside each folder no program claims (scripts/inspect.mjs); "Look inside again" runs the script.
  ["GET", "/api/folder-facts", async (req, res) => json(res, await dataJson("folder-facts.json", {}))],
  ["GET", "/api/history", async (req, res) => json(res, { runs: await readHistory() })],
  ["GET", "/api/verify/:id", async (req, res, p) => { notHosted("Verifying"); json(res, await verifyRun(p.id)); }],
  ["GET", "/api/system-research", async (req, res) => json(res, await dataJson("system-research.json", {}))],
  ["POST", "/api/inspect", async (req, res) => { notHosted("Looking inside folders"); json(res, { started: startScript("inspect.mjs") }); }],

  // Clean-up: the browser sends only which programs and actions were chosen; the server builds the script.
  ["POST", "/api/cleanup/plan", async (req, res) => {
    const body = await readJson(req);
    const { plan, script } = await planFor(String(body.profile || ""), body.items);
    json(res, { steps: plan.steps, rejected: plan.rejected, script });
  }],
  ["POST", "/api/cleanup/run", async (req, res) => {
    notHosted("Running a clean-up");
    const body = await readJson(req);
    json(res, await runPlan(String(body.profile || ""), body.items, { dryRun: body.dryRun === true, noRestorePoint: body.noRestorePoint === true, allowReinstall: body.allowReinstall === true, removeRemains: body.removeRemains === true }));
  }],
  ["POST", "/api/catalogue", async (req, res) => { startScript("catalogue.mjs"); json(res, { started: true }); }],

  ["GET", "/api/descriptions", async (req, res) => json(res, await dataJson("descriptions.json", {}))],
  ["POST", "/api/descriptions", async (req, res) => {
    const body = await readJson(req);
    const key = appKey(body.key);
    const text = String(body.text || "").replace(/\s+/g, " ").trim().split(" ").slice(0, 50).join(" ").slice(0, 500);
    await inTurn(async () => {
      const all = await dataJson("descriptions.json", {});
      if (text) all[key] = { text, by: body.by === "curated" ? "curated" : "you", savedAt: new Date().toISOString() };
      else delete all[key];
      await writeAtomic(dataFile("descriptions.json"), JSON.stringify(all, null, 2) + "\n");
    });
    json(res, { ok: true });
  }],

  // Latest versions the user found themselves: a web address and, optionally, the version it shows.
  ["GET", "/api/latest-overrides", async (req, res) => json(res, await dataJson("latest-overrides.json", {}))],
  ["POST", "/api/latest-overrides", async (req, res) => {
    const body = await readJson(req);
    // The app's own key ("adobe photoshop (beta)"), as the build looks it up. Control characters are refused.
    const key = appKey(body.key);
    const url = checkUrl(body.url);
    const version = String(body.version || "").trim().slice(0, 40);
    if (version && !/\d/.test(version)) throw fail(400, "A version needs at least one digit");
    const saved = await inTurn(async () => {
      const all = await dataJson("latest-overrides.json", {});
      if (url || version) all[key] = { url, version, note: String(body.note || "").slice(0, 300), savedAt: new Date().toISOString() };
      else delete all[key];
      await writeAtomic(dataFile("latest-overrides.json"), JSON.stringify(all, null, 2) + "\n");
      return all[key] || null;
    });
    json(res, { ok: true, saved });
  }],
];

/** Compiles ":name" segments into a matcher. */
const compiled = routes.map(([method, pattern, handler]) => {
  const names = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return "([^/]+)"; }) + "$");
  return { method, re, names, handler };
});

/** Finds the route for a request, or null. */
export function matchRoute(method, path) {
  for (const r of compiled) {
    if (r.method !== method) continue;
    const m = r.re.exec(path);
    if (m) return { handler: r.handler, params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}
