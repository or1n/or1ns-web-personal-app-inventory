// User actions: updates (always after a confirmation), scans, online lookups, saving a source, descriptions and exports.
// Each action receives a context from app.mjs, so this module never reaches into the page's state directly.
// Questions use the page's own dialog (shared/js/dialog.mjs), never confirm() or prompt(), which some browsers suppress.
// Every action shows that it is working (the button is busy; long jobs appear in the progress panel under the
// header) and ends with a message that says what happened (shared/js/feedback.mjs).
import { ask } from "/shared/js/dialog.mjs";
import { html } from "/shared/js/view.mjs";
import { busy, withBusy } from "/shared/js/feedback.mjs";
import { exportRows, toCsv, toJson, reportHtml } from "../export.mjs";
import { download, notify, setStatus, localStamp } from "./dom.mjs";

/**
 * Updates the given programs (by app key) after the user confirms the list. The updates run in a visible PowerShell
 * window, as the user (winget asks for administrator rights only for installers that need them); the progress panel
 * follows them, and a message lists what worked and why anything failed. btn: the button that was clicked.
 */
export async function runUpdates(ctx, keys, label, btn = null) {
  const apps = keys.map((k) => ctx.appByKey(k)).filter(Boolean);
  if (!apps.length) return;
  const answer = await ask({
    title: label, list: apps.map((a) => `${a.name}: ${a.version || "?"} → ${a.latest || "newer"}`),
    note: "The updates run in a PowerShell window you can watch, as you; installers that need administrator rights ask for them. Progress and results show here.",
    ok: apps.length === 1 ? "Update" : `Update ${apps.length} programs`,
    check: { label: "If a new version installs differently, uninstall the old one and install the new one (winget's advice; your settings stay)", checked: false },
  });
  if (!answer) return;
  setStatus(`Updating ${apps.length} program(s) in a PowerShell window…`);
  const done = busy(btn, "Starting…");
  try {
    if (ctx.hosted()) {
      await ctx.downloadScript(apps.map((a) => ({ key: a.key, action: "update" })), { noRestorePoint: true, allowReinstall: answer.checked, name: "update" });
      return;
    }
    await ctx.post("/api/update", { profile: ctx.profileId(), keys: apps.map((a) => a.key), allowReinstall: answer.checked });
    ctx.jobsChanged();
  } catch (err) {
    notify(err.message, "bad");
  } finally {
    done();
  }
}

/** Saves a web page the user found for an app's latest version. The page must be https or http; a version is optional. */
export async function saveLatestSource(ctx, form) {
  const msg = form.querySelector(".form-msg");
  const data = Object.fromEntries(new FormData(form));
  const body = { key: form.dataset.key, url: String(data.url || "").trim(), version: String(data.version || "").trim(), note: "" };
  const done = busy(form.querySelector("[type=submit]"), "Saving…");
  try {
    const r = await ctx.post("/api/latest-overrides", body);
    ctx.setLatestOverrides(await ctx.api("/api/latest-overrides"));
    msg.textContent = r.saved?.version
      ? `Saved. ${form.dataset.name}: latest is now ${r.saved.version}.`
      : `Saved the page. Give a version too, to see it in the list.`;
    msg.classList.remove("status--error");
    notify(msg.textContent, "good");
    ctx.rebuild();
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.add("status--error");
  } finally {
    done();
  }
}

/** Changes the description of one program (two sentences, fifty words at most). */
export async function editDescription(ctx, key) {
  const app = ctx.appByKey(key);
  const current = ctx.overrides()[key]?.text || app?.description || "";
  const text = await ask({
    title: `Description for ${app?.name || key}`, ok: "Save description",
    input: { label: "Two sentences, 50 words at most. Leave it empty to go back to the found description.", value: current },
  });
  if (text === null) return;
  try {
    await ctx.post("/api/descriptions", { key, text, by: "you" });
    ctx.setDescriptions(await ctx.api("/api/descriptions"));
    ctx.rebuild();
    notify(text.trim() ? `Saved the description of ${app?.name || key}.` : `${app?.name || key} shows the found description again.`, "good");
  } catch (err) {
    notify(err.message, "bad");
  }
}

/**
 * Scans this PC into a named profile. The scan opens in its own PowerShell window; the progress panel under the
 * header shows its step, a bar and the time left. buttons: every button that starts a scan (all show "Scanning…").
 */
export async function scanNow(ctx, buttons = []) {
  const answer = await ask({
    title: "Scan this PC", ok: "Start the scan",
    text: "The scan opens in its own PowerShell window and takes about 2 minutes. It only reads; nothing is changed. You can keep using this page; the progress shows under the header.",
    input: { label: "Name for this profile (for example Desktop or Laptop). The computer name is recorded automatically.", value: ctx.profileName() || "Desktop" },
  });
  if (answer === null) return; // Cancel means no scan.
  const name = answer.trim() || "Desktop";
  const ends = buttons.map((b) => busy(b, "Scanning…"));
  setStatus("Scanning in the PowerShell window. Measuring folder sizes takes most of the time.");
  ctx.jobsChanged();
  try {
    const saved = await ctx.post("/api/scan", { name }, { quiet: true });
    await ctx.loadProfiles();
    await ctx.openProfile(saved.id);
    notify(`Scan saved as profile "${saved.machine}". The list shows it now.`, "good");
  } catch (err) {
    notify(err.message, "bad");
  } finally {
    ends.forEach((end) => end());
  }
}

