// Storage: profiles (the latest scan per profile), scan history, descriptions and latest-version overrides.
// Every write goes to a temporary file first and is then renamed, so a crash never leaves half a file.
import { mkdir, readdir } from "node:fs/promises";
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
      id: basename(f, ".json"), machine: String(j.machine || ""), computerName: j.computerName || "", user: j.user || "",
      scannedAt: j.scannedAt, os: j.os, wingetOk: j.wingetOk,
      cpu: j.hardware?.cpu?.name || "", ramGB: j.hardware?.memory?.totalGB ?? null,
      counts: { registry: j.registry?.length || 0, store: j.store?.length || 0, winget: j.winget?.installed?.length || 0 },
    });
  }
  return out.sort((a, b) => (a.machine || "").localeCompare(b.machine || ""));
}

/** Saves a scan as the profile's latest, and keeps a copy in the scan history folder. Returns the profile id. */
export async function saveScan(scan) {
  const id = slug(scan.machine);
  await writeAtomic(join(PROFILES, `${id}.json`), JSON.stringify(scan, null, 2) + "\n");
  await writeAtomic(join(SCANS, id, stampOf(scan.scannedAt), "scan.json"), JSON.stringify(scan, null, 2) + "\n");
  return id;
}

/** Scan history of one profile: the folder names, newest first. */
export async function listScans(id) {
  try {
    return (await readdir(join(SCANS, slug(id)))).sort().reverse();
  } catch { return []; }
}

export const profileFile = (id) => join(PROFILES, `${slug(id)}.json`);
export const dataFile = (name) => join(DATA, name);
