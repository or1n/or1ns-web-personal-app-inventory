// Build the app list from one scan and the rule datasets. This is the only place the steps come together:
//   1. merge sources into one record per program   (collectRecords)
//   2. find each program's folder                  (locate)
//   3. details, publisher and category             (describe)
//   4. size and activity                           (activityOf)
//   5. latest version, with its search trail       (resolveLatest)
//   6. flags, actions, groups                      (flag, assignGroups)
// Every step is a pure function of the scan and the rules, so the whole build runs in tests too.
import { normalizeName, cleanName, cleanDescription, baseKey, yearOf, nameSimilarity, tokens, compareVersions } from "./names.mjs";

/** One program (or folder) row of the list: the build adds many fields; the overrides come from the group rules. @typedef {Record<string, any> & { viaOverride?: string | null, categoryOverride?: string | null }} AppRow */
import { cleanPublisher, canonicalPublisher, publisherFallback, publisherKey } from "./publishers.mjs";
import { activityOf, expectedFor } from "./activity.mjs";
import { resolveLatest } from "./latest.mjs";
import { lowerPath, parentOf, folderByName, bestChildFolder, isVendorFolder, isGeneralFolder } from "./location.mjs";
import { assignGroups } from "./grouping.mjs";
import { describeFolders } from "./folders.mjs";

const EMPTY_FAMILIES = { families: [], superseded: [] };
// Datasets are plain objects keyed by app: only their own keys count (an app called "constructor" finds nothing).
const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
export const ACTION = {
  update: { label: "Update (winget)", rank: 0 },
  review: { label: "Review (older, leftover or large)", rank: 1 },
  check: { label: "Find latest version", rank: 2 },
  manual: { label: "Update manually", rank: 3 },
  store: { label: "Updates in Store", rank: 4 },
  ok: { label: "Up to date", rank: 5 },
  keep: { label: "Keep (system)", rank: 6 },
};

const isWingetPackage = (id) => !!id && !/^(ARP|MSIX)/i.test(id);
// A Store package this small holds no program, only a desktop program's Windows integration (a "sparse" package).
const COMPANION_MAX = 1024 * 1024;

// Windows framework packages: shared parts that Store apps need. Windows installs and removes them itself.
const FRAMEWORK = /^(?:MSIX\\)?Microsoft\.(?:UI\.Xaml|VCLibs|NET\.Native|WindowsAppRuntime|WinAppRuntime|DirectXRuntime|Services\.Store\.Engagement|Advertising\.Xaml)\b/i;
export const isFramework = (rec) => !!rec.framework || FRAMEWORK.test(rec.wingetId || "") || FRAMEWORK.test(rec.rawName || "") || FRAMEWORK.test(rec.packageId || "");

/**
 * A package full name is Name_Version_Architecture_ResourceId_PublisherId. Name and publisher id together are the
 * package family, which stays the same when the package updates (winget can list a newer version than the Store list).
 */
export function parsePackage(full) {
  const p = String(full || "").split("_");
  if (p.length < 5) return null;
  return { name: p[0], version: p[1], arch: p[2], publisherId: p[p.length - 1], family: `${p[0]}_${p[p.length - 1]}`.toLowerCase() };
}

export function viaOf(rec) {
  if (rec.builtIn) return "Built into Windows";
  if (rec.wingetId) return "winget";
  const src = rec.sources || [];
  if (src.includes("store")) return "Microsoft Store (Appx)";
  if (src.includes("registry")) return "Installer (Programs and Features)";
  if (src.includes("steam")) return "Steam";
  if (src.includes("winget")) return "winget list entry";
  return "Found in folders only";
}

export function isBuiltIn(rec) {
  if (/^windows\b/i.test(rec.name) || /^microsoft\.windows/i.test(rec.name)) return true;
  // A Windows update ("Update for Windows 10 ... (KB5001716)"), a framework, or a package Windows does not let you remove.
  // systemSigned: Windows signed the package itself (SignatureKind System), so it shipped with Windows.
  if (/\(KB\d{6,}\)/.test(rec.name) || isFramework(rec) || rec.nonRemovable || rec.systemSigned) return true;
  return rec.sources.includes("store") && /microsoft/i.test(rec.publisher || "");
}

