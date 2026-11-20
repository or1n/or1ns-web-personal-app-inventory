// The collector: Windows PowerShell 5.1 must parse it, and its general-folder rule must agree with the build's
// (a folder the collector does not measure is one the build does not use).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isGeneralFolder } from "../js/core/location.mjs";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "collector", "Collect-Inventory.ps1");
const text = readFileSync(FILE, "utf8");

// The same pattern in both places: read the collector's copy and run it in JavaScript.
const ps = text.match(/\$script:generalFolder = '([^']+)'/)?.[1];
assert.ok(ps, "the collector defines its general-folder pattern");
const collectorRule = new RegExp(ps, "i");
for (const p of ["c:\\users\\t\\downloads", "c:\\program files", "c:", "c:\\users\\t\\appdata\\roaming", "c:\\program files\\adobe", "c:\\users\\t\\downloads\\tool", "c:\\programdata\\nvidia"]) {
  assert.equal(collectorRule.test(p), isGeneralFolder(p), `collector and build agree on ${p}`);
}

if (process.platform === "win32") {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-Command",
    `$e = $null; [System.Management.Automation.Language.Parser]::ParseFile('${FILE.replace(/'/g, "''")}', [ref]$null, [ref]$e) | Out-Null; if ($e.Count) { $e | ForEach-Object { "$($_.Extent.StartLineNumber): $($_.Message)" }; exit 1 } else { 'ok' }`], { encoding: "utf8" });
  assert.equal(r.status, 0, `the collector parses in Windows PowerShell:\n${r.stdout}${r.stderr}`);
}

console.log("collector tests passed");
