// App Inventory page drawing (split from app.mjs).
import { containerIds, summarize, compareProfiles } from "./model.mjs";
import { selectTab } from "/shared/js/ui.mjs";
import { html, fresh } from "/shared/js/view.mjs";
import { dataView } from "./ui/parts.mjs";
import { treeTableView } from "/shared/js/tree-table.mjs";
import { setEnabled } from "/shared/js/feedback.mjs";
import { $ } from "./ui/dom.mjs";
import { api } from "./ui/api.mjs";
import { updateCounts, segmentHtml, toggleHtml, STATUS_SEGMENTS, ACTIVITY_SEGMENTS } from "./ui/filters.mjs";
import { COLUMNS } from "./ui/columns.mjs";
import { renderDetails } from "./ui/details.mjs";
import { renderProfiles, renderCompare } from "./ui/views.mjs";
import { renderCleanup, cleanupLists } from "./ui/cleanup.mjs";
import { sortableTable } from "./ui/table.mjs";
import { aboutHtml, insideHtml, adviceRank } from "./ui/folders.mjs";
import { goneHtml, historyHtml } from "./ui/history.mjs";
import { programCell, statusBadge, sizeActivityCell, locationCell, pathHtml, foundInCell, pageLink, actionButton } from "./ui/cells.mjs";
import { latestCell } from "./ui/latest.mjs";
import { fmtBytes } from "./core/names.mjs";
import { build, computeView, state } from "./app-state.mjs";
import { syncTop } from "./app-layout.mjs";
import { t as tl, locale } from "./i18n.mjs";

// ---- Rendering: programs --------------------------------------------------------------------

export function render() {
  if (!state.current) {
    fresh(html`<p class="empty">${tl("noProfileLoadedClickScan")}</p>`, $("table-host"));
    fresh(html`<p class="empty">${tl("noProfileLoaded")}</p>`, $("candidates-host"));
    $("summary").textContent = "";
    setEnabled($("update-all"), false, "Scan this PC first: then the programs with an update can be updated here.");
    setLabel($("update-all"), "Update all (0)");
    fresh("", $("sources"));
    $("profile-text").textContent = tl("noProfileLoaded");
    setEnabled($("expand-all"), false, "Scan this PC first.");
    setEnabled($("collapse-all"), false, "Scan this PC first.");
    return;
  }
  const { filtered } = computeView();
  const cur = state.current;
  const updatable = cur.apps.filter((a) => a.updatable).length;
  setEnabled($("update-all"), updatable > 0, "No program has an update that winget can install. Rescan this PC to check again.");
  setLabel($("update-all"), `Update all (${updatable})`);

  // One summary per group, used by every column of its header row.
  const summaries = new WeakMap();
  const summaryOf = (node) => summaries.get(node) || (summaries.set(node, summarize(node)), summaries.get(node));
  // Wide screens show the table; below its minimum width (css/app.css) the same programs show as cards.
  fresh(filtered.length
    ? html`${treeTableView({
        tree: state.tree, open: state.open, columns: COLUMNS, sort: state.sort, label: tl("installedProgramsGrouped"),
        cell: (c, app, ctx) => c.cell(app, ctx),
        groupCell: (c, node, ctx) => c.group(node, summaryOf(node), ctx),
      })}${cardsHtml(state.visible)}`
    : html`<p class="empty">${tl("nothingMatchesTheseFilters")} <button type="button" class="btn btn--ghost btn--sm" data-clear title="${tl("showEveryProgramAgain")}">${tl("clearFilters")}</button></p>`, $("table-host"));

  updateCounts(cur.apps, state.filters);
  const sized = filtered.filter((a) => a.sizeBytes != null);
  const total = sized.reduce((t, a) => t + a.sizeBytes, 0);
  $("summary").textContent = `${filtered.length} of ${cur.apps.length} programs shown`
    + (state.group ? ` · ${cur.groups.length} groups, ${cur.brands.length} companies` : "")
    + (sized.length ? ` · ${fmtBytes(total)} in total (${sized.length} with a known size)` : "");
  renderListTools();
  $("profile-text").textContent = `${cur.scan.machine}${cur.scan.computerName ? ` · ${cur.scan.computerName}` : ""} · scanned ${new Date(cur.scan.scannedAt).toLocaleString(locale())} · ${cur.scan.os || ""}${cur.scan.wingetOk ? "" : " · winget not found"}`;
  renderSources(cur.scan);
  renderCandidates();
}

