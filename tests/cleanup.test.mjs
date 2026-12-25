// Clean-up planner: which actions are allowed, that unsafe targets are refused, and that the script is valid PowerShell.
// The script is only parsed here, never run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { optionsFor, optionsForCandidate, buildPlan, isSafeFolder, isSafeUninstallKey, psq, runRefusal } from "../js/core/cleanup.mjs";
import { scriptFor } from "../server/script.mjs";
import { safeName } from "../js/core/names.mjs";
import { toCsv } from "../js/export.mjs";

// ---- Safe targets ------------------------------------------------------------------------
assert.equal(isSafeFolder("C:\\Program Files\\Adobe\\Adobe Dimension"), true);
assert.equal(isSafeFolder("C:\\Users\\T\\AppData\\Roaming\\Zoom"), true);
assert.equal(isSafeFolder("C:\\Program Files"), false, "a root itself is never removed");
assert.equal(isSafeFolder("C:\\Windows\\System32"), false);
assert.equal(isSafeFolder("C:\\Program Files\\WindowsApps\\Foo"), false);
assert.equal(isSafeFolder("C:\\Program Files\\Common Files"), false);
assert.equal(isSafeFolder("C:\\ProgramData\\Microsoft\\Windows"), false);
assert.equal(isSafeFolder("C:\\Program Files\\..\\Windows"), false);
assert.equal(isSafeFolder("D:\\Games\\Foo"), false, "only known roots");
assert.equal(isSafeUninstallKey("HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 1371980"), true);
assert.equal(isSafeUninstallKey("HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"), false, "never the whole Uninstall key");
assert.equal(isSafeUninstallKey("HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run\\X"), false);
assert.equal(psq("it's"), "'it''s'");

