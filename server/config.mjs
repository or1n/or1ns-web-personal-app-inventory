// Paths and settings for the server. Nothing here reads the network or the user's documents.
//
// Two ways to run it:
//   On this PC (the default): binds to 127.0.0.1, answers only this PC, and scans, updates and cleans up this PC in
//     visible windows.
//   Hosted on a server with a domain (set APP_PUBLIC_URL): the page is reached at that address, every API call needs
//     the access key (APP_ACCESS_KEY), and the server never runs anything on itself. A PC is scanned by a small
//     script you run on it (it uploads its scan with a one-time code); updates and clean-ups are scripts you download
//     and run on the PC, which report their results back.
// Settings (environment variables):
//   PORT             port when run alone for testing (default 8781; normally it runs inside the Personal suite on 8780)
//   APP_HOST         address to bind (default 127.0.0.1; behind a reverse proxy keep 127.0.0.1)
//   APP_PUBLIC_URL   the address people use, for example https://inventory.example.com (turns hosted mode on)
//   APP_ACCESS_KEY   the key the page asks for in hosted mode (at least 16 characters)
//   APP_DATA         where profiles, scans, scripts and logs are kept (default ./data)
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";

export const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const DATA = process.env.APP_DATA ? resolve(process.env.APP_DATA) : join(ROOT, "data");
export const PROFILES = join(DATA, "profiles");
export const SCANS = join(DATA, "scans");
export const COLLECTOR = join(ROOT, "collector", "Collect-Inventory.ps1");
export const SHARED = resolve(ROOT, "..", "..", "shared");
export const PORT = Number(process.env.SUITE_PORT || process.env.PORT) || 8781;   // inside the Personal suite: its port (8780)
export const HOST = process.env.APP_HOST || "127.0.0.1";
export const BODY_LIMIT = 20 * 1024 * 1024;
export const SCAN_TIMEOUT_MS = 20 * 60 * 1000;
export const UPDATE_TIMEOUT_MS = 15 * 60 * 1000;

/** The public address in hosted mode ("" on this PC), without a trailing slash. */
export const PUBLIC_URL = String(process.env.APP_PUBLIC_URL || "").trim().replace(/\/+$/, "");
export const HOSTED = !!PUBLIC_URL;
export const ACCESS_KEY = String(process.env.APP_ACCESS_KEY || "");
const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|localhost)$/i;

/** Why the settings cannot work, or "" when they can. The server refuses to start rather than run unprotected. */
export function configProblem() {
  if (HOSTED) {
    let u;
    try { u = new URL(PUBLIC_URL); } catch { return `APP_PUBLIC_URL is not a web address: ${PUBLIC_URL}`; }
    if (!/^https?:$/.test(u.protocol)) return "APP_PUBLIC_URL must start with https:// (or http:// for a test on this PC).";
    if (ACCESS_KEY.length < 16) return "Hosted mode needs APP_ACCESS_KEY with at least 16 characters, so only you can open the data.";
  } else if (!LOOPBACK.test(HOST)) {
    return `APP_HOST is ${HOST}, which other computers can reach. Set APP_PUBLIC_URL and APP_ACCESS_KEY for that (hosted mode), or leave APP_HOST at 127.0.0.1.`;
  }
  return "";
}
