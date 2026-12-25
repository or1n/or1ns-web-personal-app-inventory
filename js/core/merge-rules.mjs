// The public rules (rules/*.json) hold what any Windows PC may meet. A user adds what is only about their own
// programs and hardware in data/local-rules/<same file name>: same shape, only the extra parts. Pure: page and server.
//
//   lists    local entries come first (the first match wins), so they can also override a public entry
//   { id }   entries with the same id are merged, so a board or a driver maker can get extra data
//   objects  merged key by key; other values: the local one wins

/** The rule files a user may extend. */
export const LOCAL_RULE_FILES = [
  "brands.json", "categories.json", "curated.json", "drivers.json", "expected-sizes.json", "families.json",
  "folder-groups.json", "folders.json", "latest-versions.json", "publishers.json", "system-items.json", "twins.json",
];

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const idOf = (v) => (isObject(v) && typeof v.id === "string" ? v.id : null);

/** The public rules with the user's own rules applied. A missing or wrongly shaped part leaves the public one. */
export function mergeRules(base, local) {
  if (local === undefined || local === null) return base;
  if (Array.isArray(base)) {
    if (!Array.isArray(local)) return base;
    const ids = new Set(base.map(idOf).filter((id) => id !== null));
    const mine = new Map(local.filter((x) => ids.has(idOf(x))).map((x) => [idOf(x), x]));
    return [...local.filter((x) => !ids.has(idOf(x))), ...base.map((x) => (mine.has(idOf(x)) ? mergeRules(x, mine.get(idOf(x))) : x))];
  }
  if (isObject(base)) {
    if (!isObject(local)) return base;
    const out = { ...base };
    for (const [k, v] of Object.entries(local)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      out[k] = Object.hasOwn(base, k) ? mergeRules(base[k], v) : v;
    }
    return out;
  }
  return local;
}
