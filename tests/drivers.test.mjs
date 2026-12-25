// The driver resolver works from the rules for any device, and the planner only accepts driver steps it can check.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cmpVersion, nvidiaRelease, resolveDriver, resolveBios, boardFor } from "../js/core/drivers.mjs";
import { mergeRules } from "../js/core/merge-rules.mjs";
import { buildPlan } from "../js/core/cleanup.mjs";
import { scriptFor } from "../server/script.mjs";

// The public rules hold no board's BIOS data: an invented one is added the way a user's local rules are.
const rules = mergeRules(JSON.parse(readFileSync(new URL("../rules/drivers.json", import.meta.url), "utf8")), { boards: [{ id: "asus", latest: { "Example X570-TEST": { version: "5601", date: "2026-08-21", src: "https://example.com/bios", checked: "2026-11-20" } } }] });
const hardware = { board: { manufacturer: "ASUSTeK COMPUTER INC.", product: "Example X570-TEST" }, bios: { version: "5401" }, cpu: { name: "AMD Ryzen 7 5800X" } };
const now = Date.parse("2026-11-20");

assert.equal(cmpVersion("30.5", "31.3"), -1);
assert.equal(cmpVersion("8.09.28.1124", "8.09.28.1124"), 0);
assert.equal(nvidiaRelease("32.0.16.2124"), "621.24");

const intel = resolveDriver({ device: "Intel(R) I211 Gigabit Network Connection", class: "NET", provider: "Intel", version: "14.1.24.0" }, { rules, hardware, apps: [{ name: "Intel(R) Network Connections Drivers", version: "30.5" }], now });
assert.equal(intel.status, "update");
assert.equal(intel.steps[0].wingetId, "Intel.IntelDriverAndSupportAssistant");
assert.ok(intel.scriptable);

const nv = resolveDriver({ device: "NVIDIA GeForce RTX 3080", class: "DISPLAY", provider: "NVIDIA", version: "32.0.16.2124" }, { rules, hardware, now });
assert.equal(nv.status, "ok");

// A Windows Update offer wins and is scriptable.
const offer = { id: "abc", title: "Realtek - Net - 10.70", model: "Realtek PCIe GbE Family Controller" };
const rt = resolveDriver({ device: "Realtek PCIe GbE Family Controller", class: "NET", provider: "Realtek", version: "1" }, { rules, hardware, offers: [offer], now });
assert.equal(rt.status, "update");
assert.equal(rt.steps[0].kind, "windows-update");
assert.ok(rt.steps.some((s) => s.kind === "board" && s.url.includes("example%20x570-test")));

// Unknown maker: board page and a search.
const odd = resolveDriver({ device: "Odd Device", class: "USB", provider: "Nobody Inc", version: "1" }, { rules, hardware, now });
assert.equal(odd.status, "unknown");
assert.ok(odd.steps.some((s) => s.kind === "search"));

// A driver that comes with a winget program follows that program's status.
const gh = resolveDriver({ device: "Logitech G HUB Virtual Bus Enumerator", class: "SYSTEM", provider: "Logitech", version: "2022.3.0.2" }, { rules, hardware, apps: [{ name: "Logitech G HUB", wingetId: "Logitech.GHUB", version: "2025.1", latest: "2026.7.992920" }], now });
assert.equal(gh.status, "update");

// BIOS.
const b = resolveBios(hardware, rules);
assert.equal(b.status, "update");
assert.match(b.memory, /D\.O\.C\.P/);
assert.equal(boardFor({ board: { manufacturer: "Unknown Maker" } }, rules), null);

// Planner: driver steps only from this scan's offers or the rules' tools.
const plan = buildPlan([{ key: "driver:wu:abc", action: "driver" }, { key: "driver:winget:Intel.IntelDriverAndSupportAssistant", action: "driver" }, { key: "driver:winget:Evil.Package", action: "driver" }, { key: "driver:wu:zzz", action: "driver" }], { driverOffers: [offer], driverRules: rules });
assert.equal(plan.steps.length, 2);
assert.equal(plan.rejected.length, 2);
const ps = scriptFor(plan, {});
assert.match(ps, /Install-DriverUpdates 'abc'/);
assert.match(ps, /Install-DriverTool 'Intel\.IntelDriverAndSupportAssistant'/);
assert.ok(ps.includes("Restart-Service wuauserv"));

console.log("driver tests passed");
