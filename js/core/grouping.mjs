// Grouping: which programs belong together, and why. Three steps, first match wins:
//  1. family   rules/families.json: one kind of install (Visual C++ runtimes, Adobe Creative Cloud, ...)
//  2. topic    rules/brands.json: one company's programs for one job (Canon printing, GitHub tools, ...)
//  3. cluster  apps of one brand that share a distinctive word (3 or more apps) form a group named after that word
// Groups need at least two members. A brand needs at least two apps to be shown as a group at all.
import { tokens } from "./names.mjs";

// Rule patterns are compiled once and reused: grouping runs them for every app.
const cache = new Map();
// A broken pattern in a rules file matches nothing, so one typo cannot stop the whole list (the tests catch it).
const NEVER = /(?!)/;
const re = (pattern) => {
  if (!cache.has(pattern)) {
    let compiled = NEVER;
    try { compiled = new RegExp(pattern, "i"); } catch { /* left as NEVER */ }
    cache.set(pattern, compiled);
  }
  return cache.get(pattern);
};

// Words too common to name a product family. Clustering never uses them.
const GENERIC = new Set([
  "x64", "x86", "arm64", "beta", "preview", "runtime", "driver", "drivers", "helper", "service", "client", "control", "app", "apps",
  "suite", "pro", "lite", "free", "plus", "edition", "extension", "extensions", "studio", "studios", "local", "experience", "host",
  "platform", "store", "settings", "package", "framework", "library", "libraries", "player", "viewer", "manager", "launcher", "updater",
  "installer", "notification", "notifications", "preview", "dependencies", "sdk", "web", "cloud", "online", "digital", "system", "game", "games",
  "visual", "image", "images", "file", "files", "video", "audio", "photo", "photos", "music", "mail", "network", "office", "server",
  "data", "media", "camera", "display", "graphics", "bluetooth", "wireless", "security", "defender", "terminal",
  "source", "main", "shared", "common", "desktop", "redistributable", "redistributables", "native", "user", "machine",
]);

/** Family of an app (rules/families.json), first match wins. Built-in-only families need a built-in app. */
export function familyOf(app, families) {
  const names = [app.name, app.rawName].filter(Boolean);
  for (const f of families.families || []) {
    if (f.requireBuiltIn && !app.builtIn) continue;
    if (f.publisher && !re(f.publisher).test(app.publisher || "")) continue;
    if (names.some((n) => re(f.match).test(n))) return f;
  }
  return null;
}

/** The brand an app belongs to: by its publisher first, then by its name. */
export function brandOf(app, brands) {
  for (const b of brands) {
    if (b.publisher && app.publisher && re(b.publisher).test(app.publisher)) return b;
  }
  const names = [app.name, app.rawName].filter(Boolean);
  for (const b of brands) {
    if (b.names && names.some((n) => re(b.names).test(n))) return b;
  }
  return null;
}

/** The topic inside a brand that an app belongs to, or null. */
export function topicOf(app, brand) {
  const names = [app.name, app.rawName].filter(Boolean);
  for (const t of brand.topics || []) {
    if (names.some((n) => re(t.match).test(n))) return t;
  }
  return null;
}

/** Words of a brand name, so "Microsoft" does not become a group of its own. */
const brandWords = (brand) => new Set(tokens(brand.name));

/**
 * Clusters loose apps of one brand by a shared distinctive word. Words are used once, most common first.
 * Returns [{ word, apps }] with at least three apps per cluster.
 */
export function clusterByWord(apps, brand) {
  const skip = brandWords(brand);
  const byWord = new Map();
  for (const a of apps) {
    for (const w of new Set(tokens(a.name))) {
      if (skip.has(w) || GENERIC.has(w) || w.length < 3 || /^\d+$/.test(w)) continue;
      byWord.set(w, [...(byWord.get(w) || []), a]);
    }
  }
  const taken = new Set();
  const clusters = [];
  for (const [word, list] of [...byWord.entries()].sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0]))) {
    const free = list.filter((a) => !taken.has(a.key));
    if (free.length >= 3) {
      free.forEach((a) => taken.add(a.key));
      clusters.push({ word, apps: free });
    }
  }
  return clusters;
}

const title = (w) => w.charAt(0).toUpperCase() + w.slice(1);

// Top folders that many unrelated programs share. They never form a group.
const DEFAULT_EXCLUDE = ["^WindowsApps$", "^Common Files$", "^Package Cache$", "^Microsoft$", "^Packages$", "^Temp$", "^Programs$", "^Microsoft Shared$"];

/**
 * The top folder of a location: the first folder under Program Files, Program Files (x86), ProgramData,
 * AppData\Local\Programs, AppData\Local or AppData\Roaming. Returns { path, name } or null.
 */
export function topFolder(location) {
  const p = String(location || "");
  const m = p.match(/^([a-z]:\\(?:program files(?: \(x86\))?|programdata|users\\[^\\]+\\appdata\\local\\programs|users\\[^\\]+\\appdata\\(?:local|roaming))\\([^\\]+))/i);
  return m ? { path: m[1], name: m[2] } : null;
}

/**
 * Sets group fields on every app: brandId, brandName, groupId, groupName, groupWhy, familyId, familyName, familyChild.
 * Mutates the apps and returns { brands: [...], groups: [...] } for the UI.
 */
