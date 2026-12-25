import { t as tl, locale } from "../i18n.mjs";
// What a folder that no installed program claims actually is (rules/folders.json), and what is inside it
// (data/folder-facts.json, written by scripts/inspect.mjs). Pure: the page, the server and the tests use it.
//
// advice: windows | keep | check | cache | leftover (see rules/folders.json "about").

export const ADVICE = {
  windows: { label: tl("windowsOrShared"), tone: "muted", tip: "Part of Windows or a component many programs share. Not removed from here." },
  keep: { label: tl("keep"), tone: "good", tip: "In use, or holds your own files." },
  check: { label: tl("checkFirst"), tone: "warn", tip: "Holds your own files of something that seems to be gone. Remove it only when you are done with it." },
  cache: { label: tl("cacheSafeToClear"), tone: "info", tip: "Only cached, temporary or log files: the program makes new ones when it needs them." },
  leftover: { label: tl("leftoverSafeToRemove"), tone: "bad", tip: "Remains of something that is no longer installed." },
};

/** Compiles the dataset once: each entry gets a test(candidate). Bad patterns are skipped, never thrown. */
export function compileFolders(dataset) {
  const out = [];
  for (const e of dataset?.entries || []) {
    let test = null;
    try {
      if (e.path) { const re = new RegExp(e.path, "i"); test = (c) => re.test(c.installLocation || ""); }
      else if (e.re) { const re = new RegExp(e.re, "i"); test = (c) => re.test(c.name || ""); }
      else if (e.name) { const n = e.name.toLowerCase(); test = (c) => String(c.name || "").toLowerCase() === n; }
    } catch { test = null; }
    if (!test) continue;
    const area = e.area ? e.area.toLowerCase() : "";
    const inArea = (c) => !area || String(c.area || "").toLowerCase() === area || String(c.area || "").toLowerCase().startsWith(`${area}\\`);
    out.push({ entry: e, test: (c) => inArea(c) && test(c) });
  }
  return { list: out, defaults: dataset?.defaults || {}, checked: dataset?.checked || "" };
}

/** The dataset's entry for one candidate, with its texts filled in, or null. */
export function aboutFolder(candidate, compiled) {
  const hit = compiled?.list.find((x) => x.test(candidate));
  if (!hit) return null;
  const e = hit.entry;
  const advice = ADVICE[e.advice] ? e.advice : "check";
  return {
    owner: e.owner || "", what: e.what || "", remove: e.remove || compiled.defaults[advice] || "",
    advice, src: e.src || "", confidence: e.confidence || "medium", checked: e.checked || compiled.checked,
  };
}

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** What is inside, in a few words: "34 saved games, 30 mods, 12 logs · 91 files · last changed 29 May 2025". */
export function insideSummary(f) {
  if (!f) return null;
  if (f.exists === false) return { gone: true, text: tl("goneSinceTheScanThe") };
  if (f.unreadable) return { text: tl("windowsDoesNotLetThe") };
  const c = f.counts || {};
  const parts = [];
  if (c.saves) parts.push(plural(c.saves, "save file"));
  if (c.mods) parts.push(plural(c.mods, "mod file"));
  if (c.programs) parts.push(plural(c.programs, "program file"));
  if (c.logs) parts.push(plural(c.logs, "log"));
  if (c.cache) parts.push(plural(c.cache, "cache file"));
  const total = f.files ? `${plural(f.files, "file")}${f.partial ? "+" : ""}` : "empty";
  const when = f.newest ? `last changed ${new Date(f.newest).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" })}` : "";
  const made = (f.exes || []).map((x) => [x.product || x.description, x.company].filter(Boolean).join(" by ")).filter(Boolean);
  return {
    text: [parts.join(", "), total, when].filter(Boolean).join(" · "),
    made: [...new Set(made)].slice(0, 2),
    entries: (f.entries || []).slice(0, 8),
    more: (f.more || 0) + Math.max(0, (f.entries || []).length - 8),
    newest: f.newest || null,
  };
}

