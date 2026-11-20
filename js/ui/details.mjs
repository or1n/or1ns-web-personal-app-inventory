// Scan details: whether the PC is set up smartly (health checks), the computer and its hardware as cards, what takes
// the space on each drive, then device drivers, every source the scan read, services and drivers, and what starts
// with Windows (with a switch to turn each off or on), each a panel that opens and closes, with sortable tables.
import { esc, badge, fmt } from "/shared/js/kit.mjs";
import { CHEV } from "/shared/js/ui.mjs";
import { fmtBytes } from "../core/names.mjs";
import { healthChecks, storageBreakdown, driverClass, ratedSpeed } from "../core/health.mjs";
import { resolveDrivers, resolveBios } from "../core/drivers.mjs";
import { startupKey, startupApproved } from "../core/cleanup.mjs";
import { pathHtml } from "./cells.mjs";
import { sortableTable } from "./table.mjs";

const row = (k, v, tip = "") => `<div${tip ? ` title="${esc(tip)}"` : ""}><dt>${esc(k)}</dt><dd>${esc(v || "—")}</dd></div>`;
const card = (title, body, cls = "") => `<section class="spec-card${cls}"><h3 class="spec-card__title">${esc(title)}</h3><dl class="spec">${body}</dl></section>`;
const TONE = { good: "good", warn: "warn", bad: "bad", info: "info" };
const LABEL = { good: "OK", warn: "Improve", bad: "Fix", info: "Note" };
const AREA = { bios: "BIOS", memory: "Memory", drivers: "Drivers", disks: "Disks", space: "Free space" };

/** The health checks as a list, worst first, grouped by area. */
function healthHtml(checks) {
  if (!checks.length) return `<p class="muted">Scan again to check BIOS, memory, drivers and disks (this profile is from an older scan).</p>`;
  const order = { bad: 0, warn: 1, info: 2, good: 3 };
  const sorted = [...checks].sort((a, b) => order[a.state] - order[b.state]);
  return `<ul class="health">${sorted.map((c) => `<li class="health__item health__item--${c.state}">
    <div class="health__head">${badge(LABEL[c.state], TONE[c.state])}<span class="xs muted">${esc(AREA[c.area] || c.area)}</span><strong>${esc(c.title)}</strong></div>
    <p class="health__text">${esc(c.text)}</p>${c.fix ? `<p class="health__fix xs"><span class="about__label">What to do:</span> ${esc(c.fix)}</p>` : ""}</li>`).join("")}</ul>`;
}

/** One bar per drive: programs, caches, leftovers, folders to check, everything else, free. */
function storageHtml(vols) {
  if (!vols.length) return "";
  const seg = (cls, bytes, total, what) => (bytes > 0 ? `<span class="stack-bar__seg stack-bar__seg--${cls}" style="width:${Math.max(0.5, 100 * bytes / total).toFixed(2)}%" title="${esc(`${what}: ${fmtBytes(bytes)}`)}"></span>` : "");
  return `<div class="drives">${vols.map((v) => `<div class="drive">
    <div class="drive__head"><strong>${esc(v.drive)}</strong> ${esc(v.label || "")} <span class="muted xs">${esc(fmtBytes(v.free))} free of ${esc(fmtBytes(v.total))}</span></div>
    <div class="stack-bar">${seg("programs", v.programs, v.total, "Installed programs")}${seg("caches", v.caches, v.total, "Caches")}${seg("leftovers", v.leftovers, v.total, "Leftovers")}${seg("check", v.check, v.total, "Folders to check")}${seg("other", v.other, v.total, "Everything else (Windows, your files, games outside program folders)")}${seg("free", v.free, v.total, "Free")}</div>
    <div class="drive__legend xs">${[["programs", "Programs", v.programs], ["caches", "Caches", v.caches], ["leftovers", "Leftovers", v.leftovers], ["check", "Check first", v.check], ["other", "Other", v.other], ["free", "Free", v.free]].filter((x) => x[2] > 0).map(([c, l, b]) => `<span><i class="dot dot--${c}"></i>${l} ${esc(fmtBytes(b))}</span>`).join("")}</div>
  </div>`).join("")}</div>`;
}

