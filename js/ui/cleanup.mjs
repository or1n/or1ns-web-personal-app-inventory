// The clean-up window: pick programs to update or uninstall and leftovers to remove, then preview, copy, download or
// run the script. Each list is a wide table that sorts by any column title, like the programs list. The choices come
// from the same planner the server uses (js/core/cleanup.mjs), and leftover folders say what they are and what
// removing them deletes (rules/folders.json, scripts/inspect.mjs).
import { html, nothing, fresh } from "/shared/js/view.mjs";
import { attrs } from "./parts.mjs";
import { fmtBytes } from "../core/names.mjs";
import { optionsFor, optionsForCandidate } from "../core/cleanup.mjs";
import { pathHtml, activityPill, versionHtml, installDateHtml } from "./cells.mjs";
import { aboutHtml, insideHtml, adviceRank } from "./folders.mjs";
import { sortableTable } from "./table.mjs";
import { resolveDrivers } from "../core/drivers.mjs";
import { driverClass } from "../core/health.mjs";
import { analyseTwins } from "../core/twins.mjs";
import { describeSystemItem, itemBytes } from "../core/system-items.mjs";

const VERDICT = { keep: ["badge--ok", "Keep"], optional: ["badge--info", "Optional"], leftover: ["badge--warn", "Not needed"], check: ["badge--info", "Check first"] };
/** What a driver or service is: the description, its program, the verdict, what turning it off changes, and the facts. */
function systemAboutHtml(e) {
  const a = e.about || {};
  const [cls, label] = VERDICT[a.verdict] || VERDICT.check;
  return html`<p class="about__what"><span class="badge ${cls}">${label}</span> <span class="badge badge--muted">${a.kindLabel || ""}</span> ${a.what || "No description in the file or in Windows."}</p>
    ${a.ownerText ? html`<p class="xs">${a.ownerText}</p>` : ""}
    ${e.why ? html`<p class="xs muted">${e.why}</p>` : ""}
    ${a.off ? html`<p class="xs"><strong>If turned off:</strong> ${a.off}</p>` : ""}
    ${a.facts?.length ? html`<p class="xs muted">${a.facts.join(" · ")}</p>` : ""}
    ${a.src ? html`<p class="xs"><a href="${a.src}" target="_blank" rel="noopener">Source</a></p>` : ""}
    ${a.known ? "" : html`<p class="xs muted">Not in the database yet (rules/system-items.json): described from the scan${a.researched ? " and looked up online" : ""}.</p>`}`;
}

const GB = 1024 ** 3;

// The lists depend only on the built data (a new object after every rebuild), not on what is ticked, so they are made
// once per build: ticking a row, switching tabs or redrawing the plan bar reuses them.
const listCache = new WeakMap();

/** The lists: updates, uninstalls, leftovers, drivers and services, installed twice; each entry one possible action. */
export function cleanupLists(current) {
  let lists = listCache.get(current);
  if (!lists) { lists = makeLists(current); listCache.set(current, lists); }
  return lists;
}

