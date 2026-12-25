// Reads a rule file with the user's own additions (data/local-rules/, see js/core/merge-rules.mjs).
import { join } from "node:path";
import { ROOT, DATA } from "./config.mjs";
import { readJsonFile } from "../../../shared/node/files.mjs";
import { mergeRules, LOCAL_RULE_FILES } from "../js/core/merge-rules.mjs";

const localRule = (name) => readJsonFile(join(DATA, "local-rules", name), null);

export async function loadRule(name, fallback) {
  const [base, local] = await Promise.all([readJsonFile(join(ROOT, "rules", name), fallback), localRule(name)]);
  return mergeRules(base, local);
}

/** Every local rule file that exists, by name, for the page (which reads the public files itself). */
export async function localRules() {
  const found = await Promise.all(LOCAL_RULE_FILES.map(async (name) => [name, await localRule(name)]));
  return Object.fromEntries(found.filter(([, v]) => v));
}
