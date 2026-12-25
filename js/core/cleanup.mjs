// Clean-up planner: what can be done to each program or leftover. The PowerShell script is made by server/script.mjs.
// Pure: the browser uses it to show the choices, the server uses it to build the script it runs. The server rebuilds
// the plan from its own copy of the scan, so a script can only contain steps that this module allows.
//
// Safety rules every script follows:
//  - Nothing runs until the user starts it; -DryRun shows each step without changing anything.
//  - A restore point is tried first (Windows allows one per 24 hours; the script says so if it is skipped).
//  - Folders go to the Recycle Bin, never straight to deletion.
//  - A registry entry is exported to a .reg file before it is removed; if the export fails, it is not removed.
//  - Every step is logged (Start-Transcript) and the summary lists what worked and what did not.

import { wingetCodesPs } from "./winget-codes.mjs";
import { t as tl } from "../i18n.mjs";

export const WINGET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{1,120}$/;
export const GUID = /\{[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\}/i;
const UNINSTALL_KEY = /^(HKLM|HKCU)\\SOFTWARE\\(WOW6432Node\\)?Microsoft\\Windows\\CurrentVersion\\Uninstall\\[^\\]+$/i;
const PACKAGE_FULL_NAME = /^[A-Za-z0-9.\-]+_[0-9.]+_[A-Za-z0-9]+_[A-Za-z0-9~.\-]*_[a-z0-9]{13}$/;

/** What each method means, in plain words, for the UI and the script comments. */
export const METHOD = {
  "winget-upgrade": { label: tl("updateWithWinget"), silent: true },
  "winget-uninstall": { label: tl("uninstallWithWinget"), silent: true },
  appx: { label: tl("removeTheStorePackage"), silent: true },
  quiet: { label: tl("runTheProgramSSilent"), silent: true },
  msi: { label: tl("windowsInstallerRemovesItSilently"), silent: true },
  uninstaller: { label: tl("openTheProgramSOwn"), silent: false },
  steam: { label: tl("steamAsksYouToConfirm"), silent: false },
  recycle: { label: tl("moveTheFolderToThe"), silent: true },
  unregister: { label: tl("removeTheLeftoverUninstallEntry"), silent: true },
};

// Top folders that belong to Windows or are shared by many programs. A folder in them, or the folder itself, is never removed.
const PROTECTED_TOP = /^(windows|windowsapps|microsoft|common files|package cache|packages|temp|microsoft shared|windows defender|windowspowershell|dotnet|modifiablewindowsapps|windows nt|windows mail|windows media player|windows photo viewer|internet explorer|reference assemblies|msbuild|windows kits|microsoft sdks|microsoft visual studio|nuget|iis express|application data|desktop|documents|downloads|wsl|windows subsystem for linux|openssh|hyper-v|modifiablewindowsapps)$/i;

// Folders of Windows parts and shared runtimes that other programs need. Anything named Windows... or Microsoft... is kept.
const SHARED_RUNTIME = /^(windows\b.*|microsoft\b.*|microsoft\.net|powershell|packagemanagement|vulkanrt|java|directx|nvidia corporation|amd|intel|realtek|common|reference assemblies|dotnet|iis|iis express|msbuild|windows kits)$/i;

/** True when a folder may go to the Recycle Bin: inside Program Files, ProgramData or AppData, at least one folder deep, not Windows'. */
export function isSafeFolder(path) {
  const p = String(path || "");
  if (/(^|\\)\.(\\|$)/.test(p) || /\\appdata\\local\\programs\\?$/i.test(p)) return false;
  if (!/^[A-Za-z]:\\/.test(p) || /[*?"<>|]/.test(p) || /(^|\\)\.\.(\\|$)/.test(p)) return false;
  const m = p.match(/^[A-Za-z]:\\(?:program files(?: \(x86\))?|programdata|users\\[^\\]+\\appdata\\(?:local\\programs|local|locallow|roaming))\\([^\\]+)(\\.*)?$/i);
  if (!m) return false;
  if (PROTECTED_TOP.test(m[1]) || SHARED_RUNTIME.test(m[1])) return false;
  // Inside a protected folder (for example Microsoft.NET\RedistList) is protected too.
  const rest = (m[2] || "").split("\\").filter(Boolean);
  if (rest.some((part) => PROTECTED_TOP.test(part) || SHARED_RUNTIME.test(part))) return false;
  return true;
}

// Never, whatever the database says: Windows', Microsoft's and shared runtimes' folders.
const NEVER = /^(windows\b.*|microsoft\b.*|common|services|system|speechengines|vstudio|designer|msadc|ole db|dotnet|powershell|java|directx|vulkanrt|intel|realtek|nvidia corporation)$/i;

/**
 * A vendor folder directly in Program Files (or in its Common Files) that the normal rule protects because such
 * folders are usually shared (AMD, Common Files\Autodesk). It may go only when the folder database calls it a
 * leftover, so one confirmed vendor's remains can be removed while Common Files itself never is.
 */
export function isVendorLeftover(path, about) {
  if (about?.advice !== "leftover") return false;
  const m = String(path || "").match(/^[A-Za-z]:\\program files(?: \(x86\))?\\(?:common files\\)?([^\\]+)\\?$/i);
  return !!m && !NEVER.test(m[1]) && !/^common files$/i.test(m[1]);
}

/** True when a registry key is one uninstall entry (and nothing above it). */
export const isSafeUninstallKey = (key) => UNINSTALL_KEY.test(String(key || ""));

/** PowerShell single-quoted string. PowerShell ends it at the apostrophe and at four curly quotes, so all five are doubled. */
export const psq = (s) => `'${String(s ?? "").replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&")}'`;

/**
 * Why a profile may not be run on the computer named hostNames ('' when it may): only a scan of this PC changes it.
 * The example profile and another computer's profile can still be turned into a script to read or download.
 */
export function runRefusal(profileId, scan, hostNames) {
  const name = String(scan?.computerName || "").trim().toLowerCase();
  if (profileId === "demo-pc" || name === "demo-pc") return "This is the example profile, not this PC. Scan this PC first.";
  if (!name || !hostNames.some((h) => String(h || "").toLowerCase() === name)) return `This profile is not of this PC (computer: ${scan?.computerName || "unknown"}). Scan this PC, or download the script and run it on that computer.`;
  return "";
}

/**
 * The actions possible for one program. Each is { action, method, label, note }.
 * Windows parts are left out: removing them belongs in Settings > Apps, with Windows' own checks.
 */
export function optionsFor(app) {
  const out = [];
  const u = app.uninstall || {};
  if (app.updatable && WINGET_ID.test(app.wingetId || "")) out.push({ action: "update", method: "winget-upgrade", label: `Update to ${app.latest}`, note: METHOD["winget-upgrade"].label });
  const systemPart = app.activity === "system" || (app.builtIn && app.critical);
  if (!systemPart) {
    let method = null, note = "";
    if (u.steamAppId && /^\d+$/.test(String(u.steamAppId))) method = "steam";
    else if (WINGET_ID.test(app.wingetId || "")) method = "winget-uninstall";
    else if (u.packageFullName && PACKAGE_FULL_NAME.test(u.packageFullName)) method = "appx";
    else if (u.quiet) method = "quiet";
    else if (u.msi && (GUID.test(u.uninstallString || "") || GUID.test(String(u.registryPath || "").split("\\").pop()))) method = "msi";
    else if (u.uninstallString) { method = "uninstaller"; note = "No silent option is recorded, so the program's uninstaller opens and you follow its steps."; }
    if (app.folderMissing && method) note = "The program's folder is gone, so its uninstaller may fail. If it does, remove the leftover entry instead.";
    if (method) out.push({ action: "uninstall", method, label: tl("uninstall"), note: note || METHOD[method].label });
  }
  // A program whose folder is gone, but whose uninstall entry is still there: the entry is a leftover.
  if (app.activity === "remnant" && isSafeUninstallKey(u.registryPath) && (!app.sizeBytes || app.sizeFiles === 0)) {
    out.push({ action: "unregister", method: "unregister", label: tl("removeTheLeftoverEntry"), note: METHOD.unregister.label });
  }
  // A program folder that is empty is a leftover folder.
  if (app.activity === "remnant" && app.location && app.sizeFiles === 0 && isSafeFolder(app.location)) {
    out.push({ action: "recycle", method: "recycle", label: tl("moveTheEmptyFolderTo"), note: METHOD.recycle.label });
  }
  return out;
}

/**
 * The actions possible for a leftover candidate: a folder no program matches, or an orphan uninstall entry.
 * A folder is offered when the folder database (rules/folders.json) calls it a leftover, a cache, or your own files
 * of something that is gone ("check"); without an entry, when it looks left over or unmatched. Never a folder that
 * is gone already, that a service or startup item runs from, or that the database marks as Windows' or in use.
 */
export function optionsForCandidate(c) {
  if (c.kind === "orphan-key") return isSafeUninstallKey(c.registryPath) ? [{ action: "unregister", method: "unregister", label: tl("removeTheLeftoverEntry"), note: METHOD.unregister.label }] : [];
  if (c.gone || c.inUseBy || !(isSafeFolder(c.installLocation) || isVendorLeftover(c.installLocation, c.about))) return [];
  const advice = c.about?.advice;
  const offered = advice ? ["leftover", "cache", "check"].includes(advice) : (c.activity === "remnant" || c.activity === "unmatched");
  if (!offered) return [];
  const note = advice === "leftover" ? "Move to the Recycle Bin: nothing you need is in it."
    : advice === "cache" ? "Move to the Recycle Bin: only cached, temporary or log files."
      : advice === "check" ? `Move to the Recycle Bin. Check first: ${c.about.remove}`
        : /\\appdata\\/i.test(c.installLocation) ? "Move to the Recycle Bin. AppData folders can hold settings or saved games: check it first." : METHOD.recycle.label;
  return [{ action: "recycle", method: "recycle", label: tl("moveToTheRecycleBin"), note }];
}

/** A startup item's stable key (where it starts from and its name). */
export const startupKey = (x) => `startup:${x.where}|${x.value || x.name}`;

/**
 * The StartupApproved key Task Manager writes its on/off switch to, for a startup item; "" when it is not one of the
 * Run keys or Startup folders the scan reads (nothing else can be switched).
 */
export function startupApproved(x) {
  const base = "\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\";
  if (x.where === "Run key (all users)") return `HKLM${base}Run`;
  if (x.where === "Run key (all users, 32-bit)") return `HKLM${base}Run32`;
  if (x.where === "Run key (this user)") return `HKCU${base}Run`;
  if (x.where === "Startup folder") return /\\programdata\\/i.test(x.path || "") ? `HKLM${base}StartupFolder` : `HKCU${base}StartupFolder`;
  return "";
}

/**
 * Builds the plan from the user's choices. selection: [{ key, action }]. Every choice is checked against the options
 * above; anything not allowed is listed in `rejected` with the reason, and never reaches the script.
 */
/** @param {any[]} selection @param {{ apps?: any[], candidates?: any[], startup?: any[], driverOffers?: any[], driverRules?: any, hardware?: { drivers?: any[], [k: string]: any }, services?: any[] }} [o] */
export function buildPlan(selection, { apps = [], candidates = [], startup = [], driverOffers = [], driverRules = null, hardware = {}, services = [] } = {}) {
  const drivers = hardware?.drivers || [];
  const steps = [], rejected = [];
  const seen = new Set();
  for (const pick of (selection || []).slice(0, 300)) {
    const id = `${pick.action}:${pick.key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    if (pick.action === "driver" && String(pick.key).startsWith("driver:best:")) {
      // The best way for one driver: Windows Update, then the Microsoft Update Catalog by hardware ID, then the vendor's tool.
      const inf = pick.key.slice("driver:best:".length);
      const d = drivers.find((x) => x.inf === inf && x.hardwareId);
      if (!d) { rejected.push({ ...pick, reason: "Not a driver of the current scan (or it has no hardware ID). Rescan and choose again." }); continue; }
      const v = (driverRules?.vendors || []).find((r) => { const m = r.match || {}; return (!m.provider || new RegExp(m.provider, "i").test(d.provider || "")) && (!m.class || new RegExp(m.class, "i").test(d.class || "")) && (!m.device || new RegExp(m.device, "i").test(d.device || "")); });
      steps.push({ key: pick.key, name: d.device, action: "driver", method: "driver-best", hardwareId: d.hardwareId, version: d.version || "", wingetId: v?.winget?.id || "", wingetName: v?.winget?.name || "", page: v?.page || "", path: "", note: tl("windowsUpdateThenTheMicrosoft") });
      continue;
    }
    if (pick.action === "driver-remove") {
      const inf = String(pick.key).replace(/^drv:/, "");
      const d = drivers.find((x) => x.inf === inf);
      if (!d || !/^oem\d+\.inf$/i.test(inf) || /^microsoft/i.test(d.provider || "")) { rejected.push({ ...pick, reason: "Only third-party driver packages (oemNN.inf) of the current scan can be removed." }); continue; }
      steps.push({ key: pick.key, name: d.device, action: "driver-remove", method: "driver-remove", inf, path: "", note: tl("backedUpWithPnputilExport") });
      continue;
    }
    if (pick.action === "service-off" || pick.action === "service-remove") {
      const nm = String(pick.key).replace(/^svc:/, "");
      const sv = services.find((x) => x.name === nm && x.path && !/^[a-z]:\\windows\\/i.test(x.path));
      if (!sv) { rejected.push({ ...pick, reason: "Only services and drivers outside the Windows folder, from the current scan." }); continue; }
      steps.push({ key: pick.key, name: sv.displayName || sv.name, action: pick.action, method: pick.action, serviceName: sv.name, path: "", note: pick.action === "service-off" ? "Stopped and set to Disabled (turn it on again in services.msc)." : "Stopped and deleted, after a .reg backup of its settings." });
      continue;
    }
    if (pick.action === "driver") {
      // driver:wu:<update id> (an offer of this scan), driver:wu:all, or driver:winget:<id> (a vendor tool in the rules).
      const [, kind, id] = String(pick.key).match(/^driver:(wu|winget):(.+)$/) || [];
      const offer = kind === "wu" && id !== "all" && driverOffers.find((o) => o.id === id);
      const tool = kind === "winget" && [...(driverRules?.vendors || []), ...(driverRules?.boards || [])].map((v) => v.winget).find((w) => w && w.id === id);
      if (kind === "wu" && (offer || (id === "all" && driverOffers.length))) steps.push({ key: pick.key, name: offer ? offer.title : `${driverOffers.length} driver update(s) from Windows Update`, action: "driver", method: "driver-wu", updateId: offer ? offer.id : "", path: "", note: tl("downloadedAndInstalledByWindows") });
      else if (tool) steps.push({ key: pick.key, name: tool.name, action: "driver", method: "driver-winget", wingetId: tool.id, wingetName: tool.name, path: "", note: `Installs or updates ${tool.name}, which then updates the drivers it covers.` });
      else rejected.push({ ...pick, reason: "Not a driver update of the current scan. Rescan and choose again." });
      continue;
    }
    if (pick.action === "startup-off" || pick.action === "startup-on") {
      const item = startup.find((x) => startupKey(x) === pick.key);
      const where = item && startupApproved(item);
      if (!where) { rejected.push({ ...pick, reason: "Not a startup item of the current scan. Rescan and choose again." }); continue; }
      steps.push({ key: pick.key, name: item.name, action: pick.action, method: "startup", note: pick.action === "startup-off" ? "Turned off the way Task Manager does it (it stays installed; turn it on again any time)." : "Turned on again.", approvedKey: where, valueName: item.value || item.name, path: "" });
      continue;
    }
    const app = apps.find((a) => a.key === pick.key);
    const cand = !app && candidates.find((c) => c.key === pick.key);
    const target = app || cand;
    if (!target) { rejected.push({ ...pick, reason: "Not in the current scan. Rescan and choose again." }); continue; }
    const opt = (app ? optionsFor(app) : optionsForCandidate(cand)).find((o) => o.action === pick.action);
    if (!opt) { rejected.push({ ...pick, name: target.name, reason: "This action is not available for it." }); continue; }
    // Second, independent check for folders: never one that holds another installed program or sits inside one.
    if (opt.action === "recycle") {
      const path = String(app ? app.location : cand.installLocation).toLowerCase().replace(/\\+$/, "");
      const others = apps.filter((a) => a !== app && a.location && a.activity !== "remnant").map((a) => a.location.toLowerCase().replace(/\\+$/, ""));
      if (others.some((p) => p === path || p.startsWith(`${path}\\`) || path.startsWith(`${p}\\`))) {
        rejected.push({ ...pick, name: target.name, reason: "This folder holds, or is inside, an installed program, so it is not a leftover." });
        continue;
      }
    }
    steps.push({
      key: target.key, name: target.name, action: opt.action, method: opt.method, note: opt.note,
      wingetId: app?.wingetId || null, wingetName: app?.wingetName || "", version: app?.version || "", latest: app?.latest || "",
      about: cand?.about ? `${cand.about.owner ? `${cand.about.owner}: ` : ""}${cand.about.what}` : "",
      path: app ? app.location : cand.installLocation,
      registryPath: app ? app.uninstall?.registryPath || "" : cand.registryPath || "",
      uninstallString: app?.uninstall?.uninstallString || "", quiet: app?.uninstall?.quiet || "",
      packageFullName: app?.uninstall?.packageFullName || "", steamAppId: app?.uninstall?.steamAppId || null,
    });
  }
  // The order the script runs them: uninstalls, then leftovers (an uninstall can leave a folder that is cleaned next),
  // all with administrator rights after the restore point; then the updates, as the user (see scriptFor).
  const rank = { uninstall: 0, "service-off": 0.5, "service-remove": 0.5, "driver-remove": 0.7, recycle: 1, unregister: 2, "startup-off": 2.5, "startup-on": 2.5, driver: 2.7, update: 3 };
  steps.sort((a, b) => rank[a.action] - rank[b.action] || a.name.localeCompare(b.name));
  return { steps, rejected };
}

/** Steps that need administrator rights (they change things for every user); updates run as the user. */
export const needsAdmin = (s) => s.action !== "update";
