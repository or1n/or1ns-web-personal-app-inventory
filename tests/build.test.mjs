// End-to-end: one small scan through the whole build. Checks what the user sees: names, folders, groups, activity and latest.
import assert from "node:assert/strict";
import { buildApps } from "../js/core/build.mjs";

const MB = 1024 * 1024;
const rules = { categories: [{ name: "Creative", keywords: ["photoshop", "adobe"] }], fallback: "Other" };
const families = {
  families: [{ id: "adobe", name: "Adobe Creative Cloud", match: "adobe", publisher: "^Adobe$", strip: "^Adobe\\s+", supersede: true, staleAfterYears: 1, why: "years" }],
  superseded: [],
};
const brands = [{ id: "adobe-brand", name: "Adobe", publisher: "^Adobe", names: "^Adobe", topics: [] }];
const publishers = { aliases: { adobe: "Adobe", "adobe systems": "Adobe" }, prefixes: [], exact: {} };

const scan = {
  machine: "Test",
  registry: [
    // Adobe lists its installs under the shared vendor folder. The real folder is found inside it.
    { name: "Adobe After Effects (Beta)", version: "27.0", publisher: "Adobe Inc.", installLocation: "C:\\Program Files\\Adobe", uninstallKey: "AE", registryPath: "HKLM", locationFrom: "InstallLocation" },
    { name: "Adobe Photoshop (Beta)", version: "28.1", publisher: "Adobe Systems Incorporated", installLocation: "C:\\Program Files\\Adobe", uninstallKey: "PS", registryPath: "HKLM", locationFrom: "InstallLocation" },
    { name: "Adobe Animate 2024", version: "24.0.6", publisher: "Adobe Inc.", installLocation: "C:\\Program Files\\Adobe\\Adobe Animate 2024", uninstallKey: "AN", registryPath: "HKLM", locationFrom: "InstallLocation" },
    // Two installs of one program that differ only by version.
    { name: "Python 3.11.9", version: "3.11-64", publisher: "Python Software Foundation", installLocation: "C:\\Users\\T\\Python311", uninstallKey: "P1", registryPath: "HKCU" },
    { name: "Python 3.14.7", version: "3.14-64", publisher: "Python Software Foundation", installLocation: "C:\\Users\\T\\Python314", uninstallKey: "P2", registryPath: "HKCU" },
    { name: "7-Zip 26.05 (x64)", version: "26.05", publisher: "Igor Pavlov", installLocation: "C:\\Program Files\\7-Zip", uninstallKey: "7Z", registryPath: "HKLM" },
  ],
  store: [
    { name: "Microsoft.WindowsCalculator", displayName: "ms-resource:AppName", version: "11.2", publisher: "CN=Microsoft Corporation", publisherDisplayName: "Microsoft Corporation", installLocation: "C:\\Program Files\\WindowsApps\\Calc_11.2", uninstallKey: "Microsoft.WindowsCalculator_11.2_x64" },
  ],
  winget: {
    installed: [
      { Name: "Windows Calculator", Id: "MSIX\\Microsoft.WindowsCalculator_11.2_x64", Version: "11.2" },
      { Name: "Adobe Animate 2024", Id: "Adobe.Animate2024", Version: "24.0.6" },
    ],
    upgrades: [{ Name: "Adobe Animate 2024", Id: "Adobe.Animate2024", Version: "24.0.6", Available: "Unknown" }],
  },
  startMenu: [],
  folders: [
    { name: "Adobe", path: "C:\\Program Files\\Adobe", area: "Program Files" },
    { name: "Adobe After Effects (Beta)", path: "C:\\Program Files\\Adobe\\Adobe After Effects (Beta)", area: "Program Files\\vendor" },
    { name: "Adobe Photoshop (Beta)", path: "C:\\Program Files\\Adobe\\Adobe Photoshop (Beta)", area: "Program Files\\vendor" },
    { name: "Adobe Animate 2024", path: "C:\\Program Files\\Adobe\\Adobe Animate 2024", area: "Program Files\\vendor" },
    { name: "Orphan Folder", path: "C:\\ProgramData\\Orphan", area: "ProgramData" },
  ],
  services: [],
  startup: [],
  sizes: {
    "c:\\program files\\adobe\\adobe after effects (beta)": { bytes: 2 * 1024 * MB, files: 900, partial: false },
    "c:\\program files\\adobe\\adobe photoshop (beta)": { bytes: 6 * 1024 * MB, files: 900, partial: false },
    "c:\\program files\\adobe\\adobe animate 2024": { bytes: 80 * MB, files: 90, partial: false },
    "c:\\programdata\\orphan": { bytes: 3 * MB, files: 4, partial: false },
  },
};

const { apps, candidates, groups, brands: shownBrands } = buildApps(scan, rules, {
  families, brands, publishers, latestManual: [{ match: "^7-Zip", version: "26.06", checked: "2026-11-19", source: "https://www.7-zip.org/" }],
  catalogue: { "python 3.11": {} },
});
const by = (re) => apps.filter((a) => re.test(a.name));

// Locations: the vendor folder is replaced by the program's own folder.
assert.equal(by(/After Effects/)[0].location, "C:\\Program Files\\Adobe\\Adobe After Effects (Beta)");
assert.match(by(/After Effects/)[0].locationFrom, /Matched inside/);
assert.equal(by(/Photoshop/)[0].location, "C:\\Program Files\\Adobe\\Adobe Photoshop (Beta)");
assert.equal(by(/Photoshop/)[0].sizeBytes, 6 * 1024 * MB);
assert.equal(by(/After Effects/)[0].activity, "active");

// Sizes that are read as shared must not be split between programs.
assert.equal(by(/Animate/)[0].activity, "active", "Animate has its own folder");

// Versions: two installs of Python stay apart.
assert.equal(by(/^Python$/).length, 2);

// Latest: winget's "Unknown" is shown as unknown, not as a version. The trail says why.
const animate = by(/Animate/)[0];
assert.equal(animate.latest, null);
assert.equal(animate.latestStatus, "unknown");
assert.ok(animate.latestTried.some((t) => /does not show its version/.test(t.result)));
assert.equal(animate.actionCode, "review", "2024 is more than a year old: an older release");

// Vendor dataset gives 7-Zip a version with its source.
const zip = by(/7-Zip/)[0];
assert.equal(zip.latest, "26.06");
assert.equal(zip.latestStatus, "update");
assert.match(zip.latestFrom, /7-zip\.org/);

// The Store app is one row, and the calculator is merged with its winget entry.
assert.equal(by(/Calculator/).length, 1);
assert.ok(by(/Calculator/)[0].sources.includes("winget"));

// Folders nothing matched are candidates, with their sizes.
assert.ok(candidates.some((c) => c.name === "Orphan Folder" && c.sizeBytes === 3 * MB));
assert.ok(!candidates.some((c) => c.name === "Adobe After Effects (Beta)"), "matched folders are not candidates");
assert.ok(!candidates.some((c) => c.name === "Adobe"), "a vendor folder that holds installed programs is not a candidate");

// Groups: the Adobe family groups its apps; the brand is shown with two or more apps.
assert.ok(groups.some((g) => g.name === "Adobe Creative Cloud" && g.members.length === 3));
assert.ok(shownBrands.some((b) => b.name === "Adobe"));

console.log("build tests passed");
