// A plain sortable table for lists that are not grouped (the clean-up lists, the unclaimed folders).
// Column titles are buttons (keyboard works), the sorted column shows its direction, and every title has a tooltip.
// columns: [{ key, label, width?, cls?, tip?, sort?: (row) => value, cell: (row) => html }]
import { esc, sortRows } from "/shared/js/kit.mjs";

/** Sorts rows by the column key and direction in sort ({ key, dir }); unknown keys keep the order. */
export function sortBy(rows, columns, sort) {
  const accessors = Object.fromEntries(columns.filter((c) => c.sort).map((c) => [c.key, c.sort]));
  return sort?.key && accessors[sort.key] ? sortRows(rows, accessors, sort) : rows;
}

/**
 * The table's HTML. id names the table for the sort clicks (data-table-sort="id"); rowAttrs(row) adds attributes to
 * each row; minWidth keeps columns readable (the table scrolls sideways in a narrow window instead of squeezing).
 */
export function sortableTable({ id, columns, rows, sort = null, rowAttrs = () => "", empty = "Nothing here.", minWidth = 900, caption = "" }) {
  if (!rows.length) return `<p class="empty">${esc(empty)}</p>`;
  const head = columns.map((c) => {
    const aria = sort?.key === c.key ? (sort.dir > 0 ? "ascending" : "descending") : "none";
    const label = c.sort
      ? `<button type="button" class="tt-sort" data-table-sort="${esc(id)}" data-key="${esc(c.key)}" title="${esc(`${c.tip ? `${c.tip} ` : ""}Click to sort${aria === "ascending" ? " the other way" : ""}.`)}">${esc(c.label)}</button>`
      : `<span${c.tip ? ` title="${esc(c.tip)}"` : ""}>${esc(c.label)}</span>`;
    return `<th scope="col" class="${esc(c.cls || "")}"${c.sort ? ` aria-sort="${aria}"` : ""}>${label}</th>`;
  }).join("");
  const body = sortBy(rows, columns, sort).map((r) => `<tr ${rowAttrs(r)}>${columns.map((c) => `<td class="${esc(c.cls || "")}"><div class="cell">${c.cell(r)}</div></td>`).join("")}</tr>`).join("");
  return `<div class="data-table sort-host"><table class="sort-table" style="--table-min:${Number(minWidth) || 900}px"${caption ? ` aria-label="${esc(caption)}"` : ""}>
    <colgroup>${columns.map((c) => `<col${c.width ? ` style="width:${esc(c.width)}"` : ""}>`).join("")}</colgroup>
    <thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/** The next sort after a click on a column title: the same column flips, another starts ascending (size: largest first). */
export function nextSort(current, key, { descFirst = [] } = {}) {
  if (current?.key === key) return { key, dir: -current.dir };
  return { key, dir: descFirst.includes(key) ? -1 : 1 };
}
