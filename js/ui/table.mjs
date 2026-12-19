// A plain sortable table for lists that are not grouped (the clean-up lists, the unclaimed folders).
// Column titles are buttons (keyboard works), the sorted column shows its direction, and every title has a tooltip.
// columns: [{ key, label, width?, cls?, tip?, sort?: (row) => value, cell: (row) => html }]
import { sortRows } from "/shared/js/kit.mjs";
import { html, nothing, sty } from "/shared/js/view.mjs";
import { attrs } from "./parts.mjs";

/** Sorts rows by the column key and direction in sort ({ key, dir }); unknown keys keep the order. */
export function sortBy(rows, columns, sort) {
  const accessors = Object.fromEntries(columns.filter((c) => c.sort).map((c) => [c.key, c.sort]));
  return sort?.key && accessors[sort.key] ? sortRows(rows, accessors, sort) : rows;
}

/**
 * The table's HTML. id names the table for the sort clicks (data-table-sort="id"); rowAttrs(row) gives an object of attributes for
 * each row; minWidth keeps columns readable (the table scrolls sideways in a narrow window instead of squeezing).
 */
/** @param {{ id: string, columns: any[], rows: any[], sort?: any, rowAttrs?: (row: any) => Record<string, string>, empty?: string, minWidth?: number, caption?: string }} o */
export function sortableTable({ id, columns, rows, sort = null, rowAttrs = () => ({}), empty = "Nothing here.", minWidth = 900, caption = "" }) {
  if (!rows.length) return html`<p class="empty">${empty}</p>`;
  const head = columns.map((c) => {
    const aria = sort?.key === c.key ? (sort.dir > 0 ? "ascending" : "descending") : "none";
    const label = c.sort
      ? html`<button type="button" class="tt-sort" data-table-sort=${id} data-key=${c.key} title=${`${c.tip ? `${c.tip} ` : ""}Click to sort${aria === "ascending" ? " the other way" : ""}.`}>${c.label}</button>`
      : html`<span title=${c.tip || nothing}>${c.label}</span>`;
    return html`<th scope="col" class=${c.cls || ""} aria-sort=${c.sort ? aria : nothing}>${label}</th>`;
  });
  const body = sortBy(rows, columns, sort).map((r) => html`<tr ${attrs(rowAttrs(r))}>${columns.map((c) => html`<td class=${c.cls || ""}><div class="cell">${c.cell(r)}</div></td>`)}</tr>`);
  return html`<div class="data-table sort-host"><table class="sort-table" ${sty(`--table-min:${Number(minWidth) || 900}px`)} aria-label=${caption || nothing}>
    <colgroup>${columns.map((c) => html`<col ${sty(c.width ? `width:${c.width}` : nothing)}>`)}</colgroup>
    <thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/** The next sort after a click on a column title: the same column flips, another starts ascending (size: largest first). */
export function nextSort(current, key, { descFirst = [] } = {}) {
  if (current?.key === key) return { key, dir: -current.dir };
  return { key, dir: descFirst.includes(key) ? -1 : 1 };
}
