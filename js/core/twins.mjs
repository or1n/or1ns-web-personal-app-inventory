// One program installed twice: which copy is the active one, which one to keep, where your data is, and how to get
// to one copy without losing anything. Works for any program (signals from the scan); rules/twins.json adds what is
// known about specific programs (where their data lives, the safe order). Pure: no DOM, no Node.

const low = (p) => String(p || "").toLowerCase().replace(/\\+$/, "");
const inside = (path, dir) => !!dir && (low(path) === dir || low(path).startsWith(`${dir}\\`));

/** Compares dotted versions (-1, 0, 1); null when not versions. */
function cmp(a, b) {
  const pa = String(a || "").match(/\d+/g), pb = String(b || "").match(/\d+/g);
  if (!pa || !pb) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = +(pa[i] || 0), y = +(pb[i] || 0); if (x !== y) return x < y ? -1 : 1; }
  return 0;
}

/** A program's name without edition marks and version numbers: what two copies of it have in common. */
export function baseName(name) {
  return String(name || "").toLowerCase()
    .replace(/\((64|32)-bit\)|\bx64\b|\bx86\b|\(beta\)/g, "")
    .replace(/\s+\d+(\.\d+)+(\s|$)/g, " ").replace(/\s+(dc|desktop app)$/g, "")
    .replace(/\s+/g, " ").trim();
}

/** The kind of copy: Microsoft Store, per-user (AppData) or for everyone (Program Files). */
export function copyKind(a) {
  if (a.source === "store" || /\\windowsapps\\/i.test(a.location || "") || (a.sources || []).includes("store") && !(a.sources || []).includes("registry")) return "store";
  if (/\\appdata\\/i.test(a.location || "")) return "user";
  return "machine";
}
const ARCH = /\bx64\b|\bx86\b|\b(amd64|arm64|ia64)\b|\((64|32)-bit\)|\b(64|32)-bit\b/i;
/**
 * Copies of one release (same major.minor version) that differ only by 32-bit / 64-bit are two builds that different
 * programs need, not one program twice. A copy without a mark counts as the 32-bit one (the older default).
 */
export function isArchPair(list) {
  const archOf = (a) => (String(a.name).match(ARCH)?.[0] || "x86").toLowerCase().replace(/[()]/g, "").replace(/^(32-bit|x86)$/, "32").replace(/^(64-bit|x64|amd64)$/, "64");
  const release = (a) => (String(a.version || "").match(/^\d+(\.\d+)?/) || [""])[0];
  return list.some((a) => ARCH.test(a.name)) && new Set(list.map(archOf)).size === list.length && new Set(list.map(release)).size === 1 && !!release(list[0]);
}
const KIND = { store: "Microsoft Store copy (updates itself)", user: "Installed for you only (AppData)", machine: "Installed for everyone (Program Files)" };

/** Groups of twins (apps with the "twice" tag, grouped by name) with a verdict per copy. */
export function analyseTwins(apps, scan = {}, rules = {}, facts = {}) {
  // Grouped by base name: "Adobe Acrobat (64-bit)" and "Adobe Acrobat DC", "Cocos Dashboard 1.0.14" and "Cocos
  // Dashboard" are one program. Windows parts, folders and families of side-by-side versions are left out.
  const groups = new Map();
  for (const a of apps) {
    if (a.isFolder || a.builtIn || a.activity === "system") continue;
    const k = baseName(a.name);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  for (const [k, list] of groups) if (list.length < 2) groups.delete(k);
  const shortcuts = scan.startMenu || [], startup = scan.startup || [], services = scan.services || [];
  const out = [];
  for (const list of groups.values()) {
    const rule = (rules.entries || []).find((e) => new RegExp(e.match, "i").test(list[0].name)) || null;
    // Not duplicates: versions meant to live side by side (runtimes, Python), and 32-bit next to 64-bit builds of
    // one release (programs of each kind need their own).
    if (rule?.sideBySide || isArchPair(list)) continue;
    const newest = list.reduce((m, a) => (cmp(a.version, m.version) === 1 ? a : m), list[0]);
    const copies = list.map((a) => {
      const dir = low(a.location);
      const kind = copyKind(a);
      const links = [
        ...shortcuts.filter((s) => inside(s.target, dir)).map((s) => `Start menu: ${s.name}`),
        ...startup.filter((s) => inside(s.path || s.command, dir)).map((s) => `starts with Windows: ${s.name}`),
        ...services.filter((s) => inside(s.path, dir)).map((s) => `service: ${s.displayName || s.name}`),
      ];
      const f = facts[dir];
      const userFiles = f?.counts ? (f.counts.saves || 0) + (f.counts.mods || 0) : 0;
      let score = 0;
      const reasons = [];
      if (a === newest && list.some((b) => cmp(b.version, a.version) === -1)) { score += 3; reasons.push("newest version"); }
      if (links.length) { score += 2; reasons.push(`in use (${links.length} link${links.length === 1 ? "" : "s"})`); }
      if (kind === "store") { score += rule?.prefer === "store" ? 3 : 1; reasons.push("updates itself"); }
      if (a.wingetId && a.latest && cmp(a.version, a.latest) === -1) reasons.push(`behind its own update (${a.latest})`);
      if (rule?.prefer === "newest" && a === newest) score += 1;
      return { app: a, key: a.key, name: a.name, version: a.version, kind, kindLabel: KIND[kind], location: a.location, links, userFiles, score, reasons, sizeBytes: a.sizeBytes };
    }).sort((x, y) => y.score - x.score || (cmp(y.version, x.version) || 0));
    const keep = copies[0];
    for (const c of copies) c.verdict = c === keep ? "keep" : (rule?.sideBySide ? "maybe" : "remove");
    const sameFolder = new Set(copies.map((c) => low(c.location))).size === 1;
    out.push({
      name: list[0].name, copies, keep, sideBySide: !!rule?.sideBySide, sameFolder,
      why: sameFolder ? "Both entries point to one folder: it is one install that was registered twice (two installers). Removing the extra entry is enough." : `${keep.kindLabel}${keep.reasons.length ? `: ${keep.reasons.join(", ")}` : ""}.${rule?.why ? ` ${rule.why}` : ""}`,
      data: rule?.data || rules.defaults?.data || "", merge: rule?.merge || rules.defaults?.merge || "", src: rule?.src || "",
      warn: copies.filter((c) => c !== keep && c.userFiles).map((c) => `${c.kindLabel} holds ${c.userFiles} of your files (saves or mods): copy them first.`),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
