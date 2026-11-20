// What the server is busy with, for the page's progress panel (GET /api/progress): scans, winget updates and the
// background lookups. A job reads its step and percentage from its own log (the same lines its window shows), so the
// page and the window always agree. Finished jobs stay in the list for a few seconds, so the page can say "done".
import { open, readdir, stat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { LOG_DIR } from "./log.mjs";

const KEEP_MS = 12000;
const TAIL_BYTES = 8192;
const jobs = new Map();
let seq = 0;

// How long each of the scan's 11 steps usually takes, in percent of the whole scan (from real scans: folder sizes is
// most of it). The bar moves by time, not by step count, so it does not race to 82% and then stand still.
const SCAN_WEIGHTS = [1, 0.5, 1.5, 6, 4, 0.5, 0.5, 0.5, 1.5, 76, 8];

/** Starts a job. kind: scan | update | script. Returns its id. */
export function startJob(kind, title, extra = {}) {
  const id = `${kind}-${Date.now().toString(36)}-${++seq}`;
  jobs.set(id, { id, kind, title, state: "running", startedAt: Date.now(), ...extra });
  return id;
}

/** The job itself (to read what it has collected), or null. */
export const getJob = (id) => jobs.get(id) || null;

/** Changes a running job (for example the update that is running now). */
export function updateJob(id, patch) {
  const j = jobs.get(id);
  if (j) Object.assign(j, patch);
}

/**
 * Ends a job; it stays in the list for a few seconds with its result (and its past-tense title, when it has one).
 * onlyIfRunning: leave a job that already ended alone (a window closed after its run finished).
 */
export function endJob(id, ok, note = "", { onlyIfRunning = false } = {}) {
  const j = jobs.get(id);
  if (!j || (onlyIfRunning && j.state !== "running")) return;
  if (j.kind === "cleanup" && j.state === "running" && !ok && onlyIfRunning) {
    // The window closed: if the run finished first, report its real result instead.
    settleCleanup(j).then((settled) => { if (!settled) finish(j, false, note); });
    return;
  }
  finish(j, ok, note);
}

function finish(j, ok, note) {
  if (j.state !== "running") return;
  const title = (ok ? j.doneTitle : j.failedTitle) || j.title;
  Object.assign(j, { state: ok ? "done" : "failed", endedAt: Date.now(), note, title });
  // A scan's or a clean-up's result is worth reading longer than a background lookup's, and a page in a background tab
  // (its timers slowed down by the browser) still sees the end.
  setTimeout(() => jobs.delete(j.id), j.kind === "cleanup" || j.kind === "scan" ? KEEP_MS * 5 : KEEP_MS).unref?.();
}

/**
 * A clean-up's progress from its logs: the administrator part (log-admin.txt) runs first, then the updates (log.txt).
 * Lines: "[11:30:39] [1/4]   0%  Update GitHub Desktop" and "[11:31:07] 100%  finished in 50 s: 1 done, 3 failed."
 */
export function cleanupProgress(mainLines, adminLines = []) {
  let step = 0, total = 0, name = "", finished = null, asking = false;
  for (const line of [...adminLines, ...mainLines]) {
    const m = line.match(/\]\s+\[(\d+)\/(\d+)\]\s+\d+%\s+(.+?)(\s+\(dry run: nothing changed\))?\s*$/);
    if (m && +m[1] >= step) { step = +m[1]; total = +m[2]; name = m[3]; continue; }
    if (/Asking for administrator rights/.test(line)) asking = true;
    const f = line.match(/\]\s+100%\s+(dry run )?finished in (\d+) s: (.*?)\s*$/);
    if (f) finished = { dryRun: !!f[1], seconds: +f[2], summary: f[3] };
  }
  if (finished) return { pct: 100, detail: `Finished: ${finished.summary}`, finished };
  if (!step) return { pct: null, detail: asking ? "Waiting for you to allow administrator rights (Windows asks in its own prompt)…" : "Starting the PowerShell window…" };
  return { pct: Math.round((100 * (step - 1)) / Math.max(1, total)), detail: `Step ${step} of ${total}: ${name}` };
}

