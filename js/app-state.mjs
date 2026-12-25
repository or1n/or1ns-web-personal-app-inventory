// App Inventory page state, data and the tree (split from app.mjs).
import { buildApps, buildTree, sortTree, containerIds, appsUnder } from "./model.mjs";
import { api, readRule } from "./ui/api.mjs";
import { mergeRules } from "./core/merge-rules.mjs";
import { matches, isFiltered } from "./ui/filters.mjs";
import { drawDetails, loadHistory, renderCurrentView, renderProfileSelects, renderProfilesView } from "./app-render.mjs";

/** Groups with this many programs or fewer start open; bigger ones start closed. */
const OPEN_BY_DEFAULT_UP_TO = 15;

export const state = {
  rules: null, families: null, brands: [], folderGroups: { known: [] }, publishers: null, expectedSizes: [], latestManual: [],
  enrich: {}, lookup: {}, overrides: {}, latestOverrides: {}, catalogue: {}, curated: {}, steamDetails: {},
  profiles: [], current: null, currentId: null, view: "apps",
  filters: { q: "", status: "", activity: "", builtIn: false, critical: false, updatable: false, superseded: false, twice: false },
  sort: { column: "name", dir: 1 },
  group: true,
  userOpen: new Set(), userClosed: new Set(),
  tree: [], open: new Set(), visible: [],
  compareA: null, compareB: null,
  picks: new Map(), cleanupUi: { q: "", filter: "all", lq: "", lfilter: "all", sort: {} }, script: "",
  folders: { entries: [] }, folderFacts: {}, candUi: { filter: "leftover", sort: null }, detailSort: {}, history: [], goneSort: null, historySort: null,
};

// ---- Data ----------------------------------------------------------------------------

export async function loadReference() {
  // The user's own rules (data/local-rules/) are laid over the public ones.
  const local = api("/api/local-rules").catch(() => ({}));
  const rule = async (path, fallback) => mergeRules(await readRule(path, fallback), (await local)[path.slice("rules/".length)]);
  const [rules, families, brands, folderGroups, publishers, curated, expected, latest, folders, enrich, lookup, overrides, latestOverrides, catalogue, steamDetails, folderFacts] = await Promise.all([
    rule("rules/categories.json", { categories: [], fallback: "Other" }),
    rule("rules/families.json", { families: [], superseded: [] }),
    rule("rules/brands.json", { brands: [] }),
    rule("rules/folder-groups.json", { known: [] }),
    rule("rules/publishers.json", { aliases: {}, prefixes: [], exact: {} }),
    rule("rules/curated.json", { apps: {} }),
    rule("rules/expected-sizes.json", { entries: [] }),
    rule("rules/latest-versions.json", { entries: [] }),
    rule("rules/folders.json", { entries: [] }),
    api("/api/enrich").catch(() => ({})),
    api("/api/lookup").catch(() => ({})),
    api("/api/descriptions").catch(() => ({})),
    api("/api/latest-overrides").catch(() => ({})),
    api("/api/catalogue").catch(() => ({})),
    api("/api/steam").catch(() => ({})),
    api("/api/folder-facts").catch(() => ({})),
    loadHistory(),
    rule("rules/drivers.json", { vendors: [], boards: [] }).then((r) => { state.driverRules = r; }),
    rule("rules/twins.json", { entries: [] }).then((r) => { state.twinRules = r; }),
    rule("rules/system-items.json", { entries: [], kinds: {} }).then((r) => { state.systemRules = r; }),
    api("/api/system-research", { quiet: true }).then((r) => { state.systemResearch = r || {}; }).catch(() => { state.systemResearch = {}; }),
  ]);
  Object.assign(state, {
    rules, families, brands: brands.brands || [], folderGroups, publishers, curated,
    expectedSizes: (expected.entries || []).map((e) => ({ ...e, checked: e.checked || expected.checked })),
    latestManual: (latest.entries || []).map((e) => ({ ...e, checked: e.checked || latest.checked })),
    enrich, lookup, overrides, latestOverrides, catalogue, steamDetails, folders, folderFacts,
  });
}

/** Builds the app list for one scan, with every dataset applied (the server builds the same for the clean-up). */
export function build(scan) {
  const built = buildApps(scan, state.rules, {
    families: state.families, brands: state.brands, folderGroups: state.folderGroups, publishers: state.publishers,
    expectedSizes: state.expectedSizes, latestManual: state.latestManual, latestOverrides: state.latestOverrides,
    catalogue: state.catalogue, enrich: state.enrich, lookup: state.lookup, overrides: state.overrides,
    curated: state.curated, steamDetails: state.steamDetails, folders: state.folders, folderFacts: state.folderFacts,
  });
  return { scan, ...built, driverRules: state.driverRules, twinRules: state.twinRules, folderFacts: state.folderFacts, systemRules: state.systemRules, systemResearch: state.systemResearch };
}

export async function loadProfiles() {
  state.profiles = await api("/api/profiles").catch(() => []);
  renderProfileSelects();
  renderProfilesView();
}

// Only the newest choice is shown: a slow answer for an earlier one is dropped.
let opening = 0;
export async function openProfile(id) {
  const turn = ++opening;
  const scan = await api(`/api/profiles/${encodeURIComponent(id)}`);
  if (turn !== opening) return;
  state.current = build(scan);
  state.currentId = id;
  state.userOpen.clear();
  state.userClosed.clear();
  state.picks.clear();
  // The details panel (hardware, services) changes only with the profile, not with every filter click.
  drawDetails();
  renderCurrentView();
}

// ---- Tree and open state ---------------------------------------------------------------

/** Whether a group is open: the user's choice wins; otherwise small groups open, and every group opens while filtering. */
function isOpenNow(id, size, filtered) {
  if (state.userClosed.has(id)) return false;
  if (state.userOpen.has(id)) return true;
  return filtered || size <= OPEN_BY_DEFAULT_UP_TO;
}

/** The tree for the current filters and grouping, sorted, with what is open and the order the programs appear in. */
export function computeView() {
  const cur = state.current;
  const filtered = cur.apps.filter((a) => matches(a, state.filters));
  const liveGroups = state.group ? cur.groups.filter((g) => filtered.some((a) => a.groupId === g.id)) : [];
  const liveBrands = state.group ? cur.brands.filter((b) => filtered.some((a) => a.brandId === b.id)) : [];
  const tree = buildTree(filtered, { groups: liveGroups, brands: liveBrands });
  sortTree(tree, state.sort.column, state.sort.dir);
  const filteredNow = isFiltered(state.filters);
  const sizes = new Map();
  const walk = (nodes) => nodes.forEach((n) => { if (n.children) { sizes.set(n.id, appsUnder(n).length); walk(n.children); } });
  walk(tree);
  state.tree = tree;
  state.open = new Set(containerIds(tree).filter((id) => isOpenNow(id, sizes.get(id), filteredNow)));
  state.visible = tree.flatMap((n) => appsUnder(n));
  return { filtered };
}
