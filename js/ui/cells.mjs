// Cell renderers: one function per kind of value, so every table, card and export shows a value the same way.
// Every badge and button carries a short tooltip in plain words.
import { esc, button } from "/shared/js/kit.mjs";
import { fmtBytes } from "../core/names.mjs";

// label: one program; count: [one, many] for a group's summary ("3 active", "2 remnants").
export const ACTIVITY = {
  remnant: { label: "Remnant", count: ["remnant", "remnants"], tone: "bad", tip: "Left over: no program behind it, an empty folder, or an entry whose folder is gone." },
  unmatched: { label: "Unmatched folder", count: ["unmatched", "unmatched"], tone: "warn", tip: "A folder with files that no installed program matches. Check whether it is left over." },
  check: { label: "Check size", count: ["check size", "check size"], tone: "warn", tip: "Installed, but much larger than usual for this program." },
  shared: { label: "Shared folder", count: ["shared", "shared"], tone: "info", tip: "Several programs use this folder, so it is not this program's size alone." },
  system: { label: "Windows part", count: ["Windows part", "Windows parts"], tone: "muted", tip: "Part of Windows itself." },
  data: { label: "Program data", count: ["program data", "program data"], tone: "muted", tip: "Settings or saved files of an installed program. Keep it while that program is installed." },
  active: { label: "Active", count: ["active", "active"], tone: "good", tip: "Installed and has files in its folder." },
  unknown: { label: "Unknown", count: ["unknown", "unknown"], tone: "muted", tip: "Not enough information: no folder recorded, protected by Windows, or not measured." },
};

const tip = (text, tone, why) => `<span class="badge badge--${esc(tone)}" title="${esc(why || "")}">${esc(text)}</span>`;

/** Whether this PC has the latest version. Nothing is shown for "unknown": the ? in the latest value says it. */
export function statusBadge(a) {
  if (a.latestStatus === "update") return tip("Update available", "warn", `Installed ${a.version || "?"}, latest ${a.latest}.`);
  if (a.latestStatus === "latest") return tip("Latest", "good", a.latestFrom ? `Checked with: ${a.latestFrom}` : "No newer version found.");
  if (a.latestStatus === "store") return tip("Store updates it", "info", "The Microsoft Store keeps this app up to date.");
  if (a.latestStatus === "system") return tip("Windows updates it", "muted", "A part of Windows: Windows Update keeps it up to date.");
  if (a.latestStatus === "unknown-installed") return tip("Compare by hand", "muted", "The latest version is known, but the scan did not record the installed one.");
  return "";
}

/** The order activities are listed in a group's summary: what needs attention first. */
export const ACTIVITY_ORDER = ["remnant", "unmatched", "check", "shared", "active", "data", "system", "unknown"];

/** An activity as a pill: a coloured dot and the label, the same size and outline everywhere. */
export function activityPill(id, label, why) {
  const v = ACTIVITY[id] || ACTIVITY.unknown;
  return `<span class="act act--${v.tone}" title="${esc(why || v.tip)}">${esc(label || v.label)}</span>`;
}

export function activityBadge(a) {
  return activityPill(a.activity, null, a.activityWhy);
}

/** Size, with where it came from on hover and the typical range when the dataset has one. */
export function sizeText(a) {
  if (a.sizeBytes == null) return `<span class="size-val muted" title="${esc(a.activityWhy || "No size known.")}">—</span>`;
  const exp = a.expected ? `<span class="xs muted" title="${esc(a.expected.source)}">typical ${a.expected.minMB}–${a.expected.maxMB} MB</span>` : "";
  return `<span class="size-val" title="${esc(a.sizeFrom || "Measured folder")}">${esc(fmtBytes(a.sizeBytes))}${a.sizePartial ? "+" : ""}</span>${exp}`;
}

/** Size and activity as one block: the size on top, the activity pill under it, both aligned left. */
export function sizeActivityCell(a) {
  return `<div class="size-act">${sizeText(a)}${activityBadge(a)}</div>`;
}

