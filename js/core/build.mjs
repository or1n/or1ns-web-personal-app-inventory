// Build the app list from one scan and the rule datasets. This is the only place the steps come together:
//   1. merge sources into one record per program   (collectRecords)
//   2. find each program's folder                  (locate)
//   3. details, publisher and category             (describe)
//   4. size and activity                           (activityOf)
//   5. latest version, with its search trail       (resolveLatest)
//   6. flags, actions, groups                      (flag, assignGroups)
// Every step is a pure function of the scan and the rules, so the whole build runs in tests too.
import { normalizeName, cleanDescription, tokens } from "./names.mjs";
import { canonicalPublisher, publisherFallback, publisherKey } from "./publishers.mjs";
import { activityOf, expectedFor } from "./activity.mjs";
import { resolveLatest } from "./latest.mjs";
import { lowerPath, parentOf } from "./location.mjs";
import { assignGroups } from "./grouping.mjs";
import { describeFolders } from "./folders.mjs";
import { ACTION, EMPTY_FAMILIES, categorise, collectRecords, isBuiltIn, isFramework, locate, own, viaOf } from "./build-records.mjs";
import { childLabel, flag, folderApp, installedOn, markTwins } from "./build-flags.mjs";

/** One program (or folder) row of the list: the build adds many fields; the overrides come from the group rules. @typedef {Record<string, any> & { viaOverride?: string | null, categoryOverride?: string | null }} AppRow */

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
export * from "./build-records.mjs";
export * from "./build-flags.mjs";
