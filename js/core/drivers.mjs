// What to do about each driver and the BIOS, worked out the same way for any PC (rules/drivers.json holds the vendor
// knowledge; nothing here names a device). For every driver:
//   1. Windows Update offers a newer one (scan: driverUpdates)        -> scripted: the script installs it
//   2. the vendor's rule: its newest known release and its package     -> compare versions: up to date or update
//   3. the vendor's tool or package on winget                         -> scripted: the script installs or updates it
//   4. the vendor's download page, the motherboard's support page     -> links, with the exact steps
//   5. nothing known                                                  -> a search for the device, and how to find its maker
// Pure: no DOM, no Node.

const rx = (s) => (s ? new RegExp(s, "i") : null);
const fill = (tpl, v) => String(tpl || "").replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String(v[k] || "").toLowerCase()));

/** Compares dotted versions: -1, 0 or 1 (missing parts count as 0); null when either is not a version. */
export function cmpVersion(a, b) {
  const pa = String(a || "").match(/\d+/g), pb = String(b || "").match(/\d+/g);
  if (!pa || !pb) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number(pa[i] || 0), y = Number(pb[i] || 0);
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** NVIDIA's driver file version 32.0.16.2124 is release 621.24 (the last five digits). */
export function nvidiaRelease(v) {
  const d = String(v || "").replace(/\D/g, "").slice(-5);
  return d.length === 5 ? `${d.slice(0, 3)}.${d.slice(3)}` : "";
}

/** The rule for a driver, or null. */
export function vendorFor(d, rules) {
  for (const v of rules?.vendors || []) {
    const m = v.match || {};
    if (m.provider && !rx(m.provider).test(`${d.provider || ""}`) && !rx(m.provider).test(`${d.maker || ""}`)) continue;
    if (m.class && !rx(m.class).test(d.class || "")) continue;
    if (m.device && !rx(m.device).test(d.device || "")) continue;
    return v;
  }
  return null;
}

/** The board's rule ({ vendor, support, flash, memory, ... }) and its model, or null. */
export function boardFor(hardware, rules) {
  const maker = `${hardware?.board?.manufacturer || ""} ${hardware?.computer?.manufacturer || ""}`.trim();
  const rule = (rules?.boards || []).find((b) => rx(b.match).test(hardware?.board?.manufacturer || "") || rx(b.match).test(hardware?.computer?.manufacturer || ""));
  if (!rule) return null;
  const model = hardware?.board?.product || hardware?.computer?.model || "";
  return { ...rule, model, maker, supportUrl: fill(rule.support, { model }), driversUrl: rule.drivers ? fill(rule.drivers, { model }) : fill(rule.support, { model }) };
}

/** The board's chipset (X570, B650, ...) from its model name, for chipset driver pages. */
export function chipsetOf(hardware, rules) {
  const model = hardware?.board?.product || "";
  return (rules?.chipsets || []).find((c) => rx(c.match).test(model))?.name || "";
}

/** A Windows Update offer for this driver: same class and maker, or its device name in the offer's title. */
function offerFor(d, offers) {
  const name = String(d.device || "").toLowerCase();
  return offers.find((o) => (name && String(o.title || "").toLowerCase().includes(name)) || (o.model && String(o.model).toLowerCase() === name)) || null;
}

/**
 * The plan for one driver: { status: update|ok|unknown|redundant, installed, latest, latestSrc, why, steps: [{ kind,
 * label, url?, wingetId?, offerId? }], scriptable, vendor }. ctx: { rules, hardware, apps, offers, now }.
 */
export function resolveDriver(d, ctx) {
  const { rules, hardware, apps = [], offers = [], now = Date.now() } = ctx;
  const v = vendorFor(d, rules);
  const board = boardFor(hardware, rules);
  const steps = [];
  let status = "unknown", latest = null, installed = d.version, why = "";

  // 1. Windows Update.
  const offer = offerFor(d, offers);
  if (offer) { steps.push({ kind: "windows-update", label: `Install from Windows Update: ${offer.title}`, offerId: offer.id }); status = "update"; why = `Windows Update offers a newer driver (${offer.date || "date unknown"}).`; }

  // 1b. The Microsoft Update Catalog's newest driver for this hardware (read at the scan), against the driver version.
  const cat = (ctx.catalog || []).find((x) => x.hardwareId === d.hardwareId);
  if (cat && status !== "update") {
    const c = cmpVersion(d.version, cat.version);
    if (c === -1) { status = "update"; latest = { version: cat.version, date: "", src: `https://www.catalog.update.microsoft.com/Search.aspx?q=${encodeURIComponent(cat.query || d.hardwareId)}`, checked: "at the scan", title: cat.title }; why = `The Microsoft Update Catalog has ${cat.title}, newer than ${d.version}.`; }
    else if (c != null) { status = "ok"; why = `Up to date with the Microsoft Update Catalog (newest there: ${cat.version}).`; latest = { version: cat.version, date: "", src: `https://www.catalog.update.microsoft.com/Search.aspx?q=${encodeURIComponent(cat.query || d.hardwareId)}`, checked: "at the scan" }; }
  }
  if (d.hardwareId && d.inf) steps.push({ kind: "best", label: "Update: Windows Update, then the Update Catalog, then the vendor's tool", inf: d.inf });
  // 2. The newest known release, compared with the installed package (or the driver's own version).
  if (v) {
    const chipset = chipsetOf(hardware, rules);
    latest = v.latestBy === "chipset" ? v.latestPerChipset?.[chipset] || null : v.latest || null;
    const pkg = v.package ? apps.find((a) => rx(v.package).test(a.name || "")) : null;
    if (pkg?.version) installed = pkg.version;
    else if (v.versionFrom === "nvidia") installed = nvidiaRelease(d.version) || d.version;
    if (latest && status !== "update") {
      const c = cmpVersion(installed, latest.version);
      if (c === -1) { status = "update"; why = `${latest.version} (${latest.date}) is newer than ${installed}.`; }
      else if (c != null) { status = "ok"; why = `Up to date: ${installed} is the newest release (${latest.version}, ${latest.date}).`; }
    }
    // The driver comes with a program the list already checks (its winget package): its update status decides.
    const app = v.winget && apps.find((a) => a.wingetId && a.wingetId.toLowerCase() === v.winget.id.toLowerCase());
    if (app && status === "unknown") {
      if (app.latest && cmpVersion(app.version, app.latest) === -1) { status = "update"; why = `Comes with ${app.name}: ${app.latest} is newer than ${app.version}.`; latest = { version: app.latest, date: "", src: "", checked: "" }; }
      else if (app.latest || app.latestStatus === "current") { status = "ok"; why = `Comes with ${app.name} ${app.version}, which is up to date.`; }
    }
    // A driver that only comes with a program, while that program is not installed: left over.
    if (v.comesWith && !apps.some((a) => rx(v.comesWith).test(a.name || ""))) { status = "redundant"; why = `It comes with ${v.comesWith.split("|")[0]}, which is not installed: a leftover driver. Remove it in Device Manager (right-click > Uninstall device, tick Attempt to remove the driver).`; }
    if (v.bundledWith) { status = status === "unknown" ? "ok" : status; why ||= v.steps; }
    if (v.redundantIfOlderThanYears && d.date && now - Date.parse(d.date) > v.redundantIfOlderThanYears * 365 * 86400000) { status = "redundant"; why = `Driver from ${d.date}: probably not used any more.`; }

    // 3 and 4: the vendor's ways, in the rule's order.
    for (const how of v.how || []) {
      if (how === "winget" && v.winget) steps.push({ kind: "winget", label: `Install or update ${v.winget.name} with winget`, wingetId: v.winget.id });
      if (how === "page" && (v.pageByChipset?.[chipset] || v.page)) steps.push({ kind: "page", label: `${v.vendor} download page`, url: v.pageByChipset?.[chipset] || v.page });
      if (how === "board" && board) steps.push({ kind: "board", label: `${board.vendor} ${board.model} driver downloads`, url: board.driversUrl });
    }
    if (v.tool?.url) steps.push({ kind: "page", label: v.tool.name, url: v.tool.url });
  } else {
    // 5. Unknown vendor: Windows Update, the board, a search.
    if (board) steps.push({ kind: "board", label: `${board.vendor} ${board.model} driver downloads`, url: board.driversUrl });
    steps.push({ kind: "search", label: "Search for its driver", url: fill(rules?.fallback?.search || "https://duckduckgo.com/?q={query}", { query: `${d.device} ${d.provider || ""} driver download` }) });
  }
  if (status === "unknown") {
    const age = d.date ? Math.floor((now - Date.parse(d.date)) / 86400000) : null;
    why = latest ? why : `No newest version known for it${age != null ? `; the installed one is ${age} days old` : ""}. ${v?.steps || rules?.fallback?.steps || ""}`.trim();
  }
  return { device: d.device, class: d.class, vendor: v?.vendor || d.provider || "", what: v?.what || "", status, installed, latest, why, steps, scriptable: steps.some((s) => ["windows-update", "winget", "best"].includes(s.kind)), howTo: v?.steps || rules?.fallback?.steps || "" };
}

/** Every driver resolved, worst first, with one row per vendor tool to install (tools often cover many drivers). */
export function resolveDrivers(scan, rules, apps = [], now = Date.now()) {
  const hardware = scan?.hardware || {};
  const offers = scan?.driverUpdates?.offers || [];
  const order = { update: 0, redundant: 1, unknown: 2, ok: 3 };
  const catalog = scan?.driverUpdates?.catalog || [];
  return (hardware.drivers || []).map((d) => ({ ...d, plan: resolveDriver(d, { rules, hardware, apps, offers, catalog, now }) })).sort((a, b) => order[a.plan.status] - order[b.plan.status] || String(a.device).localeCompare(b.device));
}

/** The BIOS: { status, installed, latest, page, enter, flash, memory, vendor, model }. */
export function resolveBios(hardware, rules) {
  const board = boardFor(hardware, rules);
  const installed = hardware?.bios?.version || "";
  if (!board) return { status: "unknown", installed, why: "The PC's maker is not in the database: look up its support page by the model name.", steps: [] };
  const latest = board.latest?.[board.model] || null;
  const c = latest ? cmpVersion(installed, latest.version) : null;
  const cpu = /intel/i.test(hardware?.cpu?.name || "") ? "Intel" : "AMD";
  return {
    status: c === -1 ? "update" : c != null ? "ok" : "unknown", installed, latest, vendor: board.vendor, model: board.model,
    page: board.supportUrl, enter: board.enter || "", flash: board.flash || "", memory: board.memory?.[cpu] || "", tool: board.winget || null,
    why: c === -1 ? `BIOS ${latest.version} (${latest.date}) is newer than ${installed}.` : c != null ? `Up to date: ${installed} is the newest BIOS (${latest.date}).` : `The newest BIOS for ${board.model} is not in the database yet: compare on the support page.`,
  };
}
