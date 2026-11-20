// Looks up the third-party drivers and services that rules/system-items.json does not describe yet, so a new one is
// explained without anyone searching by hand. For each: winget's manifest for its product or maker (description,
// home page, publisher), else the Wikipedia summary of its product. Only the product and maker names from the file are
// sent, never anything about the user or this PC. Results: data/system-research.json (cached; run again after a scan).
import { readFile, readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeAtomic } from "../../../shared/node/files.mjs";
import { progress, logPath } from "../../../shared/node/progress.mjs";
import { parseShow } from "./enrich.mjs";
import { parseSearch, isPublicUrl } from "./lookup.mjs";
import { matchEntry, researchKey } from "../js/core/system-items.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.APP_DATA || join(ROOT, "data");
const OUT = join(DATA, "system-research.json");
const UA = "Mozilla/5.0 (compatible; AppInventory/0.1; local inventory tool)";
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 90000 }).stdout || "";
const readJson = async (p, d) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return d; } };

/** What to search for: the file's product name, else its description, else the maker. Windows' own items are skipped. */
export function searchTerms(it) {
  const clean = (s) => String(s || "").replace(/\(R\)|\(TM\)|®|™/gi, "").replace(/\b(Inc|Ltd|LLC|Corp(oration)?|Co|GmbH)\b\.?,?/gi, "").replace(/\s+/g, " ").trim();
  return [...new Set([clean(it.product), clean(it.fileDescription), clean(it.company || it.provider)].filter((s) => s && s.length > 2 && !/^microsoft/i.test(s)))];
}

function viaWinget(term) {
  const hits = parseSearch(run("winget", ["search", term, "--accept-source-agreements", "--disable-interactivity"])).filter((r) => !/^(ARP|MSIX)/i.test(r.Id));
  if (!hits.length) return null;
  const id = hits[0].Id;
  const info = parseShow(run("winget", ["show", "--id", id, "--exact", "--accept-source-agreements", "--disable-interactivity"]));
  if (!info.description && !info.homepage) return null;
  return { term, wingetId: id, publisher: info.publisher || "", homepage: info.homepage || info.publisherUrl || "", description: info.description || "", source: "winget manifest" };
}

async function viaWikipedia(term) {
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(term.replace(/ /g, "_"))}`;
  if (!isPublicUrl(url)) return null;
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j.extract || j.type === "disambiguation") return null;
    return { term, description: j.extract, homepage: j.content_urls?.desktop?.page || "", source: "Wikipedia" };
  } catch { return null; }
}

async function main() {
  const files = (await readdir(join(DATA, "profiles")).catch(() => [])).filter((f) => f.endsWith(".json"));
  const db = await readJson(join(ROOT, "rules", "system-items.json"), { entries: [] });
  const cache = await readJson(OUT, {});
  const items = new Map();
  for (const f of files) {
    const scan = await readJson(join(DATA, "profiles", f), {});
    for (const s of scan.services || []) if (s.path && !/^[a-z]:\\windows\\/i.test(s.path)) items.set(researchKey(s), s);
    for (const d of scan.hardware?.drivers || []) items.set(researchKey(d), d);
  }
  const todo = [...items.entries()].filter(([k, it]) => !matchEntry(it, db) && !cache[k] && searchTerms(it).length);
  const p = progress({ name: "Drivers and services", total: todo.length, logFile: logPath(DATA, "system") });
  let found = 0;
  for (const [k, it] of todo) {
    let res = null;
    for (const t of searchTerms(it)) { res = viaWinget(t) || (await viaWikipedia(t)); if (res) break; }
    cache[k] = { ...(res || { none: true }), checkedAt: new Date().toISOString().slice(0, 10) };
    if (res) found++;
    p.step(`${it.displayName || it.device || it.name}: ${res ? `${res.source} (${res.term})` : "nothing found"}`, { warn: !res });
    await writeAtomic(OUT, JSON.stringify(cache, null, 2));
  }
  await writeAtomic(OUT, JSON.stringify(cache, null, 2));
  await p.done(`looked up ${todo.length}, found ${found}; ${Object.keys(cache).length} cached`);
}

if (process.argv[1]?.endsWith("research-system.mjs")) main().catch((e) => { console.error(e); process.exit(1); });
