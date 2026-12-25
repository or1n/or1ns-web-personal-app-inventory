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

/** Opens one run and remembers it until it ends. Resolves with the exit code. */
function launch(name) {
  const started = Date.now();
  const job = jobFor(name);
  log(`started ${name} in its own window`, "job");
  const run = { again: false, done: /** @type {Promise<{ code: number | null, output: string }> | null} */ (null) };
  running.set(name, run);
  run.done = new Promise((ok) => {
    const finish = (code, output, note) => {
      if (running.get(name) !== run) return;
      running.delete(name);
      endJob(job, code === 0, note);
      log(`${name} finished with code ${code ?? "?"} after ${Math.round((Date.now() - started) / 1000)} s`, code === 0 ? "ok" : "warn");
      ok({ code, output });
      if (run.again) launch(name);
    };
    const child = spawnVisible(name);
    child.on("close", (code) => finish(code, code === 0 ? "Done. See the window or data/logs for details." : `Exit code ${code}. See data/logs for details.`, code === 0 ? "" : `Stopped with exit code ${code ?? "?"}. The log is in data/logs.`));
    child.on("error", (e) => finish(-1, e.message, `Could not start: ${e.message}`));
  });
  return run;
}

/** Starts a script in its own window and returns at once. A script asked for while it runs, runs once more after. */
export function startScript(name) {
  const run = running.get(name);
  if (run) { run.again = true; log(`${name} is already running: it runs once more afterwards`, "warn"); return false; }
  launch(name);
  return true;
}

/** Runs a script in its own window and waits for it; a run that is already open is waited for. */
export const runScript = (name) => (running.get(name) || launch(name)).done;