function makeLists(current) {
  const updates = [], uninstall = [], leftovers = [];
  for (const a of current.apps) {
    for (const o of optionsFor(a)) {
      const entry = {
        key: a.key, action: o.action, method: o.method, name: a.name, note: o.note, sizeBytes: a.sizeBytes,
        group: a.groupName || a.brandName || "", category: a.category || "", older: !!a.superseded, remnant: a.activity === "remnant",
        twice: (a.tags || []).some((t) => t.id === "twice"), variant: a.variant || "", version: a.version || "", latest: a.latest || "",
        activity: a.activity, activityWhy: a.activityWhy, location: a.location || "", publisher: a.publisher || "", installedOn: a.installedOn || null, installedFrom: a.installedFrom || "",
        detail: o.action === "update" ? `${a.version || "?"} → ${a.latest}` : a.location || "",
        why: a.superseded?.why || a.activityWhy || "",
      };
      // A program's own leftover (its entry or empty folder) is described from the scan.
      if (o.action === "unregister" || o.action === "recycle") {
        entry.about = {
          owner: a.name, advice: "leftover", confidence: "high", fromScan: true, src: "",
          what: a.activityWhy || "What the program left behind.",
          remove: o.action === "unregister" ? "Removes only its line in Programs and Features (backed up to a .reg file first)." : "Moves the empty folder to the Recycle Bin.",
        };
      }
      (o.action === "update" ? updates : o.action === "uninstall" ? uninstall : leftovers).push(entry);
    }
  }
  for (const c of current.candidates) {
    for (const o of optionsForCandidate(c)) {
      leftovers.push({
        key: c.key, action: o.action, method: o.method, name: c.name, note: o.note, sizeBytes: c.sizeBytes, group: c.area || "",
        detail: c.installLocation, location: c.installLocation, why: c.activityWhy, remnant: c.activity === "remnant",
        about: c.about || null, inside: c.inside || null, gone: !!c.gone, installedOn: c.installedOn || null, installedFrom: c.installedFrom || "", activity: c.activity, activityWhy: c.activityWhy, kind: c.kind,
      });
    }
  }
  const byName = (x, y) => x.name.localeCompare(y.name);
  updates.sort(byName);
  uninstall.sort(byName);
  leftovers.sort((x, y) => (y.sizeBytes || 0) - (x.sizeBytes || 0) || byName(x, y));
  return { updates, uninstall, leftovers, system: systemList(current), twins: twinList(current, uninstall) };
}

/**
 * One row per copy of a program installed twice, grouped by program (the copy to keep first). A copy to remove uses
 * the same uninstall step as the Uninstall tab; the copy to keep has no checkbox.
 */
function twinList(current, uninstall) {
  const out = [];
  for (const g of analyseTwins(current.apps, current.scan || {}, current.twinRules || {}, current.folderFacts || {})) {
    g.copies.forEach((c, i) => {
      const u = uninstall.find((e) => e.key === c.key);
      out.push({
        key: c.key, action: c.verdict === "keep" || !u ? "keep" : "uninstall", method: u?.method || "", note: u?.note || "",
        name: g.name, copyName: c.name, group: `${i + 1} of ${g.copies.length}`, verdict: c.verdict, version: c.version || "", kindLabel: c.kindLabel,
        links: c.links, userFiles: c.userFiles, reasons: c.reasons, sizeBytes: c.sizeBytes, location: c.location || "",
        first: i === 0, extra: g.copies.filter((x) => x.verdict === "remove" && uninstall.some((e) => e.key === x.key)).length, keepName: g.keep.name, keepKind: g.keep.kindLabel, why: g.why, data: g.data, merge: g.merge, src: g.src, warn: g.warn, sameFolder: g.sameFolder, sideBySide: g.sideBySide, order: out.length,
      });
    });
  }
  return out;
}

/**
 * Drivers and services that can be updated, removed or switched off, worst first: a driver that is not needed (its
 * program is gone, or it is very old) or a service whose program is not installed any more comes first.
 */
