import { t as tl } from "../i18n.mjs";
// One code per kind of outcome of a clean-up step, shared by the script (which writes the code next to each result) and
// the history (which gives advice by code). The script classifies a failure with the same patterns, in this order, so
// the page and the script never disagree. Patterns are plain regular expressions that JavaScript and .NET read alike
// (case-insensitive). Pure: no DOM, no Node.

export const OUTCOMES = [
  { code: "reinstall", label: tl("needsAReinstall"), re: "installs in a different way|reinstall", advice: "Tick \"Reinstall when an update needs it\" and run it again: the script uninstalls the old version (by ID, all versions, then by name) and installs the new one." },
  { code: "network", label: tl("network"), re: "0x80072EFD|0x80072EE2|0x80072EE7|could not reach|timed out|Downloading the installer failed|internet connection", advice: "A network problem. The script now tries again, then installs fresh (--force), then names the vendor's page. Check a VPN, proxy or firewall (simplewall) if it keeps failing." },
  { code: "admin", label: tl("noAdministratorRights"), re: "administrator rights were not given", advice: "Windows asked for administrator rights and the answer was No (or the prompt was closed). Run it again and choose Yes." },
  { code: "locked", label: tl("lockedOrInUse"), re: "Access is denied|permission|UnauthorizedAccess|still there|locked|being used by another process", advice: "A file was in use or locked. The script stops services, tasks and programs that use the folder, restarts Explorer when it holds a shell extension, takes ownership, and lets Windows delete what is left at the next restart. Run it again, then restart." },
  { code: "restart", label: tl("finishesAtRestart"), re: "when you restart Windows|deleted when Windows restarts|Restart Windows", advice: "Restart Windows to finish: the files that were in use are deleted then. Rescan afterwards." },
  { code: "versions", label: tl("severalVersions"), re: "Multiple versions|all-versions|0x8A150016", advice: "Several versions were installed. The script now removes all versions, then tries by name. Run it again." },
  { code: "other-user", label: tl("otherAccount"), re: "0x80073CF1|does not have that package installed|another account|still lists it for some user", advice: "The Store app was installed for another account. The script removes it for every user and the copy kept for new users; if it is still listed, sign in as that user and remove it in Settings > Apps." },
  { code: "uninstaller", label: tl("uninstallerMissing"), re: "0x800401F5|uninstaller missing", advice: "winget could not start the uninstaller. The script falls back to the program's own entry (Windows Installer), then removes its folder and entry. Run it again." },
  { code: "running", label: tl("programRunning"), re: "is running|in use|Close it", advice: "Close the program (also in the system tray), then run it again." },
  { code: "not-found", label: tl("notFound"), re: "not found by ID|does not find this install|No installed package found", advice: "winget knows it under another name. The script tries the listed name; otherwise uninstall it in Settings > Apps." },
  { code: "disk-full", label: tl("diskFull"), re: "disk is full|not enough space", advice: "Make space on the disk first (see Leftovers and caches)." },
  { code: "old-bug", label: tl("fixedBug"), re: "property 'Sum'", advice: "A bug in an older script (measuring disk activity); fixed. Run it again." },
];
export const OTHER = { code: "other", label: tl("other"), advice: "Open the run's log (data/scripts) to see the program's own message, then try it again or remove it in Settings > Apps." };
const BY_CODE = new Map(OUTCOMES.map((o) => [o.code, o]));

/** The code for a result line: done, dry, one of OUTCOMES, or other. */
export function outcomeCode(result) {
  const r = String(result || "");
  if (!r || r === "done") return "done";
  if (/^dry run/.test(r)) return "dry";
  return OUTCOMES.find((o) => new RegExp(o.re, "i").test(r))?.code || "other";
}

/** Advice for a step: by the code the script wrote, else by its message (older runs have no code). */
export function adviceByCode(code, result) {
  const c = code && code !== "done" && code !== "dry" ? code : outcomeCode(result);
  if (c === "done" || c === "dry" || c === "asked") return "";
  return (BY_CODE.get(c) || OTHER).advice;
}

export const outcomeLabel = (code) => (BY_CODE.get(code) || (code === "done" ? { label: tl("done") } : code === "asked" ? { label: tl("askedInSteam") } : code === "dry" ? { label: tl("notRun") } : OTHER)).label;

/** The same patterns for the script: an ordered list of @(code, pattern). */
export function outcomeCodesPs() {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  return `@(\n${OUTCOMES.map((o) => `  ,@(${q(o.code)}, ${q(o.re)})`).join("\n")}\n)`;
}
