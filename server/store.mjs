// Storage: profiles (the latest scan per profile), scan history, descriptions and latest-version overrides.
// Every write goes to a temporary file first and is then renamed, so a crash never leaves half a file.
import { mkdir, readdir, rm } from "node:fs/promises";
import { join, basename } from "node:path";
import { DATA, PROFILES, SCANS } from "./config.mjs";
import { writeDemoScan } from "../scripts/demo-scan.mjs";
import { slug as sharedSlug, stampOf, writeAtomic, readJsonFile } from "../../../shared/node/files.mjs";

export { stampOf, writeAtomic, readJsonFile };
export const slug = (s) => sharedSlug(s, "profile");

/** Summaries of every saved profile, for the Profiles list. */
export async function listProfiles() {
  await mkdir(PROFILES, { recursive: true });
  let files = (await readdir(PROFILES)).filter((f) => f.endsWith(".json"));
  // A fresh clone has no scans: write the invented example PC (scripts/demo-scan.mjs) so every screen shows something. Your own scans sit next to it.
  if (!files.length) { await writeDemoScan(DATA); files = ["demo-pc.json"]; }
  const out = [];
  for (const f of files) {
    const j = await readJsonFile(join(PROFILES, f), null);
    if (!j) continue;
    out.push({
      id: basename(f, ".json"), machine: String(j.machine || ""), computerName: j.computerName || "", scannedAt: j.scannedAt, os: j.os, wingetOk: j.wingetOk,
      cpu: j.hardware?.cpu?.name || "", ramGB: j.hardware?.memory?.totalGB ?? null,
      counts: { registry: j.registry?.length || 0, store: j.store?.length || 0, winget: j.winget?.installed?.length || 0 },
    });
  }
  return out.sort((a, b) => (a.machine || "").localeCompare(b.machine || ""));
}

// Scan copies kept per profile; older ones are deleted.
const KEEP_SCANS = 10;

/** Takes the account, domain and network addresses out of a scan: nothing here uses them, and exports and uploads would carry them. */
export function stripPersonal(scan) {
  delete scan.user;
  const hw = scan.hardware;
  if (!hw || typeof hw !== "object") return scan;
  delete hw.user;
  delete hw.userDomain;
  if (hw.computer) delete hw.computer.domain;
  if (Array.isArray(hw.network)) for (const n of hw.network) { if (n && typeof n === "object") { delete n.mac; delete n.ipv4; } }
  return scan;
}

/** Saves a scan as the profile's latest, and keeps a copy in the scan history folder. Returns the profile id. */
export async function saveScan(scan) {
  const id = slug(scan.machine);
  stripPersonal(scan);
  await writeAtomic(join(PROFILES, `${id}.json`), JSON.stringify(scan, null, 2) + "\n");
  await writeAtomic(join(SCANS, id, stampOf(scan.scannedAt), "scan.json"), JSON.stringify(scan, null, 2) + "\n");
  for (const old of (await listScans(id)).slice(KEEP_SCANS)) await rm(join(SCANS, id, old), { recursive: true, force: true });
  return id;
}

/** Scan history of one profile: the folder names, newest first. */
export async function listScans(id) {
  try {
    return (await readdir(join(SCANS, slug(id)))).sort().reverse();
  } catch { return []; }
}

/** Deletes a profile's scan history. */
export const deleteScans = (id) => rm(join(SCANS, slug(id)), { recursive: true, force: true });

export const profileFile = (id) => join(PROFILES, `${slug(id)}.json`);
export const dataFile = (name) => join(DATA, name);
