// App Inventory: the browser side, wired together. Data and logic live in js/core, drawing in js/ui and the shared
// layer; this file keeps the page state, decides what to draw, and connects the controls to the actions.
import { buildApps, buildTree, sortTree, containerIds, appsUnder, summarize, compareProfiles } from "./model.mjs";
import { initTheme, initTabs, initMenus, initPanels, selectTab, esc } from "/shared/js/ui.mjs";
import { dataView, mountDataView } from "/shared/js/kit.mjs";
import { treeTableHtml } from "/shared/js/tree-table.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { initTooltips, setTip } from "/shared/js/tooltip.mjs";
import { initFeedback, busy, withBusy, setEnabled, flash, jobsView } from "/shared/js/feedback.mjs";
import { $, setStatus, notify, download, localStamp } from "./ui/dom.mjs";
import { api, post, readRule, onServerState, checkServer, setHostedMessages } from "./ui/api.mjs";
import { matches, isFiltered, updateCounts, segmentHtml, toggleHtml, STATUS_SEGMENTS, ACTIVITY_SEGMENTS } from "./ui/filters.mjs";
import { COLUMNS } from "./ui/columns.mjs";
import { renderDetails } from "./ui/details.mjs";
import { renderProfiles, renderCompare } from "./ui/views.mjs";
import { renderCleanup, pickList, cleanupLists } from "./ui/cleanup.mjs";
import { sortableTable, nextSort } from "./ui/table.mjs";
import { aboutHtml, insideHtml, adviceRank } from "./ui/folders.mjs";
import { goneHtml, historyHtml } from "./ui/history.mjs";
import { programCell, statusBadge, activityBadge, sizeActivityCell, locationCell, pathHtml, foundInCell, pageLink, actionButton } from "./ui/cells.mjs";
import { latestCell } from "./ui/latest.mjs";
import { fmtBytes } from "./core/names.mjs";
import * as actions from "./ui/actions.mjs";

/** Groups with this many programs or fewer start open; bigger ones start closed. */
const OPEN_BY_DEFAULT_UP_TO = 15;

const state = {
  rules: null, families: null, brands: [], folderGroups: { known: [] }, publishers: null, expectedSizes: [], latestManual: [],
  enrich: {}, lookup: {}, overrides: {}, latestOverrides: {}, catalogue: {}, curated: {}, steamDetails: {},
  profiles: [], current: null, currentId: null, view: "apps",
  filters: { q: "", status: "", activity: "", builtIn: false, critical: false, updatable: false, superseded: false, twice: false },
  sort: { column: "name", dir: 1 },
  group: true,
  userOpen: new Set(), userClosed: new Set(),
  tree: [], open: new Set(), visible: [],
  compareA: null, compareB: null,
  picks: new Map(), cleanupUi: { q: "", filter: "all", lq: "", lfilter: "all", sort: {} }, script: "",
  folders: { entries: [] }, folderFacts: {}, candUi: { filter: "leftover", sort: null }, detailSort: {}, history: [], goneSort: null, historySort: null,
};

// ---- Data ----------------------------------------------------------------------------

async function loadReference() {
  const [rules, families, brands, folderGroups, publishers, curated, expected, latest, folders, enrich, lookup, overrides, latestOverrides, catalogue, steamDetails, folderFacts] = await Promise.all([
    readRule("rules/categories.json", { categories: [], fallback: "Other" }),
    readRule("rules/families.json", { families: [], superseded: [] }),
    readRule("rules/brands.json", { brands: [] }),
    readRule("rules/folder-groups.json", { known: [] }),
    readRule("rules/publishers.json", { aliases: {}, prefixes: [], exact: {} }),
    readRule("rules/curated.json", { apps: {} }),
    readRule("rules/expected-sizes.json", { entries: [] }),
    readRule("rules/latest-versions.json", { entries: [] }),
    readRule("rules/folders.json", { entries: [] }),
    api("/api/enrich").catch(() => ({})),
    api("/api/lookup").catch(() => ({})),
    api("/api/descriptions").catch(() => ({})),
    api("/api/latest-overrides").catch(() => ({})),
    api("/api/catalogue").catch(() => ({})),
    api("/api/steam").catch(() => ({})),
    api("/api/folder-facts").catch(() => ({})),
    loadHistory(),
    readRule("rules/drivers.json", { vendors: [], boards: [] }).then((r) => { state.driverRules = r; }),
    readRule("rules/twins.json", { entries: [] }).then((r) => { state.twinRules = r; }),
    readRule("rules/system-items.json", { entries: [], kinds: {} }).then((r) => { state.systemRules = r; }),
    api("/api/system-research", { quiet: true }).then((r) => { state.systemResearch = r || {}; }).catch(() => { state.systemResearch = {}; }),
  ]);
  Object.assign(state, {
    rules, families, brands: brands.brands || [], folderGroups, publishers, curated,
    expectedSizes: (expected.entries || []).map((e) => ({ ...e, checked: e.checked || expected.checked })),
    latestManual: (latest.entries || []).map((e) => ({ ...e, checked: e.checked || latest.checked })),
    enrich, lookup, overrides, latestOverrides, catalogue, steamDetails, folders, folderFacts,
  });
}

