// Looks inside every folder that no installed program claims ("Folders that may be programs" and the leftovers), so
// the app can say what each one holds: its first files and subfolders, the kinds of files (saves, logs, caches,
// programs), when anything in it last changed, and who made the programs in it (the company and product names
// written inside each .exe). Read-only: nothing is opened, changed or sent anywhere.
// Writes data/folder-facts.json (git-ignored: file names can be personal), keyed by the folder's lower-case path.
//
// Run:  node scripts/inspect.mjs     (it also runs after every scan)
import { readFile, readdir, stat, mkdir, writeFile, unlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, dirname, extname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { buildFor } from "../server/datasets.mjs";
import { writeAtomic } from "../../../shared/node/files.mjs";
import { progress, logPath } from "../../../shared/node/progress.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.APP_DATA || join(ROOT, "data");
const OUT = join(DATA, "folder-facts.json");
const MAX_FILES = 4000;      // files looked at per folder (enough to see what it is, quick on any folder)
const MAX_DEPTH = 4;
const MAX_MS = 4000;         // time per folder
const ENTRIES = 14;          // first names shown
const EXES = 4;              // programs read per folder

// Names that tell what a folder holds. Each word is matched against file and folder names.
/** @type {Array<[string, RegExp]>} */
const HINTS = [
  ["saves", /(^|[^a-z])(save|saves|savegame|savegames|savedata|playerprofiles|profiles?\.dat|\.sav$|\.sl2$|\.lsv$)/i],
  ["settings", /(settings|config|preferences|prefs|\.ini$|\.cfg$|\.conf$|user\.json$|options)/i],
  ["cache", /(cache|gpucache|code cache|shadercache|temp|tmp|\.tmp$)/i],
  ["logs", /(^logs?$|\.log$|crash|dump|\.dmp$|minidump)/i],
  ["mods", /(^mods?$|plugins|addons?|\.pak$|bepinex|melonloader)/i],
  ["browser data", /(local storage|indexeddb|session storage|cookies|leveldb|service worker)/i],
  ["installer", /(setup|install|update\.exe|squirrel|\.msi$|packages$|\.nupkg$)/i],
  ["backups", /(backup|\.bak$)/i],
  ["licence", /(licen[cs]e|\.lic$|flexnet|activation)/i],
];

// What each file counts as, for "Inside: 34 saved games, 30 mods, 12 logs". A file counts once, in the first that fits.
// path: the file's path inside the folder (lower case, with \), ext: its extension.
/** @type {Array<[string, (path: string, ext: string) => boolean]>} */
const COUNTS = [
  ["saves", (path, ext) => /\\(save|saves|savegames?|savedata|saved games|playerprofiles|characters|worlds)\\/.test(path) || [".sav", ".sl2", ".lsv", ".fch", ".fwl", ".cerimal", ".split"].includes(ext)],
  ["mods", (path, ext) => /\\(mods?|bepinex|plugins|dllmods)\\/.test(path) || [".r2z", ".jar"].includes(ext) && /\\mods\\/.test(path)],
  ["logs", (path, ext) => [".log", ".dmp", ".etl", ".klog", ".klogz", ".log_backup1", ".mdmp"].includes(ext) || /\\(logs?|crash-?reports?|crashdumps|minidumps?)\\/.test(path)],
  ["cache", (path) => /\\(cache|_cacache|gpucache|code cache|shadercache|dawncache|dawngraphitecache|dawnwebgpucache|image-cache|blob_storage|temp)\\/.test(path)],
  ["programs", (path, ext) => [".exe", ".dll", ".msi", ".sys"].includes(ext)],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The newest profile's scan (the app's current list). */
async function latestScans() {
  const dir = join(DATA, "profiles");
  const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(".json"));
  const scans = [];
  for (const f of files) {
    try { scans.push(JSON.parse((await readFile(join(dir, f), "utf8")).replace(/^﻿/, ""))); } catch { /* skip a broken file */ }
  }
  return scans;
}

