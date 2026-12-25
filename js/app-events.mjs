// App Inventory page events (split from app.mjs).
import { containerIds } from "./model.mjs";
import { initTheme, initTabs, initMenus, initPanels } from "/shared/js/ui.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { initTooltips } from "/shared/js/tooltip.mjs";
import { initFeedback, withBusy, setEnabled, flash } from "/shared/js/feedback.mjs";
import { $, setStatus, notify, download, localStamp } from "./ui/dom.mjs";
import { api, post, onServerState, checkServer } from "./ui/api.mjs";
import { cleanupLists } from "./ui/cleanup.mjs";
import { nextSort } from "./ui/table.mjs";
import { initWhereLooked } from "./ui/latest.mjs";
import { fmtBytes } from "./core/names.mjs";
import * as actions from "./ui/actions.mjs";
import { initPicks } from "./ui/picks.mjs";
import { loadProfiles, openProfile, state } from "./app-state.mjs";
import { drawDetails, render, renderCandidates, renderCleanupView, renderCompareView, renderCurrentView, renderHistory, showView, updatePlanPanel } from "./app-render.mjs";
import { ctx, pollJobsSoon, previewScript, runScript, startScan, switchStartup, updateAllDrivers, updateDriver } from "./app-actions.mjs";
import { t as tl } from "./i18n.mjs";

export function bindEvents() {
// ---- Events --------------------------------------------------------------------------------

initFeedback();
initTooltips();
initMenus();
initPanels("appinventory.panels");
initTheme({ button: $("theme-btn"), icon: $("theme-icon"), key: "appinventory.theme" });
initTabs($("nav"), (view) => showView(view));

let searchTimer = 0;
$("q").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = /** @type {any} */ (setTimeout)(() => { state.filters.q = /** @type {any} */ (e.target).value.trim(); render(); }, 120);
});
// "/" anywhere jumps to the search box (as on GitHub and most sites); not while typing in another field.
document.addEventListener("keydown", (e) => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || /** @type {any} */ (e.target).closest?.("input, textarea, select, [contenteditable]")) return;
  if (document.querySelector("dialog[open]") || state.view !== "apps") return;
  e.preventDefault();
  $("q").focus();
  $("q").select();
});

$("scan-btn").addEventListener("click", () => startScan());
$("rescan-btn").addEventListener("click", () => startScan());
$("enrich-btn").addEventListener("click", (e) => actions.refreshOnline(ctx, e.currentTarget));
$("update-all").addEventListener("click", (e) => {
  const apps = (state.current?.apps || []).filter((a) => a.updatable);
  if (apps.length) actions.runUpdates(ctx, apps.map((a) => a.key), `Update all ${apps.length} programs that have a newer version?`, e.currentTarget);
});
$("inspect-btn").addEventListener("click", (e) => withBusy(e.currentTarget, "Looking…", async () => {
  try {
    const r = await post("/api/inspect", {});
    if (r.started) { setStatus("Looking inside the folders in its own window; the list updates when it is done."); pollJobsSoon(); }
    else notify("The folders are being looked at already. The list updates when that is done.", "info");
  } catch (err) { notify(err.message, "bad"); }
}));