/** Hardware and computer facts, grouped in cards. */
function specHtml(s, vols) {
  const h = s.hardware || {};
  const gpus = (h.gpus || []).map((g) => `${g.name}${g.driverVersion ? ` · driver ${g.driverVersion}${g.driverDate ? ` (${g.driverDate})` : ""}` : ""}`);
  const phys = h.storage?.physical || [];
  const disks = phys.length ? phys.map((d) => `${d.name} · ${d.sizeGB} GB · ${d.media || "?"} · ${d.bus || ""}`) : (h.disks || []).map((d) => `${d.model} · ${d.sizeGB} GB${d.media ? ` · ${d.media}` : ""}`);
  const net = (h.network || []).map((n) => `${n.description}${n.ipv4 ? ` (${n.ipv4})` : ""}`);
  const mem = h.memory || {};
  const rated = Math.max(0, ...(mem.parts || []).map((p) => ratedSpeed(p.part) || 0));
  const memText = mem.totalGB ? `${mem.totalGB} GB in ${mem.sticks} stick(s)` : "";
  const speed = (mem.configuredMHz || mem.speedMHz) ? `${mem.configuredMHz || mem.speedMHz} MHz now${rated ? `, made for ${rated} MHz` : ""}` : "";
  const sticks = (mem.parts || []).map((p) => `${p.slot}: ${p.maker} ${p.part} · ${p.gb} GB`);
  const vol = (h.storage?.volumes || []).map((v) => `${v.drive} ${v.fs || "?"} on ${v.media || "?"}${v.lastOptimized ? ` · optimised ${v.lastOptimized.slice(0, 10)}` : ""}`);
  return `<div class="spec-grid">
    ${card("This PC", `${row("Profile name", s.machine)}${row("Computer name", s.computerName)}${row("User", s.user)}${row("Domain", h.computer?.domain)}${row("Computer", [h.computer?.manufacturer, h.computer?.model].filter(Boolean).join(" "))}${row("Motherboard", [h.board?.manufacturer, h.board?.product].filter(Boolean).join(" "))}${row("BIOS", h.bios?.version ? `${h.bios.version} (${h.bios.releaseDate || "date unknown"})` : "")}`)}
    ${card("Processor and memory", `${row("Processor", h.cpu?.name)}${row("Cores and threads", h.cpu?.cores ? `${h.cpu.cores} cores, ${h.cpu.threads} threads${h.cpu.maxMHz ? `, up to ${h.cpu.maxMHz} MHz` : ""}` : "")}${row("Memory", memText)}${row("Memory speed", speed, "Now: the speed set in the BIOS. Made for: read from the sticks' part number (XMP/EXPO).")}${sticks.map((t, i) => row(i ? "" : "Sticks", t)).join("")}`)}
    ${card("Graphics and network", `${gpus.map((g, i) => row(i ? "" : "Graphics", g)).join("") || row("Graphics", "")}${net.map((n, i) => row(i ? "" : "Network", n)).join("") || row("Network", "")}`)}
    ${card("Windows", `${row("Windows", h.windows ? `${h.windows.caption} ${h.windows.displayVersion || ""}` : "")}${row("Build", h.windows?.build)}${row("Installed", h.windows?.installDate)}${row("Last start", h.windows?.lastBoot)}${row("Time zone", h.timeZone)}${row("PowerShell", h.powershell)}${row("winget", s.wingetOk ? (s.wingetVersion || "available") : "not found")}${row("Scanned", s.scannedAt ? new Date(s.scannedAt).toLocaleString() : "")}`)}
    ${card("Storage", `${disks.map((d, i) => row(i ? "" : "Disks", d)).join("") || row("Disks", "")}${vol.map((d, i) => row(i ? "" : "Volumes", d)).join("")}<div class="spec__wide"><dt>What takes the space</dt><dd>${storageHtml(vols) || "—"}</dd></div>`, " spec-card--wide")}
  </div>`;
}

