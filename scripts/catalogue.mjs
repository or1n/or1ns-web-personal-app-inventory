// Finds the latest version of apps that were not installed through winget, using winget's public catalogue.
// For each app with no winget ID: `winget search --exact <name>`, then `winget show --id <id>` for its Version.
// Writes data/catalogue.json. Read-only: it only queries winget, never installs or upgrades anything.
//
// Run:  node scripts/catalogue.mjs            (skips apps already checked in the last 7 days)
//       node scripts/catalogue.mjs --refresh  (check everything again)
import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApps, normalizeName } from "../js/model.mjs";
import { parseSearch } from "./lookup.mjs";
import { progress, logPath } from "../../../shared/node/progress.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.APP_DATA || join(ROOT, "data");
const CACHE = join(DATA, "catalogue.json");
const WEEK = 7 * 24 * 3600 * 1000;
const refresh = process.argv.includes("--refresh");

function run(args) {
  const r = spawnSync("winget", args, { encoding: "utf8", windowsHide: true, timeout: 90000 });
  return r.stdout || "";
}

// Version line from `winget show`; the first one is the catalogue's latest.
function latestVersion(id) {
  const m = run(["show", "--id", id, "--exact", "--accept-source-agreements", "--disable-interactivity"]).match(/^Version:\s*(.+)$/m);
  return m ? m[1].trim() : null;
}

async function main() {
  await mkdir(DATA, { recursive: true });
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, "utf8")); } catch { /* first run */ }
  const rules = JSON.parse(await readFile(join(ROOT, "rules", "categories.json"), "utf8"));
  const dir = join(DATA, "profiles");
  const apps = new Map();
  for (const f of (await readdir(dir).catch(() => [])).filter((x) => x.endsWith(".json"))) {
    const scan = JSON.parse(await readFile(join(dir, f), "utf8"));
    for (const a of buildApps(scan, rules).apps) if (!a.wingetId && !apps.has(a.key)) apps.set(a.key, a.name);
  }
  let checked = 0, found = 0;
  const todo = [...apps].filter(([key]) => refresh || !cache[key] || Date.now() - Date.parse(cache[key].checkedAt) >= WEEK);
  const p = progress({ name: "winget catalogue", total: todo.length, logFile: logPath(DATA, "catalogue") });
  for (const [key, name] of todo) {
    const hits = parseSearch(run(["search", name, "--exact", "--accept-source-agreements", "--disable-interactivity"]))
      .filter((r) => normalizeName(r.Name) === normalizeName(name) && !/^(ARP|MSIX)/i.test(r.Id));
    const entry = { name, checkedAt: new Date().toISOString(), id: null, latest: null };
    if (hits.length) {
      entry.id = hits[0].Id;
      entry.latest = latestVersion(hits[0].Id);
      if (entry.latest) found++;
    }
    cache[key] = entry;
    checked++;
    p.step(`${name}: ${entry.latest ? `${entry.id} ${entry.latest}` : "not in winget catalogue"}`, { warn: !entry.latest });
    if (checked % 10 === 0) await writeFile(CACHE, JSON.stringify(cache, null, 2) + "\n", "utf8");
  }
  await writeFile(CACHE, JSON.stringify(cache, null, 2) + "\n", "utf8");
  await p.done(`checked ${checked}, latest version found for ${found}`);
}

if (process.argv[1]?.endsWith("catalogue.mjs")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