// The header stays at the top of the window (wide windows), and the list's column titles stick right under it.
const toTop = () => { scrollTo({ top: 0 }); /** @type {HTMLElement | null} */ ($("nav").querySelector('[aria-selected="true"]'))?.focus({ preventScroll: true }); };
const toBottom = () => scrollTo({ top: document.documentElement.scrollHeight });
$("top-btn").addEventListener("click", toTop);
$("bottom-btn").addEventListener("click", toBottom);
document.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || /** @type {any} */ (e.target).closest?.("input, textarea, select, [contenteditable]")) return;
  if (e.key === "Home") { e.preventDefault(); toTop(); }
  if (e.key === "End") { e.preventDefault(); toBottom(); }
});
// Online lookups after a scan or import: on unless switched off, remembered.
$("online-lookups").checked = localStorage.getItem("app-inventory-lookups") !== "off";
$("online-lookups").addEventListener("change", (e) => localStorage.setItem("app-inventory-lookups", /** @type {any} */ (e.target).checked ? "on" : "off"));
$("import-btn").addEventListener("click", () => $("import").click());
$("import").addEventListener("change", async (e) => {
  const file = /** @type {any} */ (e.target).files?.[0];
  if (!file) return;
  await withBusy($("import-btn"), "Importing…", async () => {
    try {
      const saved = await post("/api/profiles", { ...JSON.parse(await file.text()), lookups: $("online-lookups").checked });
      await loadProfiles();
      await openProfile(saved.id);
      notify(`Imported "${saved.machine}". Its programs are in the Programs tab.`, "good", { action: { label: tl("showIt"), run: () => showView("apps") } });
    } catch (err) {
      notify(err instanceof SyntaxError ? `${file.name} is not a JSON file from App Inventory.` : err.message, "bad");
    }
  });
  /** @type {any} */ (e.target).value = "";
});
$("pa").addEventListener("change", (e) => { state.compareA = /** @type {any} */ (e.target).value; renderCompareView(); });
$("pb").addEventListener("change", (e) => { state.compareB = /** @type {any} */ (e.target).value; renderCompareView(); });

$("cu-preview").addEventListener("click", () => previewScript().catch((err) => { $("cu-msg").textContent = err.message; notify(err.message, "bad"); }));
$("cu-run").addEventListener("click", () => runScript().catch((err) => { $("cu-msg").textContent = err.message; notify(err.message, "bad"); }));
$("cu-copy").addEventListener("click", async (e) => {
  try {
    await navigator.clipboard.writeText(state.script);
    flash(e.currentTarget, "Copied");
    $("cu-msg").textContent = tl("copiedPasteItIntoA");
  } catch {
    $("cu-msg").textContent = tl("copyWasBlockedByThe");
    notify("The browser blocked the copy. Use Download .ps1 instead.", "warn");
  }
});
$("cu-download").addEventListener("click", (e) => {
  const name = `app-inventory-cleanup-${localStamp()}.ps1`;
  download(name, "﻿" + state.script, "text/plain;charset=utf-8");
  flash(e.currentTarget, "Saved");
  $("cu-msg").textContent = `Saved ${name}. Right-click it and choose Run with PowerShell, or add -DryRun to see the steps first.`;
  notify(`Saved ${name} in your Downloads folder.`, "good");
});

/** Shows one tab of the clean-up window (Update, Uninstall, Remove leftovers) and keeps the keyboard focus on it. */
function showCleanupTab(tab) {
  state.cleanupUi.tab = tab;
  picks.resetAnchor();
  renderCleanupView();
  /** @type {any} */ (document).querySelector(`[data-cu-tab="${tab}"]`)?.focus();
}
// The arrow keys, Home and End move between the clean-up tabs (as in the page's main tabs).
document.addEventListener("keydown", (e) => {
  const btn = /** @type {any} */ (e.target).closest?.("[data-cu-tab]");
  if (!btn) return;
  const tabs = [...document.querySelectorAll("[data-cu-tab]")].map((x) => /** @type {HTMLElement} */ (x));
  const i = tabs.indexOf(btn);
  const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  showCleanupTab(tabs[(next + tabs.length) % tabs.length].dataset.cuTab);
});

