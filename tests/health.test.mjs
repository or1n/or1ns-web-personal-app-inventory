// Health checks, history and the new clean-up steps (startup switch, winget/Store/folder fallbacks).
import assert from "node:assert/strict";
import { healthChecks, ratedSpeed, storageBreakdown } from "../js/core/health.mjs";
import { adviceFor, goneReason, historySummary } from "../js/core/history.mjs";
import { judgeCheck } from "../js/core/folders.mjs";
import { buildPlan, startupKey } from "../js/core/cleanup.mjs";
import { scriptFor } from "../server/script.mjs";

const now = Date.parse("2026-11-20T12:00:00Z");

// Memory below its rated speed: XMP is off.
assert.equal(ratedSpeed("CMK32GX4M2B3200C16"), 3200);
assert.equal(ratedSpeed("M378A1K43CB2-CTD"), null);
const scan = { hardware: {
  bios: { version: "F10", releaseDate: "2021-03-01" }, board: { manufacturer: "Gigabyte", product: "B550" },
  memory: { configuredMHz: 2133, parts: [{ part: "CMK32GX4M2B3200C16", configured: 2133 }, { part: "CMK32GX4M2B3200C16", configured: 2133 }] },
  drivers: [{ class: "DISPLAY", device: "GPU", version: "1", date: "2025-01-01", provider: "NVIDIA" }],
  storage: { volumes: [{ drive: "M:", fs: "NTFS", media: "HDD", lastOptimized: "" }, { drive: "C:", fs: "NTFS", media: "SSD", lastOptimized: "2026-11-12T10:00:00" }], optimizeTask: { state: "Ready", lastRun: "2026-11-18T21:00:00" } },
  volumes: [{ drive: "C:", totalGB: 1000, freeGB: 50 }, { drive: "M:", totalGB: 2000, freeGB: 1000 }],
} };
const checks = healthChecks(scan, now);
const by = (t) => checks.find((c) => c.title === t);
assert.equal(by("Memory speed").state, "bad");
assert.match(by("Memory speed").fix, /XMP/);
assert.equal(by("BIOS").state, "warn");
assert.equal(checks.find((c) => /Graphics: GPU/.test(c.title)).state, "warn");
assert.equal(checks.find((c) => c.title.startsWith("Drive M:")).state, "warn");
assert.equal(checks.find((c) => c.title.startsWith("Drive C:") && c.area === "disks").state, "good");
assert.equal(by("Drive C: space").state, "bad");

const vols = storageBreakdown(scan, [{ location: "C:\\Program Files\\X", sizeBytes: 100 }], [{ installLocation: "C:\\Cache", sizeBytes: 50, about: { advice: "cache" } }, { installLocation: "M:\\Old", sizeBytes: 20, about: { advice: "leftover" } }]);
assert.equal(vols[0].programs, 100);
assert.equal(vols[0].caches, 50);
assert.equal(vols[1].leftovers, 20);

// History: advice for the failures from the logs, and why a folder is gone.
assert.match(adviceFor("failed: C:\\x: Access is denied."), /restart/);
assert.match(adviceFor("failed: winget stopped with code -1978335210 (0x8A150016)"), /all versions/);
assert.match(adviceFor("failed: Removal failed 0x80073CF1"), /every user/);
assert.match(adviceFor("failed: The property 'Sum' cannot be found on this object."), /fixed/);
assert.equal(adviceFor("done"), "");
const runs = [{ id: "cleanup-2", at: "2026-11-20T15:00:00Z", dryRun: false, steps: [{ step: "Recycle folder of Old", ok: true, action: "recycle", name: "Old", path: "M:\\Old" }, { step: "Uninstall Acrobat", ok: false, result: "failed: Access is denied", advice: "x", action: "uninstall", name: "Acrobat" }] }];
assert.equal(goneReason({ name: "Old", installLocation: "M:\\Old" }, runs).by, "cleanup");
assert.equal(goneReason({ name: "Else", installLocation: "M:\\Else" }, runs).by, "other");
assert.equal(historySummary(runs).open.length, 1);

// Check first: unused (no program of its maker, nothing changed for a long time) becomes a leftover.
const about = { advice: "check", owner: "AMD StoreMI", what: "x", remove: "" };
assert.equal(judgeCheck({ name: "StoreMI" }, about, { exists: true, newest: "2024-01-01T00:00:00Z", counts: {} }, { installed: [], now }).advice, "leftover");
assert.equal(judgeCheck({ name: "StoreMI" }, about, { exists: true, newest: "2024-01-01T00:00:00Z", counts: {} }, { installed: ["amd storemi 2.1 amd"], now }).advice, "check");
assert.equal(judgeCheck({ name: "Game" }, { ...about, owner: "Game Co" }, { exists: true, newest: "2024-01-01T00:00:00Z", counts: { saves: 3 } }, { installed: [], now }).advice, "check");

// Startup switch: only the Run keys and Startup folders the scan reads.
const startup = [{ name: "qBittorrent", where: "Run key (this user)", value: "qBittorrent", command: "x" }, { name: "Odd", where: "Somewhere", value: "Odd" }];
const plan = buildPlan([{ key: startupKey(startup[0]), action: "startup-off" }, { key: startupKey(startup[1]), action: "startup-off" }], { startup });
assert.equal(plan.steps.length, 1);
assert.equal(plan.rejected.length, 1);
const ps = scriptFor(plan, {});
assert.match(ps, /Set-StartupItem 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run' 'qBittorrent' \$false/);
// The fallbacks from the logs are in every script.
for (const fn of ["function Remove-WingetPackage", "'--all-versions'", "function Remove-StoreApp", "-AllUsers", "Remove-AppxProvisionedPackage", "function Stop-FolderUsers", "takeown /F", "function Invoke-Quiet", "function Update-OneDriver", "function Remove-DriverPackage", "function Remove-ServiceSafe", "MoveFileEx", "'install', '--id', $Id, '--exact', '--force'"]) assert.ok(ps.includes(fn), fn);
assert.ok(!ps.includes("-Sum).Sum"), "no Measure-Object Sum in Update-Io");

console.log("health tests passed");
