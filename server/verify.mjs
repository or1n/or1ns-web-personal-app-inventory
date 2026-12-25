// Verify a clean-up run: for every step, is its target really gone (or switched off) now? Read-only and quick (one
// hidden PowerShell call, a few seconds), so there is no need to wait for a full rescan. Updates and driver updates
// need a rescan to see the new version, so they are reported as "rescan".
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DATA } from "./config.mjs";

// Reads the steps as JSON from standard input and writes one result per step. Nothing is changed.
const CHECK_PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
# Windows PowerShell 5.1 returns a JSON array as one object: unroll it.
$steps = @(([Console]::In.ReadToEnd() | ConvertFrom-Json) | ForEach-Object { $_ })
$drivers = $null
$out = foreach ($s in $steps) {
  $state = 'unknown'; $why = ''
  $reg = if ($s.registryPath) { 'Registry::' + $s.registryPath } else { '' }
  # Runs made before the plan kept these names cannot be checked for that kind of step: rescan instead.
  $need = @{ 'service-off' = $s.serviceName; 'service-remove' = $s.serviceName; 'driver-remove' = $s.inf; 'startup-off' = $s.approvedKey; 'startup-on' = $s.approvedKey; 'recycle' = $s.path }
  if ($need.ContainsKey([string]$s.action) -and -not $need[[string]$s.action]) {
    [pscustomobject]@{ i = [int]$s.i; state = 'rescan'; why = 'An older run: rescan to check it.' }
    continue
  }
  switch ($s.action) {
    'recycle' { if (Test-Path -LiteralPath $s.path) { $state = 'still'; $why = 'The folder is still there.' } else { $state = 'gone'; $why = 'The folder is gone.' } }
    'unregister' { if ($reg -and (Test-Path -LiteralPath $reg)) { $state = 'still'; $why = 'The uninstall entry is still there.' } else { $state = 'gone'; $why = 'The entry is gone.' } }
    'uninstall' {
      if ($s.packageFullName) { if (Get-AppxPackage -AllUsers | Where-Object { $_.PackageFullName -eq $s.packageFullName }) { $state = 'still'; $why = 'The Store package is still installed.' } else { $state = 'gone'; $why = 'The Store package is gone.' } }
      elseif ($reg -and (Test-Path -LiteralPath $reg)) { $state = 'still'; $why = 'Its entry in Programs and Features is still there.' }
      elseif ($s.path -and (Test-Path -LiteralPath $s.path) -and @(Get-ChildItem -LiteralPath $s.path -Recurse -Filter *.exe -Force | Select-Object -First 1).Count) { $state = 'still'; $why = 'Its folder still holds program files.' }
      else { $state = 'gone'; $why = 'No entry and no program files left.' }
    }
    'service-off' { $svc = Get-Service -Name $s.serviceName; if (-not $svc) { $state = 'gone'; $why = 'The service is gone.' } elseif ($svc.StartType -eq 'Disabled') { $state = 'gone'; $why = 'Disabled.' } else { $state = 'still'; $why = "Start type is $($svc.StartType)." } }
    'service-remove' { if (Get-Service -Name $s.serviceName) { $state = 'still'; $why = 'The service is still there (it may go after a restart).' } else { $state = 'gone'; $why = 'The service is gone.' } }
    'driver-remove' {
      if ($null -eq $drivers) { $drivers = (& pnputil.exe /enum-drivers) -join [Environment]::NewLine }
      if ($s.inf -and $drivers -match [regex]::Escape($s.inf)) { $state = 'still'; $why = 'The driver package is still in the driver store.' } else { $state = 'gone'; $why = 'The driver package is gone.' }
    }
    { $_ -in 'startup-off', 'startup-on' } {
      $v = (Get-ItemProperty -LiteralPath ('Registry::' + $s.approvedKey) -Name $s.valueName).($s.valueName)
      $off = $v -and ($v[0] % 2 -eq 1)
      if (($s.action -eq 'startup-off') -eq $off) { $state = 'gone'; $why = $(if ($off) { 'Off at startup.' } else { 'On at startup.' }) } else { $state = 'still'; $why = 'Not switched yet.' }
    }
    default { $state = 'rescan'; $why = 'Rescan to see the new version.' }
  }
  [pscustomobject]@{ i = [int]$s.i; state = $state; why = $why }
}
@($out) | ConvertTo-Json -Compress
`;

/** The check in a hidden PowerShell, without blocking the server while it runs. Resolves to its output. */
const runCheck = (input) => new Promise((done) => {
  const child = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", CHECK_PS], { encoding: "utf8", windowsHide: true, timeout: 60000 }, (_err, stdout) => done(stdout || ""));
  child.stdin.on("error", () => {});
  child.stdin.end(input);
});

/** { steps: [{ step, state: gone | still | rescan | unknown, why }] } for one run folder (data/scripts/cleanup-...). */
export async function verifyRun(id) {
  if (!/^cleanup-[\d.]+$/.test(String(id))) throw Object.assign(new Error("No such run"), { status: 404 });
  const plan = JSON.parse(await readFile(join(DATA, "scripts", id, "plan.json"), "utf8").catch(() => "{}") || "{}");
  const steps = (plan.steps || []).map((s, i) => ({ ...s, i }));
  if (!steps.length || process.platform !== "win32") return { steps: steps.map((s) => ({ step: s.name, state: "unknown", why: "Nothing to check here." })) };
  const stdout = await runCheck(JSON.stringify(steps));
  let found = [];
  try { found = [].concat(JSON.parse(stdout || "[]")); } catch { /* the check failed: unknown */ }
  return { checkedAt: new Date().toISOString(), steps: steps.map((s) => ({ step: s.name, action: s.action, ...(found.find((f) => f.i === s.i) || { state: "unknown", why: "Could not be checked." }) })) };
}