/** After choices changed: the plan bar, the counts in the tabs and the toolbar, and a script that no longer fits. */
function picksChanged() {
  state.script = "";
  $("cu-script-tile").hidden = true;
  updatePlanPanel();
  if (!state.current) return;
  const lists = cleanupLists(state.current);
  const chosenIn = (list) => list.filter((e) => state.picks.has(`${e.action}:${e.key}`));
  for (const tab of ["updates", "uninstall", "leftovers", "system", "twins"]) {
    const btn = document.querySelector(`[data-cu-tab="${tab}"]`);
    if (!btn) continue;
    const n = chosenIn(lists[tab]).length;
    let badge = btn.querySelector(".cu-tab__chosen");
    if (!n) { badge?.remove(); continue; }
    if (!badge) { badge = document.createElement("span"); badge.className = "cu-tab__chosen"; btn.append(badge); }
    badge.textContent = `${n} chosen`;
  }
  const tab = /** @type {any} */ (document).querySelector(".cu-table")?.dataset.list;
  if (!tab) return;
  const chosen = chosenIn(lists[tab]);
  const bytes = chosen.reduce((t, e) => t + (e.sizeBytes || 0), 0);
  const label = document.querySelector(".cu-chosen");
  if (label) label.textContent = chosen.length ? `${chosen.length} selected${bytes ? ` · ${fmtBytes(bytes)}` : ""}` : "Nothing selected";
  const rows = [...document.querySelectorAll(".cu-table .pick-row")];
  const unpicked = rows.filter((r) => !r.classList.contains("is-picked")).length;
  setEnabled(document.querySelector("[data-pick-all]"), rows.length > 0 && unpicked > 0, rows.length ? "Everything shown is selected already." : "Nothing is shown.");
  setEnabled(document.querySelector("[data-pick-none]"), chosen.length > 0, "Nothing is selected in this list.");
}

const picks = initPicks({ state, changed: picksChanged });
initWhereLooked((key) => state.current?.apps.find((a) => a.key === key));

let cuTimer = 0;
document.addEventListener("input", (e) => {
  const field = { "cu-q": "q", "cu-lq": "lq" }[/** @type {any} */ (e.target).id];
  if (!field) return;
  clearTimeout(cuTimer);
  cuTimer = /** @type {any} */ (setTimeout)(() => {
    const typed = /** @type {any} */ (e.target);
    const { selectionStart, selectionEnd } = typed;
    state.cleanupUi[field] = typed.value;
    renderCleanupView();
    const q = /** @type {any} */ ($(typed.id)); q.focus(); q.setSelectionRange(selectionStart, selectionEnd);
  }, 200);
});

document.addEventListener("submit", (e) => {
  const form = /** @type {any} */ (e.target).closest("[data-latest-form]");
  if (!form) return;
  e.preventDefault();
  actions.saveLatestSource(ctx, form);
});

