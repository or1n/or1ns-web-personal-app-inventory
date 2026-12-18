// The table's tree: brand → group → app, with sorting at every level and the rows that are visible.
// Pure: the UI only draws what this module returns.
import { ACTION } from "./build.mjs";
import { ACTIVITY_RANK } from "./activity.mjs";

const LATEST_RANK = { update: 0, unknown: 1, "unknown-installed": 1, store: 2, system: 3, latest: 4 };

/** Value of each column for one app, used for sorting. Numbers sort as numbers, text naturally. */
export const COLUMN_VALUE = {
  name: (a) => a.name,
  installedOn: (a) => a.installedOn || "",
  description: (a) => a.description || "",
  publisher: (a) => a.publisher || "",
  category: (a) => a.category,
  version: (a) => a.version || "",
  latest: (a) => (LATEST_RANK[a.latestStatus] ?? 9) * 1e6 + (a.updatable ? 0 : 1),
  status: (a) => LATEST_RANK[a.latestStatus] ?? 9,
  size: (a) => (a.sizeBytes == null ? -1 : a.sizeBytes),
  activity: (a) => ACTIVITY_RANK[a.activity] ?? 9,
  action: (a) => ACTION[a.actionCode]?.rank ?? 9,
  installedVia: (a) => a.installedVia || "",
  foundIn: (a) => (a.foundIn || []).join(", "),
  location: (a) => a.location || "",
  page: (a) => a.appPage || a.companyPage || "",
};

/** Compare two values for sorting. dir is 1 (ascending) or -1. */
export function compareValues(x, y, dir = 1) {
  const c = typeof x === "number" && typeof y === "number"
    ? x - y
    : String(x ?? "").localeCompare(String(y ?? ""), undefined, { numeric: true, sensitivity: "base" });
  return c * dir;
}

/**
 * Builds the tree. Groups go under their brand when the brand is shown; loose apps go under their brand, or at the top.
 * Node shapes: { kind: "brand"|"group"|"app", id, name, why?, children?, app? }
 */
export function buildTree(apps, { groups = [], brands = [] } = {}) {
  /** @type {Map<string, { kind: string, id: string, name: string, children: any[], why?: string | null, subtitle?: string }>} */
  const brandNodes = new Map(brands.map((b) => [b.id, { kind: "brand", id: b.id, name: b.name, children: [] }]));
  const groupNodes = new Map(groups.map((g) => [g.id, { kind: "group", id: g.id, name: g.name, why: g.why, children: [] }]));
  const top = [];

  for (const g of groups) {
    const node = groupNodes.get(g.id);
    const brand = g.brandId && brandNodes.get(g.brandId);
    if (brand) brand.children.push(node); else top.push(node);
  }
  for (const a of apps) {
    const leaf = { kind: "app", id: a.key, app: a };
    const group = a.groupId && groupNodes.get(a.groupId);
    if (group) { group.children.push(leaf); continue; }
    const brand = a.brandId && brandNodes.get(a.brandId);
    if (brand) brand.children.push(leaf); else top.push(leaf);
  }
  // Empty groups (for example after a filter) are not shown.
  const nonEmpty = (n) => !(n.kind === "group" && !n.children.length);
  for (const b of brandNodes.values()) {
    b.children = b.children.filter(nonEmpty);
    if (!b.children.length) continue;
    // A brand that holds only one group adds no information: show the group's programs straight under the brand.
    if (b.children.length === 1 && b.children[0].kind === "group") {
      const only = b.children[0];
      b.children = only.children;
      b.why = only.why;
      b.subtitle = only.name;
    }
    top.push(b);
  }
  return top.filter(nonEmpty);
}

/**
 * What a brand or group holds, for its header row: one value per column, or a count when the members differ.
 * Returns { count, publisher, category, totalBytes, sized, activity, updates, unknownLatest, latestCount, older, remnants,
 * installedVia, foundIn, location }.
 */
