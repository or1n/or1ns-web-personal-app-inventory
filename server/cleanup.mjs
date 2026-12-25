// Clean-up and updates on the server: the plan is rebuilt from the saved scan and the rules, so only steps the planner
// allows can reach a script. Running a plan saves the script in data/scripts and opens it in a visible PowerShell
// window; the page follows its progress from the script's own log (server/progress.mjs) and reads its results.
// The Update buttons use the same script (updates only, no restore point), so every change to the PC runs in a
// window you can see, with the same handling of winget's answers.
import { writeFile, mkdir } from "node:fs/promises";
import { loadRule } from "./rules.mjs";
import { openWindow } from "../../../shared/node/window.mjs";
import { join } from "node:path";
import { hostname } from "node:os";
import { DATA } from "./config.mjs";
import { readJsonFile, stampOf, profileFile, slug } from "./store.mjs";
import { buildFor } from "./datasets.mjs";
import { buildPlan, runRefusal } from "../js/core/cleanup.mjs";
import { scriptFor } from "./script.mjs";
import { startJob, endJob } from "./progress.mjs";
import { log } from "./log.mjs";

const fail = (status, message) => Object.assign(new Error(message), { status });

/** Checks the request's choices: an array of { key, action } with known actions only. */
function cleanItems(items) {
  if (!Array.isArray(items)) throw fail(400, "Choose at least one program or leftover.");
  const actions = new Set(["update", "uninstall", "recycle", "unregister", "startup-off", "startup-on", "driver", "driver-remove", "service-off", "service-remove"]);
  return items.slice(0, 300).filter((i) => i && typeof i.key === "string" && actions.has(i.action)).map((i) => ({ key: i.key.slice(0, 300), action: i.action }));
}

/** The plan and its script for a profile and a list of choices. */
export async function planFor(profileId, items) {
  const scan = await readJsonFile(profileFile(profileId), null);
  if (!scan) throw fail(404, "No such profile. Scan or import it first.");
  const built = await buildFor(scan);
  const driverRules = await loadRule("drivers.json", { vendors: [], boards: [] });
  const plan = buildPlan(cleanItems(items), { ...built, startup: scan.startup || [], driverOffers: scan.driverUpdates?.offers || [], driverRules, hardware: scan.hardware || {}, services: scan.services || [] });
  const script = scriptFor(plan, { profile: scan.machine, computer: scan.computerName, scannedAt: scan.scannedAt });
  return { plan, script, scan };
}

/** What the progress panel calls a run. */
function titleOf(plan, dryRun) {
  const updates = plan.steps.filter((s) => s.action === "update");
  if (updates.length === plan.steps.length) {
    const what = updates.length === 1 ? updates[0].name : `${updates.length} programs`;
    return { title: `${dryRun ? "Dry run: updating" : "Updating"} ${what} with winget`, doneTitle: `${dryRun ? "Dry run of the update of" : "Update of"} ${what} finished` };
  }
  return { title: `${dryRun ? "Dry run of the clean-up" : "Clean-up"}: ${plan.steps.length} step(s)`, doneTitle: `${dryRun ? "Dry run" : "Clean-up"} finished: ${plan.steps.length} step(s)` };
}

/**
 * Saves the script and opens it in a visible PowerShell window. Removals ask once for administrator rights (UAC);
 * updates run as the user. opts: { dryRun, noRestorePoint, allowReinstall, removeRemains }.
 */
export async function runPlan(profileId, items, { dryRun = false, noRestorePoint = false, allowReinstall = false, removeRemains = false } = {}) {
  if (process.platform !== "win32") throw fail(400, "Running a clean-up works on Windows only. Download the script instead.");
  const { plan, script, scan } = await planFor(profileId, items);
  const refused = runRefusal(slug(profileId), scan, [process.env.COMPUTERNAME, hostname()]);
  if (refused) throw fail(409, refused);
  if (!plan.steps.length) throw fail(400, "Nothing to run: none of the choices is allowed.");
  const dir = join(DATA, "scripts");
  await mkdir(dir, { recursive: true });
  const stamp = stampOf();
  const file = join(dir, `${stamp}-${slug(scan.machine)}-cleanup.ps1`);
  // The script's work folder (log, results, backups) is fixed here, so the page can follow it.
  const work = join(dir, `cleanup-${stamp}`);
  // A byte-order mark makes Windows PowerShell 5.1 read names with accents correctly.
  await writeFile(file, "﻿" + script, "utf8");
  // What was asked, kept next to the results so the history knows which folder or program each step was.
  await mkdir(work, { recursive: true });
  await writeFile(join(work, "plan.json"), JSON.stringify({ at: new Date().toISOString(), profile: profileId, dryRun, steps: plan.steps.map((s) => ({ key: s.key, name: s.name, action: s.action, method: s.method, path: s.path || "", registryPath: s.registryPath || "", serviceName: s.serviceName || "", inf: s.inf || "", packageFullName: s.packageFullName || "", approvedKey: s.approvedKey || "", valueName: s.valueName || "" })) }, null, 1));
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file, "-WorkDir", work];
  if (dryRun) args.push("-DryRun");
  if (noRestorePoint) args.push("-NoRestorePoint");
  if (allowReinstall) args.push("-AllowReinstall");
  if (removeRemains) args.push("-RemoveRemains");
  const names = titleOf(plan, dryRun);
  const job = startJob("cleanup", names.title, { ...names, work, total: plan.steps.length, dryRun });
  const child = openWindow(`App Inventory clean-up (${plan.steps.length} steps)`, "powershell.exe", args, {
    wait: true,
    onError: (e) => { endJob(job, false, `The PowerShell window could not open: ${e.message}`); log(`the clean-up window could not open: ${e.message}. The script is saved as ${file}`, "error"); },
  });
  // The window stays open after the summary (so it can be read); closing it early is reported too.
  child.on("close", () => endJob(job, false, "The PowerShell window was closed before the run finished. Its log is in data/scripts.", { onlyIfRunning: true }));
  log(`clean-up started: ${plan.steps.length} step(s)${dryRun ? " (dry run)" : ""}, ${plan.rejected.length} refused. Script: ${file}`, "job");
  for (const s of plan.steps) log(`  step: ${s.action} ${s.name} (${s.method})`);
  return { file, work, job, steps: plan.steps.length, rejected: plan.rejected, dryRun };
}
