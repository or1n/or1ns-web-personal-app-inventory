// App Inventory build: merge the sources, find where each program lives (split from build.mjs).
import { normalizeName, cleanName, nameSimilarity, compareVersions } from "./names.mjs";
import { cleanPublisher } from "./publishers.mjs";
import { lowerPath, parentOf, folderByName, bestChildFolder, isVendorFolder, isGeneralFolder } from "./location.mjs";
import { t as tl } from "../i18n.mjs";

export const EMPTY_FAMILIES = { families: [], superseded: [] };
// Datasets are plain objects keyed by app: only their own keys count (an app called "constructor" finds nothing).
export const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
export const ACTION = {
  update: { label: tl("updateWinget"), rank: 0 },
  review: { label: tl("reviewOlderLeftoverOrLarge"), rank: 1 },
  check: { label: tl("findLatestVersion"), rank: 2 },
  manual: { label: tl("updateManually"), rank: 3 },
  store: { label: tl("updatesInStore"), rank: 4 },
  ok: { label: tl("upToDate"), rank: 5 },
  keep: { label: tl("keepSystem"), rank: 6 },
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