function systemList(current) {
  const scan = current.scan || {};
  const out = [];
  const locs = current.apps.filter((a) => a.location && a.activity !== "remnant").map((a) => a.location.toLowerCase().replace(/\\+$/, ""));
  const db = current.systemRules || {};
  const research = current.systemResearch || {};
  for (const d of resolveDrivers(scan, current.driverRules || { vendors: [], boards: [] }, current.apps)) {
    const about = describeSystemItem(d, db, current.apps, research);
    if (d.plan.status === "redundant") about.verdict = "leftover";
    const base = { name: d.device, group: `${driverClass(d.class)} driver · ${d.provider || "?"}`, kind: "driver", version: d.plan.installed || d.version, latest: d.plan.latest?.version || "", why: d.plan.why, status: d.plan.status, location: d.store || d.inf, file: d.sysFile || "", installedOn: d.date || null, installedFrom: "The driver's date", about, sizeBytes: itemBytes(d), sizeNote: d.storeBytes != null ? `Driver package in the driver store (${d.storeFiles} files)${d.largest?.length ? `; largest: ${d.largest.slice(0, 3).map((f) => `${f.name} ${fmtBytes(f.bytes)}`).join(", ")}` : ""}` : "" };
    if (d.plan.status === "update" && d.hardwareId) out.push({ ...base, key: `driver:best:${d.inf}`, action: "driver", note: "Update: Windows Update, then the Update Catalog, then the vendor's tool" });
    if (/^oem\d+\.inf$/i.test(d.inf || "")) out.push({ ...base, key: `drv:${d.inf}`, action: "driver-remove", note: about.verdict === "keep" ? "Remove the driver (backed up first). Careful: this device needs it" : "Remove the driver (backed up with pnputil first)", unused: d.plan.status === "redundant", risky: about.verdict === "keep" });
  }
  for (const s of scan.services || []) {
    if (!s.path || /^[a-z]:\\windows\\/i.test(s.path)) continue;
    const dir = s.path.toLowerCase().replace(/\\[^\\]+$/, "");
    const owned = locs.some((l) => dir === l || dir.startsWith(`${l}\\`) || l.startsWith(`${dir}\\`));
    const about = describeSystemItem(s, db, current.apps, research);
    const unused = !owned && about.verdict !== "keep";
    if (unused) about.verdict = "leftover";
    const base = { name: s.displayName || s.name, group: `${s.kind === "driver" ? "Driver service" : "Service"} · ${s.company || "?"} · ${s.name}`, kind: "service", version: s.version || "", why: owned ? `Belongs to an installed program; ${s.startMode}, ${s.state}.` : `No installed program has this folder (${s.startMode}, ${s.state}).`, location: s.path, installedOn: s.installed || null, installedFrom: "When its program file was put on this PC", unused, status: unused ? "redundant" : "ok", about,
      sizeBytes: itemBytes(s), sizeNote: [s.folderBytes != null ? `Its folder: ${fmtBytes(s.folderBytes)} in ${s.folderFiles} files` : "", s.fileBytes != null ? `the program file: ${fmtBytes(s.fileBytes)}` : "", s.memoryBytes ? `uses ${fmtBytes(s.memoryBytes)} of memory now` : ""].filter(Boolean).join("; ") };
    if (!/disabled/i.test(s.startMode || "")) out.push({ ...base, key: `svc:${s.name}`, action: "service-off", note: "Disable (stop it, start type Disabled; reversible)" });
    if (!owned) out.push({ ...base, key: `svc:${s.name}`, action: "service-remove", note: about.verdict === "keep" ? "Delete the service (backed up first). Careful: marked Keep" : "Delete the service (its settings backed up to .reg first)", risky: about.verdict === "keep" });
  }
  return out.sort((x, y) => (y.unused ? 1 : 0) - (x.unused ? 1 : 0) || (x.status === "update" ? -1 : 0) - (y.status === "update" ? -1 : 0) || x.name.localeCompare(y.name));
}

/** Quick filters for the uninstall list. */
export const UNINSTALL_FILTERS = [
  ["all", "All", "Every program that can be uninstalled from here."],
  ["older", "Older releases", "Older releases that a newer one replaced."],
  ["remnant", "Leftovers", "Programs whose folder is gone or empty."],
  ["twice", "Installed twice", "Programs installed twice in two ways: usually one of them can go."],
  ["steam", "Steam games", "Games installed through Steam (Steam asks to confirm each one)."],
  ["large", "Over 1 GB", "Programs that take more than 1 GB."],
];

/** Quick filters for the leftovers, by what the folder database says about them. */
export const LEFTOVER_FILTERS = [
  ["all", "All", "Every leftover that can be removed from here."],
  ["leftover", "Safe to remove", "Remains of something that is no longer installed."],
  ["cache", "Caches", "Only cached, temporary or log files: rebuilt when needed."],
  ["check", "Check first", "Your own files (saves, settings, servers) of something that seems to be gone."],
  ["entries", "Uninstall entries", "Lines in Programs and Features whose program is gone."],
  ["unknown", "Not described yet", "Not in the folder database yet: decide from what is inside."],
];