/** Builds the app list for one scan, with every dataset applied (the server builds the same for the clean-up). */
function build(scan) {
  const built = buildApps(scan, state.rules, {
    families: state.families, brands: state.brands, folderGroups: state.folderGroups, publishers: state.publishers,
    expectedSizes: state.expectedSizes, latestManual: state.latestManual, latestOverrides: state.latestOverrides,
    catalogue: state.catalogue, enrich: state.enrich, lookup: state.lookup, overrides: state.overrides,
    curated: state.curated, steamDetails: state.steamDetails, folders: state.folders, folderFacts: state.folderFacts,
  });
  return { scan, ...built, driverRules: state.driverRules, twinRules: state.twinRules, folderFacts: state.folderFacts, systemRules: state.systemRules, systemResearch: state.systemResearch };
}

async function loadProfiles() {
  state.profiles = await api("/api/profiles").catch(() => []);
  renderProfileSelects();
  renderProfilesView();
}

async function openProfile(id) {
  state.current = build(await api(`/api/profiles/${encodeURIComponent(id)}`));
  state.currentId = id;
  state.userOpen.clear();
  state.userClosed.clear();
  state.picks.clear();
  // The details panel (hardware, services) changes only with the profile, not with every filter click.
  drawDetails();
  renderCurrentView();
}

// ---- Tree and open state ---------------------------------------------------------------

/** Whether a group is open: the user's choice wins; otherwise small groups open, and every group opens while filtering. */
function isOpenNow(id, size, filtered) {
  if (state.userClosed.has(id)) return false;
  if (state.userOpen.has(id)) return true;
  return filtered || size <= OPEN_BY_DEFAULT_UP_TO;
}

/** The tree for the current filters and grouping, sorted, with what is open and the order the programs appear in. */
function computeView() {
  const cur = state.current;
  const filtered = cur.apps.filter((a) => matches(a, state.filters));
  const liveGroups = state.group ? cur.groups.filter((g) => filtered.some((a) => a.groupId === g.id)) : [];
  const liveBrands = state.group ? cur.brands.filter((b) => filtered.some((a) => a.brandId === b.id)) : [];
  const tree = buildTree(filtered, { groups: liveGroups, brands: liveBrands });
  sortTree(tree, state.sort.column, state.sort.dir);
  const filteredNow = isFiltered(state.filters);
  const sizes = new Map();
  const walk = (nodes) => nodes.forEach((n) => { if (n.children) { sizes.set(n.id, appsUnder(n).length); walk(n.children); } });
  walk(tree);
  state.tree = tree;
  state.open = new Set(containerIds(tree).filter((id) => isOpenNow(id, sizes.get(id), filteredNow)));
  state.visible = tree.flatMap((n) => appsUnder(n));
  return { filtered };
}

// ---- Rendering: programs --------------------------------------------------------------------

function render() {
  if (!state.current) {
    $("table-host").innerHTML = `<p class="empty">No profile loaded. Click Scan this PC, or import a scan in Profiles.</p>`;
    $("candidates-host").innerHTML = `<p class="empty">No profile loaded.</p>`;
    $("summary").textContent = "";
    setEnabled($("update-all"), false, "Scan this PC first: then the programs with an update can be updated here.");
    setLabel($("update-all"), "Update all (0)");
    $("sources").innerHTML = "";
    $("profile-text").textContent = "No profile loaded.";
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
  $("table-host").innerHTML = filtered.length
    ? treeTableHtml({
        tree: state.tree, open: state.open, columns: COLUMNS, sort: state.sort, label: "Installed programs, grouped",
        cell: (c, app, ctx) => c.cell(app, ctx),
        groupCell: (c, node, ctx) => c.group(node, summaryOf(node), ctx),
      }) + cardsHtml(state.visible)
    : `<p class="empty">Nothing matches these filters. <button type="button" class="btn btn--ghost btn--sm" data-clear title="Show every program again">Clear filters</button></p>`;

  updateCounts(cur.apps, state.filters);
  const sized = filtered.filter((a) => a.sizeBytes != null);
  const total = sized.reduce((t, a) => t + a.sizeBytes, 0);
  $("summary").textContent = `${filtered.length} of ${cur.apps.length} programs shown`
    + (state.group ? ` · ${cur.groups.length} groups, ${cur.brands.length} companies` : "")
    + (sized.length ? ` · ${fmtBytes(total)} in total (${sized.length} with a known size)` : "");
  renderListTools();
  $("profile-text").textContent = `${cur.scan.machine}${cur.scan.computerName ? ` · ${cur.scan.computerName}` : ""} · scanned ${new Date(cur.scan.scannedAt).toLocaleString()} · ${cur.scan.os || ""}${cur.scan.wingetOk ? "" : " · winget not found"}`;
  renderSources(cur.scan);
  renderCandidates();
}

/** The tools at the top of the list: grouped or flat, and open or close every group (only while grouped). */
function renderListTools() {
  document.querySelectorAll("[data-group-mode]").forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.groupMode === "on") === state.group)));
  const ids = state.group ? containerIds(state.tree) : [];
  const openCount = ids.filter((id) => state.open.has(id)).length;
  const none = !state.group ? "The flat list has no groups. Choose Grouped first." : "No groups in what is shown now.";
  setEnabled($("expand-all"), ids.length > 0 && openCount < ids.length, ids.length ? "Every group is already open." : none);
  setEnabled($("collapse-all"), ids.length > 0 && openCount > 0, ids.length ? "Every group is already closed." : none);
}

/** Changes a button's text, unless it is busy right now (it gets its own text back when it is done). */
function setLabel(btn, text) {
  if (btn.getAttribute("aria-busy") !== "true" && btn.textContent !== text) btn.textContent = text;
}

