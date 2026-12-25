// App Inventory page actions, clean-up and long jobs (split from app.mjs).
import { html, fresh } from "/shared/js/view.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { setTip } from "/shared/js/tooltip.mjs";
import { busy, withBusy, setEnabled, jobsView } from "/shared/js/feedback.mjs";
import { $, setStatus, notify, download, localStamp } from "./ui/dom.mjs";
import { api, post, setHostedMessages } from "./ui/api.mjs";
import { pickList } from "./ui/cleanup.mjs";
import * as actions from "./ui/actions.mjs";
import { systemActions } from "./ui/system-actions.mjs";
import { build, loadProfiles, openProfile, state } from "./app-state.mjs";
import { loadHistory, renderCandidates, renderCurrentView, renderHistory, setLabel, showView, updatePlanPanel } from "./app-render.mjs";
import { t as tl } from "./i18n.mjs";

// ---- Actions context ---------------------------------------------------------------------

export const ctx = {
  post, api,
  loadProfiles, openProfile,
  rescan: () => startScan(),
  jobsChanged: () => pollJobsSoon(),
  hosted: () => state.mode === "hosted",
  profileId: () => state.currentId,
  downloadScript: (items, opts) => downloadScript(items, opts),
  rebuild: () => { if (state.current) state.current = build(state.current.scan); renderCurrentView(); },
  setLatestOverrides: (v) => { state.latestOverrides = v; },
  setDescriptions: (v) => { state.overrides = v; },
  setEnrich: (v) => { state.enrich = v; },
  overrides: () => state.overrides,
  appByWingetId: (id) => state.current?.apps.find((a) => a.wingetId === id),
  appByKey: (k) => state.current?.apps.find((a) => a.key === k),
  visibleApps: () => state.visible,
  profileName: () => state.current?.scan.machine,
  computerName: () => state.current?.scan.computerName,
  scannedAt: () => state.current?.scan.scannedAt,
  osName: () => state.current?.scan.os,
  lookups: () => /** @type {any} */ ($("online-lookups")).checked,
};

// ---- Clean-up actions -----------------------------------------------------------------------

export async function previewScript() {
  const r = await withBusy($("cu-preview"), "Building…", () => post("/api/cleanup/plan", { profile: state.currentId, items: pickList(state.picks) }));
  state.script = r.script;
  $("cu-script-tile").hidden = false;
  $("cu-script").textContent = r.script;
  fresh(r.rejected.map((x) => html`<li>${x.name || x.key}: ${x.reason}</li>`), $("cu-rejected"));
  $("cu-msg").textContent = `${r.steps.length} step(s) in the script${r.rejected.length ? `, ${r.rejected.length} left out (listed here)` : ""}. Read it before you run it.`;
  updatePlanPanel();
  $("cu-script-tile").scrollIntoView({ block: "start" });
  return r;
}