/** The tools at the top of the list: grouped or flat, and open or close every group (only while grouped). */
function renderListTools() {
  document.querySelectorAll("[data-group-mode]").forEach((b) => b.setAttribute("aria-pressed", String((/** @type {any} */ (b).dataset.groupMode === "on") === state.group)));
  const ids = state.group ? containerIds(state.tree) : [];
  const openCount = ids.filter((id) => state.open.has(id)).length;
  const none = !state.group ? "The flat list has no groups. Choose Grouped first." : "No groups in what is shown now.";
  setEnabled($("expand-all"), ids.length > 0 && openCount < ids.length, ids.length ? "Every group is already open." : none);
  setEnabled($("collapse-all"), ids.length > 0 && openCount > 0, ids.length ? "Every group is already closed." : none);
}

/** Changes a button's text, unless it is busy right now (it gets its own text back when it is done). */
export function setLabel(btn, text) {
  if (btn.getAttribute("aria-busy") !== "true" && btn.textContent !== text) btn.textContent = text;
}

/** The programs as cards: the same values as the table, arranged for a narrow window or a phone. */
function cardsHtml(apps) {
  const cards = dataView({
    columns: [], rows: apps, rowKey: (a) => a.key,
    cardTitle: (a) => html`${programCell(a, a.name)}${a.groupName ? html`<div class="xs muted">${a.brandName ? `${a.brandName} · ` : ""}${a.groupName}</div>` : ""}`,
    cardMeta: [
      { label: tl("installed"), cell: (a) => (a.version || "—") },
      { label: tl("latest2"), cell: (a) => html`${latestCell(a, { scope: "card" })} ${statusBadge(a)}` },
      { label: tl("sizeAndActivity"), cell: sizeActivityCell },
      { label: tl("publisher2"), cell: (a) => html`${(a.publisher || "—")} · ${pageLink(a)}` },
      { label: tl("installedVia"), cell: (a) => html`${a.installedVia || "—"}<div>${foundInCell(a)}</div>` },
      { label: tl("location"), cell: locationCell },
    ],
    cardFoot: (a) => actionButton(a, "card"),
    empty: "Nothing matches these filters.",
  }).cards;
  return html`<div class="data-cards">${cards}</div>`;
}

function renderSources(scan) {
  const list = (scan.sources || []).filter((s) => s.id !== "hardware");
  fresh(list.length
    ? html`${tl("read")} ${list.map((s) => html`<span title="${s.where}">${s.label} <strong>${s.count}</strong></span>`).flatMap((x, i) => (i ? [" · ", x] : [x]))}`
    : "", $("sources"));
}

/** Filters for the unclaimed folders, by what the folder database says about them. */
const CAND_FILTERS = [
  ["leftover", "Leftovers", "Remains of something that is no longer installed: safe to remove."],
  ["cache", "Caches", "Only cached, temporary or log files: safe to clear, rebuilt when needed."],
  ["check", "Check first", "Your own files (saves, settings, servers) of something that seems to be gone."],
  ["unknown", "Not described yet", "Not in the folder database yet: decide from what is inside."],
];
const candMatches = (c, f) => f === "all" || (f === "gone" ? c.gone : f === "unknown" ? !c.about && !c.gone : !c.gone && c.about?.advice === f);