/** The programs as cards: the same values as the table, arranged for a narrow window or a phone. */
function cardsHtml(apps) {
  const cards = dataView({
    columns: [], rows: apps, rowKey: (a) => a.key,
    cardTitle: (a) => `${programCell(a, a.name)}${a.groupName ? `<div class="xs muted">${esc(a.brandName ? `${a.brandName} · ` : "")}${esc(a.groupName)}</div>` : ""}`,
    cardMeta: [
      { label: "Installed", cell: (a) => esc(a.version || "—") },
      { label: "Latest", cell: (a) => `${latestCell(a, { scope: "card" })} ${statusBadge(a)}` },
      { label: "Size and activity", cell: sizeActivityCell },
      { label: "Publisher", cell: (a) => `${esc(a.publisher || "—")} · ${pageLink(a)}` },
      { label: "Installed via", cell: (a) => `${esc(a.installedVia || "—")}<div>${foundInCell(a)}</div>` },
      { label: "Location", cell: locationCell },
    ],
    cardFoot: (a) => actionButton(a, "card"),
    empty: "Nothing matches these filters.",
  }).cards;
  return `<div class="data-cards">${cards}</div>`;
}

function renderSources(scan) {
  const list = (scan.sources || []).filter((s) => s.id !== "hardware");
  $("sources").innerHTML = list.length
    ? `Read: ${list.map((s) => `<span title="${esc(s.where)}">${esc(s.label)} <strong>${s.count}</strong></span>`).join(" · ")}`
    : "";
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
function renderCandidates() {
  const q = state.filters.q.toLowerCase();
  const all = state.current.candidates.filter((c) => !q || `${c.name} ${c.about?.owner || ""} ${c.about?.what || ""} ${c.installLocation || ""}`.toLowerCase().includes(q));
  const f = state.candUi.filter;
  const cands = all.filter((c) => candMatches(c, f));
  const described = all.filter((c) => c.about).length;
  $("candidates-count").textContent = `${all.length} item(s)`;
  $("cand-filter").innerHTML = CAND_FILTERS.map(([v, label, tip]) => {
    const n = all.filter((c) => candMatches(c, v)).length;
    return `<button type="button" class="tab${n ? "" : " is-empty"}" role="tab" data-cand-filter="${v}" aria-selected="${f === v}" title="${esc(tip)}"><span>${esc(label)}</span> <span class="seg__count">${n}</span></button>`;
  }).join("");
  $("candidates-host").innerHTML = sortableTable({
    id: "candidates", rows: cands, sort: state.candUi.sort, caption: "Folders that no installed program claims", minWidth: 1000,
    empty: all.length ? "No folder matches this filter." : "No folders to review.",
    columns: [
      { key: "name", label: "Folder or entry", width: "15%", sort: (c) => c.name, tip: "The folder's name and where it is.", cell: (c) => `<strong>${esc(c.name)}</strong><div class="xs muted">${esc(c.area)}</div>${c.inUseBy ? `<div class="xs" title="${esc(c.activityWhy)}">In use: ${esc(c.inUseBy)}</div>` : ""}` },
      { key: "about", label: "What it is, and what removing it deletes", width: "36%", sort: adviceRank, tip: "From the folder database (rules/folders.json), with its source. Sorted: safe to remove first.", cell: aboutHtml },
      { key: "inside", label: "Inside", width: "19%", sort: (c) => c.inside?.newest || "", tip: "What the folder holds now and when anything in it last changed. Sorted by that date.", cell: insideHtml },
      { key: "size", label: "Size", width: "8%", sort: (c) => c.sizeBytes ?? -1, tip: "How much space it takes.", cell: (c) => (c.sizeBytes != null ? `<span class="size-val">${esc(fmtBytes(c.sizeBytes))}</span>` : `<span class="muted">—</span>`) },
      { key: "path", label: "Full path", width: "22%", sort: (c) => c.installLocation, tip: "The full path, or the registry key of an entry.", cell: (c) => pathHtml(c.installLocation || "") },
    ],
  });
  // Gone has its own table: those folders are not there any more, so they are not choices; it says why each went.
  const wasOpen = document.getElementById("gone-panel")?.open;
  $("gone-host").innerHTML = goneHtml(all.filter((c) => c.gone), state.history, state.goneSort);
  if (wasOpen && $("gone-panel")) $("gone-panel").open = true;
}

function drawDetails() {
  const c = state.current;
  renderDetails($("details-host"), c?.scan || null, state.detailSort, { apps: c?.apps || [], candidates: c?.candidates || [], driverRules: state.driverRules });
}

/** Installs a driver update (Windows Update, or a vendor's tool with winget) in a visible PowerShell window. */
async function updateDriver(btn) {
  const name = btn.dataset.driverName;
  const wu = btn.dataset.driverKey.startsWith("driver:wu:");
  const ok = await ask({ title: `Update ${name}?`, text: wu ? "Windows Update downloads and installs it, with administrator rights (Windows asks once). A restart may be needed." : `winget installs or updates ${name} (administrator rights; Windows asks once). Open it afterwards: it finds and installs the drivers it covers.`, ok: "Open the script" });
  if (!ok) return;
  await withBusy(btn, "Opening…", async () => {
    await post("/api/cleanup/run", { profile: state.currentId, items: [{ key: btn.dataset.driverKey, action: "driver" }], noRestorePoint: false });
    pollJobsSoon();
    notify(`Opened in a PowerShell window: ${name}. Rescan afterwards to see the new version.`, "good", { action: { label: "Rescan now", run: () => ctx.rescan() } });
  }).catch((e) => notify(`Could not start it: ${e.message}`, "bad"));
}

/** Turns a startup item off or on: a one-step script in a visible PowerShell window (Task Manager's switch). */
async function switchStartup(btn) {
  const off = btn.dataset.startupAction === "startup-off";
  const name = btn.dataset.startupName;
  const ok = await ask({ title: `${off ? "Turn off" : "Turn on"} ${name} at startup?`, text: off ? `${name} stays installed, but no longer starts when you sign in. You can turn it on again here or in Task Manager > Startup apps.` : `${name} starts again when you sign in.`, ok: off ? "Turn off" : "Turn on" });
  if (!ok) return;
  await withBusy(btn, off ? "Turning off…" : "Turning on…", async () => {
    const res = await post("/api/cleanup/run", { profile: state.currentId, items: [{ key: btn.dataset.startupKey, action: btn.dataset.startupAction }], noRestorePoint: true });
    pollJobsSoon();
    notify(`Opened in a PowerShell window: ${off ? "turning off" : "turning on"} ${name}. Rescan to see it here.`, "good", { action: { label: "Rescan now", run: () => ctx.rescan() } });
    return res;
  }).catch((e) => notify(`Could not ${off ? "turn off" : "turn on"} ${name}: ${e.message}`, "bad"));
}

/** One script that looks for and installs the newest version of every driver (restore point first). */
async function updateAllDrivers(btn) {
  const infs = btn.dataset.driversAll.split(",").filter(Boolean);
  const ok = await ask({ title: `Find and install the newest drivers (${infs.length})?`, text: "A PowerShell window opens with administrator rights (Windows asks once) and makes a restore point. For each driver: Windows Update, then the Microsoft Update Catalog, then the vendor's tool. Only versions newer than the installed one are installed; a restart may be needed.", ok: "Open the script" });
  if (!ok) return;
  await withBusy(btn, "Opening…", async () => {
    await post("/api/cleanup/run", { profile: state.currentId, items: infs.map((inf) => ({ key: `driver:best:${inf}`, action: "driver" })) });
    pollJobsSoon();
    notify(`Opened in a PowerShell window: checking ${infs.length} drivers. Rescan afterwards to see the new versions.`, "good", { action: { label: "Rescan now", run: () => ctx.rescan() } });
  }).catch((e) => notify(`Could not start it: ${e.message}`, "bad"));
}

/** Reads every clean-up run back from its log (server), for the history panel and the reasons things are gone. */
async function loadHistory() {
  state.history = (await api("/api/history", { quiet: true }).catch(() => ({ runs: [] }))).runs || [];
}

// The history panel opens only when the user opens it, and stays as they left it when the page redraws.
function renderHistory() {
  $("history-host").innerHTML = historyHtml(state.history, state.historySort, !!state.historyOpen);
}
document.addEventListener("toggle", (e) => { if (e.target?.id === "history-panel") state.historyOpen = e.target.open; }, true);

function renderFilterControls() {
  $("filters").innerHTML = `
    <div class="filter-row">
      ${segmentHtml("status", "Latest status", STATUS_SEGMENTS)}
      ${segmentHtml("activity", "Folder activity", ACTIVITY_SEGMENTS)}
    </div>
    <div class="filter-row filter-row--end">
      <div class="filter-group"><span class="filter-label" id="lbl-show">Show only</span>
        <div class="toggles" role="group" aria-labelledby="lbl-show">${toggleHtml()}</div></div>
      <div class="filter-group filter-group--actions">
        <button type="button" class="btn btn--ghost btn--sm" id="clear-filters" hidden title="Remove every filter and the search">Clear filters</button>
      </div>
    </div>`;
}

// ---- Rendering: other views --------------------------------------------------------------------

function renderProfileSelects() {
  const opts = state.profiles.map((p) => `<option value="${esc(p.id)}">${esc(p.machine)}${p.computerName ? ` (${esc(p.computerName)})` : ""}</option>`).join("");
  for (const id of ["pa", "pb"]) $(id).innerHTML = opts || `<option value="">No profiles yet</option>`;
  if (state.profiles.length) {
    $("pa").value = state.compareA || state.profiles[0].id;
    $("pb").value = state.compareB || (state.profiles[1]?.id ?? state.profiles[0].id);
  }
}

function renderProfilesView() {
  renderProfiles($("profiles-host"), state.profiles);
  drawDetails();
}

async function renderCompareView() {
  if (state.profiles.length < 2) {
    $("compare-summary").innerHTML = "";
    $("compare-body").innerHTML = `<p class="empty">Scan or import at least two profiles to compare. Import a scan from another PC in Profiles.</p>`;
    return;
  }
  $("compare-body").setAttribute("aria-busy", "true");
  if (!$("compare-body").children.length) $("compare-body").innerHTML = `<p class="empty">Comparing the two profiles…</p>`;
  const [a, b] = await Promise.all([api(`/api/profiles/${encodeURIComponent($("pa").value)}`), api(`/api/profiles/${encodeURIComponent($("pb").value)}`)])
    .finally(() => $("compare-body").removeAttribute("aria-busy"));
  const A = build(a), B = build(b);
  renderCompare($("compare-summary"), $("compare-body"), compareProfiles({ machine: a.machine, apps: A.apps }, { machine: b.machine, apps: B.apps }));
}

function renderCleanupView() {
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
function updatePlanPanel() {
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

function renderCurrentView() {
  if (state.view === "apps") render();
  if (state.view === "compare") renderCompareView();
  if (state.view === "profiles") renderProfilesView();
  if (state.view === "cleanup") renderCleanupView();
  // The page's length changed: Back to top and To the bottom say again whether they can be used.
  setTimeout(() => syncTop(), 0);
}

/** Shows one view (each has a tab: Programs, Compare, Profiles, Clean up). */
function showView(view) {
  state.view = view;
  document.querySelectorAll(".view").forEach((el) => el.classList.toggle("is-active", el.id === `view-${view}`));
  selectTab($("nav"), view);
  renderCurrentView();
}

// ---- Actions context ---------------------------------------------------------------------

const ctx = {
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
};

// ---- Clean-up actions -----------------------------------------------------------------------

async function previewScript() {
  const r = await withBusy($("cu-preview"), "Building…", () => post("/api/cleanup/plan", { profile: state.currentId, items: pickList(state.picks) }));
  state.script = r.script;
  $("cu-script-tile").hidden = false;
  $("cu-script").textContent = r.script;
  $("cu-rejected").innerHTML = r.rejected.map((x) => `<li>${esc(x.name || x.key)}: ${esc(x.reason)}</li>`).join("");
  $("cu-msg").textContent = `${r.steps.length} step(s) in the script${r.rejected.length ? `, ${r.rejected.length} left out (listed here)` : ""}. Read it before you run it.`;
  updatePlanPanel();
  $("cu-script-tile").scrollIntoView({ block: "start" });
  return r;
}

/** Builds the script, shows every step in a dialog, and opens it in a PowerShell window when you confirm. */
async function runScript() {
  const btn = $("cu-run");
  const done = busy(btn, "Preparing…");
  try {
    $("cu-msg").textContent = "Building the script…";
    const r = await previewScript();
    if (!r.steps.length) { $("cu-msg").textContent = "Nothing to run: none of the choices is allowed (see below)."; return; }
    const dry = $("cu-dry").checked;
    const restore = $("cu-restore").checked;
    const reinstall = $("cu-reinstall").checked;
    const removals = r.steps.filter((s) => s.action !== "update").length;
    const yes = await ask({
      title: `Run ${r.steps.length} step(s) in a PowerShell window?`,
      list: r.steps.map((s) => `${s.name}: ${s.note}`),
      note: dry
        ? "Dry run: the window shows every step, and nothing on this PC changes."
        : `${removals || restore ? `Windows asks once for administrator rights${restore ? " (a restore point is made first)" : ""}; ` : ""}${removals ? "uninstallers may open, follow their steps; folders go to the Recycle Bin. " : ""}Updates run as you after that.${reinstall ? " An update that needs a reinstall uninstalls the old version first." : ""} The progress shows under the header.`,
      ok: dry ? "Show the dry run" : "Run in PowerShell",
      tone: dry ? "primary" : "danger",
    });
    if (!yes) { $("cu-msg").textContent = "Not run. Nothing changed."; return; }
    if (state.mode === "hosted") {
      const kit = await downloadScript(pickList(state.picks), { dryRun: dry, noRestorePoint: !restore, allowReinstall: reinstall, name: "cleanup" });
      $("cu-msg").textContent = `Downloaded the script (${kit.steps} step(s)). Run it on the PC with a right-click, Run with PowerShell; its progress shows under the header.`;
      return;
    }
    const res = await post("/api/cleanup/run", { profile: state.currentId, items: pickList(state.picks), dryRun: dry, noRestorePoint: !restore, allowReinstall: reinstall });
    pollJobsSoon();
    $("cu-msg").textContent = `Opened in a PowerShell window (${res.steps} step(s)${res.dryRun ? ", dry run" : ""}). The script is saved as ${res.file}. When it finishes, press Rescan this PC.`;
    notify(res.dryRun
      ? `The dry run is open in a PowerShell window: ${res.steps} step(s) shown, nothing changes.`
      : `The clean-up is running in a PowerShell window (${res.steps} step(s)). When it finishes, rescan this PC.`, res.dryRun ? "info" : "good",
    res.dryRun ? {} : { action: { label: "Rescan now", run: () => ctx.rescan() }, timeout: 12000 });
  } finally {
    done();
    updatePlanPanel();
  }
}

// ---- Long jobs: the progress panel under the header ---------------------------------------------

const jobs = jobsView($("jobs"));
const scanButtons = () => [$("scan-btn"), $("rescan-btn")];
let jobsTimer = 0;
let scanBusyEnds = null;
let localScan = false;
const localJobs = new Set();

/** A scan started from this page: its own toast says when it is saved, so the panel's end needs no second one. */
async function startScan() {
  // Hosted on a domain: the scan runs on the PC through a one-line command (the progress panel follows it).
  if (state.mode === "hosted") return actions.scanKit(ctx);
  localScan = true;
  try { await actions.scanNow(ctx, scanButtons()); } finally { localScan = false; }
}

/**
 * Hosted on a domain: an update or clean-up is a script to download and run on the PC. It reports its steps and
 * results back, so the progress panel and the messages work as when App Inventory runs on the PC itself.
 */
async function downloadScript(items, { dryRun = false, noRestorePoint = false, allowReinstall = false, name = "cleanup" } = {}) {
  const r = await post("/api/cleanup/kit", { profile: state.currentId, items, dryRun, noRestorePoint, allowReinstall });
  const file = `app-inventory-${name}-${localStamp()}.ps1`;
  download(file, "﻿" + r.script, "text/plain;charset=utf-8");
  pollJobsSoon();
  notify(`Saved ${file} (${r.steps} step(s)). On the PC, right-click it and choose Run with PowerShell; its progress and results show here.`, "info", { timeout: 15000 });
  return r;
}

/** Asks the server what is running and draws it. Fast while something runs, slow when nothing does. */
async function pollJobs() {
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
  jobsTimer = setTimeout(pollJobs, live ? 1000 : busyNow ? 1500 : 8000);
}
function pollJobsSoon() { clearTimeout(jobsTimer); jobsTimer = setTimeout(pollJobs, 400); }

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
    notify(`${j.title}. ${j.note || ""}`.trim(), ok ? "good" : "bad", { action: { label: "Rescan now", run: () => ctx.rescan() }, timeout: ok ? 12000 : 0 });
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
    } else if (j.state === "done") notify(`${j.title}.`, "good", { action: { label: "Show it", run: async () => { if (state.profiles[0]) { await openProfile(state.profiles[0].id); showView("apps"); } } } });
    else notify(`${j.title}. ${j.note || ""}`.trim(), "bad");
  }
}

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
  searchTimer = setTimeout(() => { state.filters.q = e.target.value.trim(); render(); }, 120);
});
// "/" anywhere jumps to the search box (as on GitHub and most sites); not while typing in another field.
document.addEventListener("keydown", (e) => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input, textarea, select, [contenteditable]")) return;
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
const header = document.querySelector(".topbar");
const syncHeader = () => {
  const sticky = getComputedStyle(header).position === "sticky";
  document.documentElement.style.setProperty("--stick-top", `${sticky ? header.offsetHeight : 0}px`);
};
new ResizeObserver(syncHeader).observe(header);
addEventListener("resize", syncHeader);
syncHeader();
// Back to top and to the bottom: always in the header; at either end the button says so instead of doing nothing.
const syncTop = () => {
  const atTop = scrollY < 120;
  const atBottom = scrollY + innerHeight >= document.documentElement.scrollHeight - 120;
  header.classList.toggle("is-scrolled", !atTop);
  setEnabled($("top-btn"), !atTop, "You are at the top of the page.");
  setEnabled($("bottom-btn"), !atBottom, "You are at the bottom of the page.");
};
addEventListener("scroll", syncTop, { passive: true });
addEventListener("resize", syncTop);
new ResizeObserver(syncTop).observe(document.body);
syncTop();
const toTop = () => { scrollTo({ top: 0 }); $("nav").querySelector('[aria-selected="true"]')?.focus({ preventScroll: true }); };
const toBottom = () => scrollTo({ top: document.documentElement.scrollHeight });
$("top-btn").addEventListener("click", toTop);
$("bottom-btn").addEventListener("click", toBottom);
document.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  if (e.key === "Home") { e.preventDefault(); toTop(); }
  if (e.key === "End") { e.preventDefault(); toBottom(); }
});
$("import-btn").addEventListener("click", () => $("import").click());
$("import").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  await withBusy($("import-btn"), "Importing…", async () => {
    try {
      const saved = await post("/api/profiles", JSON.parse(await file.text()));
      await loadProfiles();
      await openProfile(saved.id);
      notify(`Imported "${saved.machine}". Its programs are in the Programs tab.`, "good", { action: { label: "Show it", run: () => showView("apps") } });
    } catch (err) {
      notify(err instanceof SyntaxError ? `${file.name} is not a JSON file from App Inventory.` : err.message, "bad");
    }
  });
  e.target.value = "";
});
$("pa").addEventListener("change", (e) => { state.compareA = e.target.value; renderCompareView(); });
$("pb").addEventListener("change", (e) => { state.compareB = e.target.value; renderCompareView(); });