export function summarize(node) {
  const apps = appsUnder(node);
  const uniq = (values) => [...new Set(values.filter(Boolean))];
  const one = (values, plural) => (values.length === 1 ? values[0] : values.length ? `${values.length} ${plural}` : "");
  const sized = apps.filter((a) => a.sizeBytes != null);
  const count = (fn) => apps.filter(fn).length;
  const paths = apps.map((a) => a.location).filter(Boolean);
  return {
    count: apps.length,
    publisher: one(uniq(apps.map((a) => a.publisher)), "publishers"),
    category: one(uniq(apps.map((a) => a.category)), "categories"),
    totalBytes: sized.length ? sized.reduce((t, a) => t + a.sizeBytes, 0) : null,
    sized: sized.length,
    // How many programs have each folder activity ({ active: 5, remnant: 1, ... }), for the group's size cell.
    activity: apps.reduce((m, a) => { const k = a.activity || "unknown"; m[k] = (m[k] || 0) + 1; return m; }, {}),
    updates: count((a) => a.latestStatus === "update"),
    unknownLatest: count((a) => a.latestStatus === "unknown" || a.latestStatus === "unknown-installed"),
    latestCount: count((a) => a.latestStatus === "latest"),
    older: count((a) => a.superseded),
    remnants: count((a) => a.activity === "remnant"),
    installedVia: one(uniq(apps.map((a) => a.installedVia)), "install methods"),
    foundIn: uniq(apps.flatMap((a) => a.foundIn || [])),
    location: commonFolder(paths),
  };
}

/** The deepest folder that every path shares, or "" when they share none (or only the drive). */
export function commonFolder(paths) {
  if (!paths.length) return "";
  const split = paths.map((p) => String(p).split("\\").filter(Boolean));
  const first = split[0];
  let i = 0;
  while (i < first.length && split.every((s) => s[i] && s[i].toLowerCase() === first[i].toLowerCase())) i++;
  return i >= 2 ? first.slice(0, i).join("\\") : "";
}

/** The sort value of a node: an app's own column value, or its first child's value for a container. */
function nodeValue(node, column) {
  if (node.kind === "app") return COLUMN_VALUE[column] ? COLUMN_VALUE[column](node.app) : "";
  return node.sortValue;
}

/**
 * Sorts the tree in place at every level, by one column. Containers take the value of their first child after sorting;
 * by size they take their total, so a group of many mid-size programs sorts by the space it really takes.
 */
export function sortTree(nodes, column, dir = 1) {
  for (const n of nodes) {
    if (!n.children) continue;
    sortTree(n.children, column, dir);
    n.sortValue = column === "size"
      ? appsUnder(n).reduce((t, a) => t + (a.sizeBytes || 0), 0)
      : n.children.length ? nodeValue(n.children[0], column) : "";
  }
  nodes.sort((x, y) => compareValues(nodeValue(x, column), nodeValue(y, column), dir) || compareValues(x.name || x.app?.name, y.name || y.app?.name, 1));
  return nodes;
}

/**
 * The rows the table shows, in order. A group or brand row is always shown; its children only when it is open.
 * open: a Set of open node ids (brands and groups). Returns [{ node, level, parentId }].
 */
export function visibleRows(nodes, open, level = 0, parentId = null) {
  const rows = [];
  for (const n of nodes) {
    rows.push({ node: n, level, parentId });
    if (n.children && open.has(n.id)) rows.push(...visibleRows(n.children, open, level + 1, n.id));
  }
  return rows;
}

/** Ids of every container, so the UI can open all of them (for example while searching). */
export function containerIds(nodes, acc = []) {
  for (const n of nodes) {
    if (n.children) { acc.push(n.id); containerIds(n.children, acc); }
  }
  return acc;
}

/** The apps under a node, in order (for totals and for exports). */
export function appsUnder(node) {
  if (node.kind === "app") return [node.app];
  return (node.children || []).flatMap(appsUnder);
}
