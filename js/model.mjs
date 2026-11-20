// Public entry point for the pure logic. The UI, the server scripts and the tests import from here.
// The code itself lives in js/core/: names, publishers, activity, location, latest, grouping, build, tree, compare.
export { normalizeName, cleanName, cleanDescription, compareVersions, fmtBytes, tokens, nameSimilarity, baseKey, yearOf } from "./core/names.mjs";
export { cleanPublisher, canonicalPublisher, publisherKey, publisherFallback } from "./core/publishers.mjs";
export { activityOf, expectedFor, ACTIVITY_RANK } from "./core/activity.mjs";
export { resolveLatest } from "./core/latest.mjs";
export { lowerPath, parentOf, childFolders, isVendorFolder, bestChildFolder, folderByName } from "./core/location.mjs";
export { familyOf, brandOf, topicOf, clusterByWord, assignGroups, topFolder } from "./core/grouping.mjs";
export { buildApps, ACTION, categorise, viaOf, isBuiltIn, collectRecords, locate, childLabel, flag } from "./core/build.mjs";
export { buildTree, sortTree, visibleRows, containerIds, appsUnder, summarize, commonFolder, COLUMN_VALUE, compareValues } from "./core/tree.mjs";
export { compareProfiles } from "./core/compare.mjs";
export const STATUS_LABEL = { latest: "Latest", update: "Update available", store: "Store-managed", unknown: "Unknown (?)" };
