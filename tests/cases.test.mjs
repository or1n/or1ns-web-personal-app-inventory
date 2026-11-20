// Cases found in real scans: names, Store and winget merging, frameworks, general folders, companion packages,
// programs installed twice, runtimes without a folder and Windows updates. Each case is one assert with its reason.
import assert from "node:assert/strict";
import { cleanName } from "../js/core/names.mjs";
import { buildApps, parsePackage, categorise } from "../js/core/build.mjs";
import { isGeneralFolder } from "../js/core/location.mjs";
import { sortTree, buildTree } from "../js/core/tree.mjs";

// ---- Names --------------------------------------------------------------------------------------------------
const names = [
  ["WindowsAppRuntime.1.2", "Windows App Runtime", "a version after the last dot is its own word"],
  ["IncrediBuild 10.32.2 (build 16590)", "IncrediBuild", "the build number goes with the version"],
  ["Microsoft ASP.NET Core 8.0.34 Shared Framework", "Microsoft ASP.NET Core Shared Framework", "a full version inside a name"],
  ["WinPaletter", "WinPaletter", "a product's own spelling stays"],
  ["AutoHotkey", "AutoHotkey", "two joined words stay joined"],
  ["OpenAL", "OpenAL", "capitals at the end stay"],
  ["EasySmartConfigurationUtility", "Easy Smart Configuration Utility", "an ID of many joined words is split"],
  ["Microsoft.AV1VideoExtension", "AV1 Video Extension", "a digit before a word"],
  ["Microsoft.HEIFImageExtension", "HEIF Image Extension", "capitals before a word"],
  ["Intel(R) Network Connections Drivers", "Intel Network Connections Drivers", "trademark signs go"],
  ["IIS Express Application Compatibility Database for x64", "IIS Express Application Compatibility Database", "no dangling 'for'"],
  ["Windows Software Development Kit - Windows 10.0.26100.4188", "Windows Software Development Kit", "no repeated last word"],
];
for (const [raw, want, why] of names) assert.equal(cleanName(raw), want, `${raw}: ${why}`);
assert.equal(cleanName("WindowsAppRuntime.1.2", { keepVersion: true }), "Windows App Runtime 1.2", "child rows keep the version");
assert.ok(!/-x6/.test(cleanName("Microsoft.WinAppRuntime.DDLM.5001.214.1843.0-x6", { keepVersion: true })), "a cut-short architecture goes");

// ---- Package names and general folders ------------------------------------------------------------------------
assert.deepEqual(parsePackage("Microsoft.Winget.Source_2026.1119.1916.58_neutral__8wekyb3d8bbwe"),
  { name: "Microsoft.Winget.Source", version: "2026.1119.1916.58", arch: "neutral", publisherId: "8wekyb3d8bbwe", family: "microsoft.winget.source_8wekyb3d8bbwe" });
assert.equal(parsePackage("not a package"), null);
for (const p of ["C:\\", "C:\\Users\\T\\Downloads", "C:\\Users\\T", "C:\\Program Files", "C:\\Users\\T\\AppData\\Local\\Programs\\", "D:\\"]) assert.ok(isGeneralFolder(p), `${p} is a general folder`);
for (const p of ["C:\\Program Files\\Adobe", "C:\\Users\\T\\AppData\\Local\\Programs\\Foo", "C:\\Users\\T\\Downloads\\Tool"]) assert.ok(!isGeneralFolder(p), `${p} is a program's folder`);