/** The BIOS: installed and newest, how to flash it, how to enter it, and where the memory profile is. */
function biosHtml(b, h) {
  const mem = h.memory || {};
  const rated = Math.max(0, ...(mem.parts || []).map((p) => ratedSpeed(p.part) || 0));
  const slow = rated && (mem.configuredMHz || mem.speedMHz) < rated - 50;
  const li = (k, v) => (v ? `<li><span class="about__label">${esc(k)}:</span> ${esc(v)}</li>` : "");
  return `<div class="bios">
    <p>${badge(b.status === "update" ? "Update" : b.status === "ok" ? "Latest" : "Check", b.status === "update" ? "warn" : b.status === "ok" ? "good" : "muted")} BIOS <strong>${esc(b.installed || "?")}</strong>${h.bios?.releaseDate ? ` (${esc(h.bios.releaseDate)})` : ""}. ${esc(b.why)}${b.latest?.src ? ` <a href="${esc(b.latest.src)}" target="_blank" rel="noopener">Source</a>${b.latest.note ? ` · ${esc(b.latest.note)}` : ""}` : ""}</p>
    <ol class="steps">
      ${b.page ? `<li><span class="about__label">Download:</span> <a href="${esc(b.page)}" target="_blank" rel="noopener">${esc(b.vendor)} support page for ${esc(b.model)}</a></li>` : ""}
      ${li("Enter the BIOS", b.enter)}${li("Install it", b.flash)}
      ${slow ? `<li><span class="about__label">Memory runs at ${esc(mem.configuredMHz || mem.speedMHz)} MHz, made for ${rated} MHz:</span> ${esc(b.memory || "turn on the memory profile (XMP or EXPO) in the BIOS.")}</li>` : li("Memory profile (XMP/EXPO)", b.memory)}
    </ol>
    <p class="xs muted">A BIOS cannot be updated from a script safely: it is flashed from the BIOS itself. Do not switch off while it flashes; your BIOS settings (also the memory profile) go back to defaults afterwards, so set the memory profile again.</p>
  </div>`;
}

/** A panel that opens and closes, with a count in its head. */
const panel = (id, title, count, sub, body, open = false) => `<details class="tile-surface panel sub-panel" id="${id}"${open ? " open" : ""}>
  <summary class="tile__head panel__head" title="Open or close: ${esc(title)}">${CHEV}<div class="panel__title"><h3 class="tile__title">${esc(title)} <span class="panel__count">${esc(count)}</span></h3><p class="tile__sub">${esc(sub)}</p></div></summary>
  <div class="tile__body">${body}</div></details>`;

const STATE_TONE = { running: "good", stopped: "muted", paused: "warn" };
const stateBadge = (x) => (x ? badge(x, STATE_TONE[String(x).toLowerCase()] || "info") : `<span class="muted">—</span>`);
const DAY = 86400000;
const dateCell = (d, oldDays = 730) => (d ? `<span class="${Date.now() - Date.parse(d) > oldDays * DAY ? "date--old" : ""}" title="${Date.now() - Date.parse(d) > oldDays * DAY ? "Older than two years: look for a newer version." : ""}">${esc(d)}</span>` : `<span class="muted">—</span>`);

/**
 * Renders the details into `host` for one scan. sort: per-table state. extra: { apps, candidates } of the built scan
 * (for what takes the space).
 */