// A keyword of four letters or fewer must start a word: "sync" is not in "Async Text Service", "git" not in "Digital".
// Longer keywords, and ones that start with a sign (".net" in "ASP.NET"), match anywhere. Compiled once per keyword.
const keywordCache = new Map();
function hasKeyword(text, keyword) {
  const k = keyword.toLowerCase();
  if (k.length > 4 || !/^[a-z0-9]/.test(k)) return text.includes(k);
  if (!keywordCache.has(k)) keywordCache.set(k, new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  return keywordCache.get(k).test(text);
}

export function categorise(app, rules) {
  const name = String(app.name || "").toLowerCase();
  const pub = String(app.publisher || "").toLowerCase();
  for (const cat of rules.publisherRules || []) {
    if (pub && cat.publishers.some((p) => hasKeyword(pub, p))) return cat.name;
  }
  for (const cat of rules.categories || []) {
    if (cat.keywords.some((k) => hasKeyword(name, k) || (pub && hasKeyword(pub, k)))) return cat.name;
  }
  return rules.fallback || "Other";
}

// ---- 1. Merge sources ----------------------------------------------------------------

/**
 * One record per program. Store packages stay one record per package, so each installed version is its own row.
 * packagePublishers maps a package publisher id (8wekyb3d8bbwe) to its company, from rules/publishers.json.
 */
export function collectRecords(scan, { packagePublishers = {} } = {}) {
  const byKey = new Map();
  const add = (rec) => {
    const key = rec.key || normalizeName(rec.rawName || rec.name);
    if (!key) return null;
    const cur = byKey.get(key);
    if (!cur) {
      const created = { ...rec, key, sources: [rec.source], evidence: [...(rec.evidence || [])] };
      byKey.set(key, created);
      return created;
    }
    if (!cur.sources.includes(rec.source)) cur.sources.push(rec.source);
    for (const e of rec.evidence || []) if (!cur.evidence.includes(e)) cur.evidence.push(e);
    if (!cur.version && rec.version) cur.version = rec.version;
    if (!cur.publisher && rec.publisher) cur.publisher = rec.publisher;
    if (!cur.installDate && rec.installDate) cur.installDate = rec.installDate;
    if (!cur.location && rec.location) { cur.location = rec.location; cur.locationFrom = rec.locationFrom; }
    return cur;
  };

  for (const r of scan.registry || []) {
    // registryPath is the full key (it already ends with the key's name in schema 2 scans).
    const keyPath = r.registryPath && r.uninstallKey && !String(r.registryPath).endsWith(r.uninstallKey) ? `${r.registryPath}\\${r.uninstallKey}` : r.registryPath || "";
    const rec = {
      name: cleanName(r.name), rawName: r.name, version: r.version, publisher: cleanPublisher(r.publisher),
      location: r.installLocation, locationFrom: r.locationFrom || "", uninstallKey: r.uninstallKey, source: "registry",
      steamAppId: r.steamAppId || null, estimatedSizeKB: r.estimatedSizeKB ?? null, installDate: r.installDate || null,
      uninstall: {
        registryPath: keyPath, uninstallString: r.uninstallString || "", quiet: r.quietUninstallString || "",
        msi: !!r.windowsInstaller || /msiexec/i.test(r.uninstallString || ""), scope: r.scope || "",
      },
      evidence: [`Programs and Features (${keyPath || "registry"})`],
    };
    // Two installs of one program can differ only by a version the key drops (Python 3.11.9 and 3.14.7).
    // Keep the second one apart by its uninstall key, so both are shown.
    const key = normalizeName(r.name);
    const cur = byKey.get(key);
    if (cur && cur.sources.length === 1 && cur.sources[0] === "registry" && cur.version && r.version && cur.version !== r.version) {
      add({ ...rec, key: `${key}#${r.uninstallKey}` });
    } else {
      add(rec);
    }
  }
  for (const s of scan.store || []) {
    // A name Windows resolved is the one it shows (Paint, File Explorer). An unresolved manifest name is trusted only
    // when it reads like words; otherwise the package name is cleaned up. A package named by a GUID gets a plain label.
    const shown = s.displayName && !/^ms-resource:/i.test(s.displayName) ? s.displayName.trim() : "";
    const readable = shown && (s.displayNameResolved || shown.split(/\s+/).length >= 2);
    const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s.name);
    const name = readable ? cleanName(shown) : guid ? `Windows system package ${s.name.slice(0, 8)}` : cleanName(s.name);
    add({
      key: normalizeName(s.name), name, rawName: s.name, version: s.version, storeDescription: s.description || "",
      publisher: cleanPublisher(s.publisherDisplayName) || cleanPublisher(s.publisher), location: s.installLocation,
      nonRemovable: !!s.nonRemovable, framework: !!s.framework, systemSigned: s.signatureKind === "System",
      locationFrom: "Appx package folder", uninstallKey: s.uninstallKey, source: "store",
      uninstall: { packageFullName: s.uninstallKey || "" },
      evidence: [`Microsoft Store package "${s.name}" (Get-AppxPackage)`],
    });
  }

  // winget: a Store package is listed as MSIX\<package full name>. The same full name is an exact match; the same
  // package family with another version means the package updated between the two lists (winget's is the newer one).
  const storeByFull = new Map(), storeByFamily = new Map();
  for (const r of byKey.values()) {
    if (!r.sources.includes("store") || !r.uninstallKey) continue;
    storeByFull.set(String(r.uninstallKey).toLowerCase(), r);
    const fam = parsePackage(r.uninstallKey)?.family;
    if (fam) storeByFamily.set(fam, r);
  }
  // Where Store packages live (C:\Program Files\WindowsApps), read from the Store list itself.
  const appsRoot = parentOf([...storeByFull.values()].map((r) => r.location || "").find((l) => /\\windowsapps\\/i.test(l)) || "");
  for (const w of scan.winget?.installed || []) {
    const key = normalizeName(w.Name);
    const real = isWingetPackage(w.Id);
    if (/^MSIX\\/i.test(w.Id || "")) {
      const full = w.Id.slice(5);
      const pkg = parsePackage(full);
      const st = storeByFull.get(full.toLowerCase()) || (pkg && storeByFamily.get(pkg.family));
      if (st) {
        if (!st.sources.includes("winget")) st.sources.push("winget");
        st.evidence.push(`winget list (${w.Id})`);
        if (pkg && st.version && w.Version && compareVersions(w.Version, st.version) > 0) {
          st.evidence.push(`Updated to ${w.Version} while the scan ran (the Store list read ${st.version})`);
          st.version = w.Version;
          st.updatedDuringScan = true;
        }
        continue;
      }
      // A Windows package the Store list leaves out (a framework or a system package): winget still lists it.
      if (pkg && !byKey.has(key)) {
        add({
          key, name: cleanName(w.Name), rawName: w.Name, packageId: full, version: w.Version || pkg.version,
          publisher: packagePublishers[pkg.publisherId] || "", source: "store", uninstallKey: full,
          location: appsRoot ? `${appsRoot}\\${full}` : "", locationFrom: appsRoot ? "Appx package folder (from the package name)" : "",
          uninstall: { packageFullName: full },
          evidence: [`winget list (${w.Id}): a Windows package (framework or system part) that the Store list leaves out`],
        });
        byKey.get(key).sources.push("winget");
        continue;
      }
    }
    const rec = byKey.get(key);
    if (rec) {
      if (real) rec.wingetId = w.Id;
      if (!rec.version && w.Version) rec.version = w.Version;
      if (!rec.sources.includes("winget")) rec.sources.push("winget");
      rec.evidence.push(`winget list (${w.Id})`);
    } else {
      const created = add({ name: cleanName(w.Name), rawName: w.Name, version: w.Version, publisher: "", source: "winget", evidence: [`winget list (${w.Id})`] });
      if (created && real) created.wingetId = w.Id;
    }
  }

  // The same install listed by Programs and Features and by the Store: one record when name and version agree.
  const nameOf = (r) => String(r.name || "").toLowerCase();
  const nonStoreByName = new Map();
  for (const r of byKey.values()) if (!r.sources.includes("store")) nonStoreByName.set(nameOf(r), [...(nonStoreByName.get(nameOf(r)) || []), r]);
  for (const s of [...byKey.values()]) {
    if (!s.sources.includes("store")) continue;
    const sameVersion = (r) => !r.version || !s.version || r.version === s.version;
    const named = (nonStoreByName.get(nameOf(s)) || []).filter((r) => byKey.get(r.key) === r);
    const match = named.find(sameVersion);
    // A tiny Store package with a desktop program's name (AdobeAcrobatDCCoreApp is "Adobe Acrobat", 42 KB) is that
    // program's Windows package for File Explorer and the Start menu, not a second install: the program keeps the row.
    const bytes = scan.sizes?.[lowerPath(s.location)]?.bytes;
    const companion = !match && bytes != null && bytes < COMPANION_MAX && named[0];
    if (companion) {
      companion.evidence.push(`Its Windows package ${s.uninstallKey || s.rawName} (${Math.round(bytes / 1024)} KB, File Explorer and Start menu integration) is removed with it`);
      byKey.delete(s.key);
      continue;
    }
    if (!match) continue;
    for (const src of match.sources) if (!s.sources.includes(src)) s.sources.push(src);
    s.evidence = [...new Set([...s.evidence, ...match.evidence])];
    if (!s.publisher && match.publisher) s.publisher = match.publisher;
    if (!s.wingetId && match.wingetId) s.wingetId = match.wingetId;
    if (!s.version && match.version) s.version = match.version;
    byKey.delete(match.key);
  }

  // Steam: every game manifest is a program. A registry entry "Steam App <id>" is the same game; otherwise the
  // manifest adds the game on its own (Steam does not always register tools such as Steamworks Shared).
  const bySteamId = new Map();
  for (const r of byKey.values()) if (r.steamAppId && !bySteamId.has(String(r.steamAppId))) bySteamId.set(String(r.steamAppId), r);
  for (const g of scan.steam?.games || []) {
    const evidence = `Steam library manifest appmanifest_${g.appid}.acf (build ${g.buildId || "?"}, updated ${g.lastUpdated || "?"})`;
    const rec = bySteamId.get(String(g.appid));
    if (rec) {
      rec.evidence.push(evidence);
      if (!rec.sources.includes("steam")) rec.sources.push("steam");
      continue;
    }
    add({ key: `steam-${g.appid}`, name: cleanName(g.name), rawName: g.name, version: "", publisher: "", source: "steam", steamAppId: g.appid, location: g.path, locationFrom: "Steam library manifest", evidence: [evidence] });
  }
  return byKey;
}

