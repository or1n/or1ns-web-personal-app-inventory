import assert from "node:assert/strict";
import { baseName, analyseTwins } from "../js/core/twins.mjs";

assert.equal(baseName("Adobe Acrobat (64-bit)"), baseName("Adobe Acrobat DC"));
assert.equal(baseName("Cocos Dashboard 1.0.14"), "cocos dashboard");

const apps = [
  { key: "a", name: "Adobe Acrobat (64-bit)", version: "26.003", location: "C:\\Program Files\\Adobe\\Acrobat", familyId: "adobe" },
  { key: "b", name: "Adobe Acrobat DC", version: "22.002", location: "C:\\Program Files (x86)\\Adobe\\Acrobat DC", familyId: "adobe" },
  { key: "c", name: "Solo", version: "1" },
];
const g = analyseTwins(apps, {}, { entries: [{ match: "^Adobe Acrobat", merge: "m" }] });
assert.equal(g.length, 1);
assert.equal(g[0].keep.key, "a");
assert.equal(g[0].copies.find((c) => c.key === "b").verdict, "remove");
assert.equal(g[0].merge, "m");
// Side-by-side versions and 32/64-bit pairs are not duplicates.
assert.equal(analyseTwins([{ key: "p1", name: "Python 3.11", version: "3.11" }, { key: "p2", name: "Python 3.14", version: "3.14" }], {}, { entries: [{ match: "^Python", sideBySide: true }] }).length, 0);
assert.equal(analyseTwins([{ key: "v1", name: "Microsoft Visual C++ 2005 Redistributable", version: "8.0" }, { key: "v2", name: "Microsoft Visual C++ 2005 Redistributable (x64)", version: "8.0" }]).length, 0);
assert.equal(analyseTwins([{ key: "w1", name: "Tool (x64)", version: "1" }, { key: "w2", name: "Tool (x86)", version: "1" }]).length, 0);
console.log("twins tests passed");
