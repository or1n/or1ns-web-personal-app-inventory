// The same datasets the page loads, read on the server, so the server can build the app list itself
// (the clean-up plan is built from the server's own copy of the scan, never from what the browser sends).
import { join } from "node:path";
import { ROOT, DATA } from "./config.mjs";
import { readJsonFile } from "./store.mjs";
import { buildApps } from "../js/core/build.mjs";

const rule = (name, fallback) => readJsonFile(join(ROOT, "rules", name), fallback);
const data = (name, fallback) => readJsonFile(join(DATA, name), fallback);

export async function loadDatasets() {
  const [categories, families, brands, folderGroups, publishers, curated, expected, latest, folders, enrich, lookup, descriptions, overrides, catalogue, steam, folderFacts] = await Promise.all([
    rule("categories.json", { categories: [], fallback: "Other" }),
    rule("families.json", { families: [], superseded: [] }),
    rule("brands.json", { brands: [] }),
    rule("folder-groups.json", { known: [] }),
    rule("publishers.json", { aliases: {}, prefixes: [], exact: {} }),
    rule("curated.json", { apps: {} }),
    rule("expected-sizes.json", { entries: [] }),
    rule("latest-versions.json", { entries: [] }),
    rule("folders.json", { entries: [] }),
    data("enrich.json", {}), data("lookup.json", {}), data("descriptions.json", {}),
    data("latest-overrides.json", {}), data("catalogue.json", {}), data("steam.json", {}),
    data("folder-facts.json", {}),
  ]);
  return {
    rules: categories,
    opts: {
      families, brands: brands.brands || [], folderGroups, publishers, curated, enrich, lookup, overrides: descriptions,
      expectedSizes: (expected.entries || []).map((e) => ({ ...e, checked: e.checked || expected.checked })),
      latestManual: (latest.entries || []).map((e) => ({ ...e, checked: e.checked || latest.checked })),
      latestOverrides: overrides, catalogue, steamDetails: steam, folders, folderFacts,
    },
  };
}

/** Builds the app list for one scan with every dataset applied (same result as the page). */
export async function buildFor(scan) {
  const { rules, opts } = await loadDatasets();
  return buildApps(scan, rules, opts);
}
