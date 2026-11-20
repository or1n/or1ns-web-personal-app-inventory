// Looks up every installed app online and caches its description, publisher and website.
// Sources, in order, for each app:
//   1. winget search --exact, then winget show: the publisher's own manifest (description, homepage, licence).
//   2. Wikipedia: summary (description) and the article's infobox "Website" / "Developer" links.
//   3. Website reading: fetch the manufacturer's or product's page and read its title and meta description.
// Writes data/lookup.json keyed by normalised app name. Read-only: nothing is installed or changed.
//
// Run:  node scripts/lookup.mjs            (skips apps already cached)
//       node scripts/lookup.mjs --refresh  (look everything up again)
import { readFile, readdir, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApps, normalizeName } from "../js/model.mjs";
import { loadDatasets } from "../server/datasets.mjs";
import { writeAtomic } from "../../../shared/node/files.mjs";
import { parseShow } from "./enrich.mjs";
import { progress, logPath } from "../../../shared/node/progress.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.APP_DATA || join(ROOT, "data");
const CACHE = join(DATA, "lookup.json");
// A generic client name: nothing about the user or this PC is sent with a request.
const UA = "Mozilla/5.0 (compatible; AppInventory/0.1; local inventory tool)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 90000 });
  return r.stdout || "";
}

// Only public web sites are read: an address on this PC or the local network is never fetched, whatever a manifest says.
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[.*\])$/i;
export function isPublicUrl(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && !PRIVATE_HOST.test(u.hostname);
  } catch { return false; }
}

async function get(url) {
  if (!isPublicUrl(url)) return null;
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/json" }, redirect: "follow", signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  return { url: res.url, type: res.headers.get("content-type") || "", text: await res.text() };
}

const decode = (s) => String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

// winget search output is a fixed-width table. Find column starts from the header, then slice each row.
export function parseSearch(text) {
  const lines = text.split(/\r?\n/);
  const h = lines.findIndex((l) => /^Name\s+Id\s+/.test(l));
  if (h < 0) return [];
  const header = lines[h];
  const cols = ["Name", "Id", "Version", "Match", "Source"].map((c) => [c, header.indexOf(c)]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]);
  const rows = [];
  for (const line of lines.slice(h + 1)) {
    if (!line.trim() || /^[-\s]+$/.test(line)) continue;
    const row = {};
    cols.forEach(([name, start], k) => {
      const end = k + 1 < cols.length ? cols[k + 1][1] : line.length;
      row[name] = line.slice(start, Math.min(end, line.length)).trim();
    });
    if (row.Id) rows.push(row);
  }
  return rows;
}

// Step 1: winget's own manifest.
function viaWinget(name) {
  const out = run("winget", ["search", name, "--exact", "--accept-source-agreements", "--disable-interactivity"]);
  const hits = parseSearch(out).filter((r) => normalizeName(r.Name) === normalizeName(name) && !/^(ARP|MSIX)/i.test(r.Id));
  if (!hits.length) return null;
  const id = hits[0].Id;
  const info = parseShow(run("winget", ["show", "--id", id, "--exact", "--accept-source-agreements", "--disable-interactivity"]));
  if (!info.description && !info.homepage) return null;
  return { id, publisher: info.publisher, homepage: info.homepage || info.publisherUrl, description: info.description, license: info.license, source: "winget manifest" };
}

// Step 2: Wikipedia summary plus the infobox website and developer links.
async function viaWikipedia(name) {
  const search = await get(`https://en.wikipedia.org/w/api.php?action=opensearch&limit=1&format=json&search=${encodeURIComponent(name + " software")}`);
  const title = search && JSON.parse(search.text)?.[1]?.[0];
  if (!title) return null;
  const sumRes = await get(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`);
  const sum = sumRes && JSON.parse(sumRes.text);
  if (!sum?.extract || sum.type === "disambiguation") return null;
  const page = await get(`https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`);
  let website = null, developer = null;
  if (page) {
    const infobox = page.text.match(/<table[^>]*class="[^"]*infobox[\s\S]*?<\/table>/i)?.[0] || "";
    const row = (label) => infobox.match(new RegExp(`<th[^>]*>\\s*${label}\\s*<\\/th>\\s*<td[^>]*>([\\s\\S]*?)<\\/td>`, "i"))?.[1] || "";
    const webCell = row("Website");
    website = webCell.match(/href="(https?:\/\/[^"]+)"/)?.[1] || null;
    developer = decode(row("Developer(s)|Developer|Publisher").replace(/<[^>]+>/g, " ")) || null;
  }
  return { description: sum.extract.split(/(?<=\.)\s/)[0], wikipediaUrl: sum.content_urls?.desktop?.page || null, website, developer, source: "wikipedia" };
}

// Step 3: read the website itself: title, meta description, first heading.
async function readSite(url) {
  if (!url) return null;
  const page = await get(url).catch(() => null);
  if (!page || !/html/i.test(page.type)) return null;
  const html = page.text;
  const meta = (name) => decode(html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i"))?.[1]
    || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${name}["']`, "i"))?.[1]);
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
  const h1 = decode(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, " "));
  return {
    finalUrl: page.url,
    siteTitle: title || null,
    siteHeading: h1 || null,
    siteDescription: meta("description") || meta("og:description") || null,
  };
}