/**
 * A group's size and activity, in the same layout as a program's: the total size on top (a "+" when some programs
 * have no size), then one pill per activity with its count, the ones that need attention first.
 * s: the group's summary (core/tree.mjs summarize).
 */
export function sizeActivitySummary(s) {
  const missing = s.count - s.sized;
  const total = s.totalBytes != null
    ? `<span class="size-val" title="Total of the ${s.sized} program(s) with a known size${missing ? `; ${missing} have no size, so the real total is higher` : ""}">${esc(fmtBytes(s.totalBytes))}${missing ? "+" : ""}</span>
       <span class="xs muted">total${missing ? `, ${s.sized} of ${s.count} measured` : ` of ${s.count}`}</span>`
    : `<span class="size-val muted" title="No program in this group has a known size">—</span>`;
  const pills = ACTIVITY_ORDER.filter((k) => s.activity?.[k]).map((k) => {
    const n = s.activity[k];
    const v = ACTIVITY[k];
    return activityPill(k, `${n} ${v.count[n === 1 ? 0 : 1]}`, `${n} of ${s.count} program(s): ${v.tip}`);
  }).join("");
  return `<div class="size-act">${total}${pills ? `<div class="act-list">${pills}</div>` : ""}</div>`;
}

/**
 * A Windows path that wraps only between folders: each folder name (with its trailing \) is one unit, so
 * "Chipset_Software" starts a new line instead of being split in the middle. A single folder name wider than the
 * column still wraps inside itself, so nothing is ever cut off. Copying the text gives the plain path.
 * The whole path is always on screen, so it has no tooltip that would only repeat it.
 */
export function pathHtml(path) {
  const parts = String(path).split(/(?<=\\)/);
  return `<span class="loc-path">${parts.map((p) => `<span class="loc-seg">${segmentHtml(p)}</span>`).join("")}</span>`;
}

/** A long folder name (a Store package such as Name_1.2.0.0_x64__id) may break after _ . - or }, never mid-word. */
const LONG_SEGMENT = 24;
function segmentHtml(seg) {
  if (seg.length <= LONG_SEGMENT) return esc(seg);
  return seg.split(/(?<=[_.\-}])/).map(esc).join("<wbr>");
}

/** The full install folder, small enough to show in full, and how it was found. */
export function locationCell(a) {
  if (!a.location) return `<span class="muted" title="No program folder was recorded or found.">Not recorded</span>${a.locationFrom ? `<div class="loc-from">${esc(a.locationFrom)}</div>` : ""}`;
  return `${pathHtml(a.location)}<div class="loc-from">${esc(a.locationFrom || "")}</div>`;
}

/** A version number that may wrap only after a dot or a dash (8.09.28.<wbr>1124), never inside a number. */
export function versionHtml(v) {
  return String(v).split(/(?<=[.\-+])/).map(esc).join("<wbr>");
}

export function versionCell(v, flagged) {
  const why = flagged === "is-old" ? ` title="A newer version is available"` : "";
  return v ? `<span class="ver-num ${flagged || ""}"${why}>${versionHtml(v)}</span>` : `<span class="muted" title="The scan did not record a version.">—</span>`;
}

/** When it was installed (or its folder made), with how long ago: "22 Dec 2025 · 11 months ago". */
export function installDateHtml(a) {
  if (!a.installedOn) return `<span class="muted xs" title="Windows recorded no install date, and the folder's date is not known yet (Look inside reads it).">Not recorded</span>`;
  const d = new Date(`${a.installedOn}T12:00:00`);
  const days = Math.max(0, Math.round((Date.now() - d) / 86400000));
  const ago = days < 1 ? "today" : days < 45 ? `${days} day${days === 1 ? "" : "s"} ago` : days < 600 ? `${Math.round(days / 30.4)} months ago` : `${(days / 365.25).toFixed(1)} years ago`;
  const old = days > 730 ? " date--old" : "";
  return `<span class="date${old}" title="${esc(`${a.installedFrom || ""}${old ? ". Installed more than two years ago." : ""}`)}">${esc(d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }))}</span><div class="xs muted">${esc(ago)}</div>`;
}

