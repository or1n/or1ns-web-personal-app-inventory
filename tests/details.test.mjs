import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildApps, categorise, isBuiltIn } from "../js/model.mjs";

const rules = JSON.parse(await readFile(new URL("../rules/categories.json", import.meta.url), "utf8"));
const curated = JSON.parse(await readFile(new URL("../rules/curated.json", import.meta.url), "utf8"));

// Publisher rules win over keywords.
assert.equal(categorise({ name: "Realtek Audio Driver", publisher: "Realtek Semiconductor Corp." }, rules), "Drivers and hardware");
assert.equal(categorise({ name: "Canon IJ Scan Utility", publisher: "Canon Inc." }, rules), "Printers and scanners");
assert.equal(categorise({ name: "Adobe Photoshop (Beta)", publisher: "Adobe Inc." }, rules), "Creative and media");

// Windows components and built-in flags.
assert.equal(categorise({ name: "Windows Calculator", publisher: "" }, rules), "System and utilities");
assert.equal(isBuiltIn({ name: "Windows Camera", publisher: "Microsoft Corporation", sources: ["store"] }), true);
assert.equal(isBuiltIn({ name: "Spotify", publisher: "Spotify AB", sources: ["store"] }), false);

// Online details: winget cache first, then curated; critical follows category.
const scan = {
  machine: "T",
  registry: [{ name: "Discord", version: "1.0.0", publisher: "", installLocation: "" }, { name: "Realtek Audio Driver", version: "6.0", publisher: "Realtek Semiconductor Corp.", installLocation: "" }],
  store: [], winget: { installed: [{ Name: "7-Zip", Id: "7zip.7zip", Version: "26.06" }], upgrades: [] }, folders: [], running: [],
};
const enrich = { "7zip.7zip": { publisher: "Igor Pavlov", homepage: "https://7-zip.org/", description: "A file archiver.", license: "LGPL-2.1" } };
const { apps } = buildApps(scan, rules, { enrich, curated });
const byName = Object.fromEntries(apps.map((a) => [a.name, a]));
assert.equal(byName["7-Zip"].detailsFrom, "winget");
assert.equal(byName["7-Zip"].homepage, "https://7-zip.org/");
assert.equal(byName["Discord"].detailsFrom, "curated");
assert.equal(byName["Discord"].homepage, "https://discord.com/download");
assert.equal(byName["Realtek Audio Driver"].critical, true);
assert.equal(byName["7-Zip"].critical, false);
assert.equal(byName["7-Zip"].updatable, false);

console.log("inventory detail tests passed");
