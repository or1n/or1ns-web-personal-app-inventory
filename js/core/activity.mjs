// Activity: is an app's folder a working install, a leftover, or something we cannot judge? Each result has a plain reason.
import { fmtBytes, MB } from "./names.mjs";

/** Sort order of the activity column: what needs a decision first. */
export const ACTIVITY_RANK = { remnant: 0, unmatched: 1, check: 2, shared: 3, data: 4, system: 5, active: 6, unknown: 7 };

/** Expected size entry for an app name (rules/expected-sizes.json), first match wins. */
export function expectedFor(name, list = []) {
  return list.find((e) => { try { return new RegExp(e.match, "i").test(name); } catch { return false; } }) || null;
}

/**
 * Activity of an app's folder:
 *  active     an installed program with files in its folder
 *  check      installed, but much larger than the typical size (medium or high confidence only)
 *  remnant    no installed program behind the folder, an empty folder, or an install entry whose folder is gone
 *  unmatched  files in a folder that no installed program matches (check whether it is left over)
 *  shared     the folder belongs to several programs, so no single size can be given
 *  system     a Windows folder, part of Windows itself
 *  unknown    not enough information (no folder, protected by Windows, or not measured)
 */
export function activityOf({ installer, location, size, expected, shared = false, sharedCount = 0 }) {
  if (!location) return { activity: "unknown", why: "No install folder was recorded or found for this app, so its size cannot be checked." };
  if (/^[a-z]:\\windows(\\|$)/i.test(location)) {
    return { activity: "system", why: "Lives in a Windows folder that Windows and other programs share. It is part of Windows." };
  }
  if (shared) {
    return { activity: "shared", why: `Shares the folder with ${sharedCount} other program(s), so this program's own size cannot be separated.` };
  }
  if (size?.missing) {
    return installer
      ? { activity: "remnant", why: "Windows still lists this program, but its install folder is gone. The uninstall entry may be left over." }
      : { activity: "unknown", why: "The folder was not found on this PC." };
  }
  // No measurement is not the same as a missing folder: the scan only measures the folders it knows about.
  if (!size) return { activity: "unknown", why: "The folder was not measured by the scan, so its size and use are not known." };
  if (size.unreadable) return { activity: "unknown", why: "Windows does not let this scan read the folder (protected by Windows). Size is not known." };
  if (size.bytes == null) return { activity: "unknown", why: "Not measured: the scan time limit was reached first." };
  if (!installer) {
    return size.files === 0
      ? { activity: "remnant", why: "The folder is empty and no installed program matches it." }
      : { activity: "unmatched", why: `The folder holds ${fmtBytes(size.bytes)} but no installed program matches it. Check whether it is left over.` };
  }
  if (size.files === 0) return { activity: "remnant", why: "An installed program, but its folder is empty." };
  if (expected && expected.confidence !== "low" && size.bytes > expected.maxMB * 1.5 * MB) {
    return { activity: "check", why: `${fmtBytes(size.bytes)} is larger than usual (typically ${expected.minMB}–${expected.maxMB} MB, ${expected.confidence} confidence). Source: ${expected.source}` };
  }
  return { activity: "active", why: `Installed program with ${fmtBytes(size.bytes)} in its folder.` };
}
