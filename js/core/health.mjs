// Is this PC set up smartly? Checks read from a scan's hardware facts: BIOS age, memory speed against what the
// sticks are made for (XMP/EXPO), driver ages, disks (SSD or HDD, file system, when they were last optimised), free
// space, and what takes the space (programs, caches, leftovers per drive). Pure: no DOM, no Node.

const DAY = 86400000;
const days = (iso, now) => (iso ? Math.floor((now - Date.parse(iso)) / DAY) : null);
const ago = (d) => (d == null ? "unknown" : d < 60 ? `${d} days ago` : d < 730 ? `${Math.round(d / 30)} months ago` : `${(d / 365).toFixed(1)} years ago`);

/** The speed a memory stick is sold for, from its part number (CMK32GX4M2B3200C16 → 3200), or null. */
export function ratedSpeed(part) {
  const m = String(part || "").match(/(?:^|[^0-9])(2133|2400|2666|2800|2933|3000|3200|3333|3466|3600|3733|3866|4000|4133|4266|4400|4600|4800|5200|5600|6000|6200|6400|6600|6800|7200|7600|8000|8400)(?:[^0-9]|$)/);
  return m ? Number(m[1]) : null;
}

const DRIVER_CLASS = { DISPLAY: "Graphics", NET: "Network", SYSTEM: "Chipset and system", HDC: "Storage controller", SCSIADAPTER: "Storage controller", MEDIA: "Sound", BLUETOOTH: "Bluetooth", USB: "USB" };
export const driverClass = (c) => DRIVER_CLASS[String(c || "").toUpperCase()] || c || "Other";

/**
 * The checks, each { area, title, state: good|warn|bad|info, text, fix }. now: a timestamp (tests pass a fixed one).
 */
