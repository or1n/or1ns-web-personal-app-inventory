// Latest versions. Each source is tried in a fixed order and the search is recorded, so an unknown answer can say
// exactly where we looked. A value is only shown when a source gave one; otherwise the answer is "?".
import { compareVersions } from "./names.mjs";

// A verdict needs both versions. Without the installed one, the latest is shown but not judged.
const verdict = (installed, latest) => (!isVersionText(installed) ? "unknown-installed" : compareVersions(installed, latest) < 0 ? "update" : "latest");
const isVersionText = (v) => /\d/.test(String(v || ""));

/** A real version has at least one digit. Words such as "Unknown" are what winget prints when it does not know. */
export const isVersion = (v) => /\d/.test(String(v || ""));

/**
 * ctx fields (all optional):
 *   upgrade     the winget upgrade row for this app (Available)
 *   wingetId    the winget ID, if winget manages this app
 *   isSystem    a Windows package (system-signed or not removable): Windows Update keeps it current
 *   isStore     installed from the Microsoft Store
 *   override    a source the user saved: { url, version, savedAt }
 *   catalogue   winget's public catalogue entry: { id, latest, checkedAt } or { none: true, checkedAt }
 *   vendor      the matching entry in rules/latest-versions.json: { source, version, checked }
 * Returns { latest, status, from, tried }. status: update | latest | system | store | unknown | unknown-installed.
 */
export function resolveLatest(app, ctx = {}) {
  const tried = [];
  const done = (latest, status, from) => ({ latest, status, from, tried });

  const wingetVersion = isVersion(ctx.upgrade?.Available) ? ctx.upgrade.Available : null;
  if (wingetVersion) {
    tried.push({ source: "winget upgrade list", result: `newer version ${wingetVersion}` });
    return done(wingetVersion, verdict(app.version, wingetVersion), "winget upgrade list");
  }
  if (ctx.upgrade) {
    // winget knows an update exists but does not print its version (it shows "Unknown"). That is not a version to show.
    tried.push({ source: "winget upgrade list", result: "update listed, but winget does not show its version" });
    return done(null, "unknown", null);
  }
  if (ctx.wingetId) {
    tried.push({ source: "winget upgrade list", result: "no newer version listed (winget manages this app)" });
    return done(app.version || null, "latest", "winget upgrade list: no update");
  }
  if (ctx.isSystem) {
    tried.push({ source: "Windows Update", result: "Windows updates its own packages with Windows" });
    return done(null, "system", "Windows Update");
  }
  if (ctx.isStore) {
    tried.push({ source: "Microsoft Store", result: "Store apps update themselves" });
    return done(null, "store", "Microsoft Store");
  }
  if (isVersion(ctx.override?.version)) {
    tried.push({ source: "your saved source", result: `${ctx.override.version} (saved ${ctx.override.savedAt || "earlier"})` });
    return done(ctx.override.version, verdict(app.version, ctx.override.version), `Your source: ${ctx.override.url || ""}`);
  }
  if (ctx.override) tried.push({ source: "your saved source", result: `${ctx.override.url} (no version given)` });

  const cat = ctx.catalogue;
  if (isVersion(cat?.latest)) {
    tried.push({ source: "winget public catalogue", result: `${cat.latest} (${cat.id}, checked ${cat.checkedAt})` });
    return done(cat.latest, verdict(app.version, cat.latest), `winget catalogue ${cat.id}, checked ${cat.checkedAt}`);
  }
  tried.push({
    source: "winget public catalogue",
    result: cat?.id ? `package ${cat.id} found, no version listed` : cat?.none ? `not in the catalogue (checked ${cat.checkedAt})` : "not checked yet",
  });

  const v = ctx.vendor;
  if (isVersion(v?.version)) {
    tried.push({ source: "vendor page", result: `${v.version} (checked ${v.checked || "unknown date"})` });
    return done(v.version, verdict(app.version, v.version), `Vendor page, checked ${v.checked || "unknown date"}: ${v.source}`);
  }
  tried.push({ source: "vendor page", result: v ? `page known, no version verified: ${v.source}` : "no entry in rules/latest-versions.json" });

  return done(null, "unknown", null);
}
