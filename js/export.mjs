// Export the list in formats other systems can read: CSV (Excel and Sheets), JSON, Word (.doc) and a print page for PDF.
// Pure functions: they take app records and return text, so they run in the browser and in tests.
import { fmtBytes } from "./core/names.mjs";

export const EXPORT_COLUMNS = [
  ["name", "Program"], ["variant", "Which install"], ["brand", "Brand"], ["group", "Group"], ["groupItem", "Item in group"], ["category", "Category"],
  ["publisher", "Publisher"], ["version", "Installed version"], ["latest", "Latest version"], ["latestFrom", "Latest version source"],
  ["latestTried", "Where we looked for the latest version"], ["status", "Latest status"],
  ["size", "Size"], ["sizeBytes", "Size (bytes)"], ["activity", "Activity"], ["activityWhy", "Activity reason"],
  ["action", "Action"], ["tags", "Tags"], ["installedVia", "Installed via"], ["foundIn", "Found in"],
  ["location", "Location"], ["locationFrom", "Location source"], ["description", "Description"],
  ["page", "Official page"], ["wingetId", "winget ID"], ["evidence", "Where it was found"], ["flag", "Why flagged"],
];

const STATUS = { latest: "Latest", update: "Update available", store: "Store-managed", system: "Updated by Windows", unknown: "Unknown (?)", "unknown-installed": "Installed version unknown" };

/** One plain row per app, every value a string. */
export function exportRows(apps) {
  return apps.map((a) => ({
    name: a.name || "",
    variant: a.variant || "",
    brand: a.brandName || "",
    group: a.groupName || "",
    groupItem: a.groupName && a.familyName ? a.familyChild || "" : "",
    category: a.category || "",
    publisher: a.publisher || "",
    version: a.version || "",
    latest: a.latest || "",
    latestFrom: a.latestFrom || "",
    latestTried: (a.latestTried || []).map((t) => `${t.source}: ${t.result}`).join(" | "),
    status: STATUS[a.latestStatus] || a.latestStatus || "",
    size: a.sizeBytes == null ? "" : fmtBytes(a.sizeBytes),
    sizeBytes: a.sizeBytes == null ? "" : String(a.sizeBytes),
    activity: a.activity || "",
    activityWhy: a.activityWhy || "",
    action: a.action || "",
    tags: (a.tags || []).map((t) => t.label).join("; "),
    installedVia: a.installedVia || "",
    foundIn: (a.foundIn || []).join("; "),
    location: a.location || "",
    locationFrom: a.locationFrom || "",
    description: a.description || "",
    page: a.appPage || a.companyPage || "",
    wingetId: a.wingetId || "",
    evidence: (a.evidence || []).join(" | "),
    flag: a.superseded?.why || "",
  }));
}

/** CSV with a byte-order mark, so Excel reads accents correctly. Values with commas, quotes or line breaks are quoted. */
export function toCsv(rows) {
  const cell = (v) => {
    // A cell that starts like a formula gets an apostrophe: names and descriptions come from outside.
    const s = String(v ?? "").replace(/^(?=[=+@\t\r-])/, "'");
    return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = EXPORT_COLUMNS.map(([, label]) => cell(label)).join(",");
  const body = rows.map((r) => EXPORT_COLUMNS.map(([k]) => cell(r[k])).join(",")).join("\r\n");
  return `﻿${head}\r\n${body}\r\n`;
}

/** JSON with the scan details, so the export can be read by other tools. */
export function toJson(rows, meta = {}) {
  return JSON.stringify({ exportedAt: new Date().toISOString(), ...meta, count: rows.length, apps: rows }, null, 2) + "\n";
}

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** A printable HTML report. Word opens it as a .doc; the browser's print dialog saves it as PDF. */
export function reportHtml(rows, meta = {}, { word = false } = {}) {
  const head = EXPORT_COLUMNS.map(([, label]) => `<th>${esc(label)}</th>`).join("");
  const body = rows.map((r) => `<tr>${EXPORT_COLUMNS.map(([k]) => `<td>${esc(r[k])}</td>`).join("")}</tr>`).join("");
  const info = Object.entries(meta).filter(([, v]) => v !== "" && v != null).map(([k, v]) => `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join("");
  const ns = word ? ' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"' : "";
  return `<!doctype html><html lang="en"${ns}><head><meta charset="utf-8"><title>App inventory</title>
<style>
  @page { size: landscape; margin: 12mm; }
  body { font-family: Segoe UI, Arial, sans-serif; color: #111; font-size: 9pt; }
  h1 { font-size: 15pt; margin: 0 0 4px; }
  ul { margin: 6px 0 12px; padding-left: 18px; color: #333; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #bbb; padding: 3px 4px; vertical-align: top; text-align: left; }
  th { background: #e8ecf2; }
  tr { page-break-inside: avoid; }
</style></head><body>
<h1>App inventory</h1>
<ul>${info}<li><b>Programs listed:</b> ${rows.length}</li></ul>
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
</body></html>`;
}