export function renderDetails(host, scan, sort = {}, extra = {}) {
  if (!scan) { host.innerHTML = `<p class="empty">Scan this PC or open a profile to see its details.</p>`; return; }
  const sources = scan.sources || [];
  const total = sources.reduce((t, x) => t + (Number(x.count) || 0), 0);
  const svc = (scan.services || []).filter((x) => x.path && !/^[a-z]:\\windows\\/i.test(x.path));
  const startup = scan.startup || [];
  const drivers = scan.hardware?.drivers || [];
  const checks = healthChecks(scan);
  const vols = storageBreakdown(scan, extra.apps || [], extra.candidates || []);
  const sourcesTable = sources.length ? sortableTable({
    id: "d-sources", rows: sources, sort: sort["d-sources"], minWidth: 700, caption: "Sources the scan read",
    columns: [
      { key: "label", label: "Source", width: "28%", sort: (x) => x.label, tip: "What the scan read.", cell: (x) => `<strong>${esc(x.label)}</strong>` },
      { key: "count", label: "Items", width: "16%", sort: (x) => Number(x.count) || 0, tip: "How many items it found, and their share of everything found.", cell: (x) => `<span class="size-val">${fmt(x.count, 0)}</span><span class="share" title="${total ? Math.round(100 * x.count / total) : 0}% of all items"><span style="width:${total ? Math.max(2, Math.round(100 * x.count / total)) : 0}%"></span></span>` },
      { key: "where", label: "Where it was looked for", width: "56%", sort: (x) => x.where, tip: "The registry keys, folders or commands it read.", cell: (x) => `<span class="xs">${esc(x.where)}</span>` },
    ],
  }) : `<p class="muted">This profile was scanned before source details were recorded. Scan again to see them.</p>`;
  const running = svc.filter((x) => /running/i.test(x.state || "")).length;
  const svcTable = sortableTable({
    id: "d-services", rows: svc.slice(0, 600), sort: sort["d-services"], minWidth: 1150, caption: "Services and drivers", empty: "No third-party services or drivers were found in this scan.",
    columns: [
      { key: "name", label: "Service or driver", width: "21%", sort: (x) => x.displayName || x.name, tip: "Its name, and its short name in Windows.", cell: (x) => `<strong>${esc(x.displayName || x.name)}</strong><div class="xs muted mono">${esc(x.name)}</div>` },
      { key: "company", label: "Company", width: "12%", sort: (x) => x.company || "", tip: "The company written in its program file.", cell: (x) => esc(x.company || "—") },
      { key: "kind", label: "Kind", width: "7%", sort: (x) => x.kind, tip: "A Windows service or a driver.", cell: (x) => esc(x.kind) },
      { key: "version", label: "Version", width: "10%", sort: (x) => x.version || "", tip: "The version written in its program file.", cell: (x) => `<span class="mono xs">${esc(x.version || "—")}</span>` },
      { key: "installed", label: "Installed on", width: "9%", sort: (x) => x.installed || "", tip: "When its program file was put on this PC (older than two years is marked).", cell: (x) => dateCell(x.installed) },
      { key: "state", label: "State", width: "8%", sort: (x) => x.state || "", tip: "Whether it runs now.", cell: (x) => stateBadge(x.state) },
      { key: "start", label: "Starts", width: "8%", sort: (x) => x.startMode || "", tip: "Auto: with Windows. Manual: when something needs it. Disabled: never.", cell: (x) => esc(x.startMode || "—") },
      { key: "path", label: "Program file", width: "25%", sort: (x) => x.path, tip: "The file Windows runs for it.", cell: (x) => pathHtml(x.path) },
    ],
  });
  const rules = extra.driverRules || { vendors: [], boards: [] };
  const resolved = resolveDrivers(scan, rules, extra.apps || []);
  const wu = scan.driverUpdates || null;
  const DSTATE = { update: ["Update", "warn"], ok: ["Latest", "good"], redundant: ["Not needed?", "info"], unknown: ["Check", "muted"] };
  const howCell = (x) => {
    const p = x.plan;
    const btns = p.steps.map((s) => s.kind === "best" ? `<button type="button" class="btn btn--sm${p.status === "update" ? "" : " btn--ghost"}" data-driver-key="driver:best:${esc(s.inf)}" data-driver-name="${esc(x.device)}" title="${esc(s.label)}. Installs only a newer version.">Update</button>`
      : s.kind === "windows-update" ? `<button type="button" class="btn btn--sm" data-driver-key="driver:wu:${esc(s.offerId)}" data-driver-name="${esc(x.device)}" title="Downloads and installs it from Windows Update, in a PowerShell window">Install</button>`
      : s.kind === "winget" ? `<button type="button" class="btn btn--sm btn--ghost" data-driver-key="driver:winget:${esc(s.wingetId)}" data-driver-name="${esc(s.label.replace(/^Install or update | with winget$/g, ""))}" title="${esc(s.label)}, in a PowerShell window">${esc(s.label.replace(/^Install or update (.*) with winget$/, "Get $1"))}</button>`
        : `<a class="xs" href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.url)}">${esc(s.label)}</a>`);
    return `<div class="how">${btns.join(" ")}</div>${p.howTo ? `<p class="xs muted how__text">${esc(p.howTo)}</p>` : ""}`;
  };
  const drvTable = sortableTable({
    id: "d-drivers", rows: resolved, sort: sort["d-drivers"], minWidth: 1250, caption: "Device drivers", empty: "This profile is from an older scan: scan again to see device drivers.",
    columns: [
      { key: "device", label: "Device", width: "20%", sort: (x) => x.device, tip: "The device the driver is for, its kind and who made the driver.", cell: (x) => `<strong>${esc(x.device)}</strong><div class="xs muted">${esc(driverClass(x.class))} · ${esc(x.provider || "?")}</div>` },
      { key: "status", label: "Status", width: "8%", sort: (x) => ({ update: 0, redundant: 1, unknown: 2, ok: 3 })[x.plan.status], tip: "Update: a newer one exists. Latest: up to date. Check: no newest version known, look on the page. Not needed?: very old, probably unused.", cell: (x) => badge(...DSTATE[x.plan.status]) },
      { key: "version", label: "Installed", width: "12%", sort: (x) => x.plan.installed || "", tip: "The installed version (the vendor's package version when it has one) and the driver's date.", cell: (x) => `<span class="mono xs">${esc(x.plan.installed || x.version || "—")}</span><div>${dateCell(x.date, String(x.class).toUpperCase() === "DISPLAY" ? 180 : 730)}</div>` },
      { key: "latest", label: "Latest", width: "12%", sort: (x) => x.plan.latest?.version || "", tip: "The newest release known, with its source and when it was checked (rules/drivers.json), or what Windows Update offers.", cell: (x) => (x.plan.latest ? `<span class="mono xs">${esc(x.plan.latest.version)}</span><div class="xs"><a href="${esc(x.plan.latest.src)}" target="_blank" rel="noopener" title="Checked ${esc(x.plan.latest.checked || "")}">${esc(x.plan.latest.date)}</a></div>` : `<span class="muted">?</span>`) },
      { key: "why", label: "Why", width: "20%", sort: (x) => x.plan.why, tip: "How the status was decided.", cell: (x) => `<span class="xs">${esc(x.plan.why)}</span>` },
      { key: "how", label: "How to update", width: "28%", tip: "Buttons run a script in a PowerShell window (Windows Update or the vendor's tool through winget); links open the right download page.", cell: howCell },
    ],
  });
  const bios = resolveBios(scan.hardware || {}, rules);
  const offers = wu?.offers || [];
  const updatable = resolved.filter((x) => x.hardwareId && x.inf);
  const allBtn = updatable.length ? `<div class="how drivers-all"><button type="button" class="btn btn--sm" data-drivers-all="${esc(updatable.map((x) => x.inf).join(","))}" title="One script: for every driver, Windows Update first, then the Microsoft Update Catalog (only versions newer than installed), then the vendor's tool. Works through a VPN.">Find and install the newest drivers (${updatable.length})</button><span class="xs muted">Windows Update → Microsoft Update Catalog → vendor tool. Only newer versions are installed; a restore point is made first.</span></div>` : "";
  const wuHtml = !wu ? `<p class="xs muted">Scan again to also ask Windows Update for newer drivers.</p>`
    : (wu.error || wu.onlineError) ? `<div class="notice"><strong>The Windows Update service cannot reach Microsoft</strong> (${esc(wu.onlineError || wu.error)}), usually because of a VPN. Not a problem: the newest versions come from the Microsoft Update Catalog website instead (${(wu.catalog || []).length} driver(s) checked there), which works through the VPN, and the update script uses it too.</div>`
      : offers.length ? `<div class="notice"><strong>Windows Update offers ${offers.length} newer driver(s):</strong> ${offers.map((o) => esc(o.title)).join("; ")} <button type="button" class="btn btn--sm" data-driver-key="driver:wu:all" data-driver-name="${offers.length} driver update(s)">Install all</button></div>`
        : `<p class="xs muted">Windows Update has no newer drivers for this PC (asked ${esc(String(wu.checkedAt || "").replace("T", " "))}).</p>`;
  const startTable = sortableTable({
    id: "d-startup", rows: startup, sort: sort["d-startup"], minWidth: 1000, caption: "Starts with Windows", empty: "Nothing starts with Windows, according to this scan.",
    columns: [
      { key: "name", label: "Name", width: "20%", sort: (x) => x.name, tip: "The name of the startup entry.", cell: (x) => `<strong>${esc(x.name)}</strong>` },
      { key: "on", label: "On or off", width: "10%", sort: (x) => (x.disabled ? 1 : 0), tip: "Whether it starts now (Task Manager's switch).", cell: (x) => (x.disabled ? badge("Off", "muted") : badge("On", "good")) },
      { key: "where", label: "Starts from", width: "16%", sort: (x) => x.where, tip: "Where Windows keeps it: a Run key in the registry, or a Startup folder (for you or for everyone).", cell: (x) => `<span class="xs">${esc(x.where)}</span>` },
      { key: "cmd", label: "Command or file", width: "40%", sort: (x) => x.command || x.path || "", tip: "What runs when you sign in.", cell: (x) => pathHtml(x.command || x.path || "") },
      { key: "act", label: "Change", width: "14%", tip: "Turns it off or on with a script, the way Task Manager does it: it stays installed and can be turned on again.", cell: (x) => (startupApproved(x) && "value" in x
        ? `<button type="button" class="btn btn--sm${x.disabled ? "" : " btn--ghost"}" data-startup-key="${esc(startupKey(x))}" data-startup-action="${x.disabled ? "startup-on" : "startup-off"}" data-startup-name="${esc(x.name)}" title="${x.disabled ? "Let it start with Windows again" : "Stop it starting with Windows (reversible)"}">${x.disabled ? "Turn on" : "Turn off"}</button>`
        : `<span class="xs muted" title="Scan again to switch it here, or use Task Manager > Startup apps.">Scan again</span>`) },
    ],
  });
  const wasOpen = new Set([...host.querySelectorAll?.("details.sub-panel[open]") || []].map((d) => d.id));
  const fix = checks.filter((c) => c.state === "bad" || c.state === "warn").length;
  const on = startup.filter((x) => !x.disabled).length;
  host.innerHTML = `
    ${panel("d-health-panel", "Is this PC set up smartly?", fix ? `${fix} to improve` : "all fine", "BIOS, memory speed, drivers, disks and free space, with what to do.", healthHtml(checks), true)}
    ${panel("d-bios-panel", "BIOS and memory settings", bios.status === "update" ? "update available" : bios.status === "ok" ? "up to date" : "check", `${bios.vendor || "The PC's maker"} ${bios.model || ""}: the newest BIOS, how to install it, and where the memory profile (XMP/EXPO) is.`, biosHtml(bios, scan.hardware || {}), bios.status === "update" || checks.some((c) => c.area === "memory" && c.state === "bad"))}
    ${specHtml(scan, vols)}
    <div class="stack details-panels">
      ${panel("d-drivers-panel", "Device drivers", `${drivers.length} · ${resolved.filter((x) => x.plan.status === "update").length} to update`, "Every driver that is not Windows' own: installed and newest version, why, and how to update it (scripted where it can be, otherwise the exact page and steps).", `${allBtn}${wuHtml}${drvTable}`, resolved.some((x) => x.plan.status === "update"))}
      ${panel("d-services-panel", "Services and drivers", `${svc.length} · ${running} running`, "Programs outside the Windows folder that Windows runs as a service or a driver, with version and install date. Windows' own services are left out.", svcTable)}
      ${panel("d-startup-panel", "Starts with Windows", `${startup.length} · ${on} on`, "What starts when you sign in. Turn off opens a script in a PowerShell window that flips Task Manager's switch (reversible).", startTable)}
      ${panel("d-sources-panel", "Sources the scan read", `${sources.length} · ${fmt(total, 0)} items`, "Every place the scan looked, how much it found there, and where exactly.", sourcesTable)}
    </div>`;
  for (const id of wasOpen) { const d = host.querySelector?.(`#${id}`); if (d) d.open = true; }
}