// ---- One scan with every case ---------------------------------------------------------------------------------
const MB = 1024 * 1024;
const APPS = "C:\\Program Files\\WindowsApps";
const reg = (name, extra = {}) => ({ name, version: "1.0", publisher: "", installLocation: "", uninstallKey: name, registryPath: `HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${name}`, ...extra });
const scan = {
  machine: "Cases",
  registry: [
    // A portable program run from Downloads: Windows records Downloads as its folder.
    reg("WinPaletter", { version: "1.0.9.9", publisher: "Abdelrhman-AK", installLocation: "C:\\Users\\T\\Downloads", estimatedSizeKB: 13162 }),
    reg("Telegram Desktop", { version: "7.4.4", publisher: "Telegram FZ-LLC", installLocation: "C:\\Users\\T\\AppData\\Roaming\\Telegram Desktop" }),
    reg("Adobe Acrobat (64-bit)", { version: "26.003", publisher: "Adobe Inc.", installLocation: "C:\\Program Files\\Adobe\\Acrobat DC" }),
    reg("OpenAL", { version: "2.0", publisher: "Creative" }),
    reg("Update for Windows 10 for x64-based Systems (KB5001716)", { version: "8.94", publisher: "Microsoft Corporation" }),
    reg("Foo", { publisher: "Foo Ltd", installLocation: "C:\\Program Files\\Foo" }),
    reg("constructor", { publisher: "Odd Name Ltd", installLocation: "C:\\Program Files\\Odd" }),
  ],
  store: [
    // The Store list read 1.0.0.0; winget, a moment later, lists 1.0.1.0 (the package updated during the scan).
    { name: "Microsoft.Winget.Source", displayName: "Windows Package Manager Source (winget) V2", version: "1.0.0.0", publisherDisplayName: "Microsoft Corporation", installLocation: `${APPS}\\Microsoft.Winget.Source_1.0.0.0_neutral__8wekyb3d8bbwe`, uninstallKey: "Microsoft.Winget.Source_1.0.0.0_neutral__8wekyb3d8bbwe" },
    { name: "TelegramMessengerLLP.TelegramDesktop", displayName: "Telegram Desktop", version: "6.8.2.0", publisherDisplayName: "Telegram Messenger LLP", installLocation: `${APPS}\\TelegramMessengerLLP.TelegramDesktop_6.8.2.0_x64__t4vj0pshhgkwm`, uninstallKey: "TelegramMessengerLLP.TelegramDesktop_6.8.2.0_x64__t4vj0pshhgkwm" },
    // Acrobat's Windows package: 40 KB, the same name as the desktop program.
    { name: "AdobeAcrobatDCCoreApp", displayName: "Adobe Acrobat", version: "26.1.0.0", publisherDisplayName: "Adobe Inc.", installLocation: `${APPS}\\AdobeAcrobatDCCoreApp_26.1.0.0_x64__33qsgwvbcw8mw`, uninstallKey: "AdobeAcrobatDCCoreApp_26.1.0.0_x64__33qsgwvbcw8mw" },
    { name: "Microsoft.ScreenSketch", displayName: "ms-resource:AppName", version: "11.2", publisherDisplayName: "Microsoft Corporation", installLocation: `${APPS}\\Microsoft.ScreenSketch_11.2_x64__8wekyb3d8bbwe`, uninstallKey: "Microsoft.ScreenSketch_11.2_x64__8wekyb3d8bbwe" },
  ],
  winget: {
    installed: [
      { Name: "Windows Package Manager Source (winget) V2", Id: "MSIX\\Microsoft.Winget.Source_1.0.1.0_neutral__8wekyb3d8bbwe", Version: "1.0.1.0" },
      { Name: "Telegram Desktop", Id: "Telegram.TelegramDesktop", Version: "7.4.4" },
      { Name: "Telegram Desktop", Id: "MSIX\\TelegramMessengerLLP.TelegramDesktop_6.8.2.0_x64__t4vj0pshhgkwm", Version: "6.8.2.0" },
      // A framework the Store list leaves out.
      { Name: "Microsoft.VCLibs.140.00", Id: "MSIX\\Microsoft.VCLibs.140.00_14.0.1_x64__8wekyb3d8bbwe", Version: "14.0.1" },
    ],
    upgrades: [],
  },
  startMenu: [], folders: [], startup: [],
  services: [{ kind: "service", name: "foobarsvc", displayName: "FooBar Service", path: "C:\\Program Files\\FooBar\\svc.exe", state: "Running", startMode: "Auto" }],
  sizes: {
    "c:\\users\\t\\downloads": { bytes: 40 * 1024 * MB, files: 9000 },
    [`${APPS}\\Microsoft.Winget.Source_1.0.0.0_neutral__8wekyb3d8bbwe`.toLowerCase()]: { bytes: null, files: null, missing: true },
    [`${APPS}\\TelegramMessengerLLP.TelegramDesktop_6.8.2.0_x64__t4vj0pshhgkwm`.toLowerCase()]: { bytes: 200 * MB, files: 300 },
    [`${APPS}\\AdobeAcrobatDCCoreApp_26.1.0.0_x64__33qsgwvbcw8mw`.toLowerCase()]: { bytes: 40 * 1024, files: 5 },
    "c:\\users\\t\\appdata\\roaming\\telegram desktop": { bytes: 300 * MB, files: 400 },
    "c:\\program files\\adobe\\acrobat dc": { bytes: 2000 * MB, files: 9000 },
    "c:\\program files\\foo": { bytes: 5 * MB, files: 10 },
    "c:\\program files\\odd": { bytes: 1 * MB, files: 1 },
  },
};
const rules = {
  categories: [{ name: "Runtimes and redistributables", keywords: ["openal", "vclibs"] }, { name: "Communication", keywords: ["telegram"] }],
  fallback: "Other", criticalCategories: [],
};
const { apps } = buildApps(scan, rules, {
  publishers: { aliases: {}, prefixes: [], exact: {}, packagePublisherIds: { "8wekyb3d8bbwe": "Microsoft" } },
  curated: { apps: { "microsoft.screensketch": { name: "Snipping Tool", source: "test" } } },
});
const one = (re) => { const hit = apps.filter((a) => re.test(a.name)); assert.equal(hit.length, 1, `exactly one ${re}`); return hit[0]; };

