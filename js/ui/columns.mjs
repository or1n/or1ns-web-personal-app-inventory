// The table's eight columns. Related values share a column, so the table needs less width and nothing is cut off:
//   Program (name + description) · Publisher (+ page) · Category (+ tags) · Installed · Latest and action ·
//   Size and activity · Installed via and found in · Location
// Each column draws an app's cell (`cell`) and a group's cell (`group`, from the group's summary).
// Widths add up to 100%; css/app.css gives the table a minimum width and switches to cards below it.
// Every cell is aligned left, so a column reads straight down; sizes use tabular numbers so they still line up.
import { html, nothing } from "/shared/js/view.mjs";
import { badge } from "./parts.mjs";
import { toggleView } from "/shared/js/tree-table.mjs";
import { installDateHtml, programCell, statusBadge, sizeActivityCell, sizeActivitySummary, locationCell, pathHtml, foundInCell, pageLink, actionButton, tagBadges, versionCell } from "./cells.mjs";
import { latestCell } from "./latest.mjs";
import { t as tl } from "../i18n.mjs";
import { catLabel } from "./filters.mjs";

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * First cell of a group row: the arrow and the name, then (lined up under the name) the count, the subtitle and the
 * reason the programs belong together.
 */
function groupName(node, s, ctx) {
  const sub = node.subtitle ? html`<span class="xs muted">${node.subtitle}</span>` : "";
  const why = node.why ? html`<div class="clamp-2 xs muted group-why" title="${node.why}">${node.why}</div>` : "";
  return html`<div class="tt-head">${toggleView(node, ctx.open)}</div>
    <div class="tt-meta">${badge(plural(s.count, "program", "programs"), "muted")}${sub}</div>${why}`;
}

function latestSummary(s) {
  const parts = [];
  if (s.updates) parts.push(html`<span class="badge badge--warn" title="${tl("programsInThisGroupWith")}">${plural(s.updates, "update", "updates")}</span>`);
  if (s.latestCount) parts.push(html`<span class="badge badge--good" title="${tl("programsInThisGroupThat")}">${s.latestCount} ${tl("latest")}</span>`);
  if (s.unknownLatest) parts.push(html`<span class="badge badge--muted" title="${tl("programsWithNoKnownLatest")}">${s.unknownLatest} ${tl("unknown")}</span>`);
  return parts.length ? html`<div class="badges">${parts}</div>` : html`<span class="muted">—</span>`;
}

export const COLUMNS = [
  {
    key: "name", label: tl("program"), width: "17%", tip: "Name, what it does, and where the description came from.",
    cell: (a, ctx) => programCell(a, ctx.level > 0 && a.familyName ? a.familyChild : a.name),
    group: groupName,
  },
  {
    key: "publisher", label: tl("publisher2"), width: "12%", tip: "The company (spellings merged into one name) and its official page.",
    cell: (a) => html`${a.publisher || "—"}<div class="xs">${pageLink(a)}</div>`,
    group: (n, s) => (s.publisher || "—"),
  },
  {
    key: "category", label: tl("category"), width: "10%", tip: "What kind of program it is, with flags such as Built-in or Older release.",
    cell: (a) => html`${catLabel(a.category)}${a.tags.length ? html`<div class="tags">${tagBadges(a)}</div>` : ""}`,
    group: (n, s) => (s.category || "—") + (s.older ? html`<div class="tags"><span class="badge badge--warn" title="${tl("olderReleasesInThisGroup")}">${s.older} ${tl("older")}</span></div>` : ""),
  },
  {
    key: "version", label: tl("version"), width: "8%", cls: "ver", tip: "The version on this PC.",
    cell: (a) => versionCell(a.version, a.updatable ? "is-old" : ""),
    group: () => html`<span class="muted">—</span>`,
  },
  {
    key: "installedOn", label: tl("installedOn"), width: "7%", tip: "When it was installed: Windows' own record, or else when its folder was made. Dates over two years old are marked.",
    cell: installDateHtml,
    group: (_n) => { return html`<span class="muted">—</span>`; },
  },
  {
    key: "latest", label: tl("latestAndAction"), width: "13%", tip: "The newest version found, whether this PC has it, and what you can do. A ? shows where we looked.",
    cell: (a, ctx) => html`<div class="latest-line badges">${latestCell(a, ctx)} ${statusBadge(a)}</div><div class="action-line">${actionButton(a, ctx?.scope)}</div>`,
    group: (n, s) => latestSummary(s),
  },
  {
    key: "size", label: tl("sizeAndActivity"), width: "10%", tip: "How much space it takes, and whether it looks in use or left over. A group shows its total and how many programs have each activity.",
    cell: sizeActivityCell,
    group: (n, s) => sizeActivitySummary(s),
  },
  {
    key: "installedVia", label: tl("installedViaAndFoundIn"), width: "10%", tip: "How it got onto this PC, and every place the scan saw it.",
    cell: (a) => html`${a.installedVia || "—"}<div>${foundInCell(a)}</div>`,
    group: (n, s) => html`${s.installedVia || "—"}<div class="xs muted">${s.foundIn.join(" · ")}</div>`,
  },
  {
    key: "location", label: tl("location"), width: "13%", cls: "loc", tip: "The program's folder, and how it was found.",
    cell: locationCell,
    group: (n, s) => (s.location
      ? html`${pathHtml(s.location)}<div class="loc-from">${tl("folderAllOfThemShare")}</div>`
      : html`<span class="muted xs">${tl("differentFolders")}</span>`),
  },
];