// ---- 2. Locate ----------------------------------------------------------------------

/**
 * The program's folder. Installers often record a shared parent (C:\Program Files\Adobe), so the child folder
 * whose name matches the program is used. Shared folders with no matching child are flagged, not sized.
 */
export function locate(rec, ctx) {
  // A Steam game's folder is in its library manifest: steamapps\common\<installdir>. That is exact, so it wins.
  const game = rec.steamAppId && ctx.steamGames.get(rec.steamAppId);
  if (game) return { location: game.path, locationFrom: "Steam library manifest (steamapps\\common)" };
  let loc = rec.location || "";
  let from = rec.locationFrom || "";
  // A general folder (Downloads, the profile, a drive) is where a portable program was run from, not its folder:
  // its size is everything in it. It is set aside, and the other ways of finding the folder are tried.
  let note = "";
  if (loc && isGeneralFolder(loc)) {
    note = `The installer recorded ${loc}, a general folder that is not the program's own, so it is not used.`;
    rec.evidence.push(`Recorded folder ${loc} is a general folder (not used for size or clean-up)`);
    loc = ""; from = "";
  }
  const shortcut = ctx.shortcuts.get(rec.key);
  if (shortcut) {
    rec.evidence.push(`Start menu shortcut "${shortcut.name}" (${shortcut.scope === "user" ? "this user" : "all users"})`);
    if (!loc) { loc = parentOf(shortcut.target); from = "Start menu shortcut target"; }
  }
  // A vendor folder holds several programs; but a folder named after the program itself (Steam's own folder) is its home.
  const ownFolder = loc && nameSimilarity(rec.name, loc.split("\\").pop()) >= 0.8;
  if (loc && !ownFolder && isVendorFolder(loc, ctx.folders)) {
    const child = bestChildFolder(rec.name, loc, ctx.folders);
    if (child) { from = `Matched inside ${loc}`; loc = child.folder.path; }
  }
  if (!loc) {
    const svc = ctx.serviceByName.get(normalizeName(rec.name));
    if (svc) { loc = parentOf(svc.path); from = "Windows service program folder"; }
  }
  if (!loc) {
    const f = folderByName(rec.name, ctx.folders);
    if (f) { loc = f.folder.path; from = "Folder name match"; }
  }
  if (loc && isGeneralFolder(loc)) { loc = ""; from = ""; }
  const folder = ctx.folderIndex.get(rec.key);
  if (folder) rec.evidence.push(`Folder ${folder.path}`);
  return { location: loc, locationFrom: loc ? (note ? `${from}. ${note}` : from) : note };
}

// ---- Build --------------------------------------------------------------------------

/**
 * scan:   the collector's JSON (schema 2; schema 1 works without sizes, services or hardware)
 * rules:  { categories }                       rules/categories.json
 * opts:   families, brands, publishers, expectedSizes, latestManual, latestOverrides, catalogue,
 *         enrich, lookup, curated, overrides   the datasets (see README)
 */