const pickId = (e) => `${e.action}:${e.key}`;
const sizeCell = (e) => (e.sizeBytes != null ? html`<span class="size-val">${fmtBytes(e.sizeBytes)}</span>` : html`<span class="muted" title="No size known.">—</span>`);
const checkCell = (picks) => (e) => html`<input type="checkbox" class="pick-box" data-pick-key="${e.key}" data-pick-action="${e.action}" data-risky=${e.risky ? "1" : nothing} ?checked=${picks.has(pickId(e))} aria-label="Choose ${e.name}">`;
const methodCell = (e) => html`<span class="badge ${e.risky ? "badge--warn" : "badge--muted"} pick__method" title="${e.note}">${e.note}</span>`;
const nameCell = (e) => html`<strong>${e.name}</strong>${e.variant ? html` <span class="xs muted">(${e.variant})</span>` : ""}${e.group ? html`<div class="xs muted">${e.group}</div>` : ""}`;
const sizeSort = (e) => e.sizeBytes ?? -1;
const nameSort = (e) => e.name;

const COLUMNS = {
  updates: (picks) => [
    { key: "pick", label: "", width: "3%", cell: checkCell(picks) },
    { key: "name", label: "Program", width: "27%", sort: nameSort, tip: "The program and its group.", cell: nameCell },
    { key: "version", label: "Installed → latest", width: "20%", sort: (e) => e.latest, tip: "The version on this PC and the newest one.", cell: (e) => html`<span class="ver-num">${versionHtml(e.version || "?")}</span> → <span class="ver-num is-new">${versionHtml(e.latest)}</span>` },
    { key: "size", label: "Size", width: "10%", sort: sizeSort, tip: "How much space it takes now.", cell: sizeCell },
    { key: "installedOn", label: "Installed on", width: "10%", sort: (e) => e.installedOn || "", tip: "When it was installed, or when its folder was made. Sorts oldest first.", cell: installDateHtml },
    { key: "method", label: "How", width: "30%", sort: (e) => e.note, tip: "How the update runs.", cell: (e) => html`${methodCell(e)}<div class="xs muted">Runs as you, in a visible PowerShell window; winget asks for administrator rights only when the installer needs them.</div>` },
  ],
  uninstall: (picks) => [
    { key: "pick", label: "", width: "3%", cell: checkCell(picks) },
    { key: "name", label: "Program", width: "19%", sort: nameSort, tip: "The program and its group.", cell: nameCell },
    { key: "category", label: "Category", width: "10%", sort: (e) => e.category, tip: "What kind of program it is.", cell: (e) => html`${(e.category || "—")}${e.older ? html`<div><span class="badge badge--warn" title="${e.why}">Older release</span></div>` : ""}${e.twice ? html`<div><span class="badge badge--warn">Installed twice</span></div>` : ""}` },
    { key: "version", label: "Version", width: "8%", sort: (e) => e.version, tip: "The version on this PC.", cell: (e) => (e.version ? html`<span class="ver-num">${versionHtml(e.version)}</span>` : html`<span class="muted">—</span>`) },
    { key: "size", label: "Size and activity", width: "12%", sort: sizeSort, tip: "How much space it takes, and whether it looks in use or left over.", cell: (e) => html`<div class="size-act">${sizeCell(e)}${activityPill(e.activity, null, e.activityWhy)}</div>` },
    { key: "method", label: "How it is removed", width: "20%", sort: (e) => e.method, tip: "The best uninstall method for this program.", cell: methodCell },
    { key: "installedOn", label: "Installed on", width: "9%", sort: (e) => e.installedOn || "", tip: "When it was installed, or when its folder was made. Sorts oldest first.", cell: installDateHtml },
    { key: "location", label: "Location", width: "19%", sort: (e) => e.location, tip: "The program's folder.", cell: (e) => (e.location ? pathHtml(e.location) : html`<span class="muted xs">Not recorded</span>`) },
  ],
  leftovers: (picks) => [
    { key: "pick", label: "", width: "3%", cell: checkCell(picks) },
    { key: "name", label: "Folder or entry", width: "15%", sort: nameSort, tip: "The folder's name and where it is (AppData, ProgramData, Program Files).", cell: (e) => html`<strong>${e.name}</strong><div class="xs muted">${e.group || ""}</div>` },
    { key: "advice", label: "What it is, and what removing it deletes", width: "34%", sort: (e) => adviceRank(e), tip: "From the folder database (rules/folders.json), with its source. Sorted: safe to remove first.", cell: (e) => (e.kind === "orphan-key" && !e.about ? html`<p class="about__what">${e.why}</p>` : aboutHtml(e)) },
    { key: "installedOn", label: "Made on", width: "9%", sort: (e) => e.installedOn || "", tip: "When the folder was made. Sorts oldest first.", cell: installDateHtml },
    { key: "inside", label: "Inside", width: "16%", sort: (e) => e.inside?.newest || "", tip: "What the folder holds now, and when anything in it last changed. Sorted by that date.", cell: insideHtml },
    { key: "size", label: "Size", width: "8%", sort: sizeSort, tip: "How much space it takes.", cell: sizeCell },
    { key: "location", label: "Location", width: "15%", sort: (e) => e.location, tip: "The full path (or the registry key).", cell: (e) => pathHtml(e.location || "") },
  ],
  system: (picks) => [
    { key: "pick", label: "", width: "3%", cell: checkCell(picks) },
    { key: "name", label: "Driver or service", width: "17%", sort: nameSort, tip: "The device or service, its kind and its maker.", cell: (e) => html`<strong>${e.name}</strong><div class="xs muted">${e.group}</div>${e.unused ? html`<div><span class="badge badge--warn">Not needed?</span></div>` : e.status === "update" ? html`<div><span class="badge badge--info">Newer version</span></div>` : ""}` },
    { key: "about", label: "What it is, and what removing it changes", width: "32%", sort: (e) => ["leftover", "optional", "check", "keep"].indexOf(e.about?.verdict), tip: "From the database (rules/system-items.json), Windows' description and the file itself. Sorted: not needed first.", cell: systemAboutHtml },
    { key: "version", label: "Version", width: "9%", sort: (e) => e.version, tip: "Installed, and the newest known (Update Catalog, vendor, or the program it comes with).", cell: (e) => html`<span class="mono xs">${e.version || "—"}</span>${e.latest ? html`<div class="xs">newest ${e.latest}</div>` : ""}` },
    { key: "size", label: "Size", width: "8%", sort: sizeSort, tip: "The driver package in the driver store, or the service's folder.", cell: (e) => html`${sizeCell(e)}${e.sizeNote ? html`<div class="xs muted">${e.sizeNote}</div>` : ""}` },
    { key: "method", label: "What it does", width: "11%", sort: (e) => e.action, tip: "What the script does for this row.", cell: methodCell },
    { key: "installedOn", label: "Date", width: "7%", sort: (e) => e.installedOn || "", tip: "The driver's date, or when the service's program file was put on this PC.", cell: installDateHtml },
    { key: "location", label: "Files", width: "13%", sort: (e) => e.location, tip: "The driver package's folder (or oemNN.inf) and its .sys file, or the service's program file.", cell: (e) => html`${pathHtml(e.location || "")}${e.file ? html`<div class="xs">${pathHtml(e.file)}</div>` : ""}` },
  ],
  twins: (picks) => [
    { key: "pick", label: "", width: "3%", cell: (e) => (e.action === "keep" ? html`<span class="muted" title="${e.verdict === "keep" ? "The copy to keep." : "No uninstall method found for this copy."}">—</span>` : checkCell(picks)(e)) },
    { key: "name", label: "Program and copy", width: "17%", sort: (e) => `${e.name} ${String(e.order).padStart(4, "0")}`, tip: "The program, and which copy of it this row is.", cell: (e) => html`<strong>${e.copyName}</strong><div class="xs muted">${e.name} · copy ${e.group}</div><div><span class="badge ${e.verdict === "keep" ? "badge--ok" : e.verdict === "maybe" ? "badge--info" : "badge--warn"}">${e.verdict === "keep" ? "Keep" : e.verdict === "maybe" ? "Check first" : "Remove"}</span></div>` },
    { key: "version", label: "Version", width: "8%", sort: (e) => e.version, tip: "The version of this copy.", cell: (e) => (e.version ? html`<span class="ver-num">${versionHtml(e.version)}</span>` : html`<span class="muted">—</span>`) },
    { key: "kind", label: "Kind and use", width: "17%", sort: (e) => e.kindLabel, tip: "Store, per user or for everyone; and what uses this copy (Start menu, startup, services).", cell: (e) => html`${e.kindLabel}<div class="xs" title="${e.links.join("\n")}">${e.links.length ? html`${(e.links.slice(0, 3).join("; "))}${e.links.length > 3 ? html` <span class="muted">+${e.links.length - 3} more</span>` : ""}` : html`<span class="muted">Nothing links to it</span>`}</div>${e.reasons.length ? html`<div class="xs muted">${e.reasons.map((r) => (r.length > 90 ? `${r.slice(0, 90)}…` : r)).join(", ")}</div>` : ""}` },
    { key: "data", label: "Your data, and the safe order", width: "30%", tip: "Where your data lives and how to get to one copy without losing anything (rules/twins.json).", cell: (e) => html`<p class="xs">${e.why}</p><p class="xs"><strong>Data:</strong> ${e.data}${e.userFiles ? html` <span class="badge badge--warn">${e.userFiles} of your files in this copy</span>` : ""}</p><p class="xs"><strong>Order:</strong> ${e.merge}${e.src ? html` <a href="${e.src}" target="_blank" rel="noopener">source</a>` : ""}</p>${e.first && e.extra ? html`<button type="button" class="btn btn--sm" data-twin-merge="${e.name}" title="Walks you through the safe order, then adds the uninstall of the other copies to the plan.">Keep this copy, remove the other${e.extra > 1 ? "s" : ""}</button>` : ""}` },
    { key: "size", label: "Size", width: "8%", sort: sizeSort, tip: "How much space this copy takes.", cell: sizeCell },
    { key: "location", label: "Location", width: "17%", sort: (e) => e.location, tip: "This copy's folder.", cell: (e) => (e.location ? pathHtml(e.location) : html`<span class="muted xs">Not recorded</span>`) },
  ],
};