/**
 * Hosted on a domain, the server cannot run anything on your PC: Scan gives a one-line command to run in PowerShell
 * on the PC (or a script to download). The command runs App Inventory's read-only scan there and sends it back with
 * a one-time code; the progress panel follows it, and the list shows the scan when it arrives.
 */
export async function scanKit(ctx) {
  const name = await ask({
    title: "Scan a PC", ok: "Make the scan command",
    text: "App Inventory is hosted on a server, so the scan runs on the PC itself: you get a one-line command to run there in PowerShell. It only reads; nothing is changed, and the scan comes back here by itself.",
    input: { label: "Name for this profile (for example Desktop or Laptop)", value: ctx.profileName() || "Desktop" },
  });
  if (name === null) return;
  let kit;
  try { kit = await ctx.post("/api/scan-kit", { name: name.trim() || "Desktop" }); } catch (err) { notify(err.message, "bad"); return; }
  ctx.jobsChanged();
  await ask({
    title: "Run this on the PC to scan", ok: "Done", cancel: "Close",
    html: html`<ol class="kit-steps">
      <li>On the PC, open <strong>PowerShell</strong> (Start menu, type PowerShell, Enter). No administrator rights needed.</li>
      <li>Paste this command and press Enter:
        <div class="kit-command"><code>${escHtml(kit.command)}</code>
        <button type="button" class="btn btn--ghost btn--sm" data-copy-text="${escHtml(kit.command)}" title="Copy the command">Copy</button></div></li>
      <li>Keep the window open: the scan takes about 2 minutes and its progress shows on this page.</li>
    </ol>
    <p class="ask__note">Or <button type="button" class="link-btn" data-download-kit="${escHtml(kit.url)}" title="Save the scan as a .ps1 file; right-click it on the PC and choose Run with PowerShell">download the scan script</button> and run it with a right-click, Run with PowerShell. The code in it works once, until ${escHtml(new Date(kit.expires).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}.</p>`,
  });
}

const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Looks up winget details for each winget program. Can take minutes the first time. */
export async function refreshOnline(ctx, btn) {
  setStatus("Looking up each winget program online… this can take several minutes the first time.");
  await withBusy(btn, "Looking up…", async () => {
    ctx.jobsChanged();
    try {
      const r = await ctx.post("/api/enrich", {}, { quiet: true });
      ctx.setEnrich(await ctx.api("/api/enrich"));
      ctx.rebuild();
      if (r.code === 0) notify("Online details refreshed: publishers, descriptions and pages are up to date.", "good");
      else notify(`The lookup finished with errors: ${r.output}`, "bad");
    } catch (err) {
      notify(err.message, "bad");
    }
  });
}

/** Downloads the rows that are on screen, in the order they are shown. kind: csv | json | word | print. */
export function exportShown(ctx, kind) {
  const apps = ctx.visibleApps();
  if (!apps.length) return notify("Nothing to export: the filters hide every program. Clear the filters first.", "warn");
  const meta = { profile: ctx.profileName(), computer: ctx.computerName(), scanned: ctx.scannedAt(), windows: ctx.osName() };
  const rows = exportRows(apps);
  const stamp = localStamp();
  const base = `app-inventory-${(meta.profile || "profile").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${stamp}`;
  if (kind === "print") {
    // the report is its own page (a file in memory), so nothing is written into a window as markup
    const url = URL.createObjectURL(new Blob([reportHtml(rows, meta)], { type: "text/html" }));
    const w = window.open(url, "_blank");
    if (!w) { URL.revokeObjectURL(url); return notify("The browser blocked the print window. Allow pop-ups for this page, then try again.", "bad"); }
    w.addEventListener("load", () => { w.focus(); setTimeout(() => w.print(), 300); });
    setTimeout(() => URL.revokeObjectURL(url), 120000);
    notify(`Opened ${rows.length} program(s) for printing. Choose Save as PDF in the print dialog for a PDF.`, "info");
    return;
  }
  const files = {
    csv: { body: toCsv(rows), type: "text/csv;charset=utf-8", name: `${base}.csv` },
    json: { body: toJson(rows, meta), type: "application/json", name: `${base}.json` },
    word: { body: reportHtml(rows, meta, { word: true }), type: "application/msword", name: `${base}.doc` },
  }[kind];
  download(files.name, files.body, files.type);
  notify(`Exported ${rows.length} program(s) to ${files.name} (in your Downloads folder).`, "good");
}