/** Where a program was found: a short label that opens to list each piece of evidence. */
export function foundInCell(a) {
  const label = esc(a.foundIn.join(" · ") || "—");
  if (!a.evidence.length) return `<span class="xs">${label}</span>`;
  return `<details class="evidence"><summary class="disclose disclose--inline" title="Show every place the scan saw this program">${label}</summary><ul>${a.evidence.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></details>`;
}

const TAG_TIPS = {
  builtin: "Part of Windows or a Microsoft Store system package.",
  critical: "Removing it can break Windows, drivers or security.",
  superseded: "An older release: a newer one is installed, or this year's release is out.",
  twice: "The same program is installed twice, in two ways. Usually only one is needed.",
};
export function tagBadges(a) {
  return a.tags.map((t) => `<span class="badge badge--${esc(t.tone)}" title="${esc(t.why || TAG_TIPS[t.id] || "")}">${esc(t.label)}</span>`).join(" ");
}

/** The official page or the company site, as one short link. */
export function pageLink(a) {
  const short = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
  const url = a.appPage || (a.builtIn ? "https://www.microsoft.com/windows" : a.companyPage) || a.homepage;
  if (!url) return `<span class="muted xs" title="No official page or company site was found.">No page found</span>`;
  const label = a.appPage ? "Official page" : a.builtIn ? "Windows" : "Company site";
  return `<a href="${esc(url)}" target="_blank" rel="noopener" title="${esc(url)}">${label}</a> <span class="muted xs">${esc(short(url))}</span>`;
}

/** A safe, stable element id for an app's popover; the scope keeps the table's and the card's apart. */
export function popId(key, scope = "") {
  let h = 5381;
  for (const ch of `${scope}|${key}`) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  return `where-${h.toString(36)}`;
}

/** The one action for an app: a button when it can be done here, otherwise a short note with a tooltip. */
export function actionButton(a, scope = "") {
  if (a.updatable) return button("Update", { variant: "primary", size: "sm", attrs: `data-update="${esc(a.key)}" data-name="${esc(a.name)}" title="Update ${esc(a.name)} to ${esc(a.latest)} with winget, in a visible PowerShell window (asks first)"` });
  if (a.actionCode === "check") return button("Find version", { size: "sm", attrs: `popovertarget="${popId(a.key, scope)}" title="See where we looked, and add a page that shows the latest version"` });
  const note = (text, why) => `<span class="muted small" title="${esc(why)}">${esc(text)}</span>`;
  if (a.actionCode === "keep") return note("Keep", a.latestStatus === "system" ? "A part of Windows: Windows Update keeps it current. Keep it." : "A Windows or system part: keep it.");
  if (a.actionCode === "review") return note("Check first", a.superseded?.why || a.activityWhy || "Look at it before you remove anything.");
  if (a.wingetId && a.latestStatus === "latest") return note("Up to date", "winget reports no newer version.");
  if (a.latestStatus === "store") return note("Store updates", "The Microsoft Store updates this app.");
  if (a.latestStatus === "update") return note("Update by hand", "A newer version exists, but winget does not manage this install. Use the program's own updater or the vendor's site.");
  return note("Manual", "Update it from the program itself or the vendor's site.");
}

/** Program cell: name (or the label inside a family), winget id, and a three-line description. */
export function programCell(a, label) {
  const desc = a.description
    ? `<div class="clamp-3 desc" title="${esc(a.description)}">${esc(a.description)}</div>`
    : `<div class="muted xs">No description yet.</div>`;
  const from = a.detailsFrom ? `<div class="xs muted">Description: ${esc(a.detailsFrom)}</div>` : "";
  const variant = a.variant ? ` <span class="xs muted" title="Another program has the same name; this tells the two apart">(${esc(a.variant)})</span>` : "";
  return `<strong>${esc(label || a.name)}</strong>${variant}${a.wingetId ? ` <span class="xs muted mono" title="winget ID">${esc(a.wingetId)}</span>` : ""}${desc}${from}`;
}
