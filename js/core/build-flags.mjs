// App Inventory build: twins, flags and install dates (split from build.mjs).
import { cleanName, baseKey, yearOf } from "./names.mjs";
import { parsePackage } from "./build-records.mjs";
import { t as tl } from "../i18n.mjs";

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
      a.tags.push({ id: "twice", label: tl("installedTwice"), tone: "warn", why: `Also installed as ${others.join("; ")}. Two installs of one program take space twice and can confuse updates: check whether you still need both.` });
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
    if (a.builtIn) a.tags.push({ id: "builtin", label: tl("builtIn"), tone: "info", why: "Part of Windows or a Microsoft Store system package." });
    if (a.critical) a.tags.push({ id: "critical", label: tl("critical"), tone: "bad", why: a.builtIn ? "Windows component. Removing it can break Windows features." : `Category "${a.category}" is marked critical in rules: it can hold drivers, security or system tools.` });
    if (a.superseded) a.tags.push({ id: "superseded", label: tl("olderRelease"), tone: "warn", why: a.superseded.why });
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
export function folderApp(c, apps, facts) {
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
