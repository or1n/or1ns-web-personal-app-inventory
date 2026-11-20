import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describeSystemItem, matchEntry, guessKind, researchKey } from "../js/core/system-items.mjs";
import { searchTerms } from "../scripts/research-system.mjs";
import { buildPlan } from "../js/core/cleanup.mjs";
import { scriptFor } from "../server/script.mjs";

const db = JSON.parse(readFileSync(new URL("../rules/system-items.json", import.meta.url), "utf8"));
for (const e of db.entries) for (const p of Object.values(e.match)) new RegExp(p, "i");

// A licence service whose programs are gone is not needed; with AutoCAD installed it is kept.
const adsk = { kind: "service", name: "AdskLicensingService", displayName: "Autodesk Desktop Licensing Service", path: "C:\\Program Files (x86)\\Common Files\\Autodesk Shared\\AdskLicensing\\x.exe" };
assert.equal(describeSystemItem(adsk, db, []).verdict, "leftover");
assert.equal(describeSystemItem(adsk, db, [{ name: "AutoCAD 2025", activity: "active" }]).verdict, "keep");
// A driver of a virtual device whose program is gone; a hardware driver is kept.
assert.equal(describeSystemItem({ device: "Logitech G HUB Virtual Bus Enumerator", class: "SYSTEM" }, db, []).verdict, "leftover");
assert.equal(describeSystemItem({ device: "Realtek High Definition Audio", class: "MEDIA" }, db, []).verdict, "keep");
// Unknown items are described from the scan and the online look-up.
const unknown = { kind: "service", name: "FooSvc", path: "C:\\Program Files\\Foo\\foo.exe", product: "Foo Sync", company: "Foo Ltd", about: "", fileDescription: "" };
assert.equal(matchEntry(unknown, db), null);
assert.equal(guessKind({ name: "BarUpdater" }), "updater");
const d = describeSystemItem(unknown, db, [], { [researchKey(unknown)]: { source: "winget manifest", description: "Foo Sync keeps files in sync.", homepage: "https://example.org" } });
assert.equal(d.researched, true);
assert.equal(d.src, "https://example.org");
assert.deepEqual(searchTerms(unknown), ["Foo Sync", "Foo"]);

// Folders: whatever holds them (services, tasks, programs, loaded DLLs, Explorer) is stopped, and done is never claimed
// while the folder is still there.
const ps = scriptFor(buildPlan([{ key: "x", action: "recycle" }], { apps: [], candidates: [{ key: "x", name: "Autodesk Shared", installLocation: "C:\\Program Files\\Common Files\\Autodesk Shared", about: { advice: "leftover" } }] }), {});
for (const s of ["Get-ScheduledTask", "Win32_Process", "$proc.Modules", "regsvr32 /u /s", "Restore-Explorer", "The folder is still there"]) assert.ok(ps.includes(s), s);
console.log("system item tests passed");