function matchesLeftover(e, f) {
  if (!f || f === "all") return true;
  if (f === "entries") return e.action === "unregister";
  if (f === "unknown") return !e.about && e.action !== "unregister";
  return e.about?.advice === f;
}

// The three tabs of the clean-up window: what each holds, in a few words.
const TABS = {
  updates: { label: "Update", title: "Update with winget", noun: ["update", "updates"], icon: "M12 4a8 8 0 1 0 7.7 10h-2.1A6 6 0 1 1 12 6c1.7 0 3.1.7 4.2 1.8L13 11h7V4l-2.4 2.4A8 8 0 0 0 12 4z",
    help: "Programs winget can update. Updates run as you, in a PowerShell window you can watch; the progress and the result show here." },
  uninstall: { label: "Uninstall", title: "Uninstall programs", noun: ["program", "programs"], icon: "M9 3h6l1 2h4v2H4V5h4zM6 9h12l-1 12H7zm3 2v8h2v-8zm4 0v8h2v-8z",
    help: "The best method for each program is chosen for you: winget, the Store, a silent uninstaller, Windows Installer, or the program's own uninstaller." },
  leftovers: { label: "Remove leftovers", title: "Remove leftovers", noun: ["leftover", "leftovers"], icon: "M4 6h16v2H4zm2 4h12l-1 10H7zm3-6h6v1H9z",
    help: "Folders go to the Recycle Bin, so you can restore them. Each one says what it is and what removing it deletes; uninstall entries are backed up to a .reg file first." },
  system: { label: "Drivers and services", title: "Drivers and services", noun: ["driver or service", "drivers and services"], icon: "M7 2h10v4h3v4h-3v4h3v4h-3v4H7v-4H4v-4h3V10H4V6h3zm2 2v16h6V4z",
    help: "Update drivers (Windows Update, then the Microsoft Update Catalog, then the vendor's tool), remove driver packages you do not need (backed up first), and disable or delete services whose program is gone. Not needed? marks drivers of programs that are not installed and services no installed program owns." },
  twins: { label: "Installed twice", title: "Installed twice", noun: ["copy to remove", "copies to remove"], icon: "M4 4h11v11H4zm2 2v7h7V6zm11 3h3v11H9v-3h2v1h7V9z",
    help: "Programs installed twice: which copy is active, what uses each copy, where your data is, and the safe order to get to one copy. The copy marked Keep has no checkbox; ticking another copy adds its uninstall (the same step as in the Uninstall tab)." },
};

