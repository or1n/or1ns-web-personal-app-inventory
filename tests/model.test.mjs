// Unit tests for the pure core: names, publishers, activity, location, latest versions, grouping, tree, compare, export.
import assert from "node:assert/strict";
import { normalizeName, cleanName, compareVersions, fmtBytes, nameSimilarity, tokens } from "../js/core/names.mjs";
import { cleanPublisher, canonicalPublisher } from "../js/core/publishers.mjs";
import { activityOf, expectedFor } from "../js/core/activity.mjs";
import { bestChildFolder, folderByName, isVendorFolder } from "../js/core/location.mjs";
import { resolveLatest } from "../js/core/latest.mjs";
import { assignGroups, brandOf, clusterByWord, topFolder } from "../js/core/grouping.mjs";
import { buildTree, sortTree, visibleRows, summarize } from "../js/core/tree.mjs";
import { compareProfiles } from "../js/core/compare.mjs";
import { exportRows, toCsv, reportHtml } from "../js/export.mjs";

const MB = 1024 * 1024;
const brands = [
  { id: "microsoft", name: "Microsoft", publisher: "^Microsoft\\b", names: "^Microsoft\\.", topics: [{ id: "security", name: "Windows security", match: "Defender|Security", why: "w" }] },
  { id: "canon", name: "Canon", publisher: "^Canon", names: "^Canon", topics: [{ id: "printing", name: "Printing and scanning", match: "Print|Scan|IJ", why: "p" }] },
  { id: "proton", name: "Proton", publisher: "^Proton", names: "^Proton", topics: [{ id: "privacy", name: "Privacy apps", match: ".", why: "x" }] },
];

// ---- Names ---------------------------------------------------------------------------
assert.equal(normalizeName("Adobe Acrobat (64-bit)"), "adobe acrobat");
assert.equal(normalizeName("7-Zip 26.06 (x64)"), "7-zip");
assert.equal(cleanName("AdobeAcrobatDCCoreApp"), "Adobe Acrobat DC Core App");
assert.equal(cleanName("5319275A.WhatsAppDesktop"), "WhatsApp Desktop");
assert.equal(cleanName("MicrosoftCorporationII.WinAppRuntime.Main.1.5"), "Windows App Runtime Main");
assert.equal(cleanName("WinAppRuntime.Main.1.4", { keepVersion: true }), "Windows App Runtime Main 1.4");
assert.equal(cleanName("Microsoft Visual C++ 2015-2022 Redistributable (x64) - 14.38.33135"), "Microsoft Visual C++ 2015-2022 Redistributable (x64)");
assert.equal(cleanName("Microsoft.WindowsCalculator"), "Windows Calculator");
assert.equal(cleanName("Microsoft.PowerToys.SparseApp"), "PowerToys Sparse App");
assert.equal(compareVersions("9.10", "9.9"), 1);
assert.equal(compareVersions("2.104.0", "2.105.0"), -1);
assert.equal(fmtBytes(5.5 * MB), "5.5 MB");
assert.equal(fmtBytes(2.5 * 1024 * MB), "2.50 GB");
assert.deepEqual(tokens("Adobe After Effects (Beta)"), ["adobe", "after", "effects", "beta"]);
// A different year or a missing beta makes two names less alike.
assert.ok(nameSimilarity("Adobe After Effects (Beta)", "Adobe After Effects (Beta)") === 1);
assert.ok(nameSimilarity("Adobe After Effects 2023", "Adobe After Effects (Beta)") < 0.6, "2023 must not match the Beta folder");

// ---- Publishers ----------------------------------------------------------------------
assert.equal(cleanPublisher("CN=Adobe Inc., OU=Acrobat DC, O=Adobe Inc."), "Adobe");
assert.equal(cleanPublisher("CN=24803D75-212C-471A-BC57-9EF86AB91435"), "");
assert.equal(cleanPublisher("ms-resource:AppName"), "");
assert.equal(cleanPublisher("Telegram FZ-LLC"), "Telegram");
assert.equal(canonicalPublisher("Advanced Micro Devices, Inc.", {}, [{ id: "amd", name: "AMD", publisher: "^(Advanced Micro Devices|AMD)" }]), "AMD");
assert.equal(canonicalPublisher("Microsoft Platform Extensions", {}, brands), "Microsoft");
assert.equal(canonicalPublisher("Proton AG", {}, brands), "Proton");

