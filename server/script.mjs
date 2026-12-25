// The PowerShell script for a clean-up plan (Node only). The steps come from the planner (js/core/cleanup.mjs), which
// only allows what is safe; the functions the steps call are plain PowerShell in powershell/*.ps1, pasted in here, so
// they can be read, edited and tested as PowerShell instead of inside a JavaScript string.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { psq, isSafeFolder, isSafeUninstallKey, needsAdmin, GUID } from "../js/core/cleanup.mjs";
import { wingetCodesPs } from "../js/core/winget-codes.mjs";
import { outcomeCodesPs } from "../js/core/outcomes.mjs";

const PS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "powershell");
// Each file's header comment (what the file holds) stays in the file; the script gets the functions.
const ps = (name) => readFileSync(join(PS_DIR, name), "utf8").replace(/\r\n/g, "\n").replace(/^(#[^\n]*\n)+\n/, "").replace(/\s+$/, "");
/** The library, read once: progress first (the set-up uses it), then the rest. */
export const PS_LIB = {
  head: ps("progress.ps1"),
  rest: ["winget.ps1", "files.ps1", "drivers-services.ps1", "uninstall.ps1"].map(ps).join("\n\n"),
};
export const PS_FILES = ["progress.ps1", "winget.ps1", "files.ps1", "drivers-services.ps1", "uninstall.ps1"].map((n) => join(PS_DIR, n));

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
      return `Invoke-Step ${name} { Start-Process ${psq(`steam://uninstall/${s.steamAppId}`)}; Write-Host '  Steam asks you to confirm the uninstall.' } -Asked`;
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
  if (d.removeRemains) lines.push("if (-not $PSBoundParameters.ContainsKey('RemoveRemains')) { $RemoveRemains = [switch]::Present }");
  return lines.length ? `# The choices made in App Inventory when this script was made:\n${lines.join("\n")}` : "";
}

const block = (steps) => steps.map((s) => `  # ${String(s.about || s.note).replace(/[\r\n]/g, " ")}${s.path ? ` | ${String(s.path).replace(/[\r\n]/g, " ")}` : ""}\n  ${stepLines(s)}`).join("\n\n");

/** A value inside the script's header comment: nothing in it may end the comment or start a new line. */
const header = (v) => String(v).replace(/[#>\r\n]/g, "");

/** The script was made from one computer's scan: on any other computer it only shows its steps (-DryRun). */
const computerGuard = (computer) => (computer ? `
# Made from the scan of one computer: anywhere else only -DryRun works.
if (-not $DryRun -and $env:COMPUTERNAME -ne ${psq(computer)}) {
  Write-Host ('This script was made for the computer ' + ${psq(computer)} + ', not this one. Nothing was changed. Scan this PC in App Inventory, or use -DryRun to see the steps.') -ForegroundColor Red
  Start-Sleep -Seconds 20
  exit 1
}` : "");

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
  App Inventory clean-up for ${header(meta.profile || "this PC")} (${header(meta.computer || "")}), made ${header(created)}.
.DESCRIPTION
  ${plan.steps.length} step(s), made from the scan of ${header(meta.scannedAt || "this PC")}. Read every step before you run it.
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
.PARAMETER RemoveRemains
  When a program's own uninstaller fails or leaves it behind, moves its folder to the Recycle Bin and removes its
  uninstall entry. Without it, nothing is removed that the uninstaller did not remove.
#>
[CmdletBinding()]
param([switch]$DryRun, [switch]$NoRestorePoint, [switch]$AllowReinstall, [switch]$RemoveRemains, [switch]$AdminPart, [string]$WorkDir)

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'
${defaultsPs(meta.defaults)}${computerGuard(meta.computer)}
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

${PS_LIB.head}

# winget's exit codes in plain words (js/core/winget-codes.mjs): kind (ok, note, byname, retry, reinstall, fail) and text.
$script:wingetCodes = ${wingetCodesPs()}

# The kinds of outcome, in the order they are tried (js/core/outcomes.mjs): code and pattern.
$script:outcomeCodes = ${outcomeCodesPs()}
${PS_LIB.rest}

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
  if ($RemoveRemains) { $adminArgs += '-RemoveRemains' }
  try {
    if (-not $PSCommandPath) { throw 'save this script as a .ps1 file and run it from there' }
    Start-Process -FilePath powershell.exe -Verb RunAs -Wait -ArgumentList $adminArgs | Out-Null
    $xml = Join-Path $work 'admin-results.xml'
    if (Test-Path -LiteralPath $xml) { foreach ($r in @(Import-Clixml -Path $xml)) { $script:results.Add($r) } }
    else { throw 'the administrator window ended without results' }
  } catch {
    Write-Line "The removals were skipped: administrator rights were not given ($($_.Exception.Message))." 'Yellow'
    foreach ($n in $script:adminNames) { $script:results.Add([pscustomobject]@{ Step = $n; Result = 'failed: skipped, administrator rights were not given'; Code = 'admin' }) }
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