document.addEventListener("click", async (e) => {
  const t = e.target;
  const sort = /** @type {any} */ (t).closest("[data-sort]");
  if (sort) {
    const col = sort.dataset.sort;
    state.sort = state.sort.column === col ? { column: col, dir: -state.sort.dir } : { column: col, dir: 1 };
    render();
    return;
  }
  const seg = /** @type {any} */ (t).closest("[data-seg] .seg__btn");
  if (seg) { state.filters[seg.closest("[data-seg]").dataset.seg] = seg.dataset.value; render(); return; }
  const tog = /** @type {any} */ (t).closest("[data-toggle]");
  if (tog) { const k = tog.dataset.toggle; state.filters[k] = !state.filters[k]; render(); return; }
  const node = /** @type {any} */ (t).closest("[data-toggle-node]");
  if (node) {
    const id = node.dataset.toggleNode;
    if (state.open.has(id)) { state.userClosed.add(id); state.userOpen.delete(id); }
    else { state.userOpen.add(id); state.userClosed.delete(id); }
    render();
    return;
  }
  const cuTab = /** @type {any} */ (t).closest("[data-cu-tab]");
  if (cuTab) { showCleanupTab(cuTab.dataset.cuTab); return; }
  const cuFilter = /** @type {any} */ (t).closest("[data-cu-filter]");
  if (cuFilter) { state.cleanupUi.filter = cuFilter.dataset.cuFilter; renderCleanupView(); return; }
  const lFilter = /** @type {any} */ (t).closest("[data-cu-lfilter]");
  if (lFilter) { state.cleanupUi.lfilter = lFilter.dataset.cuLfilter; renderCleanupView(); return; }
  const stBtn = /** @type {any} */ (t).closest("[data-startup-key]");
  if (stBtn) { switchStartup(stBtn); return; }
  const allDrv = /** @type {any} */ (t).closest("[data-drivers-all]");
  if (allDrv) { updateAllDrivers(allDrv); return; }
  const verifyBtn = /** @type {any} */ (t).closest("[data-verify-run]");
  if (verifyBtn) {
    await withBusy(verifyBtn, "Checking…", async () => {
      const id = verifyBtn.dataset.verifyRun;
      const res = await api(`/api/verify/${encodeURIComponent(id)}`);
      (state.verify ||= {})[id] = res;
      const still = res.steps.filter((s) => s.state === "still").length;
      renderHistory();
      notify(still ? `${still} step(s) of that run are not done yet: see "Still there" in the history.` : "Checked: every step that can be checked worked.", still ? "bad" : "good");
    }).catch((err) => notify(`Could not check it: ${err.message}`, "bad"));
    return;
  }
  // Installed twice: the safe order first (check the copy you keep, save what only the other holds), then the uninstall
  // of the other copies goes into the plan. Nothing runs until Run is pressed.
  const mergeBtn = /** @type {any} */ (t).closest("[data-twin-merge]");
  if (mergeBtn) {
    const rows = cleanupLists(state.current).twins.filter((r) => r.name === mergeBtn.dataset.twinMerge);
    const keep = rows.find((r) => r.verdict === "keep");
    const extra = rows.filter((r) => r.verdict === "remove" && r.action === "uninstall");
    const files = extra.filter((r) => r.userFiles);
    const ok = await ask({
      title: `Keep ${keep?.copyName} (${keep?.version}), remove ${extra.length} other cop${extra.length === 1 ? "y" : "ies"}?`,
      text: tl("doTheseFirstInThis"),
      list: [
        `Open ${keep?.copyName} (${keep?.kindLabel}) and check it works: signed in, your settings and data are there.`,
        keep?.merge || "",
        ...files.map((f) => `Copy your files out of ${f.location} (${f.userFiles} saves or mods).`),
      ].filter(Boolean),
      note: `Then the uninstall of ${extra.map((r) => `${r.copyName} ${r.version}`).join(", ")} goes into the plan. Nothing runs until you press Run.`,
      check: { label: `I checked: ${keep?.copyName} works and nothing I need is only in the other copy.`, checked: false },
      ok: tl("addToThePlan"),
    });
    if (!ok?.checked) { if (ok) notify("Not added: tick the box once you have checked the copy you keep.", "bad"); return; }
    for (const r of extra) state.picks.set(`uninstall:${r.key}`, { key: r.key, action: "uninstall" });
    renderCleanupView();
    notify(`Added to the plan: uninstall ${extra.map((r) => r.copyName).join(", ")}. Press Preview script or Run.`, "good");
    return;
  }
  const twinBtn = /** @type {any} */ (t).closest("[data-twin-remove]");
  if (twinBtn) { const key = twinBtn.dataset.twinRemove; state.picks.set(`uninstall:${key}`, { key, action: "uninstall" }); renderCleanupView(); setStatus("Uninstall added to the plan."); return; }
  const drvBtn = /** @type {any} */ (t).closest("[data-driver-key]");
  if (drvBtn) { updateDriver(drvBtn); return; }
  const candFilter = /** @type {any} */ (t).closest("[data-cand-filter]");
  if (candFilter) { state.candUi.filter = candFilter.dataset.candFilter; renderCandidates(); return; }
  // Column titles of the clean-up lists and the folder list (sizes start with the largest).
  const tsort = /** @type {any} */ (t).closest("[data-table-sort]");
  if (tsort) {
    const table = tsort.dataset.tableSort;
    const key = tsort.dataset.key;
    if (table.startsWith("d-")) { state.detailSort[table] = nextSort(state.detailSort[table], key, { descFirst: ["count"] }); drawDetails(); }
    else if (table === "gone") { state.goneSort = nextSort(state.goneSort, key, { descFirst: ["size", "why"] }); renderCandidates(); }
    else if (table === "history") { state.historySort = nextSort(state.historySort, key, { descFirst: ["at", "result"] }); renderHistory(); }
    else if (table === "candidates") { state.candUi.sort = nextSort(state.candUi.sort, key, { descFirst: ["size", "inside"] }); renderCandidates(); }
    else { state.cleanupUi.sort[table] = nextSort(state.cleanupUi.sort[table], key, { descFirst: ["size", "inside"] }); renderCleanupView(); }
    /** @type {any} */ (document).querySelector(`[data-table-sort="${table}"][data-key="${key}"]`)?.focus();
    return;
  }
  const all = /** @type {any} */ (t).closest("[data-pick-all], [data-pick-none]");
  if (all) {
    if (all.dataset.pickAll) {
      // Choose all: every item shown now (the search and filter apply).
      // Rows marked Careful (a driver or service the PC needs) are never chosen in bulk: tick those one by one.
      document.querySelector(`[data-list="${all.dataset.pickAll}"]`)?.querySelectorAll("[data-pick-key]:not([data-risky])").forEach((box) => {
        state.picks.set(`${/** @type {any} */ (box).dataset.pickAction}:${/** @type {any} */ (box).dataset.pickKey}`, { key: /** @type {any} */ (box).dataset.pickKey, action: /** @type {any} */ (box).dataset.pickAction });
      });
    } else {
      // Clear: every choice in that list, also those the filter hides now.
      const actions = { updates: ["update"], uninstall: ["uninstall"], leftovers: ["recycle", "unregister"], system: ["driver", "driver-remove", "service-off", "service-remove"], twins: ["uninstall"] }[all.dataset.pickNone] || [];
      const only = all.dataset.pickNone === "twins" ? new Set(cleanupLists(state.current).twins.map((e) => e.key)) : null;
      for (const [id, p] of state.picks) if (actions.includes(p.action) && (!only || only.has(p.key))) state.picks.delete(id);
    }
    state.script = "";
    $("cu-script-tile").hidden = true;
    renderCleanupView();
    return;
  }
  if (/** @type {any} */ (t).closest("#clear-filters, [data-clear]")) { clearFilters(); return; }
  const mode = /** @type {any} */ (t).closest("[data-group-mode]");
  if (mode) { state.group = mode.dataset.groupMode === "on"; render(); return; }
  if (/** @type {any} */ (t).closest("#expand-all")) { state.userOpen = new Set(containerIds(state.tree)); state.userClosed.clear(); render(); return; }
  if (/** @type {any} */ (t).closest("#collapse-all")) { state.userClosed = new Set(containerIds(state.tree)); state.userOpen.clear(); render(); return; }
  const exp = /** @type {any} */ (t).closest("[data-export]");
  if (exp) { actions.exportShown(ctx, exp.dataset.export); $("export-menu").open = false; return; }
  const up = /** @type {any} */ (t).closest("[data-update]");
  if (up) { await actions.runUpdates(ctx, [up.dataset.update], `Update ${up.dataset.name}?`, up); return; }
  const ed = /** @type {any} */ (t).closest("[data-edit]");
  if (ed) { await actions.editDescription(ctx, ed.dataset.edit); return; }
  const open = /** @type {any} */ (t).closest("[data-open]");
  if (open) {
    await withBusy(open, "Opening…", async () => {
      // The list itself changing is the answer here, so only the status line notes it (no message box).
      try { await openProfile(open.dataset.open); showView("apps"); setStatus(`Showing ${state.current?.scan.machine || "the profile"}.`); }
      catch (err) { notify(err.message, "bad"); }
    });
    return;
  }
  const del = /** @type {any} */ (t).closest("[data-del]");
  if (del && await ask({ title: tl("deleteThisProfile"), text: tl("theProfileLeavesTheList"), ok: tl("deleteProfile"), tone: "danger" })) {
    const name = state.profiles.find((p) => p.id === del.dataset.del)?.machine || "the profile";
    await withBusy(del, "Deleting…", async () => {
      try {
        await api(`/api/profiles/${encodeURIComponent(del.dataset.del)}`, { method: "DELETE" });
        await loadProfiles();
        // Only the profile on screen needs replacing: show the next one, or the empty page when none is left.
        if (state.currentId === del.dataset.del) {
          state.current = null; state.currentId = null;
          if (state.profiles.length) await openProfile(state.profiles[0].id);
        }
        renderCurrentView();
        notify(`Deleted ${name}. Its scan history in data/scans is kept.`, "good");
      } catch (err) {
        notify(err.message, "bad");
      }
    });
  }
});