const clock = (s) => { const n = Math.max(0, Math.round(Number(s) || 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`; };

/** The newest of the script's two status files (the administrator part writes its own), if it is recent. */
async function liveStatus(work) {
  let best = null;
  for (const name of ["status.json", "status-admin.json"]) {
    try {
      const st = JSON.parse((await readFile(join(work, name), "utf8")).replace(/^﻿/, ""));
      if (!best || Date.parse(st.at) > Date.parse(best.at)) best = st;
    } catch { /* not written yet */ }
  }
  return best && Date.now() - Date.parse(best.at) < 20000 ? best : null;
}

/**
 * What the page shows from a live status: the whole run (task n of N, how many after it, overall %, time left) and
 * the task now running (its %, phase, download size and speed or disk activity, its own time left).
 */
export function statusView(st) {
  const after = Number(st.tasksLeft) || 0;
  return {
    pct: Number(st.overallPct) || 0,
    leftS: st.overallLeftS != null ? Number(st.overallLeftS) : null,
    detail: `Task ${st.task} of ${st.tasks}${after ? `, ${after} more after this` : ", the last one"}: ${st.name}`,
    subPct: st.taskPct != null ? Number(st.taskPct) : null,
    subKnown: !!st.taskPctKnown,
    subDetail: [st.phase, st.detail, st.speed].filter(Boolean).join(" · ") + ` · this task: ${Math.round(Number(st.taskPct) || 0)}%${st.taskPctKnown ? "" : " (estimate)"}, about ${clock(st.taskLeftS)} left`,
  };
}

/** Reads results.json of a finished clean-up and ends its job with the outcome. Returns true when it was finished. */
async function settleCleanup(j) {
  // A script run here writes its logs next to it; a script run on another PC (hosted) reports its lines and results.
  const p = j.remote ? cleanupProgress(j.lines || []) : cleanupProgress(await tail(join(j.work, "log.txt")), await tail(join(j.work, "log-admin.txt")));
  if (j.remote && !j.results) return false;
  if (!p.finished && !j.remote) return false;
  // A script on another PC sends its results just before its last line: the results alone mean it finished.
  if (!p.finished) {
    const failedN = j.results.filter((r) => /^failed/.test(r.result)).length;
    const dry = j.results.length > 0 && j.results.every((r) => /^dry run/.test(r.result));
    p.finished = { dryRun: dry, summary: dry ? `${j.results.length} step(s) shown, nothing changed.` : `${j.results.length - failedN} done, ${failedN} failed.` };
  }
  let results = [];
  if (j.remote) results = j.results.map((r) => ({ Step: r.step, Result: r.result }));
  else {
    try {
      const text = (await readFile(join(j.work, "results.json"), "utf8")).replace(/^﻿/, "");
      const parsed = JSON.parse(text);
      results = Array.isArray(parsed) ? parsed : [parsed];
    } catch { /* no results file: the summary line is enough */ }
  }
  const failed = results.filter((r) => /^failed/.test(String(r.Result || "")));
  const note = failed.length
    ? `${p.finished.summary} ${failed.map((r) => `${r.Step}: ${String(r.Result).replace(/^failed:\s*/, "")}`).join(" · ")}`
    : `${p.finished.summary}${p.finished.dryRun && !/nothing changed/i.test(p.finished.summary) ? " Nothing was changed." : ""}`;
  j.results = results.map((r) => ({ step: String(r.Step || ""), result: String(r.Result || "") }));
  finish(j, failed.length === 0, note);
  return true;
}

/** The last few kilobytes of a log file as lines (empty when it cannot be read yet). */
async function tail(file) {
  let fh;
  try {
    fh = await open(file, "r");
    const { size } = await fh.stat();
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    return buf.toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  } finally {
    await fh?.close().catch(() => {});
  }
}

const num = (s) => Number(String(s).replace(/[^\d]/g, ""));

/** The scan's progress from its log: "[step 10/11]  82%  Folder sizes..." and "[412/1030]  40%  C:\...  ->  ...". */
export function scanProgress(lines, job = {}) {
  // The tail holds only the last lines: during folder sizes the step line has scrolled out of it, so the job
  // remembers the last step it saw.
  let step = job.step || 0, steps = job.steps || SCAN_WEIGHTS.length, stage = job.stage || "", n = 0, total = 0, finished = false;
  for (const line of lines) {
    let m = line.match(/\[step (\d+)\/(\d+)\]\s+\d+%\s+(.+?)\.{3}\s*$/);
    if (m) { step = +m[1]; steps = +m[2]; stage = m[3]; n = 0; total = 0; continue; }
    m = line.match(/\]\s+\[([\d,.]+)\/([\d,.]+)\]\s+\d+%\s/);
    if (m) { n = num(m[1]); total = num(m[2]); continue; }
    if (/\b100%\s+Scan finished/.test(line)) finished = true;
  }
  // Folder lines without a step line seen yet: only the folder-size step writes them.
  if (!step && total) { step = 10; stage = "Folder sizes"; }
  Object.assign(job, { step, steps, stage });
  if (!step) return { pct: 0, detail: "Starting the scan window…" };
  const before = SCAN_WEIGHTS.slice(0, step - 1).reduce((a, b) => a + b, 0);
  const share = total ? n / total : 0;
  let pct = finished ? 100 : before + (SCAN_WEIGHTS[step - 1] ?? 0) * share;
  let detail = `Step ${step} of ${steps}: ${stage}`;
  let leftS = null;
  if (total) {
    detail += ` · ${n.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} folders`;
    // Time left from the speed so far in this step (first seen at this poll or an earlier one).
    if (!job.stage0 || job.stage0.step !== step) job.stage0 = { step, n, at: Date.now() };
    const done = n - job.stage0.n;
    const secs = (Date.now() - job.stage0.at) / 1000;
    if (done > 20 && secs > 3) leftS = Math.round((secs / done) * (total - n) + 10);
  }
  if (finished) detail = "Scan finished. Reading it into the app…";
  return { pct: Math.min(100, pct), detail, leftS };
}

/** A background script's progress from its log: "[3/80]  4%  Name: found  (about 60 s left)". */
export function scriptProgress(lines) {
  let pct = null, detail = "", leftS = null;
  for (const line of lines) {
    const m = line.match(/\]\s+\[(\d+)\/(\d+|\?)\]\s+(\d+)%\s+(.*?)(?:\s+\(about (\d+) s left\))?\s*$/);
    if (m) { pct = m[2] === "?" ? null : +m[3]; detail = `${m[1]} of ${m[2]}: ${m[4]}`; leftS = m[5] ? +m[5] : null; continue; }
    const d = line.match(/\]\s+100%\s+done in \d+ s: (.*)$/);
    if (d) { pct = 100; detail = `Done: ${d[1]}`; leftS = null; continue; }
    const s = line.match(/\]\s+[^:]+: started(?:, (\d+) item\(s\))?/);
    if (s) { pct = s[1] ? 0 : null; detail = s[1] ? `${s[1]} item(s) to look up` : "Starting…"; }
  }
  return { pct, detail, leftS };
}

/** The newest log in data/logs ending in -<suffix>.log written since the job started. */
async function newestLog(suffix, since) {
  try {
    const names = (await readdir(LOG_DIR)).filter((n) => n.endsWith(`-${suffix}.log`)).sort().reverse();
    for (const n of names.slice(0, 3)) {
      const file = join(LOG_DIR, n);
      if ((await stat(file)).mtimeMs >= since - 2000) return file;
    }
  } catch { /* no logs yet */ }
  return "";
}

/** Every job, as the page draws it: { id, kind, title, state, detail, pct, leftS, startedAt, endedAt, note }. */
export async function jobList() {
  const out = [];
  for (const j of jobs.values()) {
    if (j.kind === "cleanup" && j.state === "running") await settleCleanup(j);
    const view = { id: j.id, kind: j.kind, name: j.name, title: j.title, state: j.state, startedAt: j.startedAt, endedAt: j.endedAt, note: j.note, pct: null, detail: j.detail || "", leftS: null, subPct: null, subDetail: "", results: j.results, remote: !!j.remote, profileId: j.profileId };
    if (j.state === "running") {
      if (j.kind === "cleanup") {
        if (j.remote && !j.started) { view.detail = j.detail; }
        else {
          const p = j.remote ? cleanupProgress(j.lines || []) : cleanupProgress(await tail(join(j.work, "log.txt")), await tail(join(j.work, "log-admin.txt")));
          view.pct = p.pct;
          view.detail = p.detail;
          // The script's live status (written every second): the whole run and the task now running.
          const st = j.remote ? j.status : await liveStatus(j.work);
          if (st && !p.finished) Object.assign(view, statusView(st));
        }
      } else if (j.kind === "scan" && j.remote) {
        if (j.lines?.length) Object.assign(view, scanProgress(j.lines, j));
        else view.detail = j.detail;
      } else if (j.kind === "scan" && j.logFile) Object.assign(view, scanProgress(await tail(j.logFile), j));
      else if (j.kind === "script" && j.logSuffix) {
        const file = j.logFile || (j.logFile = await newestLog(j.logSuffix, j.startedAt));
        if (file) Object.assign(view, scriptProgress(await tail(file)));
      } else if (j.kind === "update") {
        view.pct = j.total > 1 ? Math.round((100 * j.done) / j.total) : null;
        view.detail = j.total > 1
          ? `${j.done} of ${j.total} done${j.current ? ` · now: ${j.current}` : ""}`
          : `winget is updating ${j.current || "it"}. Its installer may open a window.`;
      }
    }
    out.push(view);
  }
  return out;
}
