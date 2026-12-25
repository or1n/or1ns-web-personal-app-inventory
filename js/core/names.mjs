// Names and numbers: readable names, a stable key for matching the same app across sources, token matching, versions and sizes.
// Pure functions with no DOM and no Node built-ins, so the browser and the tests share them.

export const MB = 1024 * 1024;

const ARCH = /\(?\b(x64|x86|64-bit|32-bit|arm64)\b\)?/gi;
const VERSION_TAIL = /\s+v?\d+(\.\d+){1,}(-\w+)?\s*$/;
const YEAR = /\b(20\d{2})\b/;

// Spelling fixes for words that package names and camel case always split badly.
/** @type {[RegExp, string][]} */
const WORD_FIXES = [
  [/\bOne Drive\b/g, "OneDrive"], [/\bWin App\b/g, "Windows App"], [/\bWin UI\b/g, "WinUI"], [/\bPower Shell\b/g, "PowerShell"],
  [/\bWhats App\b/g, "WhatsApp"], [/\bWeb View(\d?)\b/g, "WebView$1"], [/\bVisual C\+\+/g, "Visual C++"], [/\bDotNet\b/g, ".NET"],
  [/\.Net\b/g, ".NET"], [/\bNet Native\b/g, ".NET Native"], [/\bPower Toys\b/g, "PowerToys"], [/\bGit Hub\b/g, "GitHub"],
];

// Words that describe a product but do not identify it. Ignored when matching names.
const STOP = new Set([
  "for", "and", "the", "of", "app", "apps", "software", "windows", "microsoft", "version", "x64", "x86", "setup",
  "installer", "update", "updates", "tool", "tools", "utility", "service", "component", "components", "package", "core",
]);