// ---- Activity ------------------------------------------------------------------------
const exp = { minMB: 2, maxMB: 10, confidence: "medium", source: "t" };
assert.equal(activityOf({ installer: true, location: "C:\\P\\A", size: { bytes: 5 * MB, files: 9 }, expected: exp }).activity, "active");
assert.equal(activityOf({ installer: true, location: "C:\\P\\A", size: { bytes: 40 * MB, files: 9 }, expected: exp }).activity, "check");
assert.equal(activityOf({ installer: true, location: "C:\\P\\A", size: { bytes: 40 * MB, files: 9 }, expected: { ...exp, confidence: "low" } }).activity, "active");
assert.equal(activityOf({ installer: true, location: "C:\\P\\A", size: { missing: true } }).activity, "remnant");
assert.equal(activityOf({ installer: true, location: "C:\\P\\A", size: { bytes: 0, files: 0 } }).activity, "remnant");
assert.equal(activityOf({ installer: false, location: "C:\\ProgramData\\X", size: { bytes: 3 * MB, files: 4 } }).activity, "unmatched");
assert.equal(activityOf({ installer: true, location: "C:\\WINDOWS\\system32", size: { bytes: 1, files: 1 } }).activity, "system");
assert.equal(activityOf({ installer: true, location: "C:\\P\\A", size: { unreadable: true } }).activity, "unknown");
assert.equal(activityOf({ installer: true, location: "" }).activity, "unknown");
assert.equal(activityOf({ installer: true, location: "C:\\P\\A", shared: true, sharedCount: 3 }).activity, "shared");
assert.equal(expectedFor("7-Zip 26.06 (x64)", [{ match: "^7-Zip", minMB: 2, maxMB: 10 }]).maxMB, 10);

// ---- Location ------------------------------------------------------------------------
const folders = [
  { name: "Adobe", path: "C:\\Program Files\\Adobe" },
  { name: "Adobe After Effects (Beta)", path: "C:\\Program Files\\Adobe\\Adobe After Effects (Beta)" },
  { name: "Adobe After Effects 2023", path: "C:\\Program Files\\Adobe\\Adobe After Effects 2023" },
  { name: "Adobe Photoshop (Beta)", path: "C:\\Program Files\\Adobe\\Adobe Photoshop (Beta)" },
];
assert.equal(isVendorFolder("C:\\Program Files\\Adobe", folders), true);
assert.equal(bestChildFolder("Adobe After Effects (Beta)", "C:\\Program Files\\Adobe", folders).folder.path, "C:\\Program Files\\Adobe\\Adobe After Effects (Beta)");
assert.equal(bestChildFolder("Adobe After Effects 2023", "C:\\Program Files\\Adobe", folders).folder.name, "Adobe After Effects 2023");
assert.equal(bestChildFolder("Adobe Dimension", "C:\\Program Files\\Adobe", folders), null, "no child matches: stay on the vendor folder");
assert.equal(folderByName("Adobe Photoshop (Beta)", folders).folder.name, "Adobe Photoshop (Beta)");

// ---- Latest versions -----------------------------------------------------------------
assert.equal(resolveLatest({ version: "1.0" }, { upgrade: { Available: "Unknown" } }).status, "unknown", "winget's 'Unknown' is not a version");
const w = resolveLatest({ version: "2.0" }, { upgrade: { Available: "2.5" } });
assert.equal(w.latest, "2.5"); assert.equal(w.status, "update");
const v = resolveLatest({ version: "" }, { vendor: { version: "27.0", source: "page", checked: "2026-11-19" } });
assert.equal(v.status, "unknown-installed", "no installed version: latest shown, not judged");
const u = resolveLatest({ version: "1.0" }, { catalogue: { none: true, checkedAt: "2026-11-19" }, vendor: { source: "x", version: null } });
assert.equal(u.latest, null);
assert.equal(u.status, "unknown");
assert.ok(u.tried.some((t) => /not in the catalogue/.test(t.result)), "the trail says where we looked");
assert.ok(u.tried.some((t) => /no version verified/.test(t.result)));
assert.ok(resolveLatest({ version: "1" }, { isStore: true }).tried.length === 1);