/** The folders no installed program claims, each with what it is, what removing it deletes, and what is inside. */
export function renderCandidates() {
  const q = state.filters.q.toLowerCase();
  const all = state.current.candidates.filter((c) => !q || `${c.name} ${c.about?.owner || ""} ${c.about?.what || ""} ${c.installLocation || ""}`.toLowerCase().includes(q));
  const f = state.candUi.filter;
  const cands = all.filter((c) => candMatches(c, f));
  $("candidates-count").textContent = `${all.length} item(s)`;
  fresh(CAND_FILTERS.map(([v, label, tip]) => {
    const n = all.filter((c) => candMatches(c, v)).length;
    return html`<button type="button" class="tab${n ? "" : " is-empty"}" role="tab" data-cand-filter="${v}" aria-selected="${f === v}" title="${tip}"><span>${label}</span> <span class="seg__count">${n}</span></button>`;
  }), $("cand-filter"));
  fresh(sortableTable({
    id: "candidates", rows: cands, sort: state.candUi.sort, caption: "Folders that no installed program claims", minWidth: 1000,
    empty: all.length ? "No folder matches this filter." : "No folders to review.",
    columns: [
      { key: "name", label: tl("folderOrEntry"), width: "15%", sort: (c) => c.name, tip: "The folder's name and where it is.", cell: (c) => html`<strong>${c.name}</strong><div class="xs muted">${c.area}</div>${c.inUseBy ? html`<div class="xs" title="${c.activityWhy}">${tl("inUse")} ${c.inUseBy}</div>` : ""}` },
      { key: "about", label: tl("whatItIsAndWhat"), width: "36%", sort: adviceRank, tip: "From the folder database (rules/folders.json), with its source. Sorted: safe to remove first.", cell: aboutHtml },
      { key: "inside", label: tl("inside"), width: "19%", sort: (c) => c.inside?.newest || "", tip: "What the folder holds now and when anything in it last changed. Sorted by that date.", cell: insideHtml },
      { key: "size", label: tl("size"), width: "8%", sort: (c) => c.sizeBytes ?? -1, tip: "How much space it takes.", cell: (c) => (c.sizeBytes != null ? html`<span class="size-val">${fmtBytes(c.sizeBytes)}</span>` : html`<span class="muted">—</span>`) },
      { key: "path", label: tl("fullPath"), width: "22%", sort: (c) => c.installLocation, tip: "The full path, or the registry key of an entry.", cell: (c) => pathHtml(c.installLocation || "") },
    ],
  }), $("candidates-host"));
  // Gone has its own table: those folders are not there any more, so they are not choices; it says why each went.
  const wasOpen = $("gone-panel")?.open;
  fresh(goneHtml(all.filter((c) => c.gone), state.history, state.goneSort), $("gone-host"));
  if (wasOpen && $("gone-panel")) $("gone-panel").open = true;
}

export function drawDetails() {
  const c = state.current;
  renderDetails($("details-host"), c?.scan || null, state.detailSort, { apps: c?.apps || [], candidates: c?.candidates || [], driverRules: state.driverRules });
}

/** Reads every clean-up run back from its log (server), for the history panel and the reasons things are gone. */
export async function loadHistory() {
  state.history = (await api("/api/history", { quiet: true }).catch(() => ({ runs: [] }))).runs || [];
}

// The history panel opens only when the user opens it, and stays as they left it when the page redraws.
export function renderHistory() {
  fresh(historyHtml(state.history, state.historySort, !!state.historyOpen, state.verify || {}), $("history-host"));
}
document.addEventListener("toggle", (e) => { if (/** @type {any} */ (e.target)?.id === "history-panel") state.historyOpen = /** @type {any} */ (e.target).open; }, true);

export function renderFilterControls() {
  fresh(html`
    <div class="filter-row">
      ${segmentHtml("status", tl("fl_status"), STATUS_SEGMENTS)}
      ${segmentHtml("activity", tl("fl_activity"), ACTIVITY_SEGMENTS)}
    </div>
    <div class="filter-row filter-row--end">
      <div class="filter-group"><span class="filter-label" id="lbl-show">${tl("showOnly")}</span>
        <div class="toggles" role="group" aria-labelledby="lbl-show">${toggleHtml()}</div></div>
      <div class="filter-group filter-group--actions">
        <button type="button" class="btn btn--ghost btn--sm" id="clear-filters" hidden title="${tl("removeEveryFilterAndThe")}">${tl("clearFilters")}</button>
      </div>
    </div>`, $("filters"));
}

// ---- Rendering: other views --------------------------------------------------------------------

export function renderProfileSelects() {
  const opts = state.profiles.map((p) => html`<option value="${p.id}">${p.machine}${p.computerName ? ` (${(p.computerName)})` : ""}</option>`);
  for (const id of ["pa", "pb"]) fresh(opts.length ? opts : html`<option value="">${tl("noProfilesYet")}</option>`, $(id));
  if (state.profiles.length) {
    $("pa").value = state.compareA || state.profiles[0].id;
    $("pb").value = state.compareB || (state.profiles[1]?.id ?? state.profiles[0].id);
  }
}