// A general folder is set aside: no 40 GB size, Windows' estimate instead, and the reason is shown.
const pal = one(/WinPaletter/);
assert.equal(pal.location, "");
assert.match(pal.locationFrom, /general folder/);
assert.equal(pal.sizeBytes, 13162 * 1024);

// The winget source: one row, the newer version from winget, a Windows part (its old folder is gone, not a leftover).
const src = one(/Package Manager Source/);
assert.equal(src.version, "1.0.1.0");
assert.equal(src.activity, "system");
assert.ok(src.evidence.some((e) => /while the scan ran/.test(e)));

// A framework only winget lists: a Windows part, publisher from its package id, folder from the package name.
const vc = one(/VC ?Libs/);
assert.equal(vc.publisher, "Microsoft");
assert.ok(vc.builtIn);
assert.equal(vc.activity, "system");
assert.equal(vc.location, `${APPS}\\Microsoft.VCLibs.140.00_14.0.1_x64__8wekyb3d8bbwe`);

// Telegram twice: two rows told apart, both tagged, and the Store copy is updated by the Store (not by winget).
const tg = apps.filter((a) => a.name === "Telegram Desktop");
assert.equal(tg.length, 2);
assert.deepEqual(tg.map((a) => a.variant).sort(), ["Store package", "installer"]);
assert.ok(tg.every((a) => a.tags.some((t) => t.id === "twice")));
assert.equal(tg.find((a) => a.variant === "Store package").latestStatus, "store");

// Acrobat's tiny Windows package is part of Acrobat, not a second install.
const acro = one(/^Adobe Acrobat$/);
assert.ok(acro.evidence.some((e) => /Windows package AdobeAcrobatDCCoreApp/.test(e)));
assert.ok(!acro.tags.some((t) => t.id === "twice"));

// A runtime with no folder puts its files in Windows' folders; a Windows update is a Windows part.
assert.equal(one(/OpenAL/).activity, "system");
assert.ok(one(/KB5001716/).builtIn);

// A service in C:\Program Files\FooBar does not belong to C:\Program Files\Foo.
assert.ok(!one(/^Foo$/).foundIn.includes("Services"));