/** Builds the script, shows every step in a dialog, and opens it in a PowerShell window when you confirm. */
export async function runScript() {
  const btn = $("cu-run");
  const done = busy(btn, "Preparing…");
  try {
    $("cu-msg").textContent = tl("buildingTheScript");
    const r = await previewScript();
    if (!r.steps.length) { $("cu-msg").textContent = tl("nothingToRunNoneOf"); return; }
    const dry = $("cu-dry").checked;
    const restore = $("cu-restore").checked;
    const reinstall = $("cu-reinstall").checked;
    const remains = $("cu-remains").checked;
    const removals = r.steps.filter((s) => s.action !== "update").length;
    const yes = await ask({
      title: `Run ${r.steps.length} step(s) in a PowerShell window?`,
      list: r.steps.map((s) => `${s.name}: ${s.note}`),
      note: dry
        ? "Dry run: the window shows every step, and nothing on this PC changes."
        : `${removals || restore ? `Windows asks once for administrator rights${restore ? " (a restore point is made first)" : ""}; ` : ""}${removals ? "uninstallers may open, follow their steps; folders go to the Recycle Bin. " : ""}Updates run as you after that.${reinstall ? " An update that needs a reinstall uninstalls the old version first." : ""} ${remains ? tl("remainsOn") : tl("remainsOff")} The progress shows under the header.`,
      ok: dry ? "Show the dry run" : "Run in PowerShell",
      tone: dry ? "primary" : "danger",
    });
    if (!yes) { $("cu-msg").textContent = tl("notRunNothingChanged"); return; }
    if (state.mode === "hosted") {
      const kit = await downloadScript(pickList(state.picks), { dryRun: dry, noRestorePoint: !restore, allowReinstall: reinstall, removeRemains: remains, name: "cleanup" });
      $("cu-msg").textContent = `Downloaded the script (${kit.steps} step(s)). Run it on the PC with a right-click, Run with PowerShell; its progress shows under the header.`;
      return;
    }
    const res = await post("/api/cleanup/run", { profile: state.currentId, items: pickList(state.picks), dryRun: dry, noRestorePoint: !restore, allowReinstall: reinstall, removeRemains: remains });
    pollJobsSoon();
    $("cu-msg").textContent = `Opened in a PowerShell window (${res.steps} step(s)${res.dryRun ? ", dry run" : ""}). The script is saved as ${res.file}. When it finishes, press Rescan this PC.`;
    notify(res.dryRun
      ? `The dry run is open in a PowerShell window: ${res.steps} step(s) shown, nothing changes.`
      : `The clean-up is running in a PowerShell window (${res.steps} step(s)). When it finishes, rescan this PC.`, res.dryRun ? "info" : "good",
    res.dryRun ? {} : { action: { label: tl("rescanNow"), run: () => ctx.rescan() }, timeout: 12000 });
  } finally {
    done();
    updatePlanPanel();
  }
}

export const { updateDriver, switchStartup, updateAllDrivers } = systemActions({ state, post, ask, withBusy, notify, pollJobsSoon: () => pollJobsSoon(), rescan: () => ctx.rescan(), downloadScript: (items, opts) => downloadScript(items, opts) });

// ---- Long jobs: the progress panel under the header ---------------------------------------------

const jobs = jobsView($("jobs"));
const scanButtons = () => [$("scan-btn"), $("rescan-btn")];
let jobsTimer = 0;
let scanBusyEnds = null;
let localScan = false;
const localJobs = new Set();

/** A scan started from this page: its own toast says when it is saved, so the panel's end needs no second one. */
export async function startScan() {
  // Hosted on a domain: the scan runs on the PC through a one-line command (the progress panel follows it).
  if (state.mode === "hosted") return actions.scanKit(ctx);
  localScan = true;
  try { await actions.scanNow(ctx, scanButtons()); } finally { localScan = false; }
}

/**
 * Hosted on a domain: an update or clean-up is a script to download and run on the PC. It reports its steps and
 * results back, so the progress panel and the messages work as when App Inventory runs on the PC itself.
 */
async function downloadScript(items, { dryRun = false, noRestorePoint = false, allowReinstall = false, removeRemains = false, name = "cleanup" } = {}) {
  const r = await post("/api/cleanup/kit", { profile: state.currentId, items, dryRun, noRestorePoint, allowReinstall, removeRemains });
  const file = `app-inventory-${name}-${localStamp()}.ps1`;
  download(file, "﻿" + r.script, "text/plain;charset=utf-8");
  pollJobsSoon();
  notify(`Saved ${file} (${r.steps} step(s)). On the PC, right-click it and choose Run with PowerShell; its progress and results show here.`, "info", { timeout: 15000 });
  return r;
}

/** Asks the server what is running and draws it. Fast while something runs, slow when nothing does. */
export async function pollJobs() {
  clearTimeout(jobsTimer);
  let list = null;
  if (!document.hidden) {
    try { list = (await api("/api/progress", { quiet: true })).jobs; } catch { list = null; }
  }
  if (list) {
    const { finished } = jobs.update(list);
    // A scan running (also one started before this page was opened) keeps both scan buttons busy.
    const scanning = list.some((j) => j.kind === "scan" && j.state === "running");
    if (localScan) list.filter((j) => j.kind === "scan").forEach((j) => localJobs.add(j.id));
    if (scanning && !scanBusyEnds) scanBusyEnds = scanButtons().map((b) => busy(b, "Scanning…"));
    if (!scanning && scanBusyEnds) { scanBusyEnds.forEach((end) => end()); scanBusyEnds = null; }
    for (const j of finished) onJobFinished(j);
  }
  // Every second while an update or clean-up runs (its numbers change every second), every 1.5 s for other jobs.
  const busyNow = list?.some((j) => j.state === "running");
  const live = list?.some((j) => j.state === "running" && j.kind === "cleanup");
  jobsTimer = /** @type {any} */ (setTimeout)(pollJobs, live ? 1000 : busyNow ? 1500 : 8000);
}
export function pollJobsSoon() { clearTimeout(jobsTimer); jobsTimer = /** @type {any} */ (setTimeout)(pollJobs, 400); }

