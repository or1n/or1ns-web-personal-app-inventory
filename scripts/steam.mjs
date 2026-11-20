// Reads each Steam game's short description, developer, publisher and genres from Steam's public store API
// (store.steampowered.com/api/appdetails). Writes data/steam.json. Only the game's app id is sent, nothing about the user.
// Entries are kept for 30 days. Run: node scripts/steam.mjs   (or --refresh to read every game again)
import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { progress, logPath } from "../../../shared/node/progress.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.APP_DATA || join(ROOT, "data");
const CACHE = join(DATA, "steam.json");
const MONTH = 30 * 24 * 3600 * 1000;
const refresh = process.argv.includes("--refresh");
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const text = (html) => String(html || "").replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

async function appIds() {
  const ids = new Set();
  const dir = join(DATA, "profiles");
  for (const f of (await readdir(dir).catch(() => [])).filter((x) => x.endsWith(".json"))) {
    const scan = JSON.parse((await readFile(join(dir, f), "utf8")).replace(/^﻿/, ""));
    for (const g of scan.steam?.games || []) ids.add(String(g.appid));
    for (const r of scan.registry || []) if (r.steamAppId) ids.add(String(r.steamAppId));
  }
  return [...ids].filter((id) => /^\d+$/.test(id));
}

async function main() {
  await mkdir(DATA, { recursive: true });
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, "utf8")); } catch { /* first run */ }
  const ids = await appIds();
  let read = 0;
  const todo = ids.filter((id) => refresh || !cache[id] || Date.now() - Date.parse(cache[id].checkedAt) >= MONTH);
  const p = progress({ name: "Steam details", total: todo.length, logFile: logPath(DATA, "steam") });
  for (const id of todo) {
    const url = `https://store.steampowered.com/api/appdetails?appids=${id}&l=english`;
    try {
      const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "AppInventory/1.0 (local inventory tool)" } });
      const body = await res.json();
      const d = body?.[id]?.success ? body[id].data : null;
      cache[id] = d
        ? {
            name: d.name, type: d.type, description: text(d.short_description), developer: (d.developers || []).join(", "),
            publisher: (d.publishers || []).join(", "), website: d.website || null, genres: (d.genres || []).map((g) => g.description),
            checkedAt: new Date().toISOString(), source: url,
          }
        : { none: true, checkedAt: new Date().toISOString(), source: url, note: "Steam has no store page for this app id (often a tool or a server)." };
      read++;
      p.step(`${id} ${cache[id].name || "(no store page)"}`, { warn: !!cache[id].none });
    } catch (err) {
      p.step(`${id}: skipped (${err.message})`, { warn: true });
    }
    await writeFile(CACHE, JSON.stringify(cache, null, 2) + "\n", "utf8");
    await pause(1500); // Steam limits the store API to about 200 requests in 5 minutes.
  }
  await p.done(`read ${read} game(s); ${Object.keys(cache).length} in data/steam.json`);
}

main().catch((e) => { console.error(e); process.exit(1); });
