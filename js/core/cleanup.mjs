// Clean-up planner: what can be done to each program or leftover, and the PowerShell script that does it.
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

export const WINGET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{1,120}$/;
const GUID = /\{[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\}/i;
const UNINSTALL_KEY = /^(HKLM|HKCU)\\SOFTWARE\\(WOW6432Node\\)?Microsoft\\Windows\\CurrentVersion\\Uninstall\\[^\\]+$/i;
const PACKAGE_FULL_NAME = /^[A-Za-z0-9.\-]+_[0-9.]+_[A-Za-z0-9]+_[A-Za-z0-9~.\-]*_[a-z0-9]{13}$/;

/** What each method means, in plain words, for the UI and the script comments. */
export const METHOD = {
  "winget-upgrade": { label: "Update with winget", silent: true },
  "winget-uninstall": { label: "Uninstall with winget", silent: true },
  appx: { label: "Remove the Store package", silent: true },
  quiet: { label: "Run the program's silent uninstaller", silent: true },
  msi: { label: "Windows Installer removes it silently", silent: true },
  uninstaller: { label: "Open the program's own uninstaller", silent: false },
  steam: { label: "Steam asks you to confirm", silent: false },
  recycle: { label: "Move the folder to the Recycle Bin", silent: true },
  unregister: { label: "Remove the leftover uninstall entry (backed up first)", silent: true },
};

// Top folders that belong to Windows or are shared by many programs. A folder in them, or the folder itself, is never removed.
const PROTECTED_TOP = /^(windows|windowsapps|microsoft|common files|package cache|packages|temp|microsoft shared|windows defender|windowspowershell|dotnet|modifiablewindowsapps|windows nt|windows mail|windows media player|windows photo viewer|internet explorer|reference assemblies|msbuild|windows kits|microsoft sdks|microsoft visual studio|nuget|iis express|application data|desktop|documents|downloads|wsl|windows subsystem for linux|openssh|hyper-v|modifiablewindowsapps)$/i;

// Folders of Windows parts and shared runtimes that other programs need. Anything named Windows... or Microsoft... is kept.
const SHARED_RUNTIME = /^(windows\b.*|microsoft\b.*|microsoft\.net|powershell|packagemanagement|vulkanrt|java|directx|nvidia corporation|amd|intel|realtek|common|reference assemblies|dotnet|iis|iis express|msbuild|windows kits)$/i;

/** True when a folder may go to the Recycle Bin: inside Program Files, ProgramData or AppData, at least one folder deep, not Windows'. */
export function isSafeFolder(path) {
  const p = String(path || "");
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

/** PowerShell single-quoted string: the only character to escape is the quote itself. */
export const psq = (s) => `'${String(s ?? "").replace(/'/g, "''")}'`;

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
    if (method) out.push({ action: "uninstall", method, label: "Uninstall", note: note || METHOD[method].label });
  }
  // A program whose folder is gone, but whose uninstall entry is still there: the entry is a leftover.
  if (app.activity === "remnant" && isSafeUninstallKey(u.registryPath) && (!app.sizeBytes || app.sizeFiles === 0)) {
    out.push({ action: "unregister", method: "unregister", label: "Remove the leftover entry", note: METHOD.unregister.label });
  }
  // A program folder that is empty is a leftover folder.
  if (app.activity === "remnant" && app.location && app.sizeFiles === 0 && isSafeFolder(app.location)) {
    out.push({ action: "recycle", method: "recycle", label: "Move the empty folder to the Recycle Bin", note: METHOD.recycle.label });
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
  if (c.kind === "orphan-key") return isSafeUninstallKey(c.registryPath) ? [{ action: "unregister", method: "unregister", label: "Remove the leftover entry", note: METHOD.unregister.label }] : [];
  if (c.gone || c.inUseBy || !(isSafeFolder(c.installLocation) || isVendorLeftover(c.installLocation, c.about))) return [];
  const advice = c.about?.advice;
  const offered = advice ? ["leftover", "cache", "check"].includes(advice) : (c.activity === "remnant" || c.activity === "unmatched");
  if (!offered) return [];
  const note = advice === "leftover" ? "Move to the Recycle Bin: nothing you need is in it."
    : advice === "cache" ? "Move to the Recycle Bin: only cached, temporary or log files."
      : advice === "check" ? `Move to the Recycle Bin. Check first: ${c.about.remove}`
        : /\\appdata\\/i.test(c.installLocation) ? "Move to the Recycle Bin. AppData folders can hold settings or saved games: check it first." : METHOD.recycle.label;
  return [{ action: "recycle", method: "recycle", label: "Move to the Recycle Bin", note }];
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
  if (x.where === "Run key (this user)") return `HKCU${base}Run`;
  if (x.where === "Startup folder") return /\\programdata\\/i.test(x.path || "") ? `HKLM${base}StartupFolder` : `HKCU${base}StartupFolder`;
  return "";
}

/**
 * Builds the plan from the user's choices. selection: [{ key, action }]. Every choice is checked against the options
 * above; anything not allowed is listed in `rejected` with the reason, and never reaches the script.
 */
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
      steps.push({ key: pick.key, name: d.device, action: "driver", method: "driver-best", hardwareId: d.hardwareId, version: d.version || "", wingetId: v?.winget?.id || "", wingetName: v?.winget?.name || "", page: v?.page || "", path: "", note: "Windows Update, then the Microsoft Update Catalog (newer versions only), then the vendor's tool." });
      continue;
    }
    if (pick.action === "driver-remove") {
      const inf = String(pick.key).replace(/^drv:/, "");
      const d = drivers.find((x) => x.inf === inf);
      if (!d || !/^oem\d+\.inf$/i.test(inf) || /^microsoft/i.test(d.provider || "")) { rejected.push({ ...pick, reason: "Only third-party driver packages (oemNN.inf) of the current scan can be removed." }); continue; }
      steps.push({ key: pick.key, name: d.device, action: "driver-remove", method: "driver-remove", inf, path: "", note: "Backed up with pnputil /export-driver, then removed from the device and the driver store." });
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
      if (kind === "wu" && (offer || (id === "all" && driverOffers.length))) steps.push({ key: pick.key, name: offer ? offer.title : `${driverOffers.length} driver update(s) from Windows Update`, action: "driver", method: "driver-wu", updateId: offer ? offer.id : "", path: "", note: "Downloaded and installed by Windows Update (the same as Settings > Windows Update > Optional updates)." });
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

/** The PowerShell lines for one step. Values are always single-quoted, so no part of a name or path is run as code. */
function stepLines(s) {
  // When a program's own uninstaller fails, or ends without removing it (Adobe's says "not installed" for a broken
  // install), its remains are removed instead: the folder (to the Recycle Bin) and its uninstall entry (backed up).
  // Only targets the planner allows; '' means "leave it".
  const remnants = `${psq(isSafeFolder(s.path) ? s.path : "")} ${psq(isSafeUninstallKey(s.registryPath) ? s.registryPath : "")}`;
  const fallback = (body) => `Invoke-Step ${name} { Invoke-Uninstall { ${body} } ${remnants} }`;
  const name = psq(`${({ update: "Update", uninstall: "Uninstall", recycle: "Recycle folder of", unregister: "Remove leftover entry of", "startup-off": "Turn off at startup:", "startup-on": "Turn on at startup:", driver: "Driver:", "driver-remove": "Remove driver", "service-off": "Disable service", "service-remove": "Delete service" })[s.action]} ${s.name}`);
  switch (s.method) {
    case "winget-upgrade":
      // Update-WingetPackage handles winget's answers: up to date, not found by ID (tries the listed name),
      // network problems (tries once more), a new install technology (reinstalls only with -AllowReinstall).
      return `Invoke-Step ${name} { Update-WingetPackage ${psq(s.wingetId)} ${psq(s.wingetName || "")} }`;
    case "winget-uninstall":
      // Remove-WingetPackage: by ID, then all versions (0x8A150016), then by the listed name.
      // D: the program's own entry (Windows Installer or its uninstaller), then E: its remains (folder and entry).
      {
        const guid = (String(s.uninstallString).match(GUID) || String(s.registryPath).match(GUID) || [""])[0];
        const own = guid ? `Invoke-MsiUninstall ${psq(guid)}` : s.quiet ? `Invoke-CommandLine ${psq(s.quiet)}` : s.uninstallString ? `Invoke-CommandLine ${psq(s.uninstallString)} @(0, 1641, 3010)` : "throw $_";
        return fallback(`try { Remove-WingetPackage ${psq(s.wingetId)} ${psq(s.wingetName || s.name)} } catch { Write-Host "   $($_.Exception.Message) Plan D: the program's own uninstall entry..." -ForegroundColor DarkYellow; ${own} }`);
      }
    case "appx":
      // Remove-StoreApp: for this user, then for every user (0x80073CF1), then the provisioned copy.
      return `Invoke-Step ${name} { Remove-StoreApp ${psq(s.packageFullName)} }`;
    case "quiet":
      return fallback(`Invoke-CommandLine ${psq(s.quiet)}`);
    case "msi": {
      const guid = (s.uninstallString.match(GUID) || String(s.registryPath).match(GUID) || [""])[0];
      return fallback(`Invoke-MsiUninstall ${psq(guid)}`);
    }
    case "uninstaller":
      return fallback(`Write-Host '  The uninstaller opens: follow its steps.'; Invoke-CommandLine ${psq(s.uninstallString)} @(0, 1641, 3010)`);
    case "steam":
      return `Invoke-Step ${name} { Start-Process ${psq(`steam://uninstall/${s.steamAppId}`)}; Write-Host '  Steam asks you to confirm the uninstall.' }`;
    case "recycle":
      return `Invoke-Step ${name} { Move-ToRecycleBin ${psq(s.path)} }`;
    case "unregister":
      return `Invoke-Step ${name} { Remove-UninstallEntry ${psq(s.registryPath)} }`;
    case "driver-best":
      return `Invoke-Step ${name} { Update-OneDriver ${psq(s.hardwareId)} ${psq(s.version)} ${psq(s.name)} ${psq(s.wingetId || "")} ${psq(s.wingetName || "")} ${psq(s.page || "")} }`;
    case "driver-remove":
      return `Invoke-Step ${name} { Remove-DriverPackage ${psq(s.inf)} }`;
    case "service-off":
      return `Invoke-Step ${name} { Disable-ServiceSafe ${psq(s.serviceName)} }`;
    case "service-remove":
      return `Invoke-Step ${name} { Remove-ServiceSafe ${psq(s.serviceName)} }`;
    case "driver-wu":
      return `Invoke-Step ${name} { Install-DriverUpdates ${psq(s.updateId || "")} }`;
    case "driver-winget":
      return `Invoke-Step ${name} { Install-DriverTool ${psq(s.wingetId)} ${psq(s.wingetName || "")} }`;
    case "startup":
      return `Invoke-Step ${name} { Set-StartupItem ${psq(s.approvedKey)} ${psq(s.valueName)} ${s.action === "startup-on" ? "$true" : "$false"} }`;
    default:
      return `# Skipped ${name}: unknown method`;
  }
}

/**
 * The choices made in the page, as the script's defaults when it is run without parameters (a downloaded script is
 * started with a right-click, Run with PowerShell). Parameters given on the command line still win.
 */
function defaultsPs(d = {}) {
  const lines = [];
  if (d.dryRun) lines.push("if (-not $PSBoundParameters.ContainsKey('DryRun')) { $DryRun = [switch]::Present }");
  if (d.noRestorePoint) lines.push("if (-not $PSBoundParameters.ContainsKey('NoRestorePoint')) { $NoRestorePoint = [switch]::Present }");
  if (d.allowReinstall) lines.push("if (-not $PSBoundParameters.ContainsKey('AllowReinstall')) { $AllowReinstall = [switch]::Present }");
  return lines.length ? `# The choices made in App Inventory when this script was made:\n${lines.join("\n")}` : "";
}

const block = (steps) => steps.map((s) => `  # ${String(s.about || s.note).replace(/[\r\n]/g, " ")}${s.path ? ` | ${String(s.path).replace(/[\r\n]/g, " ")}` : ""}\n  ${stepLines(s)}`).join("\n\n");

/**
 * The whole script for a plan. meta: { profile, computer, scannedAt, createdAt }.
 * How it runs (so every installer gets the rights it expects):
 *   1. Started normally (the app opens it in a visible window, or you right-click > Run with PowerShell).
 *   2. If there are removals, or a restore point is wanted, it asks once for administrator rights and runs that part
 *      in a second window: the restore point, then the uninstalls, folders and entries. That window closes when done.
 *   3. Then it runs the updates itself, as you: winget asks for administrator rights only for installers that need them.
 *   4. It shows one summary for everything, writes results.json and log.txt next to the backups, and keeps the window open.
 * -DryRun shows every step without changing anything and never asks for administrator rights.
 */
export function scriptFor(plan, meta = {}) {
  const created = meta.createdAt || new Date().toISOString();
  const admin = plan.steps.filter(needsAdmin);
  const user = plan.steps.filter((s) => !needsAdmin(s));
  return `#Requires -Version 5.1
<#
.SYNOPSIS
  App Inventory clean-up for ${String(meta.profile || "this PC").replace(/[#>]/g, "")} (${String(meta.computer || "").replace(/[#>]/g, "")}), made ${created}.
.DESCRIPTION
  ${plan.steps.length} step(s), made from the scan of ${meta.scannedAt || "this PC"}. Read every step before you run it.
  - Removals (${admin.length}) run with administrator rights, after a restore point. Windows asks once.
  - Updates (${user.length}) run as you, the way winget expects; installers that need more rights ask themselves.
  - Folders go to the Recycle Bin. Registry entries are exported to a .reg file first.
  - A log, the results and the backups are saved next to this script, in a folder named cleanup-<date>.
.PARAMETER DryRun
  Shows every step without changing anything.
.PARAMETER NoRestorePoint
  Skips the restore point.
.PARAMETER AllowReinstall
  When a newer version installs in a different way than the installed one, uninstall the old one and install the new
  one (winget's own advice). Without it, such an update stops and says so.
#>
[CmdletBinding()]
param([switch]$DryRun, [switch]$NoRestorePoint, [switch]$AllowReinstall, [switch]$AdminPart, [string]$WorkDir)

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'
${defaultsPs(meta.defaults)}
# Where the script reports its steps and results ('' when App Inventory runs it on this PC and reads its log).
$script:reportUrl = ${psq(meta.report || "")}
function Send-Report($Body) {
  if (-not $script:reportUrl) { return }
  try {
    $json = $Body | ConvertTo-Json -Depth 4 -Compress
    Invoke-RestMethod -Method Post -Uri $script:reportUrl -Headers @{ 'X-App-Inventory' = '1' } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 10 | Out-Null
  } catch { }
}

function Test-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  return ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

$here = if ($PSCommandPath) { Split-Path -Parent $PSCommandPath } else { (Get-Location).Path }
$work = if ($WorkDir) { $WorkDir } else { Join-Path $here ('cleanup-' + (Get-Date -Format 'yyyy.MM.dd.HH.mm.ss')) }
New-Item -ItemType Directory -Force -Path $work | Out-Null
Start-Transcript -Path (Join-Path $work $(if ($AdminPart) { 'log-admin.txt' } else { 'log.txt' })) | Out-Null
$script:results = New-Object System.Collections.Generic.List[object]
$script:stepNo = 0
$script:stepTotal = ${plan.steps.length}
$script:adminTotal = ${admin.length}
$script:adminNames = @(${admin.map((s) => psq(`${({ uninstall: "Uninstall", recycle: "Recycle folder of", unregister: "Remove leftover entry of", "startup-off": "Turn off at startup:", "startup-on": "Turn on at startup:", driver: "Driver:", "driver-remove": "Remove driver", "service-off": "Disable service", "service-remove": "Delete service" })[s.action]} ${s.name}`)).join(", ")})
$script:watch = [Diagnostics.Stopwatch]::StartNew()
$script:wingetCode = 0

function Write-Line([string]$Text, [string]$Color = 'Gray') {
  $line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Text
  Write-Host $line -ForegroundColor $Color
  Send-Report @{ lines = @($line) }
}

# ---- Live status: every second, two progress bars at the top of this window (the whole run, and the task now
# running) and status.json next to the log, which App Inventory's page reads. Nothing runs hidden: every program's
# own output is shown here line by line, and its download, speed and time left are measured while it runs.
$script:statusFile = Join-Path $work $(if ($AdminPart) { 'status-admin.json' } else { 'status.json' })
$script:taskTimes = New-Object System.Collections.Generic.List[double]
$script:task = $null
$script:lastReport = [DateTime]::MinValue

function Format-Bytes([double]$Bytes) {
  if ($Bytes -ge 1GB) { return '{0:N2} GB' -f ($Bytes / 1GB) }
  if ($Bytes -ge 1MB) { return '{0:N1} MB' -f ($Bytes / 1MB) }
  if ($Bytes -ge 1KB) { return '{0:N0} KB' -f ($Bytes / 1KB) }
  return '{0:N0} B' -f $Bytes
}

function Format-Time([double]$Seconds) {
  if ([double]::IsNaN($Seconds) -or [double]::IsInfinity($Seconds) -or $Seconds -lt 0) { return '?' }
  $t = [TimeSpan]::FromSeconds([Math]::Round($Seconds))
  if ($t.TotalHours -ge 1) { return '{0}:{1:00}:{2:00}' -f [int][Math]::Floor($t.TotalHours), $t.Minutes, $t.Seconds }
  return '{0}:{1:00}' -f [int][Math]::Floor($t.TotalMinutes), $t.Seconds
}

# The task now running: its name, phase ("downloading", "installing"), percentage ($null = not known), details and speed.
function Start-Task([string]$Name) {
  $script:task = @{ Name = $Name; Phase = 'starting'; Pct = $null; Detail = ''; Speed = ''; EtaS = $null; Started = [DateTime]::Now; PhaseStarted = [DateTime]::Now }
  Show-Status
}

function Set-TaskPhase([string]$Phase) {
  if (-not $script:task -or $script:task.Phase -eq $Phase) { return }
  $script:task.Phase = $Phase
  $script:task.PhaseStarted = [DateTime]::Now
  Write-Line ('       now: {0}' -f $Phase) 'DarkCyan'
}

function Show-Status {
  $t = $script:task
  if (-not $t) { return }
  $now = [DateTime]::Now
  $taskElapsed = ($now - $t.Started).TotalSeconds
  # Time left: measured when the task knows it (a download), otherwise the average of the tasks done so far.
  $avg = if ($script:taskTimes.Count) { ($script:taskTimes | Measure-Object -Average).Average } else { 40 }
  $taskLeft = if ($null -ne $t.EtaS) { [double]$t.EtaS } else { [Math]::Max(3, $avg - $taskElapsed) }
  $known = $null -ne $t.Pct
  $taskPct = if ($known) { [double]$t.Pct } else { [Math]::Min(95, 100 * $taskElapsed / [Math]::Max(1, $taskElapsed + $taskLeft)) }
  $after = $script:stepTotal - $script:stepNo
  $overallLeft = $taskLeft + $avg * $after
  $overall = [int][Math]::Min(100, 100 * (($script:stepNo - 1) + $taskPct / 100) / [Math]::Max(1, $script:stepTotal))
  $elapsed = $script:watch.Elapsed.TotalSeconds
  $parts = @($t.Phase, $t.Detail, $t.Speed) | Where-Object { $_ }
  Write-Progress -Id 0 -Activity ('App Inventory: {0} task(s)' -f $script:stepTotal) -PercentComplete $overall -Status ('Task {0} of {1}, {2} more after this · overall {3}% · {4} so far · about {5} left' -f $script:stepNo, $script:stepTotal, $after, $overall, (Format-Time $elapsed), (Format-Time $overallLeft))
  Write-Progress -Id 1 -ParentId 0 -Activity $t.Name -PercentComplete ([int]$taskPct) -Status ('{0}%{1} · {2} · {3} in this task · about {4} left' -f [int]$taskPct, $(if ($known) { '' } else { ' (estimate)' }), ($parts -join ' · '), (Format-Time $taskElapsed), (Format-Time $taskLeft))
  $st = [ordered]@{
    task = $script:stepNo; tasks = $script:stepTotal; tasksLeft = $after; name = $t.Name; phase = $t.Phase; detail = $t.Detail; speed = $t.Speed
    taskPct = [Math]::Round($taskPct, 1); taskPctKnown = $known; taskLeftS = [int]$taskLeft; overallPct = $overall; overallLeftS = [int]$overallLeft
    elapsedS = [int]$elapsed; at = (Get-Date).ToString('o')
  }
  try { $st | ConvertTo-Json -Compress | Set-Content -LiteralPath $script:statusFile -Encoding UTF8 } catch { }
  if ($script:reportUrl -and ($now - $script:lastReport).TotalSeconds -ge 2) { $script:lastReport = $now; Send-Report @{ status = $st } }
}

# Arguments for a program as one command line, quoted where needed (names with spaces).
function Join-Args([string[]]$Arguments) {
  return ($Arguments | ForEach-Object { if ($_ -match '[\\s"]') { '"' + ($_ -replace '"', '\\"') + '"' } else { $_ } }) -join ' '
}

function ConvertTo-Bytes([string]$Value, [string]$Unit) {
  $n = [double]::Parse(($Value -replace ',', '.'), [Globalization.CultureInfo]::InvariantCulture)
  switch ($Unit.ToUpperInvariant()) { 'GB' { return $n * 1GB } 'MB' { return $n * 1MB } 'KB' { return $n * 1KB } default { return $n } }
}

# A line that is a progress bar ("████▒▒  45.0 MB / 257 MB", "  37%", a spinner): read it, do not print it.
function Read-ProgressLine([string]$Line, $S) {
  $m = [regex]::Match($Line, '([\\d.,]+)\\s*(B|KB|MB|GB)\\s*/\\s*([\\d.,]+)\\s*(B|KB|MB|GB)')
  if ($m.Success) {
    try { $S.Done = ConvertTo-Bytes $m.Groups[1].Value $m.Groups[2].Value; $S.Total = ConvertTo-Bytes $m.Groups[3].Value $m.Groups[4].Value } catch { }
    return $true
  }
  $p = [regex]::Match($Line, '^[^0-9]{0,60}?(\\d{1,3}(?:[.,]\\d+)?)\\s*%\\s*$')
  if ($p.Success) { $S.PctOnly = [double]($p.Groups[1].Value -replace ',', '.'); return $true }
  return ($Line -match '^[-\\\\|/]$' -or $Line -match '^[\\s\\u2580-\\u259F\\u25A0]+$')
}

# The new output of a running program: each line printed as it comes, progress bars read, phases noticed.
function Read-Output([string]$Path, $S, [string]$Key, [bool]$Winget) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $n = 0
  try {
    $fs = [IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite')
    try {
      if ($fs.Length -le $S[$Key]) { return }
      $fs.Position = $S[$Key]
      $buf = New-Object byte[] ([int]($fs.Length - $S[$Key]))
      $n = $fs.Read($buf, 0, $buf.Length)
      $S[$Key] += $n
    } finally { $fs.Dispose() }
  } catch { return }
  if ($n -le 0) { return }
  $text = $S[$Key + 'Rest'] + ([Text.Encoding]::UTF8.GetString($buf, 0, $n) -replace (([char]27) + '\\[[0-9;?]*[A-Za-z]'), '')
  $parts = @($text -split '[\\r\\n]')
  $S[$Key + 'Rest'] = $parts[-1]
  if ($parts.Count -gt 1) {
    foreach ($raw in $parts[0..($parts.Count - 2)]) {
      $line = $raw.Trim()
      if (-not $line -or (Read-ProgressLine $line $S)) { continue }
      Write-Host "   $line"
      if ($Winget) {
        if ($line -match '^Found ') { Set-TaskPhase 'found the package' }
        elseif ($line -match '^Downloading ') { Set-TaskPhase 'downloading' }
        elseif ($line -match 'verified installer hash') { Set-TaskPhase 'download verified' }
        elseif ($line -match 'Starting package install') { Set-TaskPhase 'installing' }
        elseif ($line -match 'Starting package uninstall') { Set-TaskPhase 'uninstalling' }
        elseif ($line -match '^Successfully (installed|uninstalled)') { Set-TaskPhase 'finishing' }
      }
    }
  }
  # The bar being drawn now has no line end yet: read it too, so the numbers are live.
  if ($S[$Key + 'Rest'].Trim()) { [void](Read-ProgressLine $S[$Key + 'Rest'].Trim() $S) }
}

# How much the program and the programs it started read and write per second (installers, uninstallers).
function Update-Io([int]$RootId, $S) {
  try { $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, ReadTransferCount, WriteTransferCount -ErrorAction Stop) } catch { return }
  $ids = New-Object 'System.Collections.Generic.HashSet[int]'
  [void]$ids.Add($RootId)
  do { $added = $false; foreach ($x in $all) { if ($ids.Contains([int]$x.ParentProcessId) -and $ids.Add([int]$x.ProcessId)) { $added = $true } } } while ($added)
  $tree = @($all | Where-Object { $ids.Contains([int]$_.ProcessId) })
  # Summed by hand: Measure-Object -Sum fails ("property 'Sum' cannot be found") when a process has no counters.
  $io = 0.0
  foreach ($x in $tree) { try { $io += [double]$x.WriteTransferCount + [double]$x.ReadTransferCount } catch { } }
  $now = [DateTime]::Now
  if ($S.IoAt) { $dt = ($now - $S.IoAt).TotalSeconds; if ($dt -gt 0) { $S.IoSpeed = [Math]::Max(0, ($io - $S.IoBytes) / $dt) } }
  $S.IoAt = $now
  $S.IoBytes = $io
  $S.Children = (@($tree | Where-Object { $_.ProcessId -ne $RootId } | ForEach-Object { $_.Name }) | Select-Object -Unique) -join ', '
}

# What the task shows now, from what was measured: a download's size, speed and time left; then the installer at work.
function Update-TaskFromRun($S, [bool]$Winget) {
  $t = $script:task
  $now = [DateTime]::Now
  $phaseElapsed = ($now - $t.PhaseStarted).TotalSeconds
  if ($Winget -and $S.Total -and $t.Phase -in @('downloading', 'found the package', 'starting')) {
    if ($null -ne $S.LastBytes) {
      $dt = ($now - $S.LastAt).TotalSeconds
      if ($dt -gt 0) { $inst = ($S.Done - $S.LastBytes) / $dt; $S.Speed = if ($null -eq $S.Speed) { $inst } else { 0.6 * $S.Speed + 0.4 * $inst } }
    }
    $S.LastBytes = $S.Done
    $S.LastAt = $now
    $t.Detail = '{0} of {1}' -f (Format-Bytes $S.Done), (Format-Bytes $S.Total)
    $t.Speed = if ($S.Speed -gt 0) { 'download {0}/s' -f (Format-Bytes $S.Speed) } else { '' }
    $t.Pct = [Math]::Min(60, 60 * $S.Done / [Math]::Max(1, $S.Total))
    $t.EtaS = if ($S.Speed -gt 0) { ($S.Total - $S.Done) / $S.Speed + 30 } else { $null }
    return
  }
  # Installing, uninstalling or a program's own uninstaller: the time is estimated, the disk activity is measured.
  $busy = if ($S.Children) { "running $($S.Children)" } else { '' }
  $t.Detail = $busy
  $t.Speed = if ($S.IoSpeed -ge 64KB) { 'disk {0}/s' -f (Format-Bytes $S.IoSpeed) } else { '' }
  if ($Winget -and $t.Phase -in @('installing', 'download verified', 'finishing')) {
    $t.Pct = 60 + 40 * [Math]::Min(0.95, $phaseElapsed / 40)
    $t.EtaS = [Math]::Max(3, 40 - $phaseElapsed)
  } elseif ($null -ne $S.PctOnly) {
    $t.Pct = [Math]::Min(99, $S.PctOnly)
    $t.EtaS = $null
  } else {
    $t.Pct = $null
    $t.EtaS = $null
  }
}

# Runs a program with its output in this window and its progress measured every second. Returns its exit code.
function Invoke-Watched([string]$File, [string[]]$Arguments, [switch]$Winget, [string]$Phase = '', [string]$RawArgs = '') {
  $id = [guid]::NewGuid().ToString('N').Substring(0, 8)
  $out = Join-Path $work "out-$id.txt"
  $err = Join-Path $work "err-$id.txt"
  if ($Phase) { Set-TaskPhase $Phase }
  $argLine = if ($RawArgs) { $RawArgs } else { Join-Args $Arguments }
  $p = Start-Process -FilePath $File -ArgumentList $argLine -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
  $null = $p.Handle
  $S = @{ Out = 0; OutRest = ''; Err = 0; ErrRest = ''; Done = $null; Total = $null; PctOnly = $null; LastBytes = $null; LastAt = $null; Speed = $null; IoAt = $null; IoBytes = 0; IoSpeed = 0; Children = '' }
  while (-not $p.WaitForExit(1000)) {
    Read-Output $out $S 'Out' $Winget
    Read-Output $err $S 'Err' $Winget
    Update-Io $p.Id $S
    Update-TaskFromRun $S $Winget
    Show-Status
  }
  $p.WaitForExit()
  Read-Output $out $S 'Out' $Winget
  Read-Output $err $S 'Err' $Winget
  foreach ($k in 'OutRest', 'ErrRest') { if ($S[$k].Trim() -and -not (Read-ProgressLine $S[$k].Trim() $S)) { Write-Host "   $($S[$k].Trim())" } }
  Remove-Item -LiteralPath $out, $err -ErrorAction SilentlyContinue
  return $p.ExitCode
}

# Every step shows its number, the overall percentage and its result in colour; while it runs, the live status.
function Invoke-Step([string]$Name, [scriptblock]$Action) {
  $script:stepNo++
  $pct = [int](100 * ($script:stepNo - 1) / [Math]::Max(1, $script:stepTotal))
  $label = '[{0}/{1}] {2,3}%  {3}' -f $script:stepNo, $script:stepTotal, $pct, $Name
  if ($DryRun) {
    Write-Line "$label  (dry run: nothing changed)" 'Cyan'
    $script:results.Add([pscustomobject]@{ Step = $Name; Result = 'dry run: nothing changed' })
    return
  }
  Write-Line $label 'Yellow'
  Start-Task $Name
  $taskWatch = [Diagnostics.Stopwatch]::StartNew()
  try {
    & $Action
    $script:results.Add([pscustomobject]@{ Step = $Name; Result = 'done' })
    Write-Line ('       done in {0} ({1} so far)' -f (Format-Time $taskWatch.Elapsed.TotalSeconds), (Format-Time $script:watch.Elapsed.TotalSeconds)) 'Green'
  } catch {
    $script:results.Add([pscustomobject]@{ Step = $Name; Result = "failed: $($_.Exception.Message)" })
    Write-Line "       failed: $($_.Exception.Message)" 'Red'
  }
  $script:taskTimes.Add($taskWatch.Elapsed.TotalSeconds)
  $script:task.Pct = 100
  $script:task.EtaS = 0
  Show-Status
}

function Assert-ExitCode([int]$Code, [int[]]$Ok) {
  if ($Ok -notcontains $Code) { throw "exit code $Code" }
}

# winget's exit codes in plain words (js/core/winget-codes.mjs): kind (ok, note, byname, retry, reinstall, fail) and text.
$script:wingetCodes = ${wingetCodesPs()}
function Get-WingetInfo([int]$Code) {
  if ($script:wingetCodes.ContainsKey($Code)) { return $script:wingetCodes[$Code] }
  $hex = '0x{0:X8}' -f $Code
  return @('fail', "winget stopped with code $Code ($hex). Run 'winget error $hex' for details.")
}

# Runs winget with its output on screen and its download measured; the exit code is kept in $script:wingetCode.
function Invoke-Winget([string[]]$Arguments) {
  $exe = (Get-Command winget -ErrorAction SilentlyContinue).Source
  if (-not $exe) { throw 'winget is not installed on this PC (install "App Installer" from the Microsoft Store).' }
  $script:wingetCode = Invoke-Watched $exe $Arguments -Winget -Phase ('asking winget ({0})' -f $Arguments[0])
}

function Assert-Winget([int]$Code) {
  $info = Get-WingetInfo $Code
  if ($info[0] -eq 'note') { Write-Host "   $($info[1])" -ForegroundColor Cyan; return }
  if ($info[0] -ne 'ok') { throw $info[1] }
}

# One update, with what to do about each answer winget can give.
function Update-WingetPackage([string]$Id, [string]$ListedName) {
  $common = @('--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity')
  Invoke-Winget (@('upgrade', '--id', $Id, '--exact') + $common)
  $info = Get-WingetInfo $script:wingetCode
  if ($info[0] -eq 'byname' -and $ListedName) {
    Write-Host ("   {0} Trying the name winget lists it under: {1}" -f $info[1], $ListedName) -ForegroundColor DarkYellow
    Invoke-Winget (@('upgrade', '--name', $ListedName, '--exact') + $common)
    $info = Get-WingetInfo $script:wingetCode
  }
  if ($info[0] -eq 'retry') {
    Write-Host ("   {0} Trying once more in 20 seconds..." -f $info[1]) -ForegroundColor DarkYellow
    Start-Sleep -Seconds 20
    Invoke-Winget (@('upgrade', '--id', $Id, '--exact') + $common)
    $info = Get-WingetInfo $script:wingetCode
  }
  if ($info[0] -eq 'retry') {
    # Plan C: a fresh install over the old one (winget downloads again, sometimes from another address).
    Write-Host ("   {0} Plan C: installing the newest version over the old one..." -f $info[1]) -ForegroundColor DarkYellow
    Invoke-Winget (@('install', '--id', $Id, '--exact', '--force') + $common)
    $info = Get-WingetInfo $script:wingetCode
    if ($info[0] -eq 'retry') {
      $page = (& winget show --id $Id --exact --accept-source-agreements 2>$null | Select-String -Pattern '^\\s*(Homepage|Publisher Url|Startseite):\\s*(\\S+)' | Select-Object -First 1)
      $url = if ($page) { $page.Matches[0].Groups[2].Value } else { '' }
      throw ($info[1] + ' Tried three ways. Download it from the vendor' + $(if ($url) { ': ' + $url } else { "'s website." }))
    }
  }
  if ($info[0] -eq 'reinstall') {
    if (-not $AllowReinstall) { throw ($info[1] + ' Tick "Reinstall when an update needs it" in App Inventory, or run: winget uninstall --name "' + $ListedName + '"; winget install --id ' + $Id) }
    Write-Host '   The new version installs another way: uninstalling the old one, then installing the new one...' -ForegroundColor DarkYellow
    $u = Remove-WingetPackage $Id $ListedName -Quiet
    if (-not $u) { throw 'The old version could not be uninstalled (by ID, all versions or name), so nothing was changed.' }
    Invoke-Winget (@('install', '--id', $Id, '--exact') + $common)
    $info = Get-WingetInfo $script:wingetCode
    if ($info[0] -ne 'ok' -and $info[0] -ne 'note') { throw ('The old version was removed, but the new one did not install: ' + $info[1] + ' Install it with: winget install --id ' + $Id) }
  }
  if ($info[0] -eq 'note') { Write-Host "   $($info[1])" -ForegroundColor Cyan; return }
  if ($info[0] -ne 'ok') { throw $info[1] }
}

# Uninstalls with winget: A by ID, B with all its versions (0x8A150016), C by the name winget lists it under.
# Returns $true when it is gone; throws (unless -Quiet) with every attempt's answer.
function Remove-WingetPackage([string]$Id, [string]$ListedName, [switch]$Quiet) {
  $base = @('--silent', '--accept-source-agreements', '--disable-interactivity')
  $tries = @(@('uninstall', '--id', $Id, '--exact'), @('uninstall', '--id', $Id, '--exact', '--all-versions'))
  if ($ListedName) { $tries += , @('uninstall', '--name', $ListedName, '--exact', '--all-versions') }
  $why = @()
  foreach ($t in $tries) {
    Invoke-Winget ($t + $base)
    $info = Get-WingetInfo $script:wingetCode
    if ($info[0] -in @('ok', 'note')) { return $true }
    $why += $info[1]
    if ($info[0] -notin @('allversions', 'byname', 'retry', 'fail')) { break }
    Write-Host ("   {0} Trying the next way..." -f $info[1]) -ForegroundColor DarkYellow
  }
  if ($Quiet) { return $false }
  throw ('winget could not uninstall it: ' + ($why -join ' / '))
}

# Removes a Store app: A for you, B for every user (0x80073CF1: installed for another account), C the copy Windows
# keeps to install it for new users.
function Remove-StoreApp([string]$FullName) {
  $family = ($FullName -split '_')[0]
  try { Remove-AppxPackage -Package $FullName -ErrorAction Stop; return } catch { Write-Host "   for you: $($_.Exception.Message.Split([char]10)[0]) Trying for every user..." -ForegroundColor DarkYellow }
  $found = @(Get-AppxPackage -AllUsers -Name $family -ErrorAction SilentlyContinue)
  foreach ($p in $found) { try { Remove-AppxPackage -Package $p.PackageFullName -AllUsers -ErrorAction Stop } catch { Write-Host "   every user: $($_.Exception.Message.Split([char]10)[0])" -ForegroundColor DarkYellow } }
  $prov = @(Get-AppxProvisionedPackage -Online -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq $family })
  foreach ($p in $prov) { Remove-AppxProvisionedPackage -Online -PackageName $p.PackageName -ErrorAction SilentlyContinue | Out-Null; Write-Host '   removed the copy kept for new users' }
  if (@(Get-AppxPackage -AllUsers -Name $family -ErrorAction SilentlyContinue).Count) { throw 'Windows still lists it for some user. Remove it in Settings > Apps while signed in as that user.' }
  if (-not $found.Count -and -not $prov.Count) { Write-Host '   already gone for every user' }
}

# Runs an uninstall command line exactly as the program recorded it (through cmd, like Windows does), with its
# output in this window and its activity measured every second.
function Invoke-CommandLine([string]$CommandLine, [int[]]$Ok = @(0, 1641, 3010)) {
  $code = Invoke-Watched $env:ComSpec @() -RawArgs ('/d /s /c "' + $CommandLine + '"') -Phase 'running the uninstaller'
  Assert-ExitCode $code $Ok
}

# Windows Installer removes a program silently; its activity is measured every second.
function Invoke-MsiUninstall([string]$Guid) {
  $code = Invoke-Watched 'msiexec.exe' @('/x', $Guid, '/qn', '/norestart') -Phase 'Windows Installer is removing it'
  # 1605: the product is not installed any more, which is the goal.
  Assert-ExitCode $code @(0, 1605, 1641, 3010)
}

# Folders that installers made for SYSTEM or TrustedInstaller (ProgramData, Program Files) refuse even an
# administrator ("You require permission from Administrators"): the Administrators group takes ownership and full
# control first (icacls; works in any Windows language), then the folder goes to the Recycle Bin.
function Grant-AdminAccess([string]$Path) {
  Set-TaskPhase 'giving Administrators the rights to move it'
  # Through cmd, so a file icacls cannot change is reported there and does not stop this script (Windows PowerShell
  # turns a native program's error output into a terminating error when $ErrorActionPreference is Stop).
  Invoke-Quiet ('icacls "' + $Path + '" /setowner *S-1-5-32-544 /T /C /Q')
  Invoke-Quiet ('icacls "' + $Path + '" /grant *S-1-5-32-544:(OI)(CI)F /T /C /Q')
}

# Runs a command line through cmd with all its output discarded; never throws. Returns the exit code.
function Invoke-Quiet([string]$CommandLine) {
  $p = Start-Process -FilePath $env:ComSpec -ArgumentList ('/d /c "' + $CommandLine + ' >nul 2>&1"') -NoNewWindow -Wait -PassThru
  return $p.ExitCode
}

function Move-ToRecycleBin([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { Write-Host '   already gone'; return }
  Add-Type -AssemblyName Microsoft.VisualBasic
  if ($Path -notmatch '\\\\AppData\\\\') { Grant-AdminAccess $Path }
  Set-TaskPhase 'moving it to the Recycle Bin'
  try {
    # Windows shows its own progress; a folder too big for the Recycle Bin is asked about first.
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($Path, 'AllDialogs', 'SendToRecycleBin', 'ThrowException')
  } catch {
    # B: something holds files open (its service or program). Stop what runs from the folder, take ownership with
    # takeown as well, clear read-only flags, and try again.
    Write-Host "   refused ($($_.Exception.Message)). Plan B: stopping what runs from it and taking ownership..." -ForegroundColor DarkYellow
    Stop-FolderUsers $Path
    [void](Invoke-Quiet ('takeown /F "' + $Path + '" /R /A /D Y'))
    Grant-AdminAccess $Path
    Get-ChildItem -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Attributes = 'Normal' } catch { } }
    try {
      try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($Path, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException') }
      finally { Restore-Explorer }
    } catch {
      # C: move what can be moved, and have Windows delete the rest at the next restart.
      Write-Host "   still refused ($($_.Exception.Message)). Plan C: deleting what can be deleted; the rest when Windows restarts." -ForegroundColor DarkYellow
      $left = Remove-AtRestart $Path
      if ($left) { throw "$left file(s) are deleted when you restart Windows (they were in use)." }
    }
  }
  # Never report done while the folder is still there.
  if (Test-Path -LiteralPath $Path) {
    $locked = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue | Select-Object -First 3 | ForEach-Object { $_.Name }) -join ', '
    throw "The folder is still there (locked: $locked). Restart Windows and run this step again."
  }
}

# Frees a folder before it is deleted: stops services and scheduled tasks that start a program from it, ends programs
# that run from it or loaded one of its DLLs (any user, also elevated ones), and unregisters shell extensions that
# Explorer loaded (then restarts Explorer once).
function Stop-FolderUsers([string]$Path) {
  $p = $Path.TrimEnd('\\') + '\\'
  $exeOf = { param($cmd) $c = [string]$cmd; if ($c -match '^\\s*"([^"]+)"') { $Matches[1] } else { ($c -split '\\s+(?=[-/])')[0].Trim() } }
  Get-CimInstance Win32_Service -ErrorAction SilentlyContinue | Where-Object { $_.PathName -and (& $exeOf $_.PathName).StartsWith($p, 'OrdinalIgnoreCase') } | ForEach-Object {
    Write-Host "   stopping service $($_.Name)"
    Stop-Service -Name $_.Name -Force -ErrorAction SilentlyContinue
    [void](Invoke-Quiet ('sc.exe config "' + $_.Name + '" start= disabled'))
    if ($_.ProcessId) { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { @($_.Actions | Where-Object { $_.Execute -and (& $exeOf $_.Execute).StartsWith($p, 'OrdinalIgnoreCase') }).Count } | ForEach-Object {
    Write-Host "   turning off task $($_.TaskName)"
    Disable-ScheduledTask -TaskName $_.TaskName -TaskPath $_.TaskPath -ErrorAction SilentlyContinue | Out-Null
  }
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($p, 'OrdinalIgnoreCase') } | ForEach-Object {
    Write-Host "   closing $($_.Name) (runs from the folder)"
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  }
  $shell = $false
  foreach ($proc in Get-Process -ErrorAction SilentlyContinue) {
    $mods = $null
    try { $mods = @($proc.Modules | Where-Object { $_.FileName -and $_.FileName.StartsWith($p, 'OrdinalIgnoreCase') }) } catch { continue }
    if (-not $mods.Count) { continue }
    if ($proc.ProcessName -eq 'explorer') { $shell = $true; continue }
    Write-Host ('   closing {0} (it loaded {1})' -f $proc.ProcessName, (Split-Path $mods[0].FileName -Leaf))
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  }
  if ($shell) {
    Get-ChildItem -LiteralPath $Path -Recurse -Filter *.dll -Force -ErrorAction SilentlyContinue | ForEach-Object { [void](Invoke-Quiet ('regsvr32 /u /s "' + $_.FullName + '"')) }
    Write-Host '   restarting Explorer (it had a shell extension from this folder loaded; the taskbar comes back in a moment)'
    Get-Process explorer -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    $script:restartExplorer = $true
  }
  Start-Sleep -Seconds 2
}

# Starts Explorer again when Stop-FolderUsers closed it.
function Restore-Explorer {
  if ($script:restartExplorer) { Start-Sleep -Seconds 1; if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe } }
  $script:restartExplorer = $false
}

# Deletes every file it can and marks the others (in use) for deletion at the next restart. Returns how many wait.
function Remove-AtRestart([string]$Path) {
  if (-not ('AppInv.Native' -as [type])) {
    Add-Type -Namespace AppInv -Name Native -MemberDefinition '[DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool MoveFileEx(string a, string b, int f);'
  }
  $left = 0
  $items = @(Get-ChildItem -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue | Sort-Object { $_.FullName.Length } -Descending) + @(Get-Item -LiteralPath $Path -Force)
  foreach ($i in $items) {
    try { Remove-Item -LiteralPath $i.FullName -Force -Recurse -ErrorAction Stop }
    catch { if ([AppInv.Native]::MoveFileEx($i.FullName, $null, 4)) { $left++ } }
  }
  return $left
}

# Installs driver updates from Windows Update: one (by its update ID) or every driver offered. A: online search;
# B: the Windows Update service is restarted and asked again (0x80072EFD: it cannot reach Microsoft, often a firewall
# such as simplewall blocking svchost); C: says where to do it by hand.
function Install-DriverUpdates([string]$UpdateId) {
  $session = New-Object -ComObject Microsoft.Update.Session
  $found = $null
  foreach ($try in 1, 2) {
    try {
      Set-TaskPhase 'asking Windows Update for drivers'
      $s = $session.CreateUpdateSearcher(); $s.Online = $true
      $found = $s.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
      break
    } catch {
      $code = '0x{0:X8}' -f $_.Exception.HResult
      if ($try -eq 1) { Write-Host "   Windows Update did not answer ($code). Plan B: restarting its service and asking again..." -ForegroundColor DarkYellow; Restart-Service wuauserv -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 5; continue }
      throw "Windows Update cannot reach Microsoft ($code). If a firewall such as simplewall runs, allow 'Windows Update' (svchost.exe, service wuauserv) and 'Delivery Optimization', then run this again. By hand: Settings > Windows Update > Advanced options > Optional updates > Driver updates."
    }
  }
  $todo = New-Object -ComObject Microsoft.Update.UpdateColl
  foreach ($u in $found.Updates) { if (-not $UpdateId -or $u.Identity.UpdateID -eq $UpdateId) { if (-not $u.EulaAccepted) { $u.AcceptEula() }; [void]$todo.Add($u); Write-Host "   $($u.Title)" } }
  if ($todo.Count -eq 0) { Write-Host '   Windows Update has no newer driver for it any more (already installed).' -ForegroundColor Cyan; return }
  Set-TaskPhase ('downloading {0} driver(s)' -f $todo.Count)
  $d = $session.CreateUpdateDownloader(); $d.Updates = $todo; [void]$d.Download()
  Set-TaskPhase ('installing {0} driver(s)' -f $todo.Count)
  $i = $session.CreateUpdateInstaller(); $i.Updates = $todo; $r = $i.Install()
  for ($k = 0; $k -lt $todo.Count; $k++) { $res = $r.GetUpdateResult($k).ResultCode; Write-Host ('   {0}: {1}' -f $todo.Item($k).Title, @('not started', 'in progress', 'installed', 'installed with errors', 'failed', 'cancelled')[$res]) }
  if ($r.RebootRequired) { Write-Host '   Restart Windows to finish.' -ForegroundColor Cyan }
  if ($r.ResultCode -ge 4) { throw 'Windows Update could not install every driver (see above). Try Settings > Windows Update > Optional updates.' }
}

# Searches the Microsoft Update Catalog (its website, which also works through a VPN that blocks the Windows Update
# service) by hardware ID, most precise first; returns the newest driver newer than $Installed, or $null.
function Find-CatalogDriver([string]$HardwareId, [string]$Installed) {
  $ids = @($HardwareId)
  if ($HardwareId -match '^(.*?&(DEV|PID)_[0-9A-F]+)') { $ids += $Matches[1] }
  $have = $null; try { $have = [version]$Installed } catch { }
  foreach ($q in ($ids | Select-Object -Unique)) {
    Set-TaskPhase "searching the Update Catalog for $q"
    try { $h = (Invoke-WebRequest ('https://www.catalog.update.microsoft.com/Search.aspx?q=' + [uri]::EscapeDataString($q)) -UseBasicParsing -TimeoutSec 60).Content } catch { Write-Host "   the Update Catalog did not answer: $($_.Exception.Message)" -ForegroundColor DarkYellow; return $null }
    $items = foreach ($m in [regex]::Matches($h, "id='([0-9a-f-]{36})_link'[^>]*>\\s*([^<]+?)\\s*</a>")) {
      $v = [regex]::Match($m.Groups[2].Value, '\\d+(\\.\\d+){1,3}\\s*$').Value.Trim()
      if ($v) { [pscustomobject]@{ id = $m.Groups[1].Value; title = $m.Groups[2].Value.Trim(); version = [version]$v } }
    }
    $best = @($items | Sort-Object version -Descending)[0]
    if ($best) {
      if ($have -and $best.version -le $have) { Write-Host ("   newest in the Update Catalog: {0}; installed {1} is the same or newer." -f $best.title, $Installed) -ForegroundColor Cyan; return $null }
      return $best
    }
  }
  Write-Host '   the Update Catalog has no driver for this hardware.' -ForegroundColor Cyan
  return $null
}

# Downloads a catalog driver (.cab), unpacks it and installs it with pnputil.
function Install-CatalogDriver($Item) {
  $body = 'updateIDs=' + [uri]::EscapeDataString('[{"size":0,"languages":"","uidInfo":"' + $Item.id + '","updateID":"' + $Item.id + '"}]')
  $dl = (Invoke-WebRequest 'https://www.catalog.update.microsoft.com/DownloadDialog.aspx' -Method Post -Body $body -ContentType 'application/x-www-form-urlencoded' -UseBasicParsing).Content
  $url = [regex]::Match($dl, "https?://[^'\\x22]+?\\.cab").Value
  if (-not $url) { throw 'the Update Catalog gave no download link' }
  $dir = Join-Path $work ('driver-' + $Item.id.Substring(0, 8))
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  $cab = Join-Path $dir 'driver.cab'
  Set-TaskPhase "downloading $($Item.title)"
  Invoke-WebRequest $url -OutFile $cab -UseBasicParsing
  Set-TaskPhase 'unpacking'
  [void](Invoke-Quiet ('expand.exe -F:* "' + $cab + '" "' + $dir + '"'))
  Set-TaskPhase 'installing with pnputil'
  $out = & pnputil.exe /add-driver (Join-Path $dir '*.inf') /subdirs /install 2>&1
  $out | Select-Object -Last 4 | ForEach-Object { Write-Host "   $_" }
  if ($LASTEXITCODE -notin @(0, 3010, 259)) { throw "pnputil could not install it (exit code $LASTEXITCODE)" }
  if ($LASTEXITCODE -eq 3010) { Write-Host '   Restart Windows to finish.' -ForegroundColor Cyan }
}

# One driver, the best way that works: A Windows Update (its offer for this hardware), B the Update Catalog,
# C the vendor's tool through winget, D the vendor's page (named, for you to do).
function Update-OneDriver([string]$HardwareId, [string]$Installed, [string]$Device, [string]$WingetId, [string]$WingetName, [string]$Page) {
  try {
    $s = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher(); $s.Online = $true
    $r = $s.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
    $hit = @($r.Updates | Where-Object { $_.DriverHardwareID -and $HardwareId.StartsWith($_.DriverHardwareID, 'OrdinalIgnoreCase') })
    if ($hit.Count) { Install-DriverUpdates $hit[0].Identity.UpdateID; return }
    Write-Host '   A: Windows Update has no newer driver for it.'
  } catch { Write-Host ('   A: Windows Update cannot be reached (0x{0:X8}, a VPN or firewall). Plan B: the Update Catalog website...' -f $_.Exception.HResult) -ForegroundColor DarkYellow }
  $item = Find-CatalogDriver $HardwareId $Installed
  if ($item) { Write-Host "   B: $($item.title)"; Install-CatalogDriver $item; return }
  if ($WingetId) { Write-Host "   C: $WingetName checks the vendor's newest driver..." -ForegroundColor DarkYellow; Install-DriverTool $WingetId $WingetName; return }
  if ($Page) { Write-Host "   D: nothing newer to install automatically. The vendor's page: $Page" -ForegroundColor Cyan; return }
  Write-Host '   No newer driver found by Windows Update or the Update Catalog: it is up to date as far as Microsoft knows.' -ForegroundColor Cyan
}

# Removes a third-party driver package (oemNN.inf) from its devices and the driver store, after exporting a backup.
function Remove-DriverPackage([string]$Inf) {
  $bak = Join-Path $work ('driver-backup-' + $Inf)
  New-Item -ItemType Directory -Path $bak -Force | Out-Null
  [void](Invoke-Quiet ('pnputil /export-driver ' + $Inf + ' "' + $bak + '"'))
  Write-Host "   backup: $bak (reinstall with: pnputil /add-driver ""$bak\\*.inf"" /install)"
  $out = & pnputil.exe /delete-driver $Inf /uninstall /force 2>&1
  $out | Select-Object -Last 3 | ForEach-Object { Write-Host "   $_" }
  if ($LASTEXITCODE -notin @(0, 3010)) { throw "pnputil could not remove $Inf (exit code $LASTEXITCODE)" }
}

# Stops a service and sets it to Disabled; its start type before is written to the log so it can be set back.
function Disable-ServiceSafe([string]$Name) {
  $svc = Get-CimInstance Win32_Service -Filter "Name='$($Name -replace "'", "''")'" -ErrorAction SilentlyContinue
  if (-not $svc) { $svc = Get-CimInstance Win32_SystemDriver -Filter "Name='$($Name -replace "'", "''")'" -ErrorAction SilentlyContinue }
  if (-not $svc) { Write-Host '   already gone'; return }
  Write-Host "   was: $($svc.StartMode), $($svc.State) (set back with: sc.exe config $Name start= $(@{ Auto = 'auto'; Manual = 'demand'; Boot = 'boot'; System = 'system' }[[string]$svc.StartMode]))"
  [void](Invoke-Quiet ('sc.exe stop "' + $Name + '"'))
  $code = Invoke-Quiet ('sc.exe config "' + $Name + '" start= disabled')
  if ($code -ne 0) { throw "sc.exe could not disable it (exit code $code)" }
}

# Stops and deletes a service after a .reg backup of its settings.
function Remove-ServiceSafe([string]$Name) {
  $key = 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\' + $Name
  if (-not (Test-Path -LiteralPath ('Registry::' + $key))) { Write-Host '   already gone'; return }
  $file = Join-Path $work ('backup-service-' + ($Name -replace '[\\\\/:*?"<>| ]', '_') + '.reg')
  & reg.exe export $key $file /y | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'could not back up the service, so it was not deleted' }
  Write-Host "   backup: $file"
  [void](Invoke-Quiet ('sc.exe stop "' + $Name + '"'))
  Start-Sleep -Seconds 2
  $code = Invoke-Quiet ('sc.exe delete "' + $Name + '"')
  if ($code -ne 0) { throw "sc.exe could not delete it (exit code $code)" }
  Write-Host '   deleted (fully gone after a restart if it was still running)'
}

# Installs (or updates) a vendor's driver tool with winget, then opens it so it can check this PC's drivers.
function Install-DriverTool([string]$Id, [string]$Name) {
  $common = @('--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity')
  Invoke-Winget (@('install', '--id', $Id, '--exact') + $common)
  $info = Get-WingetInfo $script:wingetCode
  if ($info[0] -notin @('ok', 'note')) {
    Write-Host "   $($info[1]) Plan B: updating the installed copy..." -ForegroundColor DarkYellow
    Invoke-Winget (@('upgrade', '--id', $Id, '--exact') + $common)
    $info = Get-WingetInfo $script:wingetCode
    if ($info[0] -notin @('ok', 'note')) { throw ($info[1] + ' Install ' + $Name + ' from the vendor''s page (App Inventory links it).') }
  }
  Write-Host "   $Name is installed: open it to install the drivers it finds (Intel's opens in the browser)." -ForegroundColor Cyan
}

# Turns a startup item off or on the way Task Manager does: its StartupApproved value (first byte 3 = off, 2 = on).
# The item itself stays, so turning it on again restores it exactly.
function Set-StartupItem([string]$Key, [string]$Name, [bool]$On) {
  $path = 'Registry::' + ($Key -replace '^HKLM\\\\', 'HKEY_LOCAL_MACHINE\\' -replace '^HKCU\\\\', 'HKEY_CURRENT_USER\\')
  if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
  $bytes = New-Object byte[] 12
  $bytes[0] = $(if ($On) { 2 } else { 3 })
  if (-not $On) { [BitConverter]::GetBytes([DateTime]::Now.ToFileTimeUtc()).CopyTo($bytes, 4) }
  Set-ItemProperty -LiteralPath $path -Name $Name -Value $bytes -Type Binary
  Write-Host ('   {0} (Task Manager > Startup apps shows the same)' -f $(if ($On) { 'on' } else { 'off' }))
}

function Remove-UninstallEntry([string]$Key) {
  $full = $Key -replace '^HKLM\\\\', 'HKEY_LOCAL_MACHINE\\' -replace '^HKCU\\\\', 'HKEY_CURRENT_USER\\'
  if (-not (Test-Path -LiteralPath ('Registry::' + $full))) { Write-Host '   already gone'; return }
  $file = Join-Path $work ('backup-' + ($Key -replace '[\\\\/:*?"<>| ]', '_') + '.reg')
  & reg.exe export $full $file /y | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'could not back up the entry, so it was not removed' }
  Remove-Item -LiteralPath ('Registry::' + $full) -Recurse
  Write-Host "   backup: $file"
}

# Runs a program's own uninstaller; if it fails, or it ends while the program's entry is still there, removes the
# remains itself: the folder to the Recycle Bin, the uninstall entry after a .reg backup.
function Invoke-Uninstall([scriptblock]$Uninstall, [string]$Folder, [string]$Key) {
  $why = ''
  try { & $Uninstall } catch { $why = $_.Exception.Message }
  $full = if ($Key) { 'Registry::' + ($Key -replace '^HKLM\\\\', 'HKEY_LOCAL_MACHINE\\' -replace '^HKCU\\\\', 'HKEY_CURRENT_USER\\') } else { '' }
  $entryLeft = $full -and (Test-Path -LiteralPath $full)
  # Ended "fine" but its programs are still in the folder: not removed either.
  $exeLeft = $Folder -and (Test-Path -LiteralPath $Folder) -and (Get-ChildItem -LiteralPath $Folder -Recurse -Filter *.exe -Force -ErrorAction SilentlyContinue | Select-Object -First 1)
  if (-not $why -and -not $entryLeft -and -not $exeLeft) { return }
  # Plan B for Creative Cloud apps (entry FLPR_24_0_6 = Animate 24.0): Adobe's own uninstaller, by its product code.
  if ($Key -match '\\\\([A-Z]{3,5})_(\\d+)_(\\d+)[^\\\\]*$') {
    $hd = Join-Path \${env:ProgramFiles(x86)} 'Common Files\\Adobe\\Adobe Desktop Common\\HDBox\\Uninstaller.exe'
    if (Test-Path -LiteralPath $hd) {
      Write-Line ('       plan B: Adobe''s uninstaller for {0} {1}.{2}' -f $Matches[1], $Matches[2], $Matches[3]) 'DarkYellow'
      $code = Invoke-Watched $hd @() -RawArgs ('--uninstall=1 --sapCode={0} --baseVersion={1}.{2} --platform=win64 --deleteUserPreferences=false' -f $Matches[1], $Matches[2], $Matches[3]) -Phase 'Adobe''s uninstaller is removing it'
      $entryLeft = $full -and (Test-Path -LiteralPath $full)
      if ($code -eq 0 -and -not $entryLeft -and -not ($Folder -and (Test-Path -LiteralPath $Folder))) { Write-Host '   removed by Adobe''s uninstaller'; return }
    }
  }
  if (-not $Folder -and -not $Key) { throw ($(if ($why) { $why } else { 'the uninstaller ended, but the program is still listed' })) }
  Write-Line ('       the uninstaller {0}: removing what is left instead' -f $(if ($why) { "failed ($why)" } else { 'ended without removing it' })) 'DarkYellow'
  if ($Folder -and (Test-Path -LiteralPath $Folder)) { Move-ToRecycleBin $Folder }
  if ($entryLeft) { Remove-UninstallEntry $Key }
  if ($Folder -match 'Adobe') { Write-Host '   For Adobe apps, Adobe''s Creative Cloud Cleaner Tool also removes their licence and sign-in leftovers: https://helpx.adobe.com/creative-cloud/kb/cc-cleaner-tool-installation-problems.html' -ForegroundColor DarkGray }
}

# The part that needs administrator rights: the restore point, then every removal.
function Invoke-AdminPart {
  if (-not $DryRun -and -not $NoRestorePoint) {
    try {
      Checkpoint-Computer -Description 'App Inventory clean-up' -RestorePointType MODIFY_SETTINGS
      Write-Host 'Restore point created.' -ForegroundColor Green
    } catch {
      Write-Host "No restore point: $($_.Exception.Message) Windows allows one per 24 hours, and System Restore must be on." -ForegroundColor DarkYellow
    }
  }
${block(admin) || "  # No removals were chosen."}
}

# The updates, as you.
function Invoke-UserPart {
${block(user) || "  # No updates were chosen."}
}

if ($AdminPart) {
  Write-Line ('Administrator part: {0} step(s).' -f $script:adminTotal) 'White'
  Invoke-AdminPart
  $script:results | Export-Clixml -Path (Join-Path $work 'admin-results.xml')
  Write-Line 'Administrator part finished. This window closes; the summary is in the first window.' 'Green'
  Stop-Transcript | Out-Null
  Start-Sleep -Seconds 3
  return
}

Write-Line ("Starting {0} step(s){1}." -f $script:stepTotal, $(if ($DryRun) { ' as a dry run' } else { '' })) 'White'
$wantAdmin = ($script:adminTotal -gt 0) -or (-not $NoRestorePoint)
if ($DryRun -or -not $wantAdmin -or (Test-Admin)) {
  Invoke-AdminPart
} else {
  Write-Line 'Asking for administrator rights for the restore point and the removals (a second window opens)...' 'White'
  $adminArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-AdminPart', '-WorkDir', ('"' + $work + '"'))
  if ($NoRestorePoint) { $adminArgs += '-NoRestorePoint' }
  try {
    if (-not $PSCommandPath) { throw 'save this script as a .ps1 file and run it from there' }
    Start-Process -FilePath powershell.exe -Verb RunAs -Wait -ArgumentList $adminArgs | Out-Null
    $xml = Join-Path $work 'admin-results.xml'
    if (Test-Path -LiteralPath $xml) { foreach ($r in @(Import-Clixml -Path $xml)) { $script:results.Add($r) } }
    else { throw 'the administrator window ended without results' }
  } catch {
    Write-Line "The removals were skipped: administrator rights were not given ($($_.Exception.Message))." 'Yellow'
    foreach ($n in $script:adminNames) { $script:results.Add([pscustomobject]@{ Step = $n; Result = 'failed: skipped, administrator rights were not given' }) }
  }
  $script:stepNo = $script:adminTotal
}
Invoke-UserPart

Write-Progress -Activity 'App Inventory clean-up' -Completed
$failed = @($script:results | Where-Object { $_.Result -like 'failed*' }).Count
$shown = @($script:results | Where-Object { $_.Result -like 'dry run*' }).Count
$script:results | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $work 'results.json') -Encoding UTF8
Send-Report @{ results = $script:results.ToArray() }
Write-Host ''
if ($DryRun) {
  Write-Line ('100%  dry run finished in {0:N0} s: {1} step(s) shown, nothing changed. Run it without -DryRun to apply.' -f $script:watch.Elapsed.TotalSeconds, $shown) 'Cyan'
} else {
  Write-Line ('100%  finished in {0:N0} s: {1} done, {2} failed.' -f $script:watch.Elapsed.TotalSeconds, ($script:results.Count - $failed), $failed) $(if ($failed) { 'Yellow' } else { 'Green' })
}
$script:results | Format-Table -AutoSize -Wrap
Write-Line "Log, results and backups: $work"
Write-Line 'Rescan this PC in App Inventory to see the result.'
Stop-Transcript | Out-Null
# The results are in App Inventory and in the log: this window closes by itself, unless you press a key to keep it.
Write-Host ''
for ($i = 20; $i -gt 0; $i--) {
  Write-Host (([char]13) + ('This window closes in {0,2} seconds. Press any key to keep it open.' -f $i)) -NoNewline -ForegroundColor DarkGray
  for ($k = 0; $k -lt 10; $k++) {
    Start-Sleep -Milliseconds 100
    try { if ([Console]::KeyAvailable) { [void][Console]::ReadKey($true); Write-Host ''; Read-Host 'Kept open. Press Enter to close'; exit } } catch { }
  }
}
exit
`;
}