export function buildApps(scan, rules, opts = {}) {
  const families = opts.families || EMPTY_FAMILIES;
  const brands = opts.brands || [];
  const aliases = opts.publishers?.aliases || {};
  const sizes = scan.sizes || {};
  const folders = scan.folders || [];
  const services = scan.services || [];
  const startup = scan.startup || [];
  const curated = opts.curated?.apps || {};
  const catalogue = opts.catalogue || {};
  const manual = opts.latestManual || [];
  // Vendor-page rules, compiled once. A rule with a bad pattern is skipped, not fatal.
  const manualRules = manual.filter((e) => e.version !== undefined && e.match).flatMap((entry) => {
    try { return [{ entry, re: new RegExp(entry.match, "i") }]; } catch { return []; }
  });
  const overrides = opts.latestOverrides || {};
  const expectedList = opts.expectedSizes || [];

  const shortcuts = new Map();
  for (const s of scan.startMenu || []) if (!shortcuts.has(normalizeName(s.name))) shortcuts.set(normalizeName(s.name), s);
  const folderIndex = new Map();
  for (const f of folders) if (!folderIndex.has(normalizeName(f.name))) folderIndex.set(normalizeName(f.name), f);
  const steamGames = new Map((scan.steam?.games || []).map((g) => [String(g.appid), g]));
  const steamDetails = opts.steamDetails || {};
  const serviceByName = new Map();
  for (const s of services) {
    const k = s.path && normalizeName(s.displayName || s.name);
    if (k && !serviceByName.has(k)) serviceByName.set(k, s);
  }
  const ctx = { shortcuts, folders, folderIndex, serviceByName, steamGames };
  // What runs from where: services, drivers and startup items with their lower-case paths, worked out once.
  const runners = [
    ...services.filter((s) => s.path).map((s) => ({ kind: "service", item: s, path: lowerPath(s.path) })),
    ...startup.filter((s) => s.path).map((s) => ({ kind: "startup", item: s, path: lowerPath(s.path) })),
  ];

  const byKey = collectRecords(scan, { packagePublishers: opts.publishers?.packagePublisherIds || {} });
  const upgrades = scan.winget?.upgrades || [];
  const upgradeById = new Map(upgrades.filter((u) => u.Id).map((u) => [u.Id, u]));
  const upgradeByKey = new Map(upgrades.map((u) => [normalizeName(u.Name), u]));

  const apps = /** @type {AppRow[]} */ ([...byKey.values()].map((rec) => {
    // A second install kept apart by its uninstall key ("python 3#{guid}") shares the curated entry of the first.
    const baseRecKey = rec.key.split("#")[0];
    const cur = own(curated, rec.key) || own(curated, baseRecKey);
    // A curated name wins over a package ID: "microsoft.windowscommunicationsapps" is "Mail and Calendar".
    if (cur?.name) { rec.evidence.push(`Name from rules/curated.json (the package is ${rec.rawName})`); rec.name = cur.name; }
    const located = locate(rec, ctx);
    const loc = located.location;
    const locKey = lowerPath(loc);
    const inside = locKey ? runners.filter((r) => r.path.startsWith(`${locKey}\\`)) : [];
    const onService = inside.filter((r) => r.kind === "service").map((r) => r.item);
    const onStartup = inside.filter((r) => r.kind === "startup").map((r) => r.item);
    for (const s of onService) rec.evidence.push(`${s.kind === "driver" ? "Driver" : "Windows service"} "${s.displayName || s.name}" (${s.state || ""}, start: ${s.startMode || ""})`);
    for (const s of onStartup) rec.evidence.push(`Starts with Windows: ${s.where}`);

    // Details: winget (online, cached), Steam's store page for games, the online lookup, curated pages, then the scan.
    const web = rec.wingetId ? own(opts.enrich, rec.wingetId) || null : null;
    const steam = rec.steamAppId ? own(steamDetails, String(rec.steamAppId)) || null : null;
    const look = own(opts.lookup, rec.key) || own(opts.lookup, baseRecKey) || null;
    // The first source that has a description gives it, and is named as its source.
    const saved = own(opts.overrides, rec.key);
    const pick = [
      [web?.description, "winget"], [steam?.description, "Steam store"],
      [look && !look.none ? look.description : null, look?.sources?.join(" + ") || "online"],
      [cur?.description, "curated"],
      // A package's own description, unless it only repeats the name and version ("Microsoft AIFabric CBS (1.6.955.100 x64)").
      [/\d+\.\d+/.test(rec.storeDescription || "") || String(rec.storeDescription || "").split(/\s+/).length < 4 ? null : rec.storeDescription, "the Windows package"],
    ].find(([text]) => text) || null;
    let description = saved?.text || cleanDescription(pick?.[0] || null, rec.name);
    let detailsFrom = saved?.text ? (saved.by === "claude" ? "written by or1n with Claude" : "your own text") : description ? pick[1] : null;
    const homepage = web?.homepage || steam?.website || look?.homepage || cur?.homepage || (steam ? `https://store.steampowered.com/app/${rec.steamAppId}/` : null);
    const publisher = canonicalPublisher(web?.publisher || steam?.publisher || look?.publisher || cur?.publisher || rec.publisher, aliases, brands)
      || canonicalPublisher(publisherFallback(rec.key, opts.publishers), aliases, brands) || "";
    const companyPage = web?.publisherUrl || look?.publisherUrl || cur?.homepage || (publisher === "Microsoft" ? "https://www.microsoft.com/" : null);
    const appHome = web?.homepage || look?.homepage || null;
    const appPage = appHome && appHome !== companyPage && !/^https?:\/\/[^/]+\/?$/.test(appHome) ? appHome : null;

    const builtIn = isBuiltIn({ ...rec, publisher });
    const windowsPackage = !!(rec.systemSigned || rec.nonRemovable || isFramework(rec));
    // A Windows package with no description of its own is described by what kind of package it is.
    if (!description && windowsPackage) {
      description = isFramework(rec)
        ? "A shared framework that Store apps use. Windows installs and removes it as apps need it."
        : "A part of Windows itself. Windows installs and updates it with Windows, and does not let you remove it.";
      detailsFrom = "the kind of Windows package";
    }
    // A Windows part that no keyword places is a Windows component, not "Other".
    const keywordCategory = categorise({ name: rec.name, publisher }, rules);
    const category = builtIn && keywordCategory === (rules.fallback || "Other") ? "Windows components" : keywordCategory;
    const installer = rec.sources.some((s) => s === "registry" || s === "store" || s === "winget" || s === "steam");
    const foundIn = [...new Set([
      ...rec.sources.map((s) => ({ registry: "Programs and Features", store: "Microsoft Store", winget: "winget", folder: "Folders", steam: "Steam library" })[s] || s),
      ...(onService.length ? ["Services"] : []), ...(onStartup.length ? ["Start with Windows"] : []),
      ...(shortcuts.has(rec.key) ? ["Start menu"] : []), ...(folderIndex.has(rec.key) ? ["Program folders"] : []),
    ])];

    // Size: the measured folder first; a Steam game's size on disk from its manifest; Windows' own estimate last.
    const game = rec.steamAppId ? steamGames.get(String(rec.steamAppId)) : null;
    let sizeRec = loc ? sizes[locKey] || null : null;
    let sizeFrom = sizeRec && sizeRec.bytes != null ? "Measured folder" : "";
    if (game) {
      sizeRec = { bytes: game.sizeOnDisk ?? null, files: game.sizeOnDisk === 0 ? 0 : null, missing: game.exists === false };
      sizeFrom = "Steam manifest (SizeOnDisk)";
    } else if (!sizeRec?.missing && (!sizeRec || sizeRec.bytes == null || sizeRec.unreadable) && rec.estimatedSizeKB) {
      // Only when the folder exists (or was not measured): a missing folder stays a leftover, whatever Windows estimated.
      sizeRec = { bytes: rec.estimatedSizeKB * 1024, files: null, estimated: true };
      sizeFrom = "Windows estimate (registry EstimatedSize)";
    }
    const exp = expectedFor(rec.name, expectedList);
    // Shared folders are found after every program is located, so the activity is set again below for them.
    // A Windows part whose folder was not measured or was replaced by an update during the scan is still a Windows part.
    const act = builtIn && (!loc || !sizeRec || sizeRec.missing || sizeRec.unreadable)
      ? { activity: "system", why: !loc ? "Part of Windows. It has no separate install folder of its own."
        : rec.updatedDuringScan ? "Part of Windows. It updated while the scan ran, so its new folder was not measured."
          : isFramework(rec) ? "A Windows framework package that Store apps share. Windows installs and removes it as apps need it."
            : "Part of Windows. Windows protects its folder, so the scan cannot measure it." }
      : game && game.sizeOnDisk === 0
        ? { activity: "remnant", why: "Steam lists this game with 0 bytes on disk: it is not installed, but its entry is still there. Remove it in Steam or with the clean-up." }
        // A runtime (DirectX, OpenAL, a C++ redistributable) puts its files in Windows' own folders, so it has none of its own.
        : !loc && category === "Runtimes and redistributables"
          ? { activity: "system", why: "A shared runtime: its files go into Windows' own folders (System32), so it has no folder of its own. Programs need it; keep it." }
          : activityOf({ installer, location: loc, size: sizeRec, expected: exp });

    // Latest version, with the trail of sources tried.
    const m = manualRules.find((e) => e.re.test(rec.name))?.entry || null;
    const cat = own(catalogue, rec.key);
    const latestCtx = {
      upgrade: (rec.wingetId && upgradeById.get(rec.wingetId)) || upgradeByKey.get(rec.key) || null,
      wingetId: rec.wingetId,
      // winget lists Store packages too (MSIX\...), but only a real winget ID means winget updates it.
      isStore: rec.sources.includes("store") && !rec.sources.includes("registry") && !rec.wingetId,
      // Windows' own packages (not frameworks, which Store apps bring) come with Windows Update.
      isSystem: !!(rec.systemSigned || rec.nonRemovable) && !rec.wingetId,
      override: own(overrides, rec.key) || null,
      catalogue: cat ? (cat.latest ? { id: cat.id, latest: cat.latest, checkedAt: cat.checkedAt } : { none: !cat.id, id: cat.id, checkedAt: cat.checkedAt }) : null,
      vendor: m ? { source: m.source, version: m.version, checked: m.checked } : null,
    };
    const latest = resolveLatest({ version: rec.version }, latestCtx);

    return {
      // A version needs a digit ("Unknown" is not one). A Steam game has no version, so its build number is shown instead.
      key: rec.key, name: rec.name, rawName: rec.rawName,
      version: /\d/.test(rec.version || "") ? rec.version : game?.buildId ? `build ${game.buildId}` : "",
      wingetId: rec.wingetId || null,
      sources: rec.sources, evidence: [...new Set(rec.evidence)], foundIn,
      publisher, publisherRaw: rec.publisher || "", description, homepage, appPage, companyPage, detailsFrom,
      category, builtIn, critical: builtIn || (rules.criticalCategories || []).includes(category),
      installedVia: viaOf({ ...rec, builtIn }),
      location: loc, locationFrom: located.locationFrom,
      latest: latest.latest, latestStatus: latest.status, latestFrom: latest.from, latestTried: latest.tried,
      // The name winget itself lists the install under ("PowerShell 7.6.6.0-x64"): an update falls back to it when
      // winget does not find the install by its ID.
      wingetName: latestCtx.upgrade?.Name || null,
      updatable: latest.status === "update" && !!rec.wingetId,
      sizeBytes: sizeRec && sizeRec.bytes != null ? sizeRec.bytes : null,
      sizeFiles: sizeRec && sizeRec.files != null ? sizeRec.files : null,
      sizePartial: !!sizeRec?.partial,
      sizeFrom,
      folderMissing: !!sizeRec?.missing,
      estimatedSizeKB: rec.estimatedSizeKB ?? null,
      // When it was installed: Windows' record (Programs and Features), or else when its folder was made.
      ...installedOn(rec.installDate, loc, opts.folderFacts),
      activity: act.activity, activityWhy: act.why,
      expected: exp ? { minMB: exp.minMB, maxMB: exp.maxMB, confidence: exp.confidence, source: exp.source } : null,
      steamAppId: rec.steamAppId || null,
      uninstall: { ...(rec.uninstall || {}), steamAppId: rec.steamAppId || null, wingetId: rec.wingetId || null },
      windowsPackage, tags: [], superseded: null, actionCode: "ok", action: "", variant: null,
    };
  }));

  // Shared folders: two or more programs on the same folder give none of them a size.
  const byLoc = new Map();
  for (const a of apps) if (a.location) byLoc.set(lowerPath(a.location), [...(byLoc.get(lowerPath(a.location)) || []), a]);
  for (const [, list] of byLoc) {
    if (list.length < 2) continue;
    for (const a of list) {
      // Windows' own estimate is per program, so it stays; a measured folder size would count every program twice.
      const estimate = a.estimatedSizeKB ? a.estimatedSizeKB * 1024 : null;
      a.sizeBytes = estimate; a.sizeFiles = null; a.sizePartial = false;
      a.sizeFrom = estimate ? "Windows estimate (registry EstimatedSize)" : "";
      a.activity = "shared";
      a.activityWhy = `Shares its folder with ${list.length - 1} other program(s), so the folder's size is not this program's own.${estimate ? " The size shown is Windows' own estimate for this program." : ""}`;
    }
  }

  // A folder that holds other programs (Steam's folder holds the whole game library) is not all its own size:
  // the programs inside it are taken off, so nothing is counted twice.
  for (const a of apps) {
    if (a.sizeBytes == null || a.sizeFrom !== "Measured folder" || !a.location) continue;
    const prefix = `${lowerPath(a.location)}\\`;
    const inner = apps.filter((b) => b !== a && b.sizeBytes != null && b.location && lowerPath(b.location).startsWith(prefix));
    if (!inner.length) continue;
    const innerBytes = inner.reduce((t, b) => t + b.sizeBytes, 0);
    if (innerBytes < a.sizeBytes) {
      a.sizeBytes -= innerBytes;
      a.sizeFrom = `Measured folder, minus ${inner.length} program(s) installed inside it`;
    }
  }

  // Groups first: flags such as "older release" use the family each app belongs to.
  const grouping = assignGroups(apps, { families, brands, folderGroups: opts.folderGroups, childLabel: (a, fam) => childLabel(a, fam) });
  for (const a of apps) {
    if (a.viaOverride) a.installedVia = a.viaOverride;
    if (a.categoryOverride) a.category = a.categoryOverride;
    if (a.sources.includes("steam") && !a.viaOverride) a.installedVia = "Steam";
  }
  flag(apps, families);
  markTwins(apps);
  for (const a of apps) a.action = ACTION[a.actionCode].label;
  apps.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  // Folders no program matched: candidates to review. A folder that is some program's location is not a candidate.
  const candidates = [];
  const usedPaths = new Set(apps.map((a) => lowerPath(a.location)).filter(Boolean));
  for (const o of scan.orphans || []) {
    candidates.push({
      key: `orphan-${o.uninstallKey}`, kind: "orphan-key", name: `${o.uninstallKey} (no name)`, area: "Registry", installLocation: o.registryPath,
      registryPath: o.registryPath, parent: "", category: "Leftovers", sizeBytes: null, sizeFiles: null, sizePartial: false,
      activity: "remnant", activityWhy: `${o.reason}. The game it belonged to is gone; only its uninstall entry is left.`,
      sources: ["registry"], tags: [], latestStatus: "unknown", latestTried: [], actionCode: "review", action: "Remove leftover entry",
    });
  }
  // A folder that holds an installed program (Steam's steamapps, a vendor folder) or sits inside one is part of
  // that program, never a leftover: it is not listed at all.
  const appPaths = [...usedPaths];
  const touchesProgram = (p) => {
    const lp = lowerPath(p);
    return appPaths.some((ap) => ap.startsWith(`${lp}\\`) || lp.startsWith(`${ap}\\`));
  };
  // A folder named after an installed program or its publisher (".minecraft", "Stunlock Studios", "NVIDIA Corporation")
  // holds that program's settings or saved files: it is program data, not a leftover.
  // Names are compared on their distinctive words only: the publisher's own words and years are left out, so
  // "Adobe Illustrator 2024" does not count as data of "Adobe Animate 2024".
  const distinct = (name, publisher) => {
    const skip = new Set(tokens(publisher || ""));
    return tokens(String(name).replace(/^\./, "")).filter((t) => !skip.has(t) && !/^(19|20)\d{2}$/.test(t));
  };
  const dice = (x, y) => {
    if (!x.length || !y.length) return 0;
    const Y = new Set(y);
    return (2 * x.filter((t) => Y.has(t)).length) / (x.length + y.length);
  };
  // Initials count too: "WSL" is "Windows Subsystem for Linux".
  const initials = (name) => String(name).split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(for|and|the|of|by)$/i.test(w)).map((w) => w[0]).join("").toLowerCase();
  // A folder that a Windows service, a driver or a startup item runs from is in use, whatever its name.
  const usedBy = (path) => {
    const lp = `${lowerPath(path)}\\`;
    const r = runners.find((x) => x.path.startsWith(lp));
    if (!r) return null;
    const s = r.item;
    return { path: s.path, what: r.kind === "startup" ? `startup item "${s.name}"` : `${s.kind === "driver" ? "driver" : "Windows service"} "${s.displayName || s.name}"` };
  };
  // Each program's keys are worked out once, not once per folder.
  const owners = apps.map((a) => ({
    app: a, pub: publisherKey(a.publisher), pubRaw: publisherKey(a.publisherRaw), initials: initials(a.name),
    first: publisherKey(a.publisher).split(" ")[0], words: distinct(a.name, a.publisher),
  }));
  const ownerOf = (folderName) => {
    const key = publisherKey(folderName);
    const short = /^[A-Za-z]{2,6}$/.test(folderName) ? folderName.toLowerCase() : "";
    const hit = owners.find((o) => (key && (o.pub === key || o.pubRaw === key))
      || (short && (o.initials === short || o.first === short))
      || dice(distinct(folderName, o.app.publisher), o.words) >= 0.6);
    return hit ? hit.app : null;
  };
  const candidateKeys = new Set(candidates.map((c) => c.key));
  for (const f of folders) {
    const k = normalizeName(f.name);
    if (!k || byKey.has(k) || candidateKeys.has(k) || usedPaths.has(lowerPath(f.path)) || touchesProgram(f.path)) continue;
    candidateKeys.add(k);
    const size = sizes[lowerPath(f.path)] || null;
    // In a vendor folder (Program Files\Canon\Quick Menu), the vendor is the owner when one of its programs is installed.
    const parentName = String(parentOf(f.path)).split("\\").pop();
    const inVendor = /\\vendor$/i.test(f.area || "");
    const owner = ownerOf(f.name) || (inVendor ? ownerOf(parentName) : null);
    const runner = usedBy(f.path);
    const act = runner
      ? { activity: "data", why: `In use: the ${runner.what} runs from this folder. Keep it.` }
      : owner
        ? { activity: "data", why: `Settings, data or parts of ${owner.name}, which is installed. Keep it while ${owner.name} is installed.` }
        : activityOf({ installer: false, location: f.path, size, expected: null });
    candidates.push({
      key: k, kind: "folder", name: f.name, area: f.area || "", installLocation: f.path, parent: parentOf(f.path), inUseBy: runner ? runner.what : null,
      category: categorise({ name: f.name, publisher: "" }, rules),
      sizeBytes: size && size.bytes != null ? size.bytes : null, sizeFiles: size?.files ?? null, sizePartial: !!size?.partial,
      activity: act.activity, activityWhy: act.why, sources: ["folder"], wingetId: null, version: "", publisher: "",
      latest: null, latestStatus: "unknown", latestTried: [], builtIn: false, critical: false, updatable: false,
      description: null, homepage: null, detailsFrom: null, tags: [], actionCode: "manual", action: "Review folder",
    });
  }
  // A subfolder is not listed on its own when its parent folder is already listed: the parent covers it.
  const listed = new Set(candidates.filter((c) => c.kind === "folder").map((c) => lowerPath(c.installLocation)));
  const compact = candidates.filter((c) => c.kind !== "folder" || !listed.has(lowerPath(c.parent)));
  // What each folder is (rules/folders.json) and what is inside it (data/folder-facts.json, scripts/inspect.mjs).
  describeFolders(compact, opts.folders, opts.folderFacts || {}, { installed: apps.filter((a) => a.activity !== "remnant").map((a) => `${a.name} ${a.publisher || ""}`.toLowerCase()), now: opts.now });
  // Folders the database knows as a program's data or a part of Windows belong with the programs, under the group of
  // the program they belong to; only leftovers, caches and folders to check stay in the folder list.
  const kept = [];
  for (const c of compact) {
    if (c.kind === "folder" && !c.gone && (c.about?.advice === "keep" || c.about?.advice === "windows")) apps.push(folderApp(c, apps, opts.folderFacts || {}));
    else kept.push(c);
  }
  return { apps, candidates: kept, groups: grouping.groups, brands: grouping.brands };
}