export function healthChecks(scan, now = Date.now()) {
  const h = scan?.hardware || {};
  const out = [];
  const add = (area, title, state, text, fix = "") => out.push({ area, title, state, text, fix });

  // BIOS: boards get fixes for stability, security and memory support for a few years.
  if (h.bios?.releaseDate) {
    const d = days(h.bios.releaseDate, now);
    const board = [h.board?.manufacturer, h.board?.product].filter(Boolean).join(" ");
    if (d > 730) add("bios", "BIOS", "warn", `Version ${h.bios.version || "?"} from ${h.bios.releaseDate} (${ago(d)}). Newer versions usually fix security, stability and memory problems.`, `Look up the newest BIOS for ${board || "the motherboard"} on the maker's support page and update it (with the PC on mains power).`);
    else add("bios", "BIOS", "good", `Version ${h.bios.version || "?"} from ${h.bios.releaseDate} (${ago(d)}).`);
  }

  // Memory: running slower than the sticks are made for means XMP (Intel) or EXPO (AMD) is off in the BIOS.
  const mem = h.memory || {};
  const parts = mem.parts || [];
  const rated = Math.max(0, ...parts.map((p) => ratedSpeed(p.part) || 0));
  const running = mem.configuredMHz || parts[0]?.configured || mem.speedMHz;
  if (running) {
    if (rated && running < rated - 50) add("memory", "Memory speed", "bad", `Runs at ${running} MHz, but the sticks (${parts.map((p) => p.part).filter(Boolean)[0] || "?"}) are made for ${rated} MHz: ${Math.round(100 * (rated - running) / rated)}% slower than they can be.`, `Turn on XMP (Intel) or EXPO/DOCP (AMD) in the BIOS memory settings, save and restart. Then scan again to check.`);
    else if (rated) add("memory", "Memory speed", "good", `Runs at ${running} MHz, the speed the sticks are made for (${rated} MHz).`);
    else add("memory", "Memory speed", "info", `Runs at ${running} MHz. The sticks' rated speed is not in their part number; compare with the maker's page.`);
  }
  if (parts.length === 1) add("memory", "Memory channels", "warn", "One memory stick: the processor's memory works at half its bandwidth.", "Add a second, identical stick (dual channel).");

  // Drivers: graphics and network drivers older than a year miss fixes; chipset drivers older than two years.
  for (const d of h.drivers || []) {
    const cls = String(d.class).toUpperCase();
    if (!["DISPLAY", "NET", "SYSTEM", "MEDIA"].includes(cls)) continue;
    const age = days(d.date, now);
    const limit = cls === "DISPLAY" ? 180 : cls === "NET" ? 365 : 730;
    const title = `${driverClass(cls)}: ${d.device}`;
    if (age != null && age > limit) add("drivers", title, "warn", `Driver ${d.version} by ${d.provider || "?"} from ${d.date} (${ago(age)}).`, cls === "DISPLAY" ? "Update it from the graphics maker's app or website (NVIDIA App, AMD Adrenalin, Intel Driver & Support Assistant)." : `Get the newest driver from ${d.maker || d.provider || "the maker"}'s support page (or the motherboard maker's page).`);
    else if (cls === "DISPLAY" || cls === "NET") add("drivers", title, "good", `Driver ${d.version} from ${d.date || "?"} (${ago(age)}).`);
  }

  // Disks: SSDs get TRIM (Windows does it weekly), hard disks need defragmenting; NTFS is the right file system.
  const st = h.storage || {};
  const vols = st.volumes || [];
  for (const v of vols) {
    const size = (h.volumes || []).find((x) => x.drive === v.drive);
    const label = `Drive ${v.drive}${size?.label ? ` (${size.label})` : ""}`;
    const media = v.media || "";
    const age = days(v.lastOptimized, now);
    if (v.fs && !/^(NTFS|ReFS)$/i.test(v.fs)) add("disks", label, "warn", `File system ${v.fs}: no permissions, no journal, and files over 4 GB fail on FAT32.`, "Fine for a USB stick; for an internal drive, back it up and format it as NTFS.");
    if (v.health && !/healthy/i.test(v.health)) add("disks", label, "bad", `Windows reports the volume as ${v.health}.`, "Back up now, then run chkdsk and check the disk's SMART data (CrystalDiskInfo).");
    const kind = /ssd/i.test(media) ? "SSD" : /hdd/i.test(media) ? "hard disk" : "disk";
    const limit = kind === "SSD" ? 35 : 30;
    if (age == null) add("disks", label, kind === "hard disk" ? "warn" : "info", `${v.fs || "?"} on ${kind}. No optimisation recorded in Windows' log.`, kind === "hard disk" ? "Open Optimize Drives (dfrgui), pick the drive, press Analyze, then Optimize. Fragmentation can only be measured with administrator rights." : "Optimize Drives (dfrgui) shows when it last ran TRIM.");
    else if (age > limit) add("disks", label, "warn", `${v.fs} on ${kind}. Last optimised ${ago(age)}.`, `Open Optimize Drives (dfrgui) and optimise it${kind === "hard disk" ? " (defragment)" : " (TRIM)"}; make sure the weekly schedule is on.`);
    else add("disks", label, "good", `${v.fs} on ${kind}. Last optimised ${ago(age)}.`);
  }
  if (st.optimizeTask && !/ready|running/i.test(st.optimizeTask.state || "")) add("disks", "Weekly optimisation", "warn", `Windows' scheduled optimisation is ${st.optimizeTask.state}.`, "Turn it on in Optimize Drives > Change settings.");
  else if (st.optimizeTask?.lastRun) add("disks", "Weekly optimisation", "good", `On; last ran ${ago(days(st.optimizeTask.lastRun, now))}.`);
  for (const p of st.physical || []) if (p.health && !/healthy/i.test(p.health)) add("disks", p.name, "bad", `Windows reports the disk as ${p.health}.`, "Back up now and replace the disk.");

  // Free space: under 10% slows Windows down and stops updates.
  for (const v of h.volumes || []) {
    if (!v.totalGB) continue;
    const pct = Math.round(100 * v.freeGB / v.totalGB);
    if (pct < 10) add("space", `Drive ${v.drive} space`, "bad", `${v.freeGB} GB free (${pct}%).`, "Clear caches and leftovers in Clean up, or move games and media to another drive.");
    else if (pct < 20) add("space", `Drive ${v.drive} space`, "warn", `${v.freeGB} GB free (${pct}%).`, "Keep at least 15–20% free, especially on the Windows drive.");
  }
  return out;
}

/** What takes the space on each drive, from the scan: installed programs, caches, leftovers, folders to check. */
export function storageBreakdown(scan, apps = [], candidates = []) {
  const vols = (scan?.hardware?.volumes || []).map((v) => ({ drive: v.drive.toUpperCase(), label: v.label, total: v.totalGB * 1024 ** 3, free: v.freeGB * 1024 ** 3, programs: 0, caches: 0, leftovers: 0, check: 0 }));
  const on = (p) => vols.find((v) => String(p || "").toUpperCase().startsWith(v.drive));
  for (const a of apps) { const v = on(a.location); if (v && a.sizeBytes) v.programs += a.sizeBytes; }
  for (const c of candidates) {
    if (c.gone || !c.sizeBytes) continue;
    const v = on(c.installLocation);
    if (!v) continue;
    const adv = c.about?.advice;
    if (adv === "cache") v.caches += c.sizeBytes;
    else if (adv === "leftover" || c.activity === "remnant") v.leftovers += c.sizeBytes;
    else v.check += c.sizeBytes;
  }
  for (const v of vols) v.other = Math.max(0, v.total - v.free - v.programs - v.caches - v.leftovers - v.check);
  return vols;
}
