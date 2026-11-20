// The PowerShell library (powershell/*.ps1) run for real in Windows PowerShell 5.1, against throw-away folders in
// %TEMP% only: nothing on the PC is touched. Covers what is hard to see from JavaScript: the files parse, failures get
// the same outcome code as in the page, a folder held by a running program is freed and deleted, quiet commands
// return their exit code, and the generated script parses. Steps that need administrator rights or a real program
// (uninstallers, drivers, services) are covered by the dry run and Verify instead.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PS_FILES, scriptFor } from "../server/script.mjs";
import { outcomeCodesPs, outcomeCode } from "../js/core/outcomes.mjs";
import { buildPlan } from "../js/core/cleanup.mjs";

if (process.platform !== "win32") { console.log("powershell tests skipped (not Windows)"); process.exit(0); }

const dir = mkdtempSync(join(tmpdir(), "appinv-ps-"));
const run = (body) => {
  const file = join(dir, `t-${Math.random().toString(36).slice(2)}.ps1`);
  const lib = PS_FILES.map((f) => `. '${f.replace(/'/g, "''")}'`).join("\n");
  // What the generated script sets up before the library (its work folder and switches), here pointing at the temp folder.
  const setup = `$work = '${dir}'; $DryRun = $false; $AdminPart = $false; $script:stepTotal = 1; $script:stepNo = 0; $script:results = New-Object System.Collections.Generic.List[object]; $script:watch = [Diagnostics.Stopwatch]::StartNew(); $script:wingetCode = 0`;
  writeFileSync(file, `\ufeff$ErrorActionPreference = 'Stop'\n${setup}\n$script:outcomeCodes = ${outcomeCodesPs()}\n${lib}\n${body}\n`);
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], { encoding: "utf8", timeout: 120000 });
  return { ...r, out: (r.stdout || "").trim().split(/\r?\n/).pop() };
};

try {
  // 1. Every library file parses in Windows PowerShell 5.1.
  for (const f of PS_FILES) {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${f.replace(/'/g, "''")}', [ref]$null, [ref]$e); if ($e.Count) { $e | % { "$($_.Extent.StartLineNumber): $($_.Message)" }; exit 1 }`], { encoding: "utf8" });
    assert.equal(r.status, 0, `${f} parses:\n${r.stdout}`);
  }

  // 2. The script and the page give a failure the same code.
  const samples = ["The folder is still there (locked: a.dll). Restart Windows and run this step again.", "winget stopped (0x80072EFD)", "2 file(s) are deleted when you restart Windows (they were in use).", "Access is denied", "something new"];
  const codes = run(samples.map((s) => `Write-Output (Get-OutcomeCode '${s.replace(/'/g, "''")}')`).join("\n") + "\n").stdout.trim().split(/\r?\n/);
  assert.deepEqual(codes, samples.map(outcomeCode));

  // 3. Invoke-Quiet returns the exit code and shows nothing.
  assert.equal(run("Write-Output (Invoke-Quiet 'exit /b 3')").out, "3");

  // 4. A folder with a program running from it: Stop-FolderUsers ends the program, then the folder can be deleted.
  const held = join(dir, "held");
  const r4 = run(`
    New-Item -ItemType Directory -Path '${held}' | Out-Null
    Copy-Item "$env:windir\\System32\\PING.EXE" '${held}\\ping-copy.exe'
    $p = Start-Process -FilePath '${held}\\ping-copy.exe' -ArgumentList '-n 60 127.0.0.1' -WindowStyle Hidden -PassThru
    Start-Sleep -Milliseconds 800
    $locked = $false; try { Remove-Item -LiteralPath '${held}' -Recurse -Force -ErrorAction Stop } catch { $locked = $true }
    Stop-FolderUsers '${held}' *> $null
    Start-Sleep -Milliseconds 500
    $p.Refresh()
    Remove-Item -LiteralPath '${held}' -Recurse -Force -ErrorAction SilentlyContinue
    Write-Output ('{0}|{1}|{2}' -f $locked, $p.HasExited, (Test-Path -LiteralPath '${held}'))`);
  assert.equal(r4.out, "True|True|False", `locked first, program ended, folder gone (${r4.stderr})`);

  // 5. Remove-AtRestart deletes what is not in use and counts nothing left.
  const free = join(dir, "free");
  const r5 = run(`New-Item -ItemType Directory -Path '${free}\\sub' -Force | Out-Null; Set-Content '${free}\\sub\\a.txt' 'x'; Write-Output (Remove-AtRestart '${free}')`);
  assert.equal(r5.out, "0");
  assert.equal(existsSync(free), false);

  // 6. A generated script with every kind of step parses.
  const plan = buildPlan([{ key: "x", action: "recycle" }], { apps: [], candidates: [{ key: "x", name: "A 'quoted' name", installLocation: "C:\\Program Files\\Common Files\\Old Vendor", about: { advice: "leftover" } }] });
  const sf = join(dir, "gen.ps1");
  writeFileSync(sf, "\ufeff" + scriptFor(plan, { profile: "t" }));
  const r6 = spawnSync("powershell.exe", ["-NoProfile", "-Command", `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${sf}', [ref]$null, [ref]$e); exit $e.Count`], { encoding: "utf8" });
  assert.equal(r6.status, 0, "the generated script parses");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("powershell tests passed");
