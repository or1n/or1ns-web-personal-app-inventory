// The latest-version cell: a version when one is known, otherwise "?" that opens the search trail and a form
// where the user can point to a page that shows the version. The form saves through the server.
import { html, nothing, fresh } from "/shared/js/view.mjs";
import { popId, versionHtml } from "./cells.mjs";
import { t as tl } from "../i18n.mjs";

/** Latest value, or the "?" with its popover. ctx.scope keeps the ids unique when the same app appears twice (table and cards). */
export function latestCell(a, ctx = {}) {
  const scope = ctx.scope || "";
  // A data folder or a part of Windows shown with its program has no version of its own.
  if (a.isFolder) return html`<span class="muted" title="${a.about?.what || "A folder, not a program"}">${a.activity === "system" ? "With Windows" : "Data of a program"}</span>`;
  if (a.latest) {
    const cls = a.latestStatus === "update" ? "is-new" : "";
    const note = a.latestStatus === "unknown-installed" ? html`<div class="xs muted">${tl("installedVersionNotRecorded")}</div>` : "";
    // The action button can point here too, so the popover is present whenever the action needs it.
    return html`<span class="ver-num ${cls}" title="${a.latestFrom || ""}">${versionHtml(a.latest)}</span>${note}${a.actionCode === "check" ? whereLooked(a, scope) : ""}`;
  }
  // A part of Windows has no version of its own to look up: Windows Update brings it.
  if (a.latestStatus === "system") return html`<span class="muted" title="${tl("windowsUpdateKeepsWindowsOwn")}">${tl("withWindows")}</span>`;
  return html`<button type="button" class="qbtn" popovertarget="${popId(a.key, scope)}" aria-label="Where we looked for the latest ${a.name} version" title="${tl("whereWeLooked")}">?</button>${whereLooked(a, scope)}`;
}

/**
 * The popover: every source tried, in order, and a form to add one. Only an empty shell is put in the page; its
 * content is made when it opens (initWhereLooked), so a list of hundreds of programs does not carry hundreds of forms.
 */
export function whereLooked(a, scope = "") {
  const id = popId(a.key, scope);
  return html`<div id="${id}" popover class="where" role="dialog" aria-labelledby="${id}-title" data-where-key="${a.key}"></div>`;
}

/** Fills a "Where we looked" popover just before it opens. appFor(key) finds the program. */
export function initWhereLooked(appFor) {
  document.addEventListener("beforetoggle", (e) => {
    const pop = e.target;
    if (e.newState !== "open" || !/** @type {any} */ (pop)?.dataset?.whereKey || /** @type {any} */ (pop).childElementCount) return;
    const a = appFor(/** @type {any} */ (pop).dataset.whereKey);
    if (a) fresh(whereInner(a, /** @type {any} */ (pop).id), /** @type {HTMLElement} */ (pop));
  }, true);
}

function whereInner(a, id) {
  const trail = (a.latestTried || []).map((t) => html`<li><b>${t.source}:</b> ${t.result}</li>`);
  return html`
    <h3 id="${id}-title">${tl("whereWeLooked2")} ${a.name}</h3>
    <p class="xs muted">${tl("installedVersion")} ${a.version || "not recorded"}${tl("publisher")} ${a.publisher || "not recorded"}.</p>
    <ol class="trail">${trail.length ? trail : html`<li>${tl("noSourceWasChecked")}</li>`}</ol>
    <form class="where__form" data-latest-form data-key="${a.key}" data-name="${a.name}">
      <p class="xs strong">${tl("knowWhereToLookGive")}</p>
      <label class="field"><span class="field__label">${tl("webPageHttps")}</span>
        <input class="input" name="url" type="url" required placeholder="${tl("httpsExampleComDownloads")}" inputmode="url" autocomplete="off"></label>
      <label class="field"><span class="field__label">${tl("versionItShowsOptional")}</span>
        <input class="input" name="version" placeholder="${tl("forExample321")}" autocomplete="off"></label>
      <div class="cluster">
        <button class="btn btn--primary btn--sm" type="submit">${tl("saveSource")}</button>
        <button class="btn btn--ghost btn--sm" type="button" popovertarget="${id}" popovertargetaction="hide">${tl("close")}</button>
      </div>
      <p class="form-msg xs" role="status" aria-live="polite"></p>
    </form>`;
}
