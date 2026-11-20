// The datasets in rules/: every file is valid JSON, every pattern compiles, ids are unique, and every topic and
// family says why it exists. A broken pattern would otherwise match nothing without anyone noticing.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const RULES = join(dirname(fileURLToPath(import.meta.url)), "..", "rules");
const load = (f) => JSON.parse(readFileSync(join(RULES, f), "utf8"));

// 1. Every file parses.
for (const f of readdirSync(RULES).filter((x) => x.endsWith(".json"))) assert.doesNotThrow(() => load(f), `${f} is valid JSON`);

// 2. Every pattern compiles and contains no control characters (a lost backslash turns "\b" into a backspace).
const PATTERN_KEYS = new Set(["match", "publisher", "names", "strip", "old", "new", "prefix"]);
const patterns = [];
const walk = (v, where) => {
  if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${where}[${i}]`));
  if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (PATTERN_KEYS.has(k) && typeof x === "string") patterns.push({ where: `${where}.${k}`, pattern: x });
      else walk(x, `${where}.${k}`);
    }
  }
};
for (const f of ["brands.json", "families.json", "folder-groups.json", "expected-sizes.json", "latest-versions.json"]) walk(load(f), f);
assert.ok(patterns.length > 30, "patterns were found");
for (const { where, pattern } of patterns) {
  assert.ok(!/[\u0000-\u001f]/.test(pattern), `${where} has a control character (lost backslash?): ${JSON.stringify(pattern)}`);
  assert.doesNotThrow(() => new RegExp(pattern, "i"), `${where} compiles: ${pattern}`);
}

// 3. Brands: unique ids, unique topic ids, every topic explains itself.
const { brands } = load("brands.json");
assert.equal(new Set(brands.map((b) => b.id)).size, brands.length, "brand ids are unique");
for (const b of brands) {
  const ids = (b.topics || []).map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, `topic ids are unique in ${b.id}`);
  for (const t of b.topics || []) assert.ok(t.name && t.why, `${b.id}/${t.id} has a name and a reason`);
}

// 4. Families: unique ids and a reason each.
const { families } = load("families.json");
assert.equal(new Set(families.map((f) => f.id)).size, families.length, "family ids are unique");
for (const f of families) assert.ok(f.name && f.why, `family ${f.id} has a name and a reason`);

// 5. Categories: keywords are lower case (they are matched against lower-cased names), and no keyword is listed twice.
const cats = load("categories.json");
for (const c of [...cats.categories, ...(cats.publisherRules || [])]) {
  const words = c.keywords || c.publishers || [];
  for (const w of words) assert.equal(w, w.toLowerCase(), `"${w}" in ${c.name} is lower case`);
  assert.equal(new Set(words).size, words.length, `no repeated keyword in ${c.name}`);
}

// 6. Curated entries: a name or details, and every new entry gives its source.
const { apps: curated } = load("curated.json");
for (const [key, v] of Object.entries(curated)) {
  assert.equal(key, key.toLowerCase(), `curated key "${key}" is lower case`);
  assert.ok(v.name || v.description || v.homepage || v.publisher, `curated "${key}" holds something`);
  if (v.name) assert.ok(v.source, `curated "${key}" gives the source of its name`);
}

// 7. Package publisher ids are 13 lower-case letters and digits.
const pub = load("publishers.json");
for (const id of Object.keys(pub.packagePublisherIds || {}).filter((k) => !k.startsWith("_"))) assert.match(id, /^[a-z0-9]{13}$/);

console.log("rules tests passed");