function clearFilters() {
  state.filters = { q: "", status: "", activity: "", builtIn: false, critical: false, updatable: false, superseded: false, twice: false };
  $("q").value = "";
  render();
}

// Background lookups finish later: refresh the lookup and Steam caches once a minute, and redraw only if they changed.
// Not while you type or a "?" panel is open: a redraw would take the focus away.
setInterval(async () => {
  if (document.hidden || document.activeElement?.matches("input, textarea, select") || document.querySelector(":popover-open")) return;
  try {
    const [lookup, steam] = await Promise.all([api("/api/lookup", { quiet: true }), api("/api/steam", { quiet: true })]);
    if (JSON.stringify(lookup) !== JSON.stringify(state.lookup) || JSON.stringify(steam) !== JSON.stringify(state.steamDetails)) {
      state.lookup = lookup;
      state.steamDetails = steam;
      ctx.rebuild();
    }
  } catch { /* server offline: keep the current data (the banner says so) */ }
}, 60000);

// When the server stops (for example its window was closed), the banner says so plainly, and the page checks every
// 5 seconds until it answers again. Coming back to the tab checks at once.
let retryTimer = 0;
onServerState((up) => {
  $("offline").hidden = up;
  clearInterval(retryTimer);
  if (up) { notify("The App Inventory server is running again.", "good"); pollJobsSoon(); }
  else retryTimer = /** @type {any} */ (setInterval)(checkServer, 5000);
});
$("offline-retry").addEventListener("click", async (e) => {
  const ok = await withBusy(e.currentTarget, "Checking…", () => checkServer());
  if (!ok) notify("The server is still not running. Start \"Start App Inventory.cmd\", then press Check again.", "warn");
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkServer(); pollJobsSoon(); } });

// The scan command's Copy button and the "download the scan script" link (in the scan dialog, hosted mode).
document.addEventListener("click", async (e) => {
  const copy = /** @type {any} */ (e.target).closest("[data-copy-text]");
  if (copy) {
    try { await navigator.clipboard.writeText(copy.dataset.copyText); flash(copy, "Copied"); }
    catch { notify("The browser blocked the copy. Select the command and press Ctrl+C.", "warn"); }
    return;
  }
  const kit = /** @type {any} */ (e.target).closest("[data-download-kit]");
  if (kit) {
    try {
      const res = await fetch(kit.dataset.downloadKit);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `The script could not be read (${res.status}).`);
      download(`app-inventory-scan-${localStamp()}.ps1`, "﻿" + await res.text(), "text/plain;charset=utf-8");
      notify("Saved the scan script. On the PC, right-click it and choose Run with PowerShell.", "info");
    } catch (err) { notify(err.message, "bad"); }
  }
});

/**
 * Hosted on a domain, the page says so, and the buttons that would run something on the server's computer offer the
 * script for your PC instead (or say why they cannot be used).
 */
}