/** When a background job ends, the page fetches what it found, so the list is current without a reload. */
async function onJobFinished(j) {
  if (j.kind === "script") {
    try {
      const [lookup, steam, enrich, catalogue, folderFacts, systemResearch] = await Promise.all(["/api/lookup", "/api/steam", "/api/enrich", "/api/catalogue", "/api/folder-facts", "/api/system-research"].map((p) => api(p, { quiet: true })));
      const changed = JSON.stringify([lookup, steam, enrich, catalogue, folderFacts, systemResearch]) !== JSON.stringify([state.lookup, state.steamDetails, state.enrich, state.catalogue, state.folderFacts, state.systemResearch]);
      Object.assign(state, { lookup, steamDetails: steam, enrich, catalogue, folderFacts, systemResearch });
      if (changed) { ctx.rebuild(); setStatus(`${j.title}. The list shows what was found.`); }
    } catch { /* offline: the banner says so */ }
  }
  // An update or clean-up in its PowerShell window: say how it went, with each failure in plain words.
  if (j.kind === "cleanup") {
    const ok = j.state === "done";
    loadHistory().then(() => { renderHistory(); if (state.current) renderCandidates(); });
    notify(`${j.title}. ${j.note || ""}`.trim(), ok ? "good" : "bad", { action: { label: tl("rescanNow"), run: () => ctx.rescan() }, timeout: ok ? 12000 : 0 });
  }
  // A scan started somewhere else (another tab, or before a reload): load its profile and say so.
  if (j.kind === "scan" && !localScan && !localJobs.has(j.id)) {
    await loadProfiles().catch(() => {});
    // Its end was missed (the tab was in the background): show the newest scan when nothing is shown yet.
    if (!j.profileId && !state.current && state.profiles.length) {
      const newest = [...state.profiles].sort((a, b) => Date.parse(b.scannedAt) - Date.parse(a.scannedAt))[0];
      await openProfile(newest.id).catch(() => {});
    }
    if (j.state === "done" && j.profileId) {
      // A scan that came from a PC (hosted mode) is shown at once.
      await openProfile(j.profileId).catch(() => {});
      notify(`${j.title}. The list shows it now.`, "good");
    } else if (j.state === "done") notify(`${j.title}.`, "good", { action: { label: tl("showIt"), run: async () => { if (state.profiles[0]) { await openProfile(state.profiles[0].id); showView("apps"); } } } });
    else notify(`${j.title}. ${j.note || ""}`.trim(), "bad");
  }
}

export function applyMode(health) {
  state.mode = health?.mode || "local";
  if (state.mode !== "hosted") return;
  setHostedMessages();
  document.documentElement.dataset.mode = "hosted";
  $("mode-note").hidden = false;
  $("mode-note").textContent = `Hosted at ${location.host}: scans, updates and clean-ups run on your PC through a script; this page follows them.`;
  setTip($("scan-btn"), "Scan a PC: you get a one-line command to run in PowerShell on it. The scan comes back here by itself.");
  setTip($("rescan-btn"), "Scan the PC again: a one-line command to run in PowerShell on it.");
  setLabel($("cu-run"), "Download and run");
  $("cu-run").dataset.tipOn = "Download the script, then run it on the PC (right-click, Run with PowerShell). Its progress and results show here.";
  updatePlanPanel();
  setEnabled($("enrich-btn"), false, "Online details are looked up with winget on the PC that runs App Inventory, which a hosted server cannot do.");
  setEnabled($("inspect-btn"), false, "Looking inside folders needs App Inventory running on that PC; a hosted server cannot see your folders.");
}