// Manufacturer or product site: winget publisher link, Wikipedia website, then the curated list.
function siteCandidates(name, parts, curated) {
  return [parts.homepage, parts.website, curated?.homepage, parts.publisherUrl].filter(Boolean);
}

async function lookupOne(name, curated) {
  const result = { name };
  const parts = {};
  try { const w = viaWinget(name); if (w) Object.assign(parts, w); } catch { /* winget missing */ }
  try { const k = await viaWikipedia(name); if (k) Object.assign(parts, { wikipediaUrl: k.wikipediaUrl, website: k.website, developer: k.developer, wikiDescription: k.description }); } catch { /* offline */ }

  // Description: winget manifest first, then Wikipedia, then the website's own description.
  const sources = [];
  if (parts.description) sources.push("winget manifest");
  if (parts.wikiDescription) sources.push("wikipedia");

  // Read the website of the manufacturer / product.
  let site = null;
  for (const url of siteCandidates(name, parts, curated)) {
    site = await readSite(url).catch(() => null);
    if (site) { result.siteUrl = url; break; }
  }
  if (site) sources.push("website");

  result.description = parts.description || parts.wikiDescription || site?.siteDescription || curated?.description || null;
  result.publisher = parts.publisher || parts.developer || curated?.publisher || null;
  result.homepage = site?.finalUrl || parts.homepage || parts.website || curated?.homepage || null;
  result.license = parts.license || null;
  result.wikipediaUrl = parts.wikipediaUrl || null;
  result.site = site;
  result.sources = sources.length ? sources : (curated ? ["curated"] : []);
  result.checkedAt = new Date().toISOString();
  result.none = !result.description && !result.homepage;
  return result;
}

async function latestScans() {
  const dir = join(DATA, "profiles");
  const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(".json"));
  return Promise.all(files.map(async (f) => JSON.parse((await readFile(join(dir, f), "utf8")).replace(/^﻿/, ""))));
}

export async function main({ refresh = false } = {}) {
  await mkdir(DATA, { recursive: true });
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, "utf8")); } catch { /* first run */ }
  // The same build as the page (curated names, brands, families), so the names searched are the ones shown.
  const { rules, opts } = await loadDatasets();
  const curatedAll = opts.curated?.apps || {};
  const names = new Map();
  for (const scan of await latestScans()) {
    for (const a of buildApps(scan, rules, opts).apps) {
      // Windows parts with no folder of their own (frameworks, system packages) have nothing to look up online.
      if (a.builtIn && a.activity === "system") continue;
      if (!names.has(a.key)) names.set(a.key, a.name);
    }
  }
  let done = 0, found = 0;
  const todo = [...names].filter(([key]) => refresh || !cache[key]);
  const p = progress({ name: "Online details", total: todo.length, logFile: logPath(DATA, "lookup") });
  for (const [key, name] of todo) {
    const res = await lookupOne(name, curatedAll[key]);
    cache[key] = res;
    p.step(`${name}: ${res.none ? "no details found" : (res.sources.join(" + ") || "details")}`, { warn: res.none });
    if (!res.none) found++;
    done++;
    if (done % 5 === 0) await writeAtomic(CACHE, JSON.stringify(cache, null, 2) + "\n");
    await sleep(400);
  }
  await writeAtomic(CACHE, JSON.stringify(cache, null, 2) + "\n");
  await p.done(`looked up ${done}, found details for ${found}; ${Object.keys(cache).length} cached`);
  return { done, found };
}

if (process.argv[1]?.endsWith("lookup.mjs")) {
  main({ refresh: process.argv.includes("--refresh") }).catch((e) => { console.error(e); process.exit(1); });
}
