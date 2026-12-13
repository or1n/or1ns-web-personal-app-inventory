// UI helpers that build HTML (js/ui/cells.mjs, shared/js/tree-table.mjs). They import "/shared/js/...", the path the
// browser uses; a resolve hook maps it to the shared folder so Node can load them too.
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

if (typeof nodeModule.registerHooks !== "function") {
  console.log("ui tests skipped: this Node has no module.registerHooks (Node 22.15 or newer)");
  process.exit(0);
}
const SHARED = new URL("../../../shared/", import.meta.url);
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith("/shared/") ? new URL(specifier.slice("/shared/".length), SHARED).href : specifier, context);
  },
});

const cells = await import("../js/ui/cells.mjs");
const tree = await import("/shared/js/tree-table.mjs");
// the helpers return lit templates: flat() writes one out as the markup it stands for (values as they are)
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const flat = (v) => Array.isArray(v) ? v.map(flat).join("") : v && v.strings ? v.strings.reduce((out, x, k) => { if (k >= v.values.length) return out + x; const val = flat(v.values[k]); return out + x + (/=$/.test(x) ? `"${val}"` : val); }, "") : typeof v === "symbol" || v == null || v === false ? "" : esc(v);
const wrap = (fn) => (...a) => flat(fn(...a));
const pathHtml = wrap(cells.pathHtml), versionHtml = wrap(cells.versionHtml), sizeActivitySummary = wrap(cells.sizeActivitySummary), activityPill = wrap(cells.activityPill), toggleHtml = wrap(tree.toggleView);

const text = (html) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const segments = (html) => [...html.matchAll(/<span class="loc-seg">(.*?)<\/span>/g)].map((m) => text(m[1]));

// A path wraps only between folders: each folder name keeps its trailing \ and is one unit.
const amd = "C:\\Program Files (x86)\\AMD\\Chipset_Software\\QT_Dependencies";
assert.deepEqual(segments(pathHtml(amd)), ["C:\\", "Program Files (x86)\\", "AMD\\", "Chipset_Software\\", "QT_Dependencies"]);
assert.equal(text(pathHtml(amd)), amd, "the visible text (and a copy) is the plain path");
assert.ok(!pathHtml(amd).includes("<wbr>"), "short folder names never get a break inside");
// A Store package folder longer than the column may break after _ . - but never inside a word.
const pkg = pathHtml("C:\\Program Files\\WindowsApps\\TelegramMessengerLLP.TelegramDesktop_6.8.2.0_x64__t4vj0pshhgkwm");
assert.ok(pkg.includes("TelegramMessengerLLP.<wbr>TelegramDesktop_<wbr>6.<wbr>8."), pkg);
// Text is escaped. The whole path is on screen, so no tooltip repeats it.
assert.ok(pathHtml("C:\\a<b>\\c").includes("a&lt;b&gt;\\"));
assert.ok(!pathHtml(amd).includes("title="), "no tooltip that only repeats the visible path");

// A version wraps after a dot or a dash, never inside a number.
assert.equal(versionHtml("8.09.28.1124"), "8.<wbr>09.<wbr>28.<wbr>1124");
assert.equal(versionHtml("1.325.0-41594"), "1.<wbr>325.<wbr>0-<wbr>41594");
assert.equal(versionHtml("26.06"), "26.<wbr>06");

// A group's size cell: total with "+" when some programs have no size, then one pill per activity, attention first.
const summary = sizeActivitySummary({ count: 3, sized: 2, totalBytes: 30 * 1024 * 1024, activity: { active: 2, remnant: 1 } });
assert.match(summary, /30(\.0+)? MB\+/);
assert.match(summary, /2 of 3 measured/);
assert.ok(summary.indexOf("1 remnant") < summary.indexOf("2 active"), "remnants come before active programs");
assert.match(sizeActivitySummary({ count: 1, sized: 0, totalBytes: null, activity: { unknown: 1 } }), /1 unknown/);
assert.match(activityPill("remnant"), /class="act act--bad"/);
assert.match(activityPill("nonsense"), /act--muted/, "an unknown activity falls back to Unknown");

// The group arrow: one shape that CSS turns; the state is in aria-expanded.
assert.match(toggleHtml({ id: "g1", name: "Adobe" }, true), /aria-expanded="true"[\s\S]*<svg/);
assert.match(toggleHtml({ id: "g1", name: "A&B" }, false), /aria-expanded="false"[\s\S]*A&amp;B/);

console.log("ui tests passed");
