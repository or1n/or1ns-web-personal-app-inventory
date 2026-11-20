// The progress panel's reading of job logs (server/progress.mjs): the scan's steps and folder counts, and the
// background scripts' [n/N] lines. The lines are copied from real logs.
import assert from "node:assert/strict";
import { scanProgress, scriptProgress, statusView } from "../server/progress.mjs";

// Before the window has written anything.
assert.deepEqual(scanProgress([], {}), { pct: 0, detail: "Starting the scan window…" });

// A step line: the bar moves by the usual time of each step, not by step count (step 4 of 11 is not 27%).
const early = scanProgress(["[00:53:21] [step 1/11]   0%  Programs and Features (registry)...", "[00:53:23] [step 4/11]  27%  winget list and upgrades..."], {});
assert.equal(early.detail, "Step 4 of 11: winget list and upgrades");
assert.ok(early.pct > 0 && early.pct < 10, `step 4 starts early on the bar (${early.pct})`);

// Folder sizes: the count of folders, and the bar inside the step's share.
const job = {};
const folders = scanProgress([
  "[00:53:31] [step 10/11]  82%  Folder sizes...",
  "[00:54:49]             [629/1000]  63%  C:\\Program Files\\WindowsApps\\Microsoft.Ink.Handwriting.en-US.1.0_0.1377.316.0_x64__8wekyb3d8bbwe  ->  7,7 MB, 8 files",
], job);
assert.equal(folders.detail, "Step 10 of 11: Folder sizes · 629 of 1,000 folders");
assert.ok(folders.pct > 50 && folders.pct < 80, `folder sizes at 63% is past half of the whole scan (${folders.pct})`);

// Later the step line has scrolled out of the log's tail: the job remembers the step.
const later = scanProgress(["[00:54:58]             [990/1000]  99%  C:\\Program Files\\Some App  ->  1,0 MB, 2 files"], job);
assert.equal(later.detail, "Step 10 of 11: Folder sizes · 990 of 1,000 folders");
assert.ok(later.pct > folders.pct);

// The first look comes late, with only folder lines: still the folder-size step.
assert.match(scanProgress(["[00:54:58]             [12/900]   1%  C:\\X  ->  1,0 MB, 2 files"], {}).detail, /^Step 10 of 11: Folder sizes · 12 of 900 folders$/);

// The end.
const end = scanProgress(["[00:54:59] [step 11/11]  91%  Writing the scan...", "[00:54:59] 100%  Scan finished in 98 s: 129 registry programs, 184 Store packages, 6 Steam games, 950 folders measured."], {});
assert.equal(end.pct, 100);
assert.match(end.detail, /Scan finished/);

// Background scripts (shared/node/progress.mjs lines).
assert.deepEqual(scriptProgress(["[00:51:27] Online details: started, 80 item(s). Log: C:\\x\\lookup.log"]), { pct: 0, detail: "80 item(s) to look up", leftS: null });
assert.deepEqual(scriptProgress(["[00:51:30] [3/80]   4%  7-Zip: found  (about 60 s left)"]), { pct: 4, detail: "3 of 80: 7-Zip: found", leftS: 60 });
assert.deepEqual(scriptProgress(["[00:52:33] 100%  done in 66 s: looked up 80, found details for 41; 326 cached"]), { pct: 100, detail: "Done: looked up 80, found details for 41; 326 cached", leftS: null });

// A clean-up's live status (status.json, written every second by the script) as the page shows it.
const live = statusView({ task: 2, tasks: 4, tasksLeft: 2, name: "Update GitHub Desktop", phase: "downloading", detail: "45,0 MB of 257 MB", speed: "download 12,4 MB/s", taskPct: 10.5, taskPctKnown: true, taskLeftS: 47, overallPct: 28, overallLeftS: 190 });
assert.equal(live.pct, 28);
assert.equal(live.leftS, 190);
assert.equal(live.detail, "Task 2 of 4, 2 more after this: Update GitHub Desktop");
assert.equal(live.subDetail, "downloading · 45,0 MB of 257 MB · download 12,4 MB/s · this task: 11%, about 0:47 left");
assert.match(statusView({ task: 4, tasks: 4, tasksLeft: 0, name: "X", taskPct: 50, taskPctKnown: false, taskLeftS: 5, overallPct: 90 }).subDetail, /\(estimate\)/);

console.log("progress tests passed");
