// What a saved scan keeps, how long its copies stay, and two small rules of the clean-up.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "appinv-store-"));
process.env.APP_DATA = dir;
const { saveScan, listScans, deleteScans, stripPersonal } = await import("../server/store.mjs");
const { startupApproved } = await import("../js/core/cleanup.mjs");
const { adviceFor, historySummary } = await import("../js/core/history.mjs");

try {
  const scan = (day) => ({ machine: "Test PC", user: "someone", scannedAt: `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`,
    hardware: { user: "someone", userDomain: "HOME", computer: { domain: "home.lan", model: "M" }, network: [{ description: "Adapter", mac: "00:00:00:00:00:00", ipv4: "192.0.2.1" }] } });
  assert.deepEqual(stripPersonal(scan(1)), { machine: "Test PC", scannedAt: "2026-12-01T10:00:00.000Z", hardware: { computer: { model: "M" }, network: [{ description: "Adapter" }] } });

  let id;
  for (let day = 1; day <= 12; day++) id = await saveScan(scan(day));
  assert.equal((await listScans(id)).length, 10, "only the newest copies are kept");
  assert.ok(!(await readFile(join(dir, "profiles", `${id}.json`), "utf8")).includes("someone"));
  await deleteScans(id);
  assert.equal((await listScans(id)).length, 0);

  assert.match(startupApproved({ where: "Run key (all users, 32-bit)" }), /^HKLM.*Run32$/);
  assert.equal(adviceFor("asked: confirm in the window that opened", "asked"), "");
  const sum = historySummary([{ dryRun: false, steps: [{ step: "Uninstall X", name: "X", ok: false, code: "asked" }] }]);
  assert.deepEqual([sum.done, sum.failed, sum.open.length], [0, 0, 0]);
} finally {
  await rm(dir, { recursive: true, force: true });
}
console.log("scan data tests passed");