// What "Select all" selects under each filter, in words: "Select all 51 caches".
const FILTER_NOUN = {
  uninstall: { all: ["program", "programs"], older: ["older release", "older releases"], remnant: ["leftover program", "leftover programs"], twice: ["double install", "double installs"], steam: ["Steam game", "Steam games"], large: ["program over 1 GB", "programs over 1 GB"] },
  leftovers: { all: ["leftover", "leftovers"], leftover: ["safe-to-remove item", "safe-to-remove items"], cache: ["cache", "caches"], check: ["check-first item", "check-first items"], entries: ["uninstall entry", "uninstall entries"], unknown: ["undescribed item", "undescribed items"] },
};

const segHtml = (attr, items, value) => html`<div class="seg" role="group" aria-label="Show">${items.map(([v, label, tip, n]) => html`<button type="button" class="seg__btn${n === 0 ? " is-empty" : ""}" ${attrs({ [attr]: v })} aria-pressed="${(value || "all") === v}" title="${tip}">${label}${n != null ? html` <span class="seg__count">${n}</span>` : ""}</button>`)}</div>`;

/**
 * The whole window: three tabs (Update, Uninstall, Remove leftovers), a toolbar that stays under the page's header
 * (search, filters, Select all, Select none, what is chosen), and the active list as a wide, sortable table.
 * ui: { tab, q, filter, lq, lfilter, sort: { updates, uninstall, leftovers } }.
 */
