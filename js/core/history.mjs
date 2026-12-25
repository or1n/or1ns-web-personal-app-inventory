// What the clean-up history means: advice for a failed step (what the next run tries, or what you do), why a folder or
// program is gone, and the latest outcome per item. Pure: runs come from server/history.mjs.

import { adviceByCode } from "./outcomes.mjs";
import { t as tl, locale } from "../i18n.mjs";

/** One plain sentence: what to do about a failed step (by the code the script wrote, else by its message). */
export function adviceFor(result, code = "") {
  return adviceByCode(code, result);
}

const norm = (p) => String(p || "").toLowerCase().replace(/\\+$/, "");

/** The latest real (not dry) step that removed this folder or program: { at, step, run } or null. */
export function removedBy(item, runs = []) {
  const path = norm(item.installLocation || item.location || item.path);
  const name = String(item.name || "").toLowerCase();
  for (const run of runs) {
    if (run.dryRun) continue;
    for (const s of run.steps || []) {
      if (!(s.ok || s.code === "asked") || s.action === "update" || /^startup/.test(s.action || "") || /^Turn (off|on) at startup/.test(s.step || "")) continue;
      const sp = norm(s.path);
      if ((path && sp && (sp === path || path.startsWith(`${sp}\\`))) || (s.key && s.key === item.key) || (name && String(s.name).toLowerCase() === name)) return { at: run.at, step: s.step, run: run.id };
    }
  }
  return null;
}

/** Why a folder that the scan listed is gone now. */
export function goneReason(item, runs = []) {
  const by = removedBy(item, runs);
  if (by) return { by: "cleanup", text: `${by.step}, by the clean-up of ${new Date(by.at).toLocaleString(locale())}.`, at: by.at };
  return { by: "other", text: tl("removedOutsideAppInventoryBy"), at: null };
}

/** Latest outcome per item key or name, for marking rows ("failed last time: …"). */
export function lastOutcomes(runs = []) {
  const out = new Map();
  for (const run of runs) for (const s of run.steps || []) {
    if (s.dry) continue;
    for (const k of [s.key, String(s.name || "").toLowerCase()].filter(Boolean)) if (!out.has(k)) out.set(k, { ...s, at: run.at, run: run.id });
  }
  return out;
}

/** Totals across runs, for the history head and the advice line. */
export function historySummary(runs = []) {
  const real = runs.filter((r) => !r.dryRun);
  const steps = real.flatMap((r) => r.steps);
  const asked = steps.filter((s) => s.code === "asked").length;
  const failed = steps.filter((s) => !s.ok && s.code !== "asked");
  // Failures not fixed by a later run of the same item.
  const latest = lastOutcomes(runs);
  const open = [...new Map([...latest.values()].filter((s) => !s.ok && s.code !== "asked").map((s) => [s.step, s])).values()];
  return { runs: runs.length, real: real.length, dry: runs.length - real.length, done: steps.length - failed.length - asked, failed: failed.length, open };
}