/** @param {any[]} apps @param {{ families?: { families: any[] }, brands?: any[], folderGroups?: { known?: any[], exclude?: string[] }, childLabel?: (a: any, fam: any) => string }} [o] */
export function assignGroups(apps, { families = { families: [] }, brands = [], folderGroups = { known: [] }, childLabel = (a) => a.name } = {}) {
  const groups = new Map();
  const addTo = (id, name, why, app, extra = {}) => {
    if (!groups.has(id)) groups.set(id, { id, name, why, members: [], ...extra });
    groups.get(id).members.push(app);
  };

  for (const a of apps) {
    a.brandId = null; a.brandName = null; a.groupId = null; a.groupName = null; a.groupWhy = null;
    a.familyId = null; a.familyName = null; a.familyChild = a.name; a.viaOverride = null;
    const fam = familyOf(a, families);
    const brand = brandOf(a, brands);
    if (brand) { a.brandId = brand.id; a.brandName = brand.name; a.viaOverride = brand.installedVia || null; }
    if (fam) {
      a.familyId = fam.id; a.familyName = fam.name; a.familyWhy = fam.why || null; a.familyChild = childLabel(a, fam);
      // A check-only family (group: false) keeps its checks, but the brand's topics do the grouping.
      if (fam.group !== false) {
        addTo(`fam:${fam.id}`, fam.name, fam.why, a, { kind: "family", brandId: brand?.id || null });
        a.groupId = `fam:${fam.id}`; a.groupName = fam.name; a.groupWhy = fam.why;
        continue;
      }
    }
    const topic = brand && topicOf(a, brand);
    if (brand && topic) {
      const id = `topic:${brand.id}:${topic.id}`;
      addTo(id, topic.name, topic.why, a, { kind: "topic", brandId: brand.id });
      a.groupId = id; a.groupName = topic.name; a.groupWhy = topic.why;
      if (topic.installedVia) a.viaOverride = topic.installedVia;
    }
  }

  // Step 3: Windows' own packages that no family or topic took (sign-in, Start, File Explorer, dialogs) form one
  // group, so dozens of system parts do not crowd the list. Before word clusters, which would split them by name.
  const system = apps.filter((a) => !a.groupId && a.windowsPackage);
  if (system.length >= 2) {
    const id = "sys:windows";
    const why = "Packages that Windows itself installs and needs: sign-in, Start, File Explorer, dialogs and other parts of the system. Windows updates them and does not let you remove them.";
    for (const a of system) { a.groupId = id; a.groupName = "Windows system packages"; a.groupWhy = why; }
    const brandIds = new Set(system.map((a) => a.brandId));
    groups.set(id, { id, name: "Windows system packages", why, members: system, kind: "system", brandId: brandIds.size === 1 ? [...brandIds][0] : null });
  }

  // Step 3b: inside each brand, apps not yet in a group are clustered by a shared word.
  for (const brand of brands) {
    const loose = apps.filter((a) => a.brandId === brand.id && !a.groupId);
    for (const c of clusterByWord(loose, brand)) {
      const id = `word:${brand.id}:${c.word}`;
      const name = `${brand.name} ${title(c.word)}`;
      const why = `${c.apps.length} ${brand.name} programs share the word "${c.word}", so they are probably one product family.`;
      for (const a of c.apps) { a.groupId = id; a.groupName = name; a.groupWhy = why; }
      groups.set(id, { id, name, why, members: c.apps, kind: "cluster", brandId: brand.id });
    }
  }

  // Step 4: programs that are still loose and have no brand, but live in the same top folder, belong together:
  // one launcher (Steam) or one vendor installed them. Known launchers get a clear name, category and installer.
  const byTop = new Map();
  for (const a of apps) {
    if (a.groupId || a.brandId) continue;
    const top = topFolder(a.location);
    if (!top || (folderGroups.exclude || DEFAULT_EXCLUDE).some((p) => re(p).test(top.name))) continue;
    byTop.set(top.path.toLowerCase(), { top, apps: [...(byTop.get(top.path.toLowerCase())?.apps || []), a] });
  }
  for (const [key, { top, apps: members }] of byTop) {
    if (members.length < 2) continue;
    const rule = (folderGroups.known || []).find((k) => re(k.match).test(top.name));
    const id = `dir:${key}`;
    const name = rule?.name || top.name;
    const why = rule?.why || `${members.length} programs live in the same folder (${top.path}), so one installer or launcher put them there.`;
    for (const a of members) {
      a.groupId = id; a.groupName = name; a.groupWhy = why;
      if (rule?.installedVia && !/steam\.exe$/i.test(a.rawName || "") && a.name !== "Steam") a.viaOverride = rule.installedVia;
      if (rule?.category) a.categoryOverride = rule.category;
    }
    groups.set(id, { id, name, why, members, kind: "folder", brandId: null, path: top.path });
  }

  // A group with one member is not a group: its app stays loose in its brand.
  for (const [id, g] of [...groups]) {
    if (g.members.length < 2) {
      for (const a of g.members) {
        a.groupId = null; a.groupName = null; a.groupWhy = null;
        if (g.kind === "family") { a.familyId = null; a.familyName = null; a.familyWhy = null; a.familyChild = a.name; }
      }
      groups.delete(id);
    }
  }

  // A brand with fewer than two apps is not a brand: its app is shown on its own.
  const brandCount = new Map();
  for (const a of apps) if (a.brandId) brandCount.set(a.brandId, (brandCount.get(a.brandId) || 0) + 1);
  for (const a of apps) if (a.brandId && brandCount.get(a.brandId) < 2) { a.brandId = null; a.brandName = null; }

  return { groups: [...groups.values()], brands: brands.filter((b) => (brandCount.get(b.id) || 0) >= 2).map((b) => ({ id: b.id, name: b.name, count: brandCount.get(b.id) })) };
}
