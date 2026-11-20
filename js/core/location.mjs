// Locations: find the real folder of a program. Installers often record a shared parent folder (for example
// C:\Program Files\Adobe for every Adobe program), so the child folder whose name matches the program is preferred.
import { nameSimilarity, normalizeName } from "./names.mjs";

/** Lower-case path without the trailing slash, for comparisons. */
export const lowerPath = (p) => String(p || "").toLowerCase().replace(/[\\/]+$/, "");

/** The folder above a path: C:\Program Files\Adobe\X -> C:\Program Files\Adobe. */
export const parentOf = (p) => String(p || "").replace(/[\\/][^\\/]+[\\/]?$/, "");

// Folders that hold many unrelated things: a drive, Program Files, the user's profile, Downloads, Desktop, AppData.
// An installer that records one of these (a portable program run from Downloads) did not record its own folder.
const GENERAL_FOLDER = /^[a-z]:(\\(program files( \(x86\))?|programdata|windows|users(\\[^\\]+(\\(desktop|documents|downloads|music|pictures|videos|saved games|onedrive[^\\]*|appdata(\\(local|locallow|roaming)(\\programs)?)?))?)?))?$/;

/** True for a drive, Program Files, ProgramData, Windows, a user profile, Downloads, Desktop, Documents or an AppData root. */
export const isGeneralFolder = (p) => !!p && GENERAL_FOLDER.test(lowerPath(p));

/** Folders directly inside `parent`, from the scan's folder list. */
export function childFolders(parent, folders) {
  const P = lowerPath(parent);
  return folders.filter((f) => lowerPath(parentOf(f.path)) === P);
}

/** A vendor folder holds several program folders (for example C:\Program Files\Adobe). */
export function isVendorFolder(path, folders) {
  return childFolders(path, folders).length >= 2;
}

/**
 * The child folder of `parent` that best matches an app name, or null.
 * An exact match of the normalised name wins; otherwise the similarity must reach the threshold.
 */
export function bestChildFolder(appName, parent, folders, threshold = 0.6) {
  let best = null;
  for (const f of childFolders(parent, folders)) {
    const score = normalizeName(f.name) === normalizeName(appName) ? 1 : nameSimilarity(appName, f.name);
    if (!best || score > best.score) best = { folder: f, score };
  }
  return best && best.score >= threshold ? best : null;
}

/** A folder anywhere in the scan (first and second level) whose name matches the app: exact, or very similar. */
export function folderByName(appName, folders, threshold = 0.8) {
  const key = normalizeName(appName);
  let best = null;
  for (const f of folders) {
    const score = normalizeName(f.name) === key ? 1 : nameSimilarity(appName, f.name);
    if (!best || score > best.score) best = { folder: f, score };
  }
  return best && best.score >= threshold ? best : null;
}