export function renderCleanup(host, current, picks, ui) {
  if (!current) { fresh(html`<p class="empty">Scan this PC or open a profile first.</p>`, host); return { updates: [], uninstall: [], leftovers: [], system: [], twins: [] }; }
  const lists = cleanupLists(current);
  const q = (ui.q || "").toLowerCase();
  const shownUninstall = lists.uninstall.filter((e) =>
    (!q || `${e.name} ${e.group} ${e.detail} ${e.publisher}`.toLowerCase().includes(q))
    && (ui.filter === "older" ? e.older : ui.filter === "remnant" ? e.remnant : ui.filter === "twice" ? e.twice : ui.filter === "steam" ? e.method === "steam" : ui.filter === "large" ? (e.sizeBytes || 0) > GB : true));
  const lq = (ui.lq || "").toLowerCase();
  const shownLeft = lists.leftovers.filter((e) => matchesLeftover(e, ui.lfilter)
    && (!lq || `${e.name} ${e.group} ${e.location} ${e.about?.owner || ""} ${e.about?.what || ""}`.toLowerCase().includes(lq)));
  const shown = { updates: lists.updates, uninstall: shownUninstall, leftovers: shownLeft, system: lists.system, twins: lists.twins };
  const tab = TABS[ui.tab] ? ui.tab : (lists.updates.length ? "updates" : "uninstall");
  const items = lists[tab];
  const rows = shown[tab];
  const chosenIn = (list) => list.filter((e) => picks.has(pickId(e)));

  const tabs = Object.entries(TABS).map(([id, t]) => {
    const chosen = chosenIn(lists[id]).length;
    return html`<button type="button" class="tab cu-tab" role="tab" id="cu-tab-${id}" data-cu-tab="${id}" aria-selected="${id === tab}" aria-controls="cu-panel" tabindex="${id === tab ? 0 : -1}"
      title="${t.help}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${t.icon}"/></svg><span>${t.label}</span>
      <span class="seg__count" title="${lists[id].length} in this list">${lists[id].length}</span>${chosen ? html`<span class="cu-tab__chosen" title="${chosen} chosen in this list">${chosen} chosen</span>` : ""}</button>`;
  });

  // Search and filters for the lists that have them.
  /** @type {import("lit-html").TemplateResult | string} */ let tools = "";
  if (tab === "uninstall") {
    tools = html`<label class="field search"><span class="field__label">Search the programs</span>
        <input id="cu-q" class="input" type="search" value="${ui.q || ""}" placeholder="Name, group, publisher or folder" autocomplete="off"></label>
      ${segHtml("data-cu-filter", UNINSTALL_FILTERS.map(([v, l, t]) => [v, l, t, lists.uninstall.filter((e) => (v === "older" ? e.older : v === "remnant" ? e.remnant : v === "twice" ? e.twice : v === "steam" ? e.method === "steam" : v === "large" ? (e.sizeBytes || 0) > GB : true)).length]), ui.filter)}`;
  } else if (tab === "leftovers") {
    const counts = Object.fromEntries(LEFTOVER_FILTERS.map(([v]) => [v, lists.leftovers.filter((e) => matchesLeftover(e, v)).length]));
    tools = html`<label class="field search"><span class="field__label">Search the leftovers</span>
        <input id="cu-lq" class="input" type="search" value="${ui.lq || ""}" placeholder="Folder, program or game, for example Larian" autocomplete="off"></label>
      ${segHtml("data-cu-lfilter", LEFTOVER_FILTERS.map(([v, l, t]) => [v, l, t, counts[v]]), ui.lfilter)}`;
  }

  // "Select all 51 caches": what the button selects, in words, follows the filter and the search.
  const filter = tab === "uninstall" ? ui.filter || "all" : tab === "leftovers" ? ui.lfilter || "all" : "all";
  const searching = (tab === "uninstall" && q) || (tab === "leftovers" && lq);
  const noun = searching ? ["item shown", "items shown"] : (FILTER_NOUN[tab]?.[filter] || TABS[tab].noun);
  const unpicked = rows.filter((e) => !picks.has(pickId(e))).length;
  const chosen = chosenIn(items);
  const chosenBytes = chosen.reduce((t, e) => t + (e.sizeBytes || 0), 0);
  const select = html`<div class="cu-select">
      <button type="button" class="btn btn--ghost cu-select__all" data-pick-all="${tab}" aria-disabled=${rows.length && unpicked ? nothing : "true"}
        title="${rows.length ? (unpicked ? `Select every one of the ${rows.length} ${rows.length === 1 ? noun[0] : noun[1]} in this list as it is shown now.` : "Everything shown is selected already.") : "Nothing is shown."}">
        <span class="cu-select__box is-on" aria-hidden="true"></span>Select all ${rows.length} ${rows.length === 1 ? noun[0] : noun[1]}</button>
      <button type="button" class="btn btn--ghost" data-pick-none="${tab}" aria-disabled=${chosen.length ? nothing : "true"}
        title="${chosen.length ? "Clear every choice in this list, also those the search or filter hides." : "Nothing is selected in this list."}">
        <span class="cu-select__box" aria-hidden="true"></span>Select none</button>
      <span class="cu-chosen" aria-live="polite">${chosen.length ? `${chosen.length} selected${chosenBytes ? ` · ${(fmtBytes(chosenBytes))}` : ""}` : "Nothing selected"}</span>
    </div>`;

  const table = sortableTable({
    id: tab, columns: COLUMNS[tab](picks), rows, sort: ui.sort?.[tab] || null, caption: TABS[tab].title,
    rowAttrs: (e) => ({ class: `pick-row${picks.has(pickId(e)) ? " is-picked" : ""}`, "data-row-pick": pickId(e) }),
    empty: items.length ? "Nothing matches the search or filter." : "Nothing here.", minWidth: tab === "updates" ? 760 : 1000,
  });
  const windowsParts = current.apps.filter((a) => a.activity === "system" || (a.builtIn && a.critical)).length;
  const extraHelp = tab === "uninstall" ? ` ${windowsParts} Windows parts are not listed: remove those in Settings > Apps.` : tab === "leftovers" ? " Folders the database marks as Windows' or in use are not listed." : "";

  fresh(html`
    <div class="cu-head" id="cu-head">
      <div class="tabs cu-tabs" role="tablist" aria-label="Clean up and update">${tabs}</div>
      <div class="cu-toolbar">${tools}${select}</div>
    </div>
    <p class="cu-help xs muted">${TABS[tab].help}${extraHelp} <span class="cu-tip">Tip: click a row to select it, Shift+click to select everything between, or drag over rows to select several.</span></p>
    <section class="tile-surface cu-panel" id="cu-panel" role="tabpanel" aria-labelledby="cu-tab-${tab}">
      <div class="cu-table" data-list="${tab}">${table}</div>
    </section>`, host);
  return { ...lists, uninstall: shownUninstall, leftovers: shownLeft, system: lists.system, twins: lists.twins, tab };
}

/** Choices in the order the planner wants them. */
export const pickList = (picks) => [...picks.values()];