/** Child label inside a family: the name with the family's prefix removed, keeping the version or year. */
export function childLabel(rec, fam) {
  let s = cleanName(rec.rawName || rec.name, { keepVersion: true });
  if (fam?.strip) s = s.replace(new RegExp(fam.strip, "i"), "");
  return s.replace(/\s+/g, " ").replace(/^[\s\-–—]+/, "").replace(/^\.(?=\d)/, "").trim() || rec.name;
}

const VIA_SHORT = { "Microsoft Store (Appx)": "Store package", "Installer (Programs and Features)": "installer", "Built into Windows": "Windows package", "winget list entry": "winget entry" };
// How a program got onto the PC, by its main source: winget managing an installer is still an installer.
const kindOf = (a) => (a.sources.includes("store") ? "Store package" : a.sources.includes("steam") ? "Steam" : a.sources.includes("registry") ? "installer" : "winget entry");
// The architecture from the package name first (it is exact), then from the name ("(x64)", "-x6" cut from x64).
const archOf = (a) => {
  const pkg = parsePackage(a.uninstall?.packageFullName)?.arch;
  if (pkg && pkg !== "neutral") return pkg.toLowerCase();
  const m = String(a.rawName || "").match(/\b(x64|x86|arm64|64-bit|32-bit)\b|-(x6|x8)$/i);
  return m ? (m[1] || (m[2].toLowerCase() === "x6" ? "x64" : "x86")).toLowerCase() : "";
};

