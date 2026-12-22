// Filters: search, status and activity as one-click segments with counts, and toggles for the flags.
// Every control applies at once; nothing is hidden behind a dropdown.
import { $ } from "./dom.mjs";
import { html } from "/shared/js/view.mjs";
import { t as tl } from "../i18n.mjs";

/** Display layer: the English label and tooltip stay in the tables below (they are the logic ids' text); the screen shows the keyed translation. */
export const catLabel = (name) => { const k = `cat.${String(name || "other").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}`; const v = tl(k); return v === k ? name : v; };
const lab = (k, en) => { const v = tl(k); return v === k ? en : v; };

// [value, label, tooltip]. The tooltip says in a few words what the button shows.
export const STATUS_SEGMENTS = [
  ["", "All", "Show every program, whatever its version status."],
  ["update", "Updates", "Programs with a newer version available."],
  ["latest", "Latest", "Programs that are up to date."],
  ["store", "Store", "Store apps: the Microsoft Store updates them."],
  ["system", "Windows", "Parts of Windows: Windows Update keeps them current."],
  ["unknown", "Unknown (?)", "No source gave a latest version. Open the ? on a program to see where we looked."],
];
export const ACTIVITY_SEGMENTS = [
  ["", "All folders", "Show every program, whatever its folder looks like."],
  ["remnant", "Remnants", "Leftovers: no program behind the folder, an empty folder, or an entry whose folder is gone."],
  ["unmatched", "Unmatched", "Folders with files that no installed program matches."],
  ["check", "Check size", "Installed programs that are much larger than usual."],
  ["shared", "Shared", "Programs that share one folder with others."],
  ["active", "Active", "Installed programs with files in their folder."],
  ["system", "Windows part", "Parts of Windows itself."],
  ["unknown", "Unknown", "No folder recorded, protected by Windows, or not measured."],
];
export const TOGGLES = [
  ["builtIn", "Built-in", "Only programs that come with Windows or are Microsoft Store system packages."],
  ["critical", "Critical", "Only programs whose removal can break Windows, drivers or security."],
  ["updatable", "Has update", "Only programs that winget can update from here."],
  ["superseded", "Older release", "Only older releases: a newer one is installed, or this year's release is out."],
  ["twice", "Installed twice", "Only programs installed twice in two ways (for example from the Store and with an installer)."],
];

const isTwice = (a) => (a.tags || []).some((t) => t.id === "twice");

/** The predicate for one app, given the current filter state. */
export function matches(a, f) {
  if (f.q) {
    const hay = `${a.name} ${a.publisher || ""} ${a.description || ""} ${a.groupName || ""} ${a.location || ""} ${a.wingetId || ""}`.toLowerCase();
    if (!f.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (f.status && a.latestStatus !== f.status && !(f.status === "unknown" && a.latestStatus === "unknown-installed")) return false;
  if (f.activity && a.activity !== f.activity) return false;
  if (f.builtIn && !a.builtIn) return false;
  if (f.critical && !a.critical) return false;
  if (f.updatable && !a.updatable) return false;
  if (f.superseded && !a.superseded) return false;
  if (f.twice && !isTwice(a)) return false;
  return true;
}

/** True when any filter is set (used to show "Clear" and to open every group while searching). */
export const isFiltered = (f) => !!(f.q || f.status || f.activity || TOGGLES.some(([k]) => f[k]));

/** Updates the counts on every segment and the summary line, without redrawing the controls (keeps focus). */
export function updateCounts(apps, f) {
  const count = (fn) => apps.filter(fn).length;
  const counts = {
    "status:": apps.length,
    "status:update": count((a) => a.latestStatus === "update"),
    "status:latest": count((a) => a.latestStatus === "latest"),
    "status:store": count((a) => a.latestStatus === "store"),
    "status:system": count((a) => a.latestStatus === "system"),
    "status:unknown": count((a) => a.latestStatus === "unknown" || a.latestStatus === "unknown-installed"),
    "activity:": apps.length,
    "activity:remnant": count((a) => a.activity === "remnant"),
    "activity:unmatched": count((a) => a.activity === "unmatched"),
    "activity:check": count((a) => a.activity === "check"),
    "activity:shared": count((a) => a.activity === "shared"),
    "activity:active": count((a) => a.activity === "active"),
    "activity:system": count((a) => a.activity === "system"),
    "activity:unknown": count((a) => a.activity === "unknown"),
    builtIn: count((a) => a.builtIn),
    critical: count((a) => a.critical),
    updatable: count((a) => a.updatable),
    superseded: count((a) => a.superseded),
    twice: count(isTwice),
  };
  for (const [key, n] of Object.entries(counts)) {
    const el = document.querySelector(`[data-count="${CSS.escape(key)}"]`);
    if (!el) continue;
    el.textContent = String(n);
    // A filter that would show nothing stays usable, but is quieter.
    el.closest(".seg__btn, .chip-toggle")?.classList.toggle("is-empty", n === 0);
  }
  for (const [group, value] of [["status", f.status], ["activity", f.activity]]) {
    document.querySelectorAll(`[data-seg="${group}"] .seg__btn`).forEach((b) => b.setAttribute("aria-pressed", String(/** @type {any} */ (b).dataset.value === (value || ""))));
  }
  document.querySelectorAll("[data-toggle]").forEach((b) => b.setAttribute("aria-pressed", String(!!f[/** @type {any} */ (b).dataset.toggle])));
  const n = activeFilterCount(f);
  $("clear-filters").hidden = n === 0;
  $("clear-filters").textContent = `Clear filters (${n})`;
}

/** How many filters are set (the search counts as one). */
export const activeFilterCount = (f) => [f.q, f.status, f.activity, ...TOGGLES.map(([k]) => f[k])].filter(Boolean).length;

/** Segmented control for one group, drawn once; the counts are filled by updateCounts. */
export function segmentHtml(name, label, items) {
  const buttons = items.map(([value, text, tip]) => html`
    <button type="button" class="seg__btn" data-value="${value}" aria-pressed="${value === "" ? "true" : "false"}" title="${lab(`fs.${name}_${value || "all"}_tip`, tip)}">
      ${lab(`fs.${name}_${value || "all"}`, text)} <span class="seg__count" data-count="${name}:${value}">0</span>
    </button>`);
  return html`<div class="filter-group"><span class="filter-label" id="lbl-${name}">${label}</span>
    <div class="seg seg--wide" role="group" aria-labelledby="lbl-${name}" data-seg="${name}">${buttons}</div></div>`;
}

export function toggleHtml() {
  return TOGGLES.map(([key, label, tip]) => html`
    <button type="button" class="chip-toggle" data-toggle="${key}" aria-pressed="false" title="${lab(`ft.${key}_tip`, tip)} ${tl("ft_again")}">${lab(`ft.${key}`, label)} <span class="seg__count" data-count="${key}">0</span></button>`);
}