/** Walks a folder breadth-first within the limits and sums up what it holds. */
async function look(path) {
  const started = Date.now();
  const out = { exists: true, entries: [], dirs: 0, files: 0, exts: {}, counts: {}, newest: null, hints: [], exes: [], partial: false };
  let top;
  try { top = await readdir(path, { withFileTypes: true }); }
  catch (e) { return { exists: e.code !== "ENOENT", unreadable: e.code !== "ENOENT", entries: [] }; }
  out.entries = top.slice(0, ENTRIES).map((d) => (d.isDirectory() ? `${d.name}\\` : d.name));
  out.more = Math.max(0, top.length - ENTRIES);
  const hints = new Set();
  const exes = [];
  /** @type {Array<{ dir: string, depth: number, list?: any }>} */
  const queue = [{ dir: path, depth: 0, list: top }];
  let seen = 0;
  while (queue.length) {
    const { dir, depth, list } = queue.shift();
    let items = list;
    if (!items) { try { items = await readdir(dir, { withFileTypes: true }); } catch { continue; } }
    for (const d of items) {
      const full = join(dir, d.name);
      for (const [label, re] of HINTS) if (re.test(d.name)) hints.add(label);
      if (d.isDirectory()) {
        out.dirs++;
        if (depth + 1 < MAX_DEPTH) queue.push({ dir: full, depth: depth + 1 });
        continue;
      }
      if (!d.isFile()) continue;
      out.files++;
      const ext = extname(d.name).toLowerCase() || "(none)";
      out.exts[ext] = (out.exts[ext] || 0) + 1;
      const inner = `${full.slice(path.length).toLowerCase()}`;
      const kind = COUNTS.find(([, test]) => test(inner, ext));
      if (kind) out.counts[kind[0]] = (out.counts[kind[0]] || 0) + 1;
      if (ext === ".exe" && exes.length < 12) exes.push({ full, depth });
      if (++seen % 25 === 0 || seen < 200) {
        try { const s = await stat(full); if (!out.newest || s.mtimeMs > out.newest) out.newest = s.mtimeMs; } catch { /* in use or gone */ }
      }
      if (seen >= MAX_FILES || Date.now() - started > MAX_MS) { out.partial = true; queue.length = 0; break; }
    }
  }
  out.hints = [...hints];
  // The shallowest programs first: the folder's main program is usually near its top.
  out.exePaths = exes.sort((a, b) => a.depth - b.depth).slice(0, EXES).map((e) => e.full);
  out.exts = Object.fromEntries(Object.entries(out.exts).sort((a, b) => b[1] - a[1]).slice(0, 8));
  if (out.newest) out.newest = new Date(out.newest).toISOString();
  return out;
}

/** Company, product and description written inside each program file, read with one PowerShell call for all of them. */
function versionInfo(paths) {
  if (!paths.length || process.platform !== "win32") return {};
  const list = join(tmpdir(), `app-inventory-exes-${process.pid}.json`);
  const script = `$ErrorActionPreference='SilentlyContinue'; $p = Get-Content -LiteralPath '${list.replace(/'/g, "''")}' -Raw | ConvertFrom-Json; ` +
    `$p | ForEach-Object { $v = [Diagnostics.FileVersionInfo]::GetVersionInfo($_); [pscustomobject]@{ path = $_; company = $v.CompanyName; product = $v.ProductName; description = $v.FileDescription; version = $v.ProductVersion } } | ConvertTo-Json -Compress`;
  return writeFile(list, JSON.stringify(paths), "utf8").then(() => {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], { encoding: "utf8", windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
    unlink(list).catch(() => {});
    let rows = [];
    try { rows = JSON.parse(r.stdout || "[]"); } catch { rows = []; }
    if (!Array.isArray(rows)) rows = [rows];
    const clean = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 120);
    return Object.fromEntries(rows.filter(Boolean).map((x) => [String(x.path).toLowerCase(), { company: clean(x.company), product: clean(x.product), description: clean(x.description), version: clean(x.version) }]));
  });
}

async function main() {
  await mkdir(DATA, { recursive: true });
  const folders = new Map();
  const programFolders = new Map();
  for (const scan of await latestScans()) {
    const built = await buildFor(scan);
    for (const c of built.candidates) if (c.kind === "folder" && c.installLocation) folders.set(c.installLocation.toLowerCase(), c.installLocation);
    // Folders the program list shows (programs and their data): only when each was made, for the Installed column.
    for (const a of built.apps) if (a.location && /^[a-z]:\\/i.test(a.location)) (/** @type {any} */ (a).isFolder ? folders : programFolders).set(a.location.toLowerCase(), a.location);
  }
  for (const k of folders.keys()) programFolders.delete(k);
  const todo = [...folders.values()];
  const p = progress({ name: "Folder contents", total: todo.length, logFile: logPath(DATA, "folders") });
  const facts = {};
  for (const path of todo) {
    const f = await look(path);
    const created = await stat(path).then((st) => new Date(st.birthtimeMs || st.ctimeMs).toISOString(), () => null);
    facts[path.toLowerCase()] = { path, checkedAt: new Date().toISOString(), created, ...f };
    p.step(`${path}: ${f.exists === false ? "gone" : f.unreadable ? "protected by Windows" : `${f.files} file(s), ${f.dirs} folder(s)${f.hints?.length ? `, ${f.hints.join(", ")}` : ""}`}`);
    if (todo.length > 50) await sleep(5);
  }
  p.line(`Reading when ${programFolders.size} program folder(s) were made…`);
  for (const [k, path] of programFolders) {
    const created = await stat(path).then((st) => new Date(st.birthtimeMs || st.ctimeMs).toISOString(), () => null);
    if (created) facts[k] = { path, created, programFolder: true };
  }
  p.line("Reading the company and product names inside the programs found…");
  const allExes = Object.values(facts).flatMap((f) => f.exePaths || []);
  const info = await versionInfo(allExes);
  for (const f of Object.values(facts)) {
    f.exes = (f.exePaths || []).map((x) => ({ file: x.slice(f.path.length + 1), ...(info[x.toLowerCase()] || {}) })).filter((e) => e.company || e.product || e.description);
    delete f.exePaths;
  }
  await writeAtomic(OUT, JSON.stringify(facts, null, 1) + "\n");
  await p.done(`looked inside ${todo.length} folder(s), read ${allExes.length} program file(s); saved in data/folder-facts.json`);
}

main().catch((e) => { console.error(e); process.exit(1); });
