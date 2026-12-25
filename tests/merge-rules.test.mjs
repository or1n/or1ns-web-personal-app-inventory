// The user's local rules are laid over the public ones: lists, entries with an id, and objects.
import assert from "node:assert/strict";
import { mergeRules } from "../js/core/merge-rules.mjs";

const base = { about: "public", entries: [{ name: "a" }], boards: [{ id: "x", match: "^X", latest: {} }], apps: { one: { name: "One" } } };
const merged = mergeRules(base, { entries: [{ name: "mine" }], boards: [{ id: "x", latest: { M: { version: "2" } } }, { id: "y" }], apps: { two: {} } });
assert.deepEqual(merged.entries.map((e) => e.name), ["mine", "a"], "local entries win by coming first");
assert.deepEqual(merged.boards.map((b) => b.id), ["y", "x"]);
assert.equal(merged.boards[1].match, "^X");
assert.equal(merged.boards[1].latest.M.version, "2");
assert.deepEqual(Object.keys(merged.apps), ["one", "two"]);
assert.equal(base.entries.length, 1, "the public rules are not changed");

assert.equal(mergeRules(base, null), base);
assert.deepEqual(mergeRules(base, { entries: "nonsense" }).entries, base.entries, "a wrong shape is ignored");
mergeRules(base, JSON.parse('{"__proto__":{"polluted":true}}'));
assert.equal({}.polluted, undefined);

console.log("merge-rules tests passed");
