// What the clean-up history means: advice for a failed step (what the next run tries, or what you do), why a folder or
// program is gone, and the latest outcome per item. Pure: runs come from server/history.mjs.

const ADVICE = [
  [/installs in a different way|reinstall/i, "Tick \"Reinstall when an update needs it\" and run it again: the script uninstalls the old version (by ID, all versions, then by name) and installs the new one."],
  [/0x80072EFD|0x80072EE2|0x80072EE7|could not reach|timed out|Downloading the installer failed|internet connection/i, "A network problem. The script now tries again, then installs fresh (--force), then names the vendor's page. Check a VPN, proxy or firewall (simplewall) if it keeps failing."],
  [/Access is denied|permission|UnauthorizedAccess/i, "A file was in use or locked. The script now stops services and programs running from the folder, takes ownership, and lets Windows delete what is left at the next restart. Run it again, then restart."],
  [/Multiple versions|all-versions|0x8A150016/i, "Several versions were installed. The script now removes all versions, then tries by name. Run it again."],
  [/0x80073CF1|does not have that package installed|another account/i, "The Store app was installed for another account. The script now removes it for every user and the copy kept for new users. Run it again."],
  [/0x800401F5/i, "winget could not start the uninstaller. The script now falls back to the program's own entry (Windows Installer), then removes its folder and entry. Run it again."],
  [/administrator rights were not given/i, "Windows asked for administrator rights and the answer was No (or the prompt was closed). Run it again and choose Yes."],
  [/property 'Sum'/i, "A bug in an older script (measuring disk activity); fixed. Run it again."],
  [/is running|in use|Close it/i, "Close the program (also in the system tray), then run it again."],
  [/not found by ID|does not find this install/i, "winget knows it under another name. The script now tries the listed name; otherwise uninstall it in Settings > Apps."],
  [/disk is full/i, "Make space on the disk first (see Leftovers and caches)."],
  [/still lists it for some user/i, "Sign in as that user and remove it in Settings > Apps."],
  [/restart/i, "Restart Windows to finish."],
];

/** One plain sentence: what to do about a failed step. */
export function adviceFor(result) {
  if (!result || result === "done" || /^dry run/.test(result)) return "";
  const hit = ADVICE.find(([re]) => re.test(result));
  return hit ? hit[1] : "Open the run's log (data/scripts) to see the program's own message, then try it again or remove it in Settings > Apps.";
}

const norm = (p) => String(p || "").toLowerCase().replace(/\\+$/, "");

/** The latest real (not dry) step that removed this folder or program: { at, step, run } or null. */
export function removedBy(item, runs = []) {
  const path = norm(item.installLocation || item.location || item.path);
  const name = String(item.name || "").toLowerCase();
  for (const run of runs) {
    if (run.dryRun) continue;
    for (const s of run.steps || []) {
      if (!s.ok || s.action === "update" || /^startup/.test(s.action || "") || /^Turn (off|on) at startup/.test(s.step || "")) continue;
      const sp = norm(s.path);
      if ((path && sp && (sp === path || path.startsWith(`${sp}\\`))) || (s.key && s.key === item.key) || (name && String(s.name).toLowerCase() === name)) return { at: run.at, step: s.step, run: run.id };
    }
  }
  return null;
}

/** Why a folder that the scan listed is gone now. */
export function goneReason(item, runs = []) {
  const by = removedBy(item, runs);
  if (by) return { by: "cleanup", text: `${by.step}, by the clean-up of ${new Date(by.at).toLocaleString()}.`, at: by.at };
  return { by: "other", text: "Removed outside App Inventory (by hand, by its own uninstaller or by another program) since the scan.", at: null };
}

/** Latest outcome per item key or name, for marking rows ("failed last time: …"). */
export function lastOutcomes(runs = []) {
  const out = new Map();
  for (const run of runs) for (const s of run.steps || []) {
    if (s.dry) continue;
    for (const k of [s.key, String(s.name || "").toLowerCase()].filter(Boolean)) if (!out.has(k)) out.set(k, { ...s, at: run.at, run: run.id });
  }
  return out;
}

/** Totals across runs, for the history head and the advice line. */
export function historySummary(runs = []) {
  const real = runs.filter((r) => !r.dryRun);
  const steps = real.flatMap((r) => r.steps);
  const failed = steps.filter((s) => !s.ok);
  // Failures not fixed by a later run of the same item.
  const latest = lastOutcomes(runs);
  const open = [...new Map([...latest.values()].filter((s) => !s.ok).map((s) => [s.step, s])).values()];
  return { runs: runs.length, real: real.length, dry: runs.length - real.length, done: steps.length - failed.length, failed: failed.length, open };
}