/**
 * Programs shown under the same name: each gets a short `variant` (how it was installed, its architecture or its
 * version) so the rows can be told apart. Two installs of one program that are not side-by-side versions by design
 * (a family such as the .NET runtimes) get an "Installed twice" tag: usually only one is needed.
 */
export function markTwins(apps) {
  const byLabel = new Map();
  for (const a of apps) {
    const label = (a.familyId ? a.familyChild : a.name).toLowerCase();
    byLabel.set(label, [...(byLabel.get(label) || []), a]);
  }
  for (const list of byLabel.values()) {
    if (list.length < 2) continue;
    const differs = (f) => new Set(list.map(f)).size === list.length;
    // The kind of install first (a Store package and an installer), then the architecture, then the version.
    const pick = differs(kindOf) ? kindOf
      : list.every(archOf) && differs(archOf) ? archOf
        : differs((a) => a.version || "") ? (a) => a.version || "no version"
          : (a) => VIA_SHORT[a.installedVia] || a.installedVia;
    for (const a of list) {
      a.variant = pick(a) || null;
      if (a.builtIn || a.familyId || list.some((b) => b !== a && b.builtIn)) continue;
      const others = list.filter((b) => b !== a).map((b) => `${kindOf(b)}${b.version ? ` ${b.version}` : ""}${b.location ? ` in ${b.location}` : ""}`);
      a.tags.push({ id: "twice", label: "Installed twice", tone: "warn", why: `Also installed as ${others.join("; ")}. Two installs of one program take space twice and can confuse updates: check whether you still need both.` });
    }
  }
}

