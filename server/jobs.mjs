// Background jobs (online details, catalogue, Steam details). Each runs in its own visible window that shows its
// progress (shared/node/progress.mjs) and writes a log to data/logs. Only one run per script at a time.
import { openWindow } from "../../../shared/node/window.mjs";
import { join } from "node:path";
import { ROOT } from "./config.mjs";
import { log } from "./log.mjs";
import { startJob, endJob } from "./progress.mjs";

const running = new Map();

const TITLES = { "lookup.mjs": "Online details", "steam.mjs": "Steam details", "catalogue.mjs": "winget catalogue", "enrich.mjs": "winget details", "inspect.mjs": "Folder contents" };
// What the page's progress panel calls each job, and the end of its log's name (data/logs/<stamp>-<suffix>.log).
const JOBS = {
  "lookup.mjs": ["Looking up online details", "lookup", "Looked up online details"],
  "steam.mjs": ["Reading Steam game details", "steam", "Read Steam game details"],
  "catalogue.mjs": ["Reading winget's catalogue", "catalogue", "Read winget's catalogue"],
  "enrich.mjs": ["Looking up winget details", "enrich", "Looked up winget details"],
  "inspect.mjs": ["Looking inside the unclaimed folders", "folders", "Looked inside the unclaimed folders"],
  "research-system.mjs": ["Looking up drivers and services", "system", "Looked up drivers and services"],
};
const jobFor = (name) => {
  const [title, logSuffix, doneTitle] = JOBS[name] || [TITLES[name] || name, "", ""];
  return startJob("script", title, { logSuffix, doneTitle, failedTitle: `${TITLES[name] || name} stopped`, name: name.replace(/\.mjs$/, "") });
};

function spawnVisible(name) {
  // Its own titled console window. APP_WINDOW=1 tells the script it has a window of its own, so it waits a few
  // seconds at the end for you to read the summary.
  return openWindow(`App Inventory: ${TITLES[name] || name}`, process.execPath, [join(ROOT, "scripts", name)], { wait: true, env: { ...process.env, APP_WINDOW: "1" } });
}

/** Starts a script in its own window and returns at once. */
export function startScript(name) {
  if (running.get(name)) { log(`${name} is already running`, "warn"); return false; }
  running.set(name, true);
  const started = Date.now();
  const job = jobFor(name);
  log(`started ${name} in its own window`, "job");
  const child = spawnVisible(name);
  const done = (code) => {
    running.delete(name);
    endJob(job, code === 0, code === 0 ? "" : `Stopped with exit code ${code ?? "?"}. The log is in data/logs.`);
    log(`${name} finished with code ${code ?? "?"} after ${Math.round((Date.now() - started) / 1000)} s`, code === 0 ? "ok" : "warn");
  };
  child.on("close", done);
  child.on("error", (e) => { running.delete(name); endJob(job, false, `Could not start: ${e.message}`); log(`${name} could not start: ${e.message}`, "error"); });
  return true;
}

/** Runs a script in its own window and waits for it. Resolves with the exit code. */
export function runScript(name) {
  return new Promise((ok) => {
    const started = Date.now();
    const job = jobFor(name);
    log(`running ${name} in its own window`, "job");
    const child = spawnVisible(name);
    child.on("close", (code) => {
      endJob(job, code === 0, code === 0 ? "" : `Stopped with exit code ${code}. The log is in data/logs.`);
      log(`${name} finished with code ${code} after ${Math.round((Date.now() - started) / 1000)} s`, code === 0 ? "ok" : "warn");
      ok({ code, output: code === 0 ? "Done. See the window or data/logs for details." : `Exit code ${code}. See data/logs for details.` });
    });
    child.on("error", (e) => { endJob(job, false, `Could not start: ${e.message}`); log(`${name} could not start: ${e.message}`, "error"); ok({ code: -1, output: e.message }); });
  });
}