// ---- Grouping ------------------------------------------------------------------------
const app = (name, publisher, extra = {}) => ({ key: normalizeName(name), name, rawName: name, publisher, version: "1", sources: ["registry"], ...extra });
const apps = [
  app("Canon IJ Scan Utility", "Canon"),
  app("Canon Inkjet Printer Assistant", "Canon"),
  app("Canon Quick Menu", "Canon"),
  app("Canon Camera Remote", "Canon"),
  app("Proton Mail", "Proton"),
  app("Proton VPN", "Proton"),
  app("Windows Defender", "Microsoft"),
  app("Windows Security", "Microsoft"),
  app("Notepad", "Microsoft"),
];
assert.equal(brandOf(apps[0], brands).id, "canon");
const g = assignGroups(apps, { brands, families: { families: [] } });
const canonPrint = apps.find((a) => /IJ Scan/.test(a.name));
assert.equal(canonPrint.groupName, "Printing and scanning");
assert.equal(apps.find((a) => /Camera Remote/.test(a.name)).groupName, null, "no topic and no cluster: no group");
assert.equal(apps.find((a) => /Proton Mail/.test(a.name)).groupName, "Privacy apps");
assert.equal(apps.find((a) => /Defender/.test(a.name)).groupName, "Windows security");
assert.ok(g.brands.some((b) => b.id === "canon" && b.count === 4), "brands with two or more apps are shown");
// Clustering: three apps of one brand that share a distinctive word form a group named after it.
const clustered = clusterByWord([app("Zed Uno Tool", "Zed"), app("Zed Uno Pro", "Zed"), app("Zed Uno Plus", "Zed")], { name: "Zed" });
assert.equal(clustered.length, 1);
assert.equal(clustered[0].word, "uno");
assert.equal(clusterByWord([app("Microsoft Visual Studio", "M"), app("Microsoft Visual Code", "M"), app("Microsoft Visual Tools", "M")], { name: "Microsoft" }).length, 0, "generic words never cluster");
// A family group needs two members; one member stays loose.
const fam = { families: [{ id: "vc", name: "VC++ runtimes", match: "Visual C\\+\\+", why: "keep" }] };
const one = [app("Microsoft Visual C++ 2015 Redistributable", "Microsoft")];
assignGroups(one, { families: fam, brands: [] });
assert.equal(one[0].groupId, null);

// ---- Tree and sorting ----------------------------------------------------------------
const treeApps = [
  { ...app("Canon IJ Scan Utility", "Canon"), groupId: "g1", groupName: "Printing", brandId: "canon", brandName: "Canon", version: "2", latest: "3", size: 5, sizeBytes: 5 },
  { ...app("Canon Quick Menu", "Canon"), groupId: "g1", groupName: "Printing", brandId: "canon", brandName: "Canon", version: "1", sizeBytes: 9 },
  { ...app("Zebra", "Other"), version: "9", sizeBytes: 1 },
];
const groups = [{ id: "g1", name: "Printing", why: "x", brandId: "canon" }];
const tree = buildTree(treeApps, { groups, brands: [{ id: "canon", name: "Canon" }] });
assert.equal(tree.length, 2);
const open = new Set(["canon", "g1"]);
// The brand holds only one group, so the group's programs sit straight under the brand (no group in a group).
const canon = tree.find((n) => n.kind === "brand");
assert.equal(canon.subtitle, "Printing");
assert.equal(visibleRows(tree, open).length, 4, "brand, two apps, and the loose app");
sortTree(tree, "version", -1);
assert.equal(canon.children[0].app.name, "Canon IJ Scan Utility", "highest version first inside a brand");
assert.equal(visibleRows(tree, new Set()).length, 2, "closed containers hide their children");
// Two groups in one brand stay as groups.
const twoGroups = buildTree([...treeApps, { ...app("Canon EOS Utility", "Canon"), groupId: "g2", groupName: "Camera", brandId: "canon", brandName: "Canon" }, { ...app("Canon EOS Webcam", "Canon"), groupId: "g2", groupName: "Camera", brandId: "canon", brandName: "Canon" }],
  { groups: [...groups, { id: "g2", name: "Camera", why: "y", brandId: "canon" }], brands: [{ id: "canon", name: "Canon" }] });
