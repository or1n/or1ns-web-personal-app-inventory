// Small lit-html parts for App Inventory: badge, button, a set of attributes, and the table + card list (dataView).
// Every value is drawn as text; attribute sets are objects ({ "data-open": id, title: "…" }), never markup.
import { html, nothing, fresh, ref, sty } from "/shared/js/view.mjs";

/** Sets every attribute of obj on the element (null / false leave it out, true sets it empty). */
export const attrs = (obj = {}) => ref((el) => {
  if (!el) return;
  for (const [k, v] of Object.entries(obj || {})) if (v != null && v !== false) el.setAttribute(k, v === true ? "" : String(v));
});

/** Badge: tone is one of good, warn, bad, info, muted, event. */
export const badge = (text, tone = "muted") => html`<span class=${`badge badge--${tone}`}>${text}</span>`;

/** Button: variant is primary, ghost or danger; size sm is optional; at is an attribute object. */
export function button(label, { variant = "ghost", size = "", at = {}, type = "button" } = {}) {
  const cls = ["btn", `btn--${variant}`, size ? `btn--${size}` : ""].filter(Boolean).join(" ");
  return html`<button class=${cls} type=${type} ${attrs(at)}>${label}</button>`;
}

/** The open / close chevron of a panel. */
export const CHEV = html`<span class="chev" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M6 3.5 10.5 8 6 12.5"/></svg></span>`;

/**
 * Data table + card list from the same data.
 * columns: [{ key, label, sort?: bool, cell: (row) => template, cls?: string, width?: string }]
 * sort: { key, dir } from the caller; rowKey: (row) => unique id; empty: text when no rows.
 */
export function dataView({ columns, rows, sort = null, rowKey, cardTitle, cardMeta = [], cardFoot = null, empty = "Nothing to show." }) {
  if (!rows.length) return { table: html`<p class="empty">${empty}</p>`, cards: html`<p class="empty">${empty}</p>` };
  const head = columns.map((c) => {
    const aria = sort && sort.key === c.key ? (sort.dir > 0 ? "ascending" : "descending") : "none";
    return html`<th scope="col" class=${c.cls || ""} data-sort=${c.sort ? c.key : nothing} aria-sort=${c.sort ? aria : nothing} tabindex=${c.sort ? "0" : nothing} ${sty(c.width ? `width:${c.width}` : nothing)}>${c.label}</th>`;
  });
  const body = rows.map((r) => html`<tr data-id=${rowKey(r)}>${columns.map((c) => html`<td class=${c.cls || ""}><div class="cell">${c.cell(r)}</div></td>`)}</tr>`);
  const table = html`<table><colgroup>${columns.map((c) => html`<col ${sty(c.width ? `width:${c.width}` : nothing)}>`)}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  const cards = rows.map((r) => html`
    <article class="card-item" data-id=${rowKey(r)}>
      <header class="card-item__head">${cardTitle(r)}</header>
      <dl class="card-item__meta">${cardMeta.map((m) => html`<div><dt>${m.label}</dt><dd>${m.cell(r)}</dd></div>`)}</dl>
      ${cardFoot ? html`<footer class="card-item__foot">${cardFoot(r)}</footer>` : nothing}
    </article>`);
  return { table, cards };
}

/** Draws a dataView into a host element (the .data-host container). */
export function mountDataView(host, view) {
  fresh(html`<div class="data-table">${view.table}</div><div class="data-cards">${view.cards}</div>`, host);
}
