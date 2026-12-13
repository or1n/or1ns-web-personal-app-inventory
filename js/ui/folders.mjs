// How a folder that no program claims is described: what it is (rules/folders.json), what removing it deletes, a
// recommendation, the source, and what is inside it (scripts/inspect.mjs). Used by the folder list under the
// programs and by the leftovers in the clean-up window, so both say the same.
import { html, nothing } from "/shared/js/view.mjs";
import { ADVICE } from "../core/folders.mjs";

const CONFIDENCE = {
  high: "Checked against the source.",
  medium: "Likely: from the source and what is inside the folder.",
  low: "A best guess from what is inside the folder; no source confirms it.",
};

/** The recommendation as a badge, with its meaning on hover. */
export function adviceBadge(c) {
  if (c.gone) return html`<span class="badge badge--muted" title="The folder no longer exists: it was removed after the scan.">Gone since the scan</span>`;
  const a = c.about ? ADVICE[c.about.advice] : null;
  if (!a) return html`<span class="badge badge--muted" title="Not in the folder database yet: decide from what is inside.">Not described yet</span>`;
  return html`<span class="badge badge--${a.tone}" title="${a.tip}">${a.label}</span>`;
}

/** Who made it and what it is, what removing it deletes, and where that comes from. */
export function aboutHtml(c) {
  if (!c.about) {
    return html`<div class="about">${adviceBadge(c)}<p class="about__what muted">${c.activityWhy || "No description yet."}</p></div>`;
  }
  const a = c.about;
  const src = a.src
    ? html`<a href="${a.src}" target="_blank" rel="noopener" title="${`${a.src} (checked ${a.checked})`}">Source</a>`
    : a.fromScan ? html`<span title="What the scan found: the program's entry and its folder.">From the scan</span>`
      : html`<span title="${CONFIDENCE[a.confidence] || ""}">From the folder's own files</span>`;
  return html`<div class="about">
    <div class="about__head">${adviceBadge(c)}${a.owner ? html`<strong class="about__owner">${a.owner}</strong>` : ""}</div>
    <p class="about__what">${a.what}</p>
    ${a.used ? html`<p class="about__remove xs"><span class="about__label">Checked:</span> ${a.used}</p>` : ""}
    ${a.remove && a.advice !== "windows" ? html`<p class="about__remove"><span class="about__label">If removed:</span> ${a.remove}</p>` : ""}
    <p class="about__src xs muted">${src} · <span title="${CONFIDENCE[a.confidence] || ""}">${a.confidence} confidence</span></p>
  </div>`;
}

/** What is inside: counts by kind, total, last change, and who made the programs in it. */
export function insideHtml(c) {
  const f = c.inside;
  if (!f) return html`<span class="muted xs" title="Press Look inside to read what this folder holds.">Not looked inside yet</span>`;
  if (f.gone) return html`<span class="muted xs">${f.text}</span>`;
  const entries = f.entries?.length
    ? html`<details class="evidence"><summary class="disclose disclose--inline" title="The first files and folders in it">Show what is in it</summary><ul>${f.entries.map((e) => html`<li>${e}</li>`)}${f.more ? html`<li class="muted">and ${f.more} more</li>` : ""}</ul></details>`
    : "";
  const made = f.made?.length ? html`<div class="xs muted" title="Company and product names written inside its programs">Programs by: ${f.made.join("; ")}</div>` : "";
  return html`<div class="inside"><span class="small">${f.text}</span>${made}${entries}</div>`;
}

/** The sort keys of a folder row. */
export const ADVICE_ORDER = ["leftover", "cache", "check", "keep", "windows"];
export const adviceRank = (c) => (c.gone ? 6 : c.about ? ADVICE_ORDER.indexOf(c.about.advice) : 5);
