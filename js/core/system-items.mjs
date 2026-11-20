// What a third-party service or driver is, and what turning it off or removing it does. Works for any item: the scan
// gives Windows' own description, the file's description, product, maker and signer, sizes and whether its device is
// connected; rules/system-items.json adds what is known about specific items (kind, owner program). Pure: no DOM, no Node.

const re = (s) => { try { return s ? new RegExp(s, "i") : null; } catch { return null; } };

/** The first database entry whose patterns all match the item. */
export function matchEntry(item, db = {}) {
  for (const e of db.entries || []) {
    const m = e.match || {};
    const tests = [[m.name, [item.name, item.displayName, item.device]], [m.file, [item.path, item.sysFile]], [m.inf, [item.originalInf]]].filter(([p]) => p);
    if (tests.length && tests.every(([p, vals]) => vals.some((v) => v && re(p)?.test(v)))) return e;
  }
  return null;
}

/** Guesses the kind from the scan when the database has no entry (names and descriptions say a lot). */
export function guessKind(item) {
  const t = `${item.name || ""} ${item.displayName || ""} ${item.device || ""} ${item.about || ""} ${item.fileDescription || ""}`.toLowerCase();
  if (/update|updater/.test(t)) return "updater";
  if (/licen[cs]|flexnet|activation/.test(t)) return "license";
  if (/anti.?cheat|game ?guard|security service|easyanticheat|battleye/.test(t)) return "anticheat";
  if (/vpn|tunnel|wireguard|openvpn|tap-/.test(t)) return "vpn";
  if (/telemetry|survey|usage|diagnostic|crash ?report/.test(t)) return "telemetry";
  if (/virtual/.test(t)) return "driver-virtual";
  if (item.kind === "driver" || item.device) return "driver-core";
  return "helper";
}

/**
 * The description of one driver or service: what it is, which program it belongs to (installed or not), what turning
 * it off changes, a verdict (keep, optional, leftover) and the facts it was decided from.
 * item: a scan service or driver; apps: the installed programs (name, location, activity).
 */
export function describeSystemItem(item, db = {}, apps = [], research = {}) {
  const e = matchEntry(item, db);
  const r = e ? null : research[researchKey(item)];
  const found = r && !r.none ? r : null;
  const kind = e?.kind || guessKind(item);
  const k = db.kinds?.[kind] || { label: kind, off: "", verdict: "optional" };
  const live = apps.filter((a) => a.activity !== "remnant" && !a.isFolder);
  // The owner program: the database's pattern, else the program whose folder holds the file, else one named like its product.
  const file = String(item.path || item.sysFile || "").toLowerCase();
  const inFolder = live.find((a) => a.location && file.startsWith(`${a.location.toLowerCase().replace(/\\+$/, "")}\\`));
  const ownerRe = re(e?.owner);
  const byRule = ownerRe ? live.find((a) => ownerRe.test(a.name)) : null;
  const product = (item.product || "").trim();
  const byProduct = product && product.length > 3 ? live.find((a) => a.name.toLowerCase().includes(product.toLowerCase()) || product.toLowerCase().includes(a.name.toLowerCase())) : null;
  const owner = inFolder || byRule || byProduct || null;
  const ownerKnown = !!(e?.owner || product);
  let verdict = e?.verdict || k.verdict || "optional";
  if (verdict === "needed-by-owner") verdict = owner ? "keep" : ownerKnown ? "leftover" : "check";
  else if (!owner && ownerKnown && kind !== "security" && kind !== "platform" && kind !== "driver-core") verdict = "leftover";
  if (item.device && item.present === false) verdict = verdict === "keep" ? "check" : "leftover";
  const what = e?.what || item.about || item.fileDescription || item.description || (product ? `Part of ${product}.` : "") || (found ? found.description.split(/(?<=\.)\s/)[0] : "");  const facts = [];
  facts.push(...[
    item.about && e?.what && item.about !== e.what ? `Windows says: ${item.about}` : "",
    item.fileDescription && item.fileDescription !== what ? `File: ${item.fileDescription}` : "",
    product ? `Product: ${product}` : "",
    item.company || item.provider ? `Maker: ${item.company || item.provider}` : "",
    item.signer ? `Signed by: ${item.signer}` : "Not signed",
    item.account ? `Runs as: ${item.account}` : "",
    item.dependents?.length ? `Needed by: ${item.dependents.join(", ")}` : "",
    item.device ? (item.present === false ? "Device not connected now" : item.deviceStatus ? `Device: ${item.deviceStatus}${item.errorCode ? ` (code ${item.errorCode})` : ""}` : "") : "",
    item.originalInf ? `Package: ${item.originalInf}` : "",
  ].filter(Boolean));
  if (found?.description && !what.includes(found.description.slice(0, 40))) facts.unshift(`${found.source}: ${found.description.slice(0, 220)}${found.description.length > 220 ? "…" : ""}`);
  const ownerText = owner ? `Comes with ${owner.name} (installed).` : e?.owner || product ? `Comes with ${product || e.owner.split("|")[0].replace(/\\/g, "")}, which is not installed.` : "";
  return { kind, kindLabel: k.label, what, owner: owner?.name || "", ownerText, verdict, off: k.off, facts, known: !!e, researched: !!found, src: e?.src || found?.homepage || "" };
}

/** The key a looked-up item is cached under in data/system-research.json (service name, or device plus its .inf). */
export const researchKey = (it) => (it.device ? `drv:${it.device}|${it.originalInf || it.inf || ""}` : `svc:${it.name}`);

/** Bytes this item takes on disk: the driver package, or the service's folder (else its file). */
export const itemBytes = (item) => item.storeBytes ?? item.folderBytes ?? item.fileBytes ?? null;