/** Flags: superseded (older releases) and tags explaining each flag. Sets actionCode. */
export function flag(apps, families) {
  const thisYear = new Date().getFullYear();
  const bySuper = (rule) => {
    const oldRe = new RegExp(rule.old, "i"), newRe = new RegExp(rule.new, "i");
    const olds = apps.filter((a) => oldRe.test(a.rawName || a.name));
    const news = apps.filter((a) => newRe.test(a.rawName || a.name) && !oldRe.test(a.rawName || a.name));
    for (const o of olds) if (news.length) o.superseded = { by: news[0].name, why: rule.why };
  };
  for (const rule of families.superseded || []) bySuper(rule);
  for (const fam of families.families || []) {
    if (!fam.supersede && !fam.staleAfterYears) continue;
    const members = apps.filter((a) => a.familyId === fam.id);
    for (const a of members) {
      if (a.superseded) continue;
      const label = a.rawName || a.name;
      const y = yearOf(label);
      if (!y) continue;
      const base = baseKey(label);
      const newer = fam.supersede && members.find((b) => b !== a && baseKey(b.rawName || b.name) === base && yearOf(b.rawName || b.name) > y);
      if (newer) {
        a.superseded = { by: newer.name, why: `A newer release (${yearOf(newer.rawName || newer.name)}) of this app is also installed. Older releases are usually safe to remove once you have confirmed the newer one works.` };
      } else if (fam.staleAfterYears && y < thisYear - fam.staleAfterYears) {
        a.superseded = { by: null, why: `This is the ${y} release. It is more than ${fam.staleAfterYears} year${fam.staleAfterYears > 1 ? "s" : ""} old, so it is probably a leftover from an earlier install. Check that you no longer use it before removing it.` };
      }
    }
  }
  for (const a of apps) {
    if (a.builtIn) a.tags.push({ id: "builtin", label: "Built-in", tone: "info", why: "Part of Windows or a Microsoft Store system package." });
    if (a.critical) a.tags.push({ id: "critical", label: "Critical", tone: "bad", why: a.builtIn ? "Windows component. Removing it can break Windows features." : `Category "${a.category}" is marked critical in rules: it can hold drivers, security or system tools.` });
    if (a.superseded) a.tags.push({ id: "superseded", label: "Older release", tone: "warn", why: a.superseded.why });
    a.actionCode = a.updatable ? "update"
      : (a.superseded || a.activity === "remnant" || a.activity === "check") ? "review"
      : a.latestStatus === "update" ? "manual"
      : a.latestStatus === "store" ? "store"
      : a.critical || a.latestStatus === "system" ? "keep"
      : a.latestStatus === "latest" ? "ok"
      : a.latestStatus === "unknown" ? "check" : "manual";
  }
}