$("cu-preview").addEventListener("click", () => previewScript().catch((err) => { $("cu-msg").textContent = err.message; notify(err.message, "bad"); }));
$("cu-run").addEventListener("click", () => runScript().catch((err) => { $("cu-msg").textContent = err.message; notify(err.message, "bad"); }));
$("cu-copy").addEventListener("click", async (e) => {
  try {
    await navigator.clipboard.writeText(state.script);
    flash(e.currentTarget, "Copied");
    $("cu-msg").textContent = "Copied. Paste it into a .ps1 file to run it.";
  } catch {
    $("cu-msg").textContent = "Copy was blocked by the browser. Use Download instead.";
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
  pickAnchor = null;
  renderCleanupView();
  document.querySelector(`[data-cu-tab="${tab}"]`)?.focus();
}
// The arrow keys, Home and End move between the clean-up tabs (as in the page's main tabs).
document.addEventListener("keydown", (e) => {
  const btn = e.target.closest?.("[data-cu-tab]");
  if (!btn) return;
  const tabs = [...document.querySelectorAll("[data-cu-tab]")];
  const i = tabs.indexOf(btn);
  const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  showCleanupTab(tabs[(next + tabs.length) % tabs.length].dataset.cuTab);
});

// ---- Selecting in the clean-up lists ------------------------------------------------------------
// Like a file manager: a click on a row selects it (or clears it), Shift+click selects everything between the last
// row you clicked and this one, and pressing the mouse button on a row and moving over others selects them all (or
// clears them all, when the first row was selected). The keyboard works on the check boxes (Tab, Space).

/** Sets one row's choice (box, row colour and the plan) without redrawing the list. */
function setPick(row, on) {
  const box = row?.querySelector("[data-pick-key]");
  if (!box) return false;
  const id = `${box.dataset.pickAction}:${box.dataset.pickKey}`;
  if (box.checked === on && state.picks.has(id) === on) return false;
  box.checked = on;
  row.classList.toggle("is-picked", on);
  if (on) state.picks.set(id, { key: box.dataset.pickKey, action: box.dataset.pickAction });
  else state.picks.delete(id);
  return true;
}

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
  const tab = document.querySelector(".cu-table")?.dataset.list;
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

const pickRows = () => [...document.querySelectorAll(".cu-table .pick-row")];
let pickAnchor = null;     // the row index Shift+click selects from
let drag = null;           // { on, last, moved } while the mouse button is down on the list
let pointerPicked = false; // the mouse already did what the following click would do

document.addEventListener("pointerdown", (e) => {
  const row = e.target.closest(".cu-table .pick-row");
  if (!row || e.pointerType !== "mouse" || e.button !== 0) return;
  if (e.target.closest("a, button, summary, details, select, textarea, input:not([data-pick-key])")) return;
  const rows = pickRows();
  const i = rows.indexOf(row);
  const on = !row.querySelector("[data-pick-key]")?.checked;
  e.preventDefault(); // no text selection while selecting rows
  pointerPicked = true;
  if (e.shiftKey && pickAnchor != null && rows[pickAnchor]) {
    const [a, b] = pickAnchor < i ? [pickAnchor, i] : [i, pickAnchor];
    for (let k = a; k <= b; k++) setPick(rows[k], on);
    picksChanged();
    return;
  }
  setPick(row, on);
  pickAnchor = i;
  drag = { on, last: i, moved: false };
  document.body.classList.add("is-picking");
  picksChanged();
});

document.addEventListener("pointerover", (e) => {
  if (!drag) return;
  if (!(e.buttons & 1)) { endDrag(); return; }
  const row = e.target.closest(".cu-table .pick-row");
  if (!row) return;
  const rows = pickRows();
  const i = rows.indexOf(row);
  if (i < 0 || i === drag.last) return;
  // Every row between the last one and this one, so a fast move skips none.
  const [a, b] = drag.last < i ? [drag.last, i] : [i, drag.last];
  let changed = false;
  for (let k = a; k <= b; k++) changed = setPick(rows[k], drag.on) || changed;
  drag.last = i;
  drag.moved = true;
  if (changed) picksChanged();
});

function endDrag() {
  // The click that follows the release (same task) still sees pointerPicked; anything later does not.
  if (pointerPicked) setTimeout(() => { pointerPicked = false; }, 0);
  if (!drag) return;
  if (drag.moved) pickAnchor = drag.last;
  drag = null;
  document.body.classList.remove("is-picking");
}
addEventListener("pointerup", endDrag);
addEventListener("blur", endDrag);

// The click that follows a mouse press is already handled; a tap (touch, pen) or Space on a box toggles here.
document.addEventListener("click", (e) => {
  const row = e.target.closest(".cu-table .pick-row");
  if (!row) return;
  if (pointerPicked) {
    pointerPicked = false;
    if (e.target.matches("[data-pick-key]")) e.preventDefault(); // the box keeps the state the press gave it
    return;
  }
  pointerPicked = false;
  if (e.target.matches("[data-pick-key]") || e.target.closest("a, button, summary, details, label")) return;
  const box = row.querySelector("[data-pick-key]");
  if (box) { setPick(row, !box.checked); pickAnchor = pickRows().indexOf(row); picksChanged(); }
});

// Space on a focused box (keyboard): the box changes by itself; the plan follows.
document.addEventListener("change", (e) => {
  const box = e.target.closest(".cu-table [data-pick-key]");
  if (!box) return;
  const row = box.closest(".pick-row");
  const id = `${box.dataset.pickAction}:${box.dataset.pickKey}`;
  if (box.checked) state.picks.set(id, { key: box.dataset.pickKey, action: box.dataset.pickAction });
  else state.picks.delete(id);
  row?.classList.toggle("is-picked", box.checked);
  pickAnchor = pickRows().indexOf(row);
  picksChanged();
});


let cuTimer = 0;
document.addEventListener("input", (e) => {
  const field = { "cu-q": "q", "cu-lq": "lq" }[e.target.id];
  if (!field) return;
  clearTimeout(cuTimer);
  cuTimer = setTimeout(() => {
    state.cleanupUi[field] = e.target.value;
    renderCleanupView();
    const q = $(e.target.id); q.focus(); q.setSelectionRange(q.value.length, q.value.length);
  }, 200);
});

document.addEventListener("submit", (e) => {
  const form = e.target.closest("[data-latest-form]");
  if (!form) return;
  e.preventDefault();
  actions.saveLatestSource(ctx, form);
});

document.addEventListener("click", async (e) => {
  const t = e.target;
  const sort = t.closest("[data-sort]");
  if (sort) {
    const col = sort.dataset.sort;
    state.sort = state.sort.column === col ? { column: col, dir: -state.sort.dir } : { column: col, dir: 1 };
    render();
    return;
  }
  const seg = t.closest("[data-seg] .seg__btn");
  if (seg) { state.filters[seg.closest("[data-seg]").dataset.seg] = seg.dataset.value; render(); return; }
  const tog = t.closest("[data-toggle]");
  if (tog) { const k = tog.dataset.toggle; state.filters[k] = !state.filters[k]; render(); return; }
  const node = t.closest("[data-toggle-node]");
  if (node) {
    const id = node.dataset.toggleNode;
    if (state.open.has(id)) { state.userClosed.add(id); state.userOpen.delete(id); }
    else { state.userOpen.add(id); state.userClosed.delete(id); }
    render();
    return;
  }
  const cuTab = t.closest("[data-cu-tab]");
  if (cuTab) { showCleanupTab(cuTab.dataset.cuTab); return; }
  const cuFilter = t.closest("[data-cu-filter]");
  if (cuFilter) { state.cleanupUi.filter = cuFilter.dataset.cuFilter; renderCleanupView(); return; }
  const lFilter = t.closest("[data-cu-lfilter]");
  if (lFilter) { state.cleanupUi.lfilter = lFilter.dataset.cuLfilter; renderCleanupView(); return; }
  const stBtn = t.closest("[data-startup-key]");
  if (stBtn) { switchStartup(stBtn); return; }
  const allDrv = t.closest("[data-drivers-all]");
  if (allDrv) { updateAllDrivers(allDrv); return; }
  const twinBtn = t.closest("[data-twin-remove]");
  if (twinBtn) { const key = twinBtn.dataset.twinRemove; state.picks.set(`uninstall:${key}`, { key, action: "uninstall" }); renderCleanupView(); setStatus("Uninstall added to the plan."); return; }
  const drvBtn = t.closest("[data-driver-key]");
  if (drvBtn) { updateDriver(drvBtn); return; }
  const candFilter = t.closest("[data-cand-filter]");
  if (candFilter) { state.candUi.filter = candFilter.dataset.candFilter; renderCandidates(); return; }
  // Column titles of the clean-up lists and the folder list (sizes start with the largest).
  const tsort = t.closest("[data-table-sort]");
  if (tsort) {
    const table = tsort.dataset.tableSort;
    const key = tsort.dataset.key;
    if (table.startsWith("d-")) { state.detailSort[table] = nextSort(state.detailSort[table], key, { descFirst: ["count"] }); drawDetails(); }
    else if (table === "gone") { state.goneSort = nextSort(state.goneSort, key, { descFirst: ["size", "why"] }); renderCandidates(); }
    else if (table === "history") { state.historySort = nextSort(state.historySort, key, { descFirst: ["at", "result"] }); renderHistory(); }
    else if (table === "candidates") { state.candUi.sort = nextSort(state.candUi.sort, key, { descFirst: ["size", "inside"] }); renderCandidates(); }
    else { state.cleanupUi.sort[table] = nextSort(state.cleanupUi.sort[table], key, { descFirst: ["size", "inside"] }); renderCleanupView(); }
    document.querySelector(`[data-table-sort="${table}"][data-key="${key}"]`)?.focus();
    return;
  }
  const all = t.closest("[data-pick-all], [data-pick-none]");
  if (all) {
    if (all.dataset.pickAll) {
      // Choose all: every item shown now (the search and filter apply).
      // Rows marked Careful (a driver or service the PC needs) are never chosen in bulk: tick those one by one.
      document.querySelector(`[data-list="${all.dataset.pickAll}"]`)?.querySelectorAll("[data-pick-key]:not([data-risky])").forEach((box) => {
        state.picks.set(`${box.dataset.pickAction}:${box.dataset.pickKey}`, { key: box.dataset.pickKey, action: box.dataset.pickAction });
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
  if (t.closest("#clear-filters, [data-clear]")) { clearFilters(); return; }
  const mode = t.closest("[data-group-mode]");
  if (mode) { state.group = mode.dataset.groupMode === "on"; render(); return; }
  if (t.closest("#expand-all")) { state.userOpen = new Set(containerIds(state.tree)); state.userClosed.clear(); render(); return; }
  if (t.closest("#collapse-all")) { state.userClosed = new Set(containerIds(state.tree)); state.userOpen.clear(); render(); return; }
  const exp = t.closest("[data-export]");
  if (exp) { actions.exportShown(ctx, exp.dataset.export); $("export-menu").open = false; return; }
  const up = t.closest("[data-update]");
  if (up) { await actions.runUpdates(ctx, [up.dataset.update], `Update ${up.dataset.name}?`, up); return; }
  const ed = t.closest("[data-edit]");
  if (ed) { await actions.editDescription(ctx, ed.dataset.edit); return; }
  const open = t.closest("[data-open]");
  if (open) {
    await withBusy(open, "Opening…", async () => {
      // The list itself changing is the answer here, so only the status line notes it (no message box).
      try { await openProfile(open.dataset.open); showView("apps"); setStatus(`Showing ${state.current?.scan.machine || "the profile"}.`); }
      catch (err) { notify(err.message, "bad"); }
    });
    return;
  }
  const del = t.closest("[data-del]");
  if (del && await ask({ title: "Delete this profile?", text: "The profile leaves the list. Its scan history in data/scans is kept.", ok: "Delete profile", tone: "danger" })) {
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
  else retryTimer = setInterval(checkServer, 5000);
});
$("offline-retry").addEventListener("click", async (e) => {
  const ok = await withBusy(e.currentTarget, "Checking…", () => checkServer());
  if (!ok) notify("The server is still not running. Start \"Start App Inventory.cmd\", then press Check again.", "warn");
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkServer(); pollJobsSoon(); } });

// The scan command's Copy button and the "download the scan script" link (in the scan dialog, hosted mode).
document.addEventListener("click", async (e) => {
  const copy = e.target.closest("[data-copy-text]");
  if (copy) {
    try { await navigator.clipboard.writeText(copy.dataset.copyText); flash(copy, "Copied"); }
    catch { notify("The browser blocked the copy. Select the command and press Ctrl+C.", "warn"); }
    return;
  }
  const kit = e.target.closest("[data-download-kit]");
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
function applyMode(health) {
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

// ---- Start ---------------------------------------------------------------------------------
renderFilterControls();
updatePlanPanel();
applyMode(await api("/api/health", { quiet: true }).catch(() => null));
pollJobs();
await loadReference();
await loadProfiles();
if (state.profiles.length) await openProfile(state.profiles[0].id);
else render();