// ---- Options ---------------------------------------------------------------------------
const winget = { key: "git", name: "Git", wingetId: "Git.Git", updatable: true, latest: "2.45", activity: "active", location: "C:\\Program Files\\Git", uninstall: {} };
assert.deepEqual(optionsFor(winget).map((o) => `${o.action}:${o.method}`), ["update:winget-upgrade", "uninstall:winget-uninstall"]);
const msi = { key: "m", name: "M", activity: "active", location: "C:\\Program Files\\M", uninstall: { msi: true, uninstallString: "MsiExec.exe /I{12345678-1234-1234-1234-123456789ABC}", registryPath: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{12345678-1234-1234-1234-123456789ABC}" } };
assert.equal(optionsFor(msi)[0].method, "msi");
const quiet = { key: "q", name: "Q", activity: "active", location: "C:\\Program Files\\Q", uninstall: { quiet: "\"C:\\Program Files\\Q\\unins000.exe\" /SILENT", uninstallString: "x" } };
assert.equal(optionsFor(quiet)[0].method, "quiet");
const steam = { key: "s", name: "V Rising", activity: "active", location: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\VRising", uninstall: { steamAppId: "1604030" } };
assert.equal(optionsFor(steam)[0].method, "steam");
const store = { key: "w", name: "WhatsApp", activity: "active", location: "C:\\Program Files\\WindowsApps\\x", uninstall: { packageFullName: "5319275A.WhatsAppDesktop_2.2639.100.0_x64__cv1g1gvanyjgm" } };
assert.equal(optionsFor(store)[0].method, "appx");
const windowsPart = { key: "c", name: "Calculator", builtIn: true, critical: true, activity: "active", uninstall: { packageFullName: "Microsoft.WindowsCalculator_11.2_x64__8wekyb3d8bbwe" } };
assert.equal(optionsFor(windowsPart).length, 0, "Windows parts are never offered for removal here");
const gone = { key: "d", name: "Adobe Dimension", activity: "remnant", location: "C:\\Program Files\\Adobe\\Adobe Dimension", sizeBytes: null, uninstall: { registryPath: "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\DIMN_3_4", uninstallString: "x" } };
assert.ok(optionsFor(gone).some((o) => o.action === "unregister"), "a program whose folder is gone can lose its leftover entry");
assert.equal(optionsForCandidate({ kind: "folder", installLocation: "C:\\ProgramData\\Orphan", activity: "unmatched" })[0].action, "recycle");
assert.equal(optionsForCandidate({ kind: "folder", installLocation: "C:\\Windows\\Temp", activity: "unmatched" }).length, 0);
assert.equal(optionsForCandidate({ kind: "orphan-key", registryPath: "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 2246340" })[0].action, "unregister");

// ---- Plan --------------------------------------------------------------------------------
const evil = { key: "e", name: "Evil'; Remove-Item C:\\ -Recurse; '", wingetId: "Bad.Id", updatable: true, latest: "9", activity: "active", location: "C:\\Program Files\\Evil", uninstall: { quiet: "cmd /c echo ' & del" } };
const cand = [{ key: "orphan", kind: "folder", name: "Orphan", installLocation: "C:\\ProgramData\\Orphan", activity: "unmatched" }];
const plan = buildPlan([
  { key: "git", action: "update" }, { key: "s", action: "uninstall" }, { key: "orphan", action: "recycle" },
  { key: "d", action: "unregister" }, { key: "e", action: "uninstall" }, { key: "c", action: "uninstall" }, { key: "nope", action: "update" },
], { apps: [winget, steam, gone, evil, windowsPart], candidates: cand });
assert.deepEqual(plan.steps.map((s) => s.action), ["uninstall", "uninstall", "recycle", "unregister", "update"], "removals (with administrator rights) first, then updates (as the user)");
assert.ok(plan.rejected.some((r) => r.key === "c"), "Windows part refused");
assert.ok(plan.rejected.some((r) => r.key === "nope"), "unknown key refused");

// A folder that holds installed programs (Steam's library) or sits inside one is never recycled, even if chosen.
const library = [{ key: "steamapps", kind: "folder", name: "steamapps", installLocation: "C:\\Program Files (x86)\\Steam\\steamapps", activity: "unmatched" }];
const game = { key: "vr", name: "V Rising", activity: "active", location: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\VRising", uninstall: { steamAppId: "1604030" } };
const libPlan = buildPlan([{ key: "steamapps", action: "recycle" }], { apps: [game], candidates: library });
assert.equal(libPlan.steps.length, 0, "the Steam library is never offered as a leftover");
assert.match(libPlan.rejected[0].reason, /holds, or is inside, an installed program/);
const inner = buildPlan([{ key: "inner", action: "recycle" }], { apps: [winget], candidates: [{ key: "inner", kind: "folder", name: "bin", installLocation: "C:\\Program Files\\Git\\bin", activity: "unmatched" }] });
assert.equal(inner.steps.length, 0, "a folder inside an installed program is not a leftover");

const script = scriptFor(plan, { profile: "Test", computer: "PC", scannedAt: "2026-11-19" });
assert.ok(script.includes("Checkpoint-Computer"), "restore point first");
assert.ok(script.includes("SendToRecycleBin"), "folders go to the Recycle Bin");
assert.ok(script.includes("reg.exe export"), "registry entries are backed up");
assert.ok(script.includes("[switch]$DryRun"));
assert.ok(script.includes("'Uninstall Evil''; Remove-Item C:\\ -Recurse; '''"), "names are quoted, never run");
assert.ok(!/\n\s*Remove-Item C:\\ -Recurse/.test(script), "an injected command never stands on its own line");
// Removals run in the administrator part, updates in the user part (installers get the rights they expect).
const adminPart = script.slice(script.indexOf("function Invoke-AdminPart"), script.indexOf("function Invoke-UserPart"));
const userPart = script.slice(script.indexOf("function Invoke-UserPart"), script.indexOf("\nif ($AdminPart) {"));
assert.ok(adminPart.includes("Checkpoint-Computer") && adminPart.includes("Uninstall V Rising") && !adminPart.includes("Update-WingetPackage 'Git.Git'"));
assert.ok(userPart.includes("Update-WingetPackage 'Git.Git'") && !userPart.includes("Uninstall"));
assert.ok(script.includes("-Verb RunAs -Wait") && script.includes("[switch]$AllowReinstall"));
// Windows PowerShell 5.1 throws "Argument types do not match" on @() around a generic List: never use it on results.
assert.ok(!script.includes("@($script:results)"), "results are sent with .ToArray()");
// Live status every second: two progress bars, status.json, and the programs' output read while they run.
assert.ok(script.includes("function Show-Status") && script.includes("status.json") && script.includes("Invoke-Watched") && script.includes("WaitForExit(1000)"));
// winget's answers are handled: not found by ID (the listed name), network (once more), new install technology.
assert.ok(script.includes("-1978335212 = @('byname'") && script.includes("-2147012867 = @('retry'") && script.includes("-1978335090 = @('reinstall'"));
const named = scriptFor(buildPlan([{ key: "ps", action: "update" }], { apps: [{ ...winget, key: "ps", name: "PowerShell", wingetId: "Microsoft.PowerShell", wingetName: "PowerShell 7.6.6.0-x64" }] }));
assert.ok(named.includes("Update-WingetPackage 'Microsoft.PowerShell' 'PowerShell 7.6.6.0-x64'"), "the name winget lists is the fallback");

// A failed uninstaller (Adobe's "not installed"): the script removes the remains instead (folder and entry).
const dim = scriptFor(buildPlan([{ key: "dim", action: "uninstall" }], { apps: [{ key: "dim", name: "Adobe Dimension", activity: "active", location: "C:\\Program Files\\Adobe\\Adobe Dimension", uninstall: { uninstallString: "x.exe --uninstall", registryPath: "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\DIMN_3_4" } }] }));
assert.ok(dim.includes("Invoke-Uninstall { Write-Host") && dim.includes("} 'C:\\Program Files\\Adobe\\Adobe Dimension' 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\DIMN_3_4' }"), "folder and entry are the fallback");
// Folders Windows refuses are given to Administrators first; the window closes by itself at the end.
assert.ok(dim.includes("function Grant-AdminAccess") && dim.includes("/setowner *S-1-5-32-544") && dim.includes("function Invoke-Quiet") && dim.includes("This window closes in"));

// ---- Leftover folders and the folder database -------------------------------------------------
const saves = { kind: "folder", installLocation: "C:\\Users\\T\\AppData\\Local\\Larian Studios", activity: "unmatched", about: { advice: "check", remove: "Deletes your Baldur's Gate 3 saves." } };
assert.match(optionsForCandidate(saves)[0].note, /Check first: Deletes your Baldur's Gate 3 saves/);
assert.equal(optionsForCandidate({ ...saves, about: { advice: "keep" } }).length, 0, "kept folders are not offered");
assert.equal(optionsForCandidate({ ...saves, about: { advice: "windows" } }).length, 0, "Windows parts are not offered");
assert.equal(optionsForCandidate({ ...saves, gone: true }).length, 0, "a folder that is gone already is not offered");
assert.equal(optionsForCandidate({ ...saves, inUseBy: "Windows service \"X\"" }).length, 0, "a folder a service runs from is not offered");
assert.match(optionsForCandidate({ ...saves, activity: "data", about: { advice: "cache" } })[0].note, /only cached/);

// ---- Only this PC's own scan may be run ------------------------------------------------------
assert.equal(runRefusal("desktop", { computerName: "MY-PC" }, ["my-pc"]), "");
assert.match(runRefusal("demo-pc", { computerName: "MY-PC" }, ["MY-PC"]), /example profile/);
assert.match(runRefusal("x", { computerName: "DEMO-PC" }, ["DEMO-PC"]), /example profile/);
assert.match(runRefusal("laptop", { computerName: "OTHER" }, ["MY-PC", undefined]), /not of this PC/);
assert.match(runRefusal("laptop", {}, ["", undefined]), /not of this PC/, "a scan without a computer name is never run");
const guarded = scriptFor(plan, { profile: "p", computer: "OTHER-PC" });
assert.ok(guarded.includes("if (-not $DryRun -and $env:COMPUTERNAME -ne 'OTHER-PC') {"), "a downloaded script refuses another computer");
assert.ok(guarded.indexOf("COMPUTERNAME -ne") < guarded.indexOf("Start-Transcript"), "before anything happens");

// ---- A failed or cancelled uninstall removes nothing by itself --------------------------------
assert.ok(dim.includes("[switch]$RemoveRemains") && !dim.includes("$RemoveRemains = [switch]::Present"), "off unless chosen");
assert.ok(dim.includes("if ($RemoveRemains) { $adminArgs += '-RemoveRemains' }"));
const uninstall = dim.slice(dim.indexOf("function Invoke-Uninstall"), dim.indexOf("# The part that needs administrator rights"));
const at = (text) => { const i = uninstall.indexOf(text); assert.ok(i > 0, `missing: ${text}`); return i; };
assert.ok(at("Assert-NotCancelled $why") < at("Move-ToRecycleBin $Folder"));
assert.ok(at("if (-not $RemoveRemains") < at("Move-ToRecycleBin $Folder") && at("if (-not $RemoveRemains") < at("Remove-UninstallEntry $Key"));
assert.ok(dim.includes("exit code (1602|1618|1223)") && dim.includes("-WaitChildren") && dim.includes("function Wait-Descendants"));
assert.ok(scriptFor(plan, { defaults: { removeRemains: true } }).includes("$RemoveRemains = [switch]::Present"));
// A permanent delete only when typed; links are never followed; rights change only after a refusal.
assert.ok(dim.includes("if ($answer -cne 'DELETE') { throw") && dim.includes("/SKIPSL") && dim.includes("/T /C /L /Q"));
assert.ok(!dim.includes("if ($Path -notmatch") && dim.includes("$script:restartExplorer = $false"));

// ---- Quoting: PowerShell also ends a single-quoted string at the four curly quotes -----------
const QUOTES = ["'", "\u2018", "\u2019", "\u201a", "\u201b"];
for (const q of QUOTES) assert.equal(psq(`a${q}b`), `'a${q}${q}b'`);
const curly = QUOTES.map((q, i) => ({ key: `c${i}`, name: `Bob${q}; Remove-Item C:\\x; ${q}`, activity: "active", location: "C:\\Program Files\\C", uninstall: { quiet: `x ${q} y` } }));
const curlyScript = scriptFor(buildPlan(curly.map((a) => ({ key: a.key, action: "uninstall" })), { apps: curly }), { profile: "#>\nStop-Computer", computer: `P${QUOTES[2]}C`, scannedAt: "x #>\nStop-Computer" });
assert.ok(!curlyScript.slice(0, curlyScript.indexOf("[CmdletBinding()]")).includes("#>\nStop-Computer"), "header values cannot close the comment");

// The script must be valid PowerShell. Parse it with PowerShell's own parser (nothing is run).
if (process.platform === "win32") {
  const dir = mkdtempSync(join(tmpdir(), "cleanup-test-"));
  const file = join(dir, "plan.ps1");
  writeFileSync(file, "\uFEFF" + script, "utf8");
  const curlyFile = join(dir, "curly.ps1");
  writeFileSync(curlyFile, "\uFEFF" + curlyScript, "utf8");
  const ps = spawnSync("powershell.exe", ["-NoProfile", "-Command",
    `$e = $null; [System.Management.Automation.Language.Parser]::ParseFile('${file.replace(/'/g, "''")}', [ref]$null, [ref]$e) | Out-Null; if ($e.Count) { $e | ForEach-Object { $_.Message }; exit 1 } else { 'ok' }`], { encoding: "utf8" });
  // With curly quotes in every name: still parses, and no part of a name is a command of its own.
  const inj = spawnSync("powershell.exe", ["-NoProfile", "-Command",
    `$e = $null; $a = [System.Management.Automation.Language.Parser]::ParseFile('${curlyFile.replace(/'/g, "''")}', [ref]$null, [ref]$e); if ($e.Count) { $e | ForEach-Object { $_.Message }; exit 1 }; @($a.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and ($n.GetCommandName() -eq 'Stop-Computer' -or $n.Extent.Text -like 'Remove-Item C:*') }, $true)).Count`], { encoding: "utf8" });
  rmSync(dir, { recursive: true, force: true });
  assert.equal(ps.status, 0, `PowerShell parse errors:\n${ps.stdout}${ps.stderr}`);
  assert.equal(inj.status, 0, `parse errors with curly quotes:\n${inj.stdout}${inj.stderr}`);
  assert.equal(inj.stdout.trim(), "0", "nothing from a name runs as code");
}

console.log("cleanup tests passed");

// ---- Names on a command line, formulas in a CSV, the Programs folder itself --------------------
assert.equal(safeName("a&calc|x %y%", "PC"), "acalcx y");
assert.equal(safeName("&^", "PC"), "PC");
assert.ok(toCsv([{ name: "=1+1" }]).includes("'=1+1"));
assert.equal(isSafeFolder("C:\\Users\\T\\AppData\\Local\\Programs"), false, "the Programs folder itself");
assert.equal(isSafeFolder("C:\\Program Files\\Foo\\."), false);