export function renderProfilesView() {
  renderProfiles($("profiles-host"), state.profiles);
  drawDetails();
}

let comparing = 0;
export async function renderCompareView() {
  const turn = ++comparing;
  if (state.profiles.length < 2) {
    fresh("", $("compare-summary"));
    fresh(html`<p class="empty">${tl("scanOrImportAtLeast")}</p>`, $("compare-body"));
    return;
  }
  $("compare-body").setAttribute("aria-busy", "true");
  if (!$("compare-body").children.length) fresh(html`<p class="empty">${tl("comparingTheTwoProfiles")}</p>`, $("compare-body"));
  const [a, b] = await Promise.all([api(`/api/profiles/${encodeURIComponent($("pa").value)}`), api(`/api/profiles/${encodeURIComponent($("pb").value)}`)])
    .finally(() => $("compare-body").removeAttribute("aria-busy"));
  if (turn !== comparing) return;
  const A = build(a), B = build(b);
  renderCompare($("compare-summary"), $("compare-body"), compareProfiles({ machine: a.machine, apps: A.apps }, { machine: b.machine, apps: B.apps }));
}

export function renderCleanupView() {
  const r = renderCleanup($("cleanup-host"), state.current, state.picks, state.cleanupUi);
  renderHistory();
  if (r?.tab) state.cleanupUi.tab = r.tab;
  updatePlanPanel();
  syncCleanupHead();
  setTimeout(() => syncTop(), 0);
}

/** The clean-up toolbar sticks under the header; the list's column titles stick under the toolbar. */
function syncCleanupHead() {
  const head = $("cu-head");
  document.documentElement.style.setProperty("--cu-head-h", `${head && getComputedStyle(head).position === "sticky" ? head.offsetHeight : 0}px`);
}
addEventListener("resize", syncCleanupHead);

/** The plan bar: how many steps, how much space they free, and which buttons can be used (a tooltip says why not). */
export function updatePlanPanel() {
  const n = state.picks.size;
  const lists = state.current ? cleanupLists(state.current) : { updates: [], uninstall: [], leftovers: [] };
  const chosen = [...lists.updates, ...lists.uninstall, ...lists.leftovers, ...(lists.system || [])].filter((e) => state.picks.has(`${e.action}:${e.key}`));
  const by = (a) => chosen.filter((e) => e.action === a).length;
  const freed = chosen.filter((e) => e.action !== "update").reduce((t, e) => t + (e.sizeBytes || 0), 0);
  $("cu-count").textContent = n
    ? `${n} step(s) chosen: ${[by("update") && `${by("update")} update(s)`, by("uninstall") && `${by("uninstall")} uninstall(s)`, (by("recycle") + by("unregister")) && `${by("recycle") + by("unregister")} leftover(s)`, (by("driver") + by("driver-remove") + by("service-off") + by("service-remove")) && `${by("driver") + by("driver-remove") + by("service-off") + by("service-remove")} driver/service step(s)`].filter(Boolean).join(", ")}`
    : "Nothing chosen yet. Tick programs and leftovers in the lists above.";
  $("cu-size").textContent = freed ? `Frees about ${fmtBytes(freed)} (folders go to the Recycle Bin first)` : "";
  const pickFirst = "Tick at least one program or leftover in the lists above first.";
  setEnabled($("cu-preview"), n > 0, pickFirst);
  setEnabled($("cu-run"), n > 0, pickFirst);
  setEnabled($("cu-copy"), !!state.script, n ? "Press Preview script first: then the script can be copied." : pickFirst);
  setEnabled($("cu-download"), !!state.script, n ? "Press Preview script first: then the script can be saved." : pickFirst);
}

export function renderCurrentView() {
  if (state.view === "apps") render();
  if (state.view === "compare") renderCompareView();
  if (state.view === "profiles") renderProfilesView();
  if (state.view === "cleanup") renderCleanupView();
  // The page's length changed: Back to top and To the bottom say again whether they can be used.
  setTimeout(() => syncTop(), 0);
}

/** Shows one view (each has a tab: Programs, Compare, Profiles, Clean up). */
export function showView(view) {
  state.view = view;
  document.querySelectorAll(".view").forEach((el) => el.classList.toggle("is-active", el.id === `view-${view}`));
  selectTab($("nav"), view);
  renderCurrentView();
}
