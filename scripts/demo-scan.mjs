// Writes an example scan of an invented PC ("Demo PC") into a data folder, so the app can be run and photographed
// without any real machine's details. Usage: APP_DATA=<folder> node scripts/demo-scan.mjs
// Everything below is invented except the program names, which are well-known public software.
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REG = "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\";
const reg = (name, version, publisher, dir, mb) => ({ name, version, publisher, installLocation: dir, uninstallKey: name, registryPath: REG + name, estimatedSizeKB: mb * 1024, installDate: "20260105" });
const registry = [
  reg("Mozilla Firefox", "134.0", "Mozilla", "C:\\Program Files\\Mozilla Firefox", 310),
  reg("Google Chrome", "131.0.6778.205", "Google LLC", "C:\\Program Files\\Google\\Chrome\\Application", 720),
  reg("7-Zip", "24.09", "Igor Pavlov", "C:\\Program Files\\7-Zip", 5),
  reg("VLC media player", "3.0.21", "VideoLAN", "C:\\Program Files\\VideoLAN\\VLC", 190),
  reg("Notepad++", "8.7.4", "Notepad++ Team", "C:\\Program Files\\Notepad++", 14),
  reg("Git", "2.47.1", "The Git Development Community", "C:\\Program Files\\Git", 330),
  reg("Node.js", "22.12.0", "Node.js Foundation", "C:\\Program Files\\nodejs", 85),
  reg("Visual Studio Code", "1.96.2", "Microsoft Corporation", "C:\\Program Files\\Microsoft VS Code", 390),
  reg("Discord", "1.0.9176", "Discord Inc.", "C:\\Program Files\\Discord", 410),
  reg("Steam", "2.10.91.91", "Valve Corporation", "C:\\Program Files (x86)\\Steam", 1900),
  reg("Spotify", "1.2.52", "Spotify AB", "C:\\Program Files\\Spotify", 380),
  reg("OBS Studio", "31.0.0", "OBS Project", "C:\\Program Files\\obs-studio", 520),
  reg("Blender", "4.3.2", "Blender Foundation", "C:\\Program Files\\Blender Foundation\\Blender 4.3", 1700),
  reg("GIMP", "2.10.38", "The GIMP Team", "C:\\Program Files\\GIMP 2", 900),
  reg("Python 3.13.1", "3.13.1", "Python Software Foundation", "C:\\Program Files\\Python313", 260),
  reg("LibreOffice 24.8", "24.8.4", "The Document Foundation", "C:\\Program Files\\LibreOffice", 820),
];
const winget = { installed: registry.map((r) => ({ Name: r.name, Id: r.name.replace(/\s+/g, "."), Version: r.version })), upgrades: [
  { Name: "Mozilla Firefox", Id: "Mozilla.Firefox", Version: "134.0", Available: "135.0" },
  { Name: "VLC media player", Id: "VideoLAN.VLC", Version: "3.0.21", Available: "3.0.22" },
  { Name: "Node.js", Id: "OpenJS.NodeJS", Version: "22.12.0", Available: "22.13.0" },
] };
const scan = {
  machine: "Demo PC", computerName: "DEMO-PC", scannedAt: "2026-12-19T10:00:00.000Z", os: "Windows 11 Pro 24H2", wingetOk: true,
  hardware: { cpu: { name: "Example 8-core CPU", cores: 8, threads: 16, maxMHz: 4700 }, memory: { totalGB: 32, sticks: 2, configuredMHz: 3200, speedMHz: 3200 }, gpus: [{ name: "Example graphics card", driverVersion: "1.0.0", driverDate: "2025-01-01" }], network: [{ description: "Example network adapter" }], bios: { version: "1.0", releaseDate: "2025-01-01" }, board: { manufacturer: "Example", product: "Board" } },
  registry, store: [], winget, startMenu: [], folders: [], startup: [], services: [], sizes: {},
};
/** Writes the example profile "demo-pc" into <out>/profiles. */
export async function writeDemoScan(out) {
  await mkdir(join(out, "profiles"), { recursive: true });
  await writeFile(join(out, "profiles", "demo-pc.json"), JSON.stringify(scan, null, 2) + "\n");
  return join(out, "profiles", "demo-pc.json");
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log("wrote", await writeDemoScan(resolve(process.env.APP_DATA || "data")));
