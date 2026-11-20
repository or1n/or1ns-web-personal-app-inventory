// The latest-version cell: a version when one is known, otherwise "?" that opens the search trail and a form
// where the user can point to a page that shows the version. The form saves through the server.
import { esc } from "/shared/js/kit.mjs";
import { popId, versionHtml } from "./cells.mjs";

/** Latest value, or the "?" with its popover. ctx.scope keeps the ids unique when the same app appears twice (table and cards). */
export function latestCell(a, ctx = {}) {
  const scope = ctx.scope || "";
  // A data folder or a part of Windows shown with its program has no version of its own.
  if (a.isFolder) return `<span class="muted" title="${esc(a.about?.what || "A folder, not a program")}">${a.activity === "system" ? "With Windows" : "Data of a program"}</span>`;
  if (a.latest) {
    const cls = a.latestStatus === "update" ? "is-new" : "";
    const note = a.latestStatus === "unknown-installed" ? `<div class="xs muted">installed version not recorded</div>` : "";
    // The action button can point here too, so the popover is present whenever the action needs it.
    return `<span class="ver-num ${cls}" title="${esc(a.latestFrom || "")}">${versionHtml(a.latest)}</span>${note}${a.actionCode === "check" ? whereLooked(a, scope) : ""}`;
  }
  // A part of Windows has no version of its own to look up: Windows Update brings it.
  if (a.latestStatus === "system") return `<span class="muted" title="Windows Update keeps Windows' own packages current, so there is no separate latest version to look up.">With Windows</span>`;
  return `<button type="button" class="qbtn" popovertarget="${popId(a.key, scope)}" aria-label="Where we looked for the latest ${esc(a.name)} version" title="Where we looked">?</button>${whereLooked(a, scope)}`;
}

/**
 * The popover: every source tried, in order, and a form to add one. Only an empty shell is put in the page; its
 * content is made when it opens (initWhereLooked), so a list of hundreds of programs does not carry hundreds of forms.
 */
export function whereLooked(a, scope = "") {
  const id = popId(a.key, scope);
  return `<div id="${id}" popover class="where" role="dialog" aria-labelledby="${id}-title" data-where-key="${esc(a.key)}"></div>`;
}

/** Fills a "Where we looked" popover just before it opens. appFor(key) finds the program. */
export function initWhereLooked(appFor) {
  document.addEventListener("beforetoggle", (e) => {
    const pop = e.target;
    if (e.newState !== "open" || !pop?.dataset?.whereKey || pop.childElementCount) return;
    const a = appFor(pop.dataset.whereKey);
    if (a) pop.innerHTML = whereInner(a, pop.id);
  }, true);
}

function whereInner(a, id) {
  const trail = (a.latestTried || []).map((t) => `<li><b>${esc(t.source)}:</b> ${esc(t.result)}</li>`).join("");
  return `
    <h3 id="${id}-title">Where we looked: ${esc(a.name)}</h3>
    <p class="xs muted">Installed version: ${esc(a.version || "not recorded")}. Publisher: ${esc(a.publisher || "not recorded")}.</p>
    <ol class="trail">${trail || "<li>No source was checked.</li>"}</ol>
    <form class="where__form" data-latest-form data-key="${esc(a.key)}" data-name="${esc(a.name)}">
      <p class="xs strong">Know where to look? Give the page that shows the latest version.</p>
      <label class="field"><span class="field__label">Web page (https://…)</span>
        <input class="input" name="url" type="url" required placeholder="https://example.com/downloads" inputmode="url" autocomplete="off"></label>
      <label class="field"><span class="field__label">Version it shows (optional)</span>
        <input class="input" name="version" placeholder="for example 3.2.1" autocomplete="off"></label>
      <div class="cluster">
        <button class="btn btn--primary btn--sm" type="submit">Save source</button>
        <button class="btn btn--ghost btn--sm" type="button" popovertarget="${id}" popovertargetaction="hide">Close</button>
      </div>
      <p class="form-msg xs" role="status" aria-live="polite"></p>
    </form>`;
}