const DAY = 86400000;
const STOP = new Set(["the", "and", "for", "inc", "ltd", "corporation", "corp", "software", "technologies", "microsoft", "windows", "files", "common", "program", "data", "local", "shared", "studios", "studio", "games", "game", "manager", "launcher", "desktop", "app", "apps", "tablet", "driver", "drivers", "team", "tool", "tools", "mod", "mods", "server", "the", "with", "from"]);
const words = (s) => String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));

/**
 * A "check first" folder decided from how it is used: still kept when a program of the same maker is installed, it
 * changed in the last 180 days, or it holds saves or mods; otherwise it is unused and offered as a leftover.
 */
export function judgeCheck(c, about, f, { installed = [], now = Date.now() } = {}) {
  if (!f || f.exists === false || f.unreadable || !about.owner || /^unknown$/i.test(about.owner)) return about;
  // Every distinctive word of the owner's name (or of its part in brackets) must be in an installed program's name:
  // "AMD StoreMI" needs "storemi" too, so AMD's chipset software does not count.
  const owner = String(about.owner || c.name || "");
  const sets = [owner.replace(/\(.*?\)/g, ""), ...(owner.match(/\(([^)]*)\)/g) || []).map((x) => x.slice(1, -1))].map(words).filter((w) => w.length);
  const has = (n, k) => new RegExp(`\\b${k}\\b`).test(n);
  const user = installed.find((n) => sets.some((ws) => ws.every((k) => has(n, k))));
  if (user) return { ...about, used: `Still used: ${user.replace(/\s+$/, "")} is installed.` };
  const counts = f.counts || {};
  if (counts.saves || counts.mods) return { ...about, used: "Holds your saves or mods: look before removing." };
  const age = f.newest ? Math.floor((now - Date.parse(f.newest)) / DAY) : null;
  if (age != null && age < 180) return { ...about, used: `Changed ${age} day(s) ago: something still uses it.` };
  const idle = age == null ? "nothing in it has a date" : `nothing in it changed for ${age} days`;
  return { ...about, advice: "leftover", judged: true, remove: `Not used: no program of ${about.owner || "its maker"} is installed and ${idle}. ${about.remove || ""}`.trim() };
}

/**
 * Applies the dataset and the facts to the candidates (in place). A folder a service or startup item runs from
 * stays "in use" whatever the dataset says. Returns the candidates.
 */
export function describeFolders(candidates, dataset, facts = {}, ctx = {}) {
  const compiled = compileFolders(dataset);
  for (const c of candidates) {
    let about = aboutFolder(c, compiled);
    const f = c.kind === "folder" ? facts[String(c.installLocation || "").toLowerCase()] : null;
    if (about?.advice === "check" && !c.inUseBy) about = judgeCheck(c, about, f, ctx);
    const inside = c.kind === "folder" ? insideSummary(facts[String(c.installLocation || "").toLowerCase()]) : null;
    if (about) c.about = about;
    if (inside) c.inside = inside;
    const made = c.kind === "folder" ? facts[String(c.installLocation || "").toLowerCase()]?.created : null;
    if (made) { c.installedOn = String(made).slice(0, 10); c.installedFrom = "When the folder was created"; }
    if (inside?.gone) { c.gone = true; c.activityWhy = inside.text; continue; }
    if (!about || c.inUseBy) continue;
    const why = `${about.what} ${about.remove}`.trim();
    if (about.advice === "windows") { c.activity = "system"; c.activityWhy = why; }
    else if (about.advice === "keep") { c.activity = "data"; c.activityWhy = why; }
    else if (about.advice === "leftover") { c.activity = "remnant"; c.activityWhy = why; }
    else if (about.advice === "check") { if (c.activity !== "remnant") c.activity = "unmatched"; c.activityWhy = why; }
    else if (about.advice === "cache") { c.activityWhy = why; }
  }
  return candidates;
}