assert.equal(twoGroups.find((n) => n.kind === "brand").children.length, 2);
// Group summary: one value per column, or a count when members differ; the folder they share.
const sum = summarize({ kind: "group", children: [
  { kind: "app", app: { publisher: "Canon", category: "Printers", sizeBytes: 5, installedVia: "Installer", foundIn: ["Start menu"], location: "C:\\Program Files (x86)\\Canon\\IJ Scan", latestStatus: "update" } },
  { kind: "app", app: { publisher: "Canon", category: "Drivers", sizeBytes: 7, installedVia: "Installer", foundIn: ["Services"], location: "C:\\Program Files (x86)\\Canon\\Quick Menu", latestStatus: "unknown" } },
] });
assert.equal(sum.publisher, "Canon");
assert.equal(sum.category, "2 categories");
assert.equal(sum.totalBytes, 12);
assert.equal(sum.location, "C:\\Program Files (x86)\\Canon");
assert.equal(sum.updates, 1);
assert.deepEqual(sum.foundIn, ["Start menu", "Services"]);
assert.deepEqual(sum.activity, { unknown: 2 }, "a program without an activity counts as unknown");
// The group's size cell: activity counts and how many programs have a size (the total shows "+" when some have none).
const mixed = summarize({ kind: "group", children: [
  { kind: "app", app: { activity: "active", sizeBytes: 10 } },
  { kind: "app", app: { activity: "active", sizeBytes: 20 } },
  { kind: "app", app: { activity: "remnant" } },
] });
assert.deepEqual(mixed.activity, { active: 2, remnant: 1 });
assert.equal(mixed.totalBytes, 30);
assert.equal(mixed.sized, 2);
assert.equal(mixed.count, 3);
assert.equal(mixed.remnants, 1);
// Top folders group loose programs from one launcher.
assert.equal(topFolder("C:\\Program Files (x86)\\Steam\\steamapps\\common\\VRising").name, "Steam");
assert.equal(topFolder("C:\\Users\\T\\AppData\\Local\\Programs\\Microsoft VS Code").name, "Microsoft VS Code");
assert.equal(topFolder("D:\\Games\\X"), null);

// ---- Profile comparison --------------------------------------------------------------
const cmp = compareProfiles({ machine: "A", apps: [{ key: "x", name: "X", version: "2", latestStatus: "update" }] }, { machine: "B", apps: [{ key: "x", name: "X", version: "1" }] });
assert.equal(cmp.summary.differentVersions, 1);
assert.equal(cmp.versionDiff[0].newer, "a");
assert.equal(cmp.outdatedA.length, 1);

// ---- Export --------------------------------------------------------------------------
const rows = exportRows([{ name: "A, B", version: "1", sizeBytes: 3 * MB, activity: "active", activityWhy: "ok", latest: null, tags: [], foundIn: [], evidence: [] }]);
const csv = toCsv(rows);
assert.equal(csv.charCodeAt(0), 0xfeff);
assert.ok(csv.includes('"A, B"'));
assert.ok(csv.split("\r\n")[0].includes("Activity"));
assert.ok(!csv.includes("Licence"), "licence is no longer exported");
assert.ok(reportHtml(rows, {}, { word: true }).includes("urn:schemas-microsoft-com:office:word"));
assert.ok(!reportHtml([{ name: "<script>" }]).includes("<script>"));

console.log("core tests passed");