/** "20251222" or a folder's creation time, as { installedOn, installedFrom }. */
export function installedOn(regDate, location, facts = {}) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(regDate || ""));
  if (m) return { installedOn: `${m[1]}-${m[2]}-${m[3]}`, installedFrom: "Programs and Features (InstallDate)" };
  const f = location ? facts[String(location).toLowerCase()] : null;
  if (f?.created) return { installedOn: String(f.created).slice(0, 10), installedFrom: "When its folder was created" };
  return { installedOn: null, installedFrom: "" };
}

/**
 * A folder the database knows (a program's data, a part of Windows) as a row of the program list, placed in the group
 * of the installed program it belongs to when one matches its owner.
 */
function folderApp(c, apps, facts) {
  const a = c.about;
  const words = String(a.owner).replace(/\(.*?\)/g, " ").toLowerCase().split(/[^a-z0-9.+]+/).filter((w) => w.length > 2 && !["the", "and", "for", "app", "data", "windows"].includes(w));
  const owner = apps.find((x) => !x.isFolder && x.groupId && words.some((w) => `${x.name} ${x.publisher || ""}`.toLowerCase().includes(w)))
    || apps.find((x) => !x.isFolder && words.some((w) => `${x.name} ${x.publisher || ""}`.toLowerCase().includes(w)));
  const windows = a.advice === "windows";
  return {
    key: `folder:${c.key}`, isFolder: true, name: `${a.owner}: ${c.name}`, rawName: c.name, version: "", publisher: owner?.publisher || (windows ? "Microsoft" : ""),
    category: owner?.category || (windows ? "Windows components" : "Program data"), description: `${a.what}${a.remove ? ` ${a.remove}` : ""}`,
    detailsFrom: a.src ? "folder database" : "the folder's own files", homepage: a.src || null, appPage: null, companyPage: owner?.companyPage || null,
    installedVia: windows ? "Part of Windows" : "Data folder", foundIn: ["Folders"], evidence: [`${c.area} folder, described in rules/folders.json`], sources: ["folder"],
    location: c.installLocation, locationFrom: c.area, sizeBytes: c.sizeBytes, sizeFiles: c.sizeFiles, sizePartial: c.sizePartial, sizeFrom: "Measured folder",
    activity: windows ? "system" : "data", activityWhy: c.activityWhy, latest: null, latestStatus: windows ? "system" : "data", latestTried: [],
    builtIn: windows, critical: false, updatable: false, wingetId: null, uninstall: {}, tags: [], superseded: null, actionCode: "keep", action: "Keep",
    groupId: owner?.groupId || null, groupName: owner?.groupName || null, brandId: owner?.brandId || null, brandName: owner?.brandName || null,
    familyName: owner?.familyName || null, about: a, inside: c.inside || null,
    ...installedOn(null, c.installLocation, facts),
  };
}
