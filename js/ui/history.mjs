// The clean-up history (every run read back from its results) and the table of folders that are gone, with why.
import { esc, badge } from "/shared/js/kit.mjs";
import { CHEV } from "/shared/js/ui.mjs";
import { fmtBytes } from "../core/names.mjs";
import { historySummary, goneReason } from "../core/history.mjs";
import { outcomeLabel } from "../core/outcomes.mjs";
import { pathHtml } from "./cells.mjs";
import { sortableTable } from "./table.mjs";

const when = (iso) => (iso ? new Date(iso).toLocaleString() : "—");
const panel = (id, title, count, sub, body, open = false) => `<details class="tile-surface panel sub-panel" id="${id}"${open ? " open" : ""}>
  <summary class="tile__head panel__head" title="Open or close: ${esc(title)}">${CHEV}<div class="panel__title"><h3 class="tile__title">${esc(title)} <span class="panel__count">${esc(count)}</span></h3><p class="tile__sub">${esc(sub)}</p></div></summary>
  <div class="tile__body">${body}</div></details>`;

/** Folders that were listed but are gone now, with why (a clean-up run and when, or removed another way). */
export function goneHtml(gone, runs, sort) {
  if (!gone.length) return "";
  const rows = gone.map((c) => ({ ...c, why: goneReason(c, runs) }));
  const freed = rows.reduce((t, c) => t + (c.sizeBytes || 0), 0);
  const byUs = rows.filter((c) => c.why.by === "cleanup").length;
  const table = sortableTable({
    id: "gone", rows, sort, caption: "Gone since the scan", minWidth: 900,
    columns: [
      { key: "name", label: "Folder or entry", width: "20%", sort: (c) => c.name, tip: "What was there.", cell: (c) => `<strong>${esc(c.name)}</strong><div class="xs muted">${esc(c.about?.owner || c.area || "")}</div>` },
      { key: "why", label: "Why it is gone", width: "36%", sort: (c) => c.why.by + (c.why.at || ""), tip: "A clean-up run of App Inventory (with when), or removed another way.", cell: (c) => `${c.why.by === "cleanup" ? badge("Clean-up", "good") : badge("Other way", "muted")} <span class="xs">${esc(c.why.text)}</span>` },
      { key: "size", label: "Freed", width: "10%", sort: (c) => c.sizeBytes ?? -1, tip: "The space it took at the scan.", cell: (c) => (c.sizeBytes != null ? `<span class="size-val">${esc(fmtBytes(c.sizeBytes))}</span>` : "—") },
      { key: "path", label: "Full path", width: "34%", sort: (c) => c.installLocation, tip: "Where it was.", cell: (c) => pathHtml(c.installLocation || "") },
    ],
  });
  return panel("gone-panel", "Gone since the scan", `${rows.length} · ${fmtBytes(freed)} freed`, `${byUs} removed by App Inventory's clean-ups, ${rows.length - byUs} another way. Scan again to drop them from the list.`, table);
}

const CHECKED = { gone: ["Verified gone", "good"], still: ["Still there", "bad"], rescan: ["Rescan to check", "muted"], unknown: ["Not checked", "muted"] };
const checkedBadge = (v) => (v ? `<div class="xs" title="${esc(v.why || "")}">${badge(CHECKED[v.state]?.[0] || v.state, CHECKED[v.state]?.[1] || "muted")} ${esc(v.why || "")}</div>` : "");

/**
 * Every run, newest first, with what failed and what to do about it. Closed unless the user opened it (open).
 * verify: { [runId]: { steps: [{ step, state, why }] } } from Verify (is each target really gone now?).
 */
export function historyHtml(runs = [], sort, open = false, verify = {}) {
  const sum = historySummary(runs);
  const rows = runs.flatMap((r) => r.steps.map((s, i) => ({ ...s, at: r.at, dryRun: r.dryRun, run: r.id, first: i === 0, checked: verify[r.id]?.steps?.[i] })));
  const advice = sum.open.length
    ? `<div class="notice"><strong>Still to fix (${sum.open.length}):</strong><ul class="advice-list">${sum.open.map((s) => `<li><strong>${esc(s.step)}</strong>: ${esc(s.advice)}</li>`).join("")}</ul></div>`
    : `<p class="muted">Nothing failed in the latest run of each item.</p>`;
  const table = sortableTable({
    id: "history", rows, sort, caption: "Clean-up history", minWidth: 1000, empty: "No clean-up has run yet.",
    columns: [
      { key: "at", label: "When", width: "14%", sort: (s) => s.at, tip: "When the run started.", cell: (s) => `<span class="xs">${esc(when(s.at))}</span>${s.dryRun ? `<div>${badge("Dry run", "info")}</div>` : s.first ? `<div><button type="button" class="btn btn--ghost btn--sm" data-verify-run="${esc(s.run)}" title="Check now, read-only, whether each step of this run really worked: is the folder, program, entry, service or driver gone (or switched off)? Takes a few seconds; no rescan needed.">Verify</button></div>` : ""}` },
      { key: "step", label: "Step", width: "24%", sort: (s) => s.step, tip: "What the step did.", cell: (s) => `<strong>${esc(s.step)}</strong>` },
      { key: "result", label: "Result", width: "30%", sort: (s) => (s.ok ? 0 : s.dry ? 1 : 2) + (s.code || ""), tip: "What the script reported, and the kind of outcome.", cell: (s) => `${s.ok ? badge("Done", "good") : s.dry ? badge("Not run", "muted") : `${badge("Failed", "bad")} ${badge(outcomeLabel(s.code), "warn")}`}${s.ok || s.dry ? "" : ` <span class="xs">${esc(s.result.replace(/^failed: /, ""))}</span>`}${checkedBadge(s.checked)}` },
      { key: "advice", label: "What next", width: "32%", sort: (s) => s.advice, tip: "What the script tries next time, or what you do.", cell: (s) => `<span class="xs">${esc(s.advice || "")}</span>` },
    ],
  });
  return panel("history-panel", "Clean-up history", `${sum.runs} run(s) · ${sum.done} done · ${sum.failed} failed`, "Every clean-up and update run, read back from its log. Failed steps say what the next run tries (A, then B, then C) or what you do.", `${advice}${table}`, open);
}
