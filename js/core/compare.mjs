// Compare two profiles: apps missing on one side, different versions, and updates needed on either side.
import { compareVersions } from "./names.mjs";

export function compareProfiles(a, b) {
  const ma = new Map(a.apps.map((x) => [x.key, x]));
  const mb = new Map(b.apps.map((x) => [x.key, x]));
  const onlyA = [], onlyB = [], versionDiff = [], sameVersion = [];
  for (const [k, x] of ma) {
    const y = mb.get(k);
    if (!y) { onlyA.push(x); continue; }
    const cmp = compareVersions(x.version, y.version);
    if (cmp !== 0) versionDiff.push({ key: k, name: x.name, a: x.version, b: y.version, newer: cmp > 0 ? "a" : "b" });
    else sameVersion.push(x);
  }
  for (const [k, y] of mb) if (!ma.has(k)) onlyB.push(y);
  const outdated = (p) => p.apps.filter((x) => x.latestStatus === "update");
  return {
    onlyA, onlyB, versionDiff, sameVersion,
    outdatedA: outdated(a), outdatedB: outdated(b),
    summary: {
      a: a.machine, b: b.machine,
      countA: a.apps.length, countB: b.apps.length,
      missingOnB: onlyA.length, missingOnA: onlyB.length,
      differentVersions: versionDiff.length, same: sameVersion.length,
    },
  };
}