// A curated name replaces a package ID; an app called "constructor" finds no dataset entry by accident.
assert.equal(one(/Snipping Tool/).rawName, "Microsoft.ScreenSketch");
assert.equal(one(/^constructor$/).description, null);

// ---- Categories: short keywords start a word; long ones and ".net" match anywhere ---------------------------------
const cats = { categories: [{ name: "Cloud", keywords: ["sync"] }, { name: "Runtimes", keywords: [".net"] }, { name: "Office", keywords: ["office"] }], fallback: "Other" };
assert.equal(categorise({ name: "Async Text Service" }, cats), "Other", "sync is not in Async");
assert.equal(categorise({ name: "Sync Center" }, cats), "Cloud");
assert.equal(categorise({ name: "Microsoft ASP.NET Core Shared Framework" }, cats), "Runtimes");
assert.equal(categorise({ name: "LibreOffice" }, cats), "Office");

// ---- Windows' own packages: real names, Windows Update, one group --------------------------------------------------
const sys = buildApps({
  machine: "Sys", registry: [], winget: { installed: [], upgrades: [] }, startMenu: [], folders: [], services: [], startup: [], sizes: {},
  store: [
    { name: "c5e2524a-ea46-4f67-841f-6a9465d9d515", displayName: "File Explorer", displayNameResolved: true, version: "10.0.1", publisherDisplayName: "Microsoft Corporation", installLocation: "C:\\Windows\\SystemApps\\Microsoft.Windows.FileExplorer_cw5n1h2txyewy", uninstallKey: "c5e2524a-ea46-4f67-841f-6a9465d9d515_10.0.1_neutral_neutral_cw5n1h2txyewy", signatureKind: "System", nonRemovable: true },
    { name: "1527c705-839a-4832-9118-54d4bd6a0c89", displayName: "", version: "10.0.1", publisherDisplayName: "Microsoft Corporation", installLocation: "C:\\Windows\\SystemApps\\X", uninstallKey: "1527c705-839a-4832-9118-54d4bd6a0c89_10.0.1_neutral_neutral_cw5n1h2txyewy", signatureKind: "System" },
    { name: "Microsoft.Paint", displayName: "Paint", displayNameResolved: true, version: "11.1", publisherDisplayName: "Microsoft Corporation", installLocation: `${APPS}\\Microsoft.Paint_11.1_x64__8wekyb3d8bbwe`, uninstallKey: "Microsoft.Paint_11.1_x64__8wekyb3d8bbwe", signatureKind: "Store" },
  ],
}, { categories: [], fallback: "Other" }, { brands: [{ id: "ms", name: "Microsoft", publisher: "^Microsoft", topics: [] }] });
const explorer = sys.apps.find((a) => a.name === "File Explorer");
assert.ok(explorer, "a resolved one-word or two-word name is used as is");
assert.equal(explorer.latestStatus, "system", "Windows Update keeps it current");
assert.equal(explorer.category, "Windows components", "a Windows part no keyword places");
assert.ok(sys.apps.some((a) => a.name === "Windows system package 1527c705"), "a GUID package gets a plain label");
assert.ok(sys.apps.find((a) => a.name === "Paint"), "a single-word resolved name stays");
assert.equal(sys.apps.find((a) => a.name === "Paint").latestStatus, "store", "a Store-signed app is updated by the Store");
assert.ok(sys.groups.some((g) => g.id === "sys:windows" && g.members.length === 2), "Windows' own packages form one group");

// ---- Sorting: by size a group sorts by its total ----------------------------------------------------------------
const mk = (key, sizeBytes, groupId) => ({ key, name: key, sizeBytes, groupId, brandId: null, latestStatus: "unknown", activity: "active", actionCode: "ok" });
const small = [mk("a", 6), mk("b", 5, "g"), mk("c", 5, "g")];
const tree = sortTree(buildTree(small, { groups: [{ id: "g", name: "G", members: [] }] }), "size", -1);
assert.equal(tree[0].kind, "group", "the group (10 in total) sorts above the single 6");

console.log("case tests passed");
