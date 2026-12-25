// Every clean-up and update run, read back from data/scripts/cleanup-*/ (plan.json, results.json, log.txt), so the
// page can show what was done, why something is gone, and what to try next for what failed.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { DATA } from "./config.mjs";
import { adviceFor } from "../js/core/history.mjs";
import { outcomeCode } from "../js/core/outcomes.mjs";

const readText = (f) => readFile(f, "utf8").then((t) => t.replace(/^﻿/, "")).catch(() => "");

/** All runs, newest first: { id, at, dryRun, profile, steps: [{ step, result, ok, key, action, name, path, advice }] }. */
export async function readHistory() {
  const dir = join(DATA, "scripts");
  const names = (await readdir(dir).catch(() => [])).filter((n) => /^cleanup-\d/.test(n)).sort().reverse();
  const runs = [];
  for (const n of names.slice(0, 200)) {
    const work = join(dir, n);
    const resultsText = await readText(join(work, "results.json"));
    if (!resultsText) continue;
    let results;
    try { results = JSON.parse(resultsText); } catch { continue; }
    if (!Array.isArray(results)) results = [results];
    let plan = {};
    try { plan = JSON.parse(await readText(join(work, "plan.json")) || "{}"); } catch { }
    const m = n.match(/(\d{4})\.(\d\d)\.(\d\d)\.(\d\d)\.(\d\d)\.(\d\d)/);
    const at = plan.at || (m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).toISOString() : (await stat(work)).mtime.toISOString());
    const dryRun = plan.dryRun ?? results.every((r) => /^dry run/.test(r.Result || ""));
    const steps = results.map((r, i) => {
      const result = String(r.Result || "");
      // Results come in the plan's order; search by name only when that one does not fit.
      const own = plan.steps?.[i];
      const p = (own && String(r.Step || "").endsWith(own.name) ? own : (plan.steps || []).find((s) => r.Step && r.Step.endsWith(s.name))) || own || {};
      const ok = result === "done";
      return { step: r.Step, result, ok, dry: /^dry run/.test(result), key: p.key || "", action: p.action || "", name: p.name || String(r.Step || "").replace(/^(Update|Uninstall|Recycle folder of|Remove leftover entry of) /, ""), path: p.path || "", code: String(r.Code || "") || outcomeCode(result), advice: ok ? "" : adviceFor(result, r.Code) };
    });
    runs.push({ id: n, at, dryRun, profile: plan.profile || "", steps });
  }
  return runs;
}