/** A stable key for matching the same app across sources. */
export function normalizeName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(ARCH, " ")
    .replace(/[™®©]/g, "")
    .replace(/\s+/g, " ")
    .replace(VERSION_TAIL, "")
    .replace(/[^a-z0-9+#.\- ]/g, "")
    .trim();
}

/** Name without year or architecture: finds older releases of the same app. */
export function baseKey(raw) {
  return normalizeName(String(raw || "").replace(/\b20\d{2}\b/g, " ").replace(/\(?\b(64-bit|x64|x86|32-bit)\b\)?/gi, " "));
}

/** Year in a name, or 0. */
export function yearOf(raw) {
  return Number(String(raw || "").match(YEAR)?.[1] || 0);
}

/** Words that identify a product: lower-case, no stop words, no pure numbers, but years and "beta" are kept. */
export function tokens(name) {
  return normalizeName(name)
    .split(/[^a-z0-9+#]+/)
    .filter((t) => t.length > 1 && !STOP.has(t) && !/^\d{1,2}$/.test(t));
}

/** Readable name. Keeps the version when keepVersion is true (used for child rows), otherwise drops it. */
export function cleanName(raw, { keepVersion = false } = {}) {
  let s = String(raw || "").trim();
  if (!s) return "";
  // Architecture at the end, also cut short as package names do ("...1843.0-x6" is x64, "-x8" is x86).
  s = s.replace(/\s*\((x64|x86|64-bit|32-bit|arm64)\)\s*$/i, "").replace(/\s+(x64|x86)$/i, "").replace(/-x[68]$/i, "").trim();
  // Joined words of an ID: "AV1VideoExtension" -> "AV1 Video Extension", "HEIFImageExtension" -> "HEIF Image Extension".
  const split = (p) => p.replace(/([a-z]{2})([A-Z])/g, "$1 $2").replace(/([A-Z]{2,})([A-Z][a-z])/g, "$1 $2").replace(/(\d)([A-Z][a-z])/g, "$1 $2");
  if (/^[A-Za-z0-9][A-Za-z0-9.\-]*\.[A-Za-z][A-Za-z0-9.\-]*$/.test(s) && !/\s/.test(s)) {
    // Package-style name: drop the publisher or ID prefix ("5319275A.", "Microsoft.", "MicrosoftCorporationII.") and keep the product.
    const parts = s.split(".");
    if (parts.length >= 2 && (/^[0-9][0-9A-Za-z]{6,}$/.test(parts[0]) || /^microsoft/i.test(parts[0]))) parts.shift();
    s = parts.map(split).join(" ").replace(/\s[a-z]{2}-[A-Z]{2}\b/g, "").replace(/(\d) (?=\d)/g, "$1.");
  }
  s = s.replace(/^[0-9]+\.(?=[A-Za-z])/, "");
  if (!/\s/.test(s)) {
    // "WindowsAppRuntime.1.2": the version after the last dot is its own word.
    s = s.replace(/\.(\d+(?:\.\d+)*)$/, " $1");
    // A product's own spelling stays (AutoHotkey, ShareX, OpenAL, WinPaletter); only an ID of three or more joined
    // words is split (EasySmartConfigurationUtility, WindowsAppRuntime).
    if ((s.match(/[a-z][A-Z]/g) || []).length >= 2) s = split(s);
  }
  if (!keepVersion) {
    // "IncrediBuild 10.32.2 (build 16590)" and "ASP.NET Core 8.0.34 Shared Framework": a full version (three parts
    // or more) names the release, not the program, so it is dropped wherever it stands.
    s = s.replace(/\s*\(build \d+\)\s*$/i, "").replace(/\s+v?\d+\.\d+\.\d+(?:\.\d+)*(?=\s)/g, "").replace(VERSION_TAIL, "");
  }
  s = s.replace(/_+/g, " ").replace(/\s[-–—]\s/g, " ").replace(/\s*[-–—]\s*$/, "");
  for (const [re, to] of WORD_FIXES) s = s.replace(re, to);
  s = s.replace(/\s+/g, " ").trim()
    // "Intel(R) Network Connections" -> "Intel Network Connections".
    .replace(/\s*\((R|TM|C)\)/gi, "").replace(/[™®©]/g, "")
    // What is left after the architecture or version went: "... Database for", "... Kit - Windows".
    .replace(/\s+(for|on|-)$/i, "");
  const words = s.split(" ");
  if (words.length > 2 && words.slice(0, -1).some((w) => w.toLowerCase() === words.at(-1).toLowerCase())) s = words.slice(0, -1).join(" ");
  return s.trim() || String(raw).trim();
}

/** Short, clean description: max 50 words, two sentences, no repeat of the app name, ends with a full stop. */
export function cleanDescription(text, name = "") {
  if (!text) return null;
  let t = String(text).replace(/\s+/g, " ").trim();
  const base = String(name).replace(/\s+\d[\d.]*.*$/, "").replace(/\s*\((x64|x86|64-bit|32-bit)\)/gi, "").trim();
  if (base) {
    const esc = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(`\\b${esc}\\b[’']?s?\\s*`, "gi"), "").trim();
  }
  t = t.replace(/^(?:[A-Z][\w.&]*\s+){0,3}(?:Inc\.|Ltd\.|LLC|GmbH|Corporation|Corp\.)\s+/, "").replace(/^(is|are|was|were)\s+/i, "").replace(/^[,:;\-–—\s]+/, "");
  const sentences = t.split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 2).join(" ");
  let out = sentences.split(" ").filter(Boolean).slice(0, 50).join(" ");
  if (!out) return null;
  if (!/[.!?]$/.test(out)) out = out.replace(/[,;:]$/, "") + ".";
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Compare dotted versions. Returns -1, 0 or 1; non-numeric parts compare as text. */
export function compareVersions(a, b) {
  if (!a || !b) return 0;
  const pa = String(a).split(/[.\-+]/);
  const pb = String(b).split(/[.\-+]/);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] ?? "0";
    const y = pb[i] ?? "0";
    const nx = Number(x), ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      if (nx !== ny) return nx < ny ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** Human size: 512 B, 3.2 MB, 1.42 GB. */
export function fmtBytes(b) {
  if (b == null) return "—";
  if (b < 1024) return `${b} B`;
  if (b < MB) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 * MB) return `${(b / MB).toFixed(b < 10 * MB ? 1 : 0)} MB`;
  return `${(b / (1024 * MB)).toFixed(2)} GB`;
}

/**
 * How alike two names are, 0 to 1 (Dice coefficient on words). Penalises a different year or a beta on only one side,
 * so "After Effects 2023" does not match "After Effects (Beta)".
 */
export function nameSimilarity(a, b) {
  const A = new Set(tokens(a)), B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  let score = (2 * inter) / (A.size + B.size);
  const ya = yearOf(a), yb = yearOf(b);
  if (ya && yb && ya !== yb) score *= 0.3;
  if (/\bbeta\b/i.test(a) !== /\bbeta\b/i.test(b)) score *= 0.5;
  return score;
}

/** A profile or computer name that may be a command-line argument: letters, digits, space, dot, dash, underscore. */
export const safeName = (s, fallback) => String(s || "").replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 40) || fallback;
