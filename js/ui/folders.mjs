// How a folder that no program claims is described: what it is (rules/folders.json), what removing it deletes, a
// recommendation, the source, and what is inside it (scripts/inspect.mjs). Used by the folder list under the
// programs and by the leftovers in the clean-up window, so both say the same.
import { esc } from "/shared/js/kit.mjs";
import { ADVICE } from "../core/folders.mjs";

const CONFIDENCE = {
  high: "Checked against the source.",
  medium: "Likely: from the source and what is inside the folder.",
  low: "A best guess from what is inside the folder; no source confirms it.",
};

/** The recommendation as a badge, with its meaning on hover. */
export function adviceBadge(c) {
  if (c.gone) return `<span class="badge badge--muted" title="The folder no longer exists: it was removed after the scan.">Gone since the scan</span>`;
  const a = c.about ? ADVICE[c.about.advice] : null;
  if (!a) return `<span class="badge badge--muted" title="Not in the folder database yet: decide from what is inside.">Not described yet</span>`;
  return `<span class="badge badge--${a.tone}" title="${esc(a.tip)}">${esc(a.label)}</span>`;
}

/** Who made it and what it is, what removing it deletes, and where that comes from. */
export function aboutHtml(c) {
  if (!c.about) {
    return `<div class="about">${adviceBadge(c)}<p class="about__what muted">${esc(c.activityWhy || "No description yet.")}</p></div>`;
  }
  const a = c.about;
  const src = a.src
    ? `<a href="${esc(a.src)}" target="_blank" rel="noopener" title="${esc(`${a.src} (checked ${a.checked})`)}">Source</a>`
    : a.fromScan ? `<span title="What the scan found: the program's entry and its folder.">From the scan</span>`
      : `<span title="${esc(CONFIDENCE[a.confidence] || "")}">From the folder's own files</span>`;
  return `<div class="about">
    <div class="about__head">${adviceBadge(c)}${a.owner ? `<strong class="about__owner">${esc(a.owner)}</strong>` : ""}</div>
    <p class="about__what">${esc(a.what)}</p>
    ${a.used ? `<p class="about__remove xs"><span class="about__label">Checked:</span> ${esc(a.used)}</p>` : ""}
    ${a.remove && a.advice !== "windows" ? `<p class="about__remove"><span class="about__label">If removed:</span> ${esc(a.remove)}</p>` : ""}
    <p class="about__src xs muted">${src} · <span title="${esc(CONFIDENCE[a.confidence] || "")}">${esc(a.confidence)} confidence</span></p>
  </div>`;
}

/** What is inside: counts by kind, total, last change, and who made the programs in it. */
export function insideHtml(c) {
  const f = c.inside;
  if (!f) return `<span class="muted xs" title="Press Look inside to read what this folder holds.">Not looked inside yet</span>`;
  if (f.gone) return `<span class="muted xs">${esc(f.text)}</span>`;
  const entries = f.entries?.length
    ? `<details class="evidence"><summary class="disclose disclose--inline" title="The first files and folders in it">Show what is in it</summary><ul>${f.entries.map((e) => `<li>${esc(e)}</li>`).join("")}${f.more ? `<li class="muted">and ${f.more} more</li>` : ""}</ul></details>`
    : "";
  const made = f.made?.length ? `<div class="xs muted" title="Company and product names written inside its programs">Programs by: ${esc(f.made.join("; "))}</div>` : "";
  return `<div class="inside"><span class="small">${esc(f.text)}</span>${made}${entries}</div>`;
}

/** The sort keys of a folder row. */
export const ADVICE_ORDER = ["leftover", "cache", "check", "keep", "windows"];
export const adviceRank = (c) => (c.gone ? 6 : c.about ? ADVICE_ORDER.indexOf(c.about.advice) : 5);
