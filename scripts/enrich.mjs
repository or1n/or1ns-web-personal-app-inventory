// Looks up each winget package online (winget show) and caches publisher, description, homepage and licence.
// Run:  node scripts/enrich.mjs            (uses the newest profile to find winget IDs)
//       node scripts/enrich.mjs --refresh  (ignore the cache and look everything up again)
// Writes data/enrich.json. Read-only: it never installs or upgrades anything.
import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { progress, logPath } from "../../../shared/node/progress.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.APP_DATA || join(ROOT, "data");
const CACHE = join(DATA, "enrich.json");
const refresh = process.argv.includes("--refresh");

function wingetShow(id) {
  const r = spawnSync("winget", ["show", "--id", id, "--exact", "--accept-source-agreements", "--disable-interactivity"], { encoding: "utf8", windowsHide: true, timeout: 60000 });
  return r.stdout || "";
}

// winget show prints "Key: value" lines; the Description can continue on indented lines.
export function parseShow(text) {
  const out = { publisher: null, homepage: null, license: null, licenseUrl: null, description: null, publisherUrl: null, tags: [] };
  const lines = text.split(/\r?\n/);
  let last = null;
  for (const raw of lines) {
    const m = raw.match(/^([A-Za-z ]+):\s*(.*)$/);
    if (m && !/^\s/.test(raw)) {
      const key = m[1].trim().toLowerCase();
      const val = m[2].trim();
      last = key;
      if (key === "publisher") out.publisher = val || null;
      else if (key === "homepage") out.homepage = val || null;
      else if (key === "license") out.license = val || null;
      else if (key === "license url") out.licenseUrl = val || null;
      else if (key === "publisher url") out.publisherUrl = val || null;
      else if (key === "description") out.description = val || null;
      else if (key === "tags") out.tags = val ? val.split(/,\s*/) : [];
      else last = null;
    } else if (last === "description" && /^\s+\S/.test(raw)) {
      out.description = `${out.description ? out.description + " " : ""}${raw.trim()}`;
    } else if (/^\s/.test(raw) && last && raw.trim()) {
      last = last; // continuation lines for other keys are ignored
    }
  }
  return out;
}

async function latestProfileIds() {
  const dir = join(DATA, "profiles");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  const ids = new Set();
  for (const f of files) {
    const scan = JSON.parse(await readFile(join(dir, f), "utf8"));
    for (const w of scan.winget?.installed || []) if (w.Id && !/^(ARP|MSIX)\\/i.test(w.Id)) ids.add(w.Id);
    for (const u of scan.winget?.upgrades || []) if (u.Id && !/^(ARP|MSIX)\\/i.test(u.Id)) ids.add(u.Id);
  }
  return [...ids];
}

async function main() {
  await mkdir(DATA, { recursive: true });
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, "utf8")); } catch { /* first run */ }
  const ids = await latestProfileIds();
  let done = 0;
  const todo = ids.filter((id) => refresh || !cache[id]);
  const p = progress({ name: "winget details", total: todo.length, logFile: logPath(DATA, "enrich") });
  for (const id of todo) {
    const info = parseShow(wingetShow(id));
    cache[id] = { ...info, checkedAt: new Date().toISOString(), source: "winget show" };
    done++;
    p.step(`${id}: ${info.publisher || "no publisher"}${info.homepage ? `, ${info.homepage}` : ""}`);
    if (done % 10 === 0) await writeFile(CACHE, JSON.stringify(cache, null, 2) + "\n", "utf8");
  }
  await writeFile(CACHE, JSON.stringify(cache, null, 2) + "\n", "utf8");
  await p.done(`enriched ${done} new, ${Object.keys(cache).length} total`);
}

if (process.argv[1]?.endsWith("enrich.mjs")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
