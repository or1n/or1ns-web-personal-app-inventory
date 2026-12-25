// Who may use the API.
// On this PC: the shared local guard (this PC's addresses only, the page's own origin and header for changes).
// Hosted on a domain: the Host must be the public address; a change must come from the page's own origin with its
// header; every call needs the access key (X-App-Key), compared in constant time, and ten wrong keys from one address
// in ten minutes block that address for a while. Calls that a script on a PC makes with a one-time code (the scan
// kit, its upload, a clean-up's report) are authorised by that code instead of the key.
import { timingSafeEqual, randomBytes, createHash } from "node:crypto";
import { guard } from "./http.mjs";
import { clientAddress } from "../../../shared/node/guard.mjs";
import { HOSTED, PUBLIC_URL, ACCESS_KEY, PORT } from "./config.mjs";

const publicHost = HOSTED ? new URL(PUBLIC_URL).host.toLowerCase() : "";
const publicOrigin = HOSTED ? new URL(PUBLIC_URL).origin.toLowerCase() : "";
const localHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);
const failures = new Map(); // address -> { count, since }
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 10;

/** Paths a script on a PC calls with a one-time code in the path. */
export const TOKEN_PATH = /^\/api\/(kit|upload|report)\/[a-f0-9]{48}(\/progress)?$/;

const digest = (s) => createHash("sha256").update(String(s)).digest();
const sameKey = (given) => timingSafeEqual(digest(given), digest(ACCESS_KEY));

/** "" when the request may continue, or { status, error }. */
export function checkAccess(req, path) {
  if (!HOSTED) {
    const blocked = guard(req, { port: PORT, header: "x-app-inventory" });
    return blocked ? { status: 403, error: blocked } : "";
  }
  const host = String(req.headers.host || "").toLowerCase();
  if (host !== publicHost && !localHosts.has(host)) return { status: 403, error: "Unknown host name." };
  if (!path.startsWith("/api/")) return "";
  const origin = String(req.headers.origin || "").toLowerCase();
  const changes = req.method !== "GET" && req.method !== "HEAD";
  if (TOKEN_PATH.test(path)) {
    // A script calls these (no browser origin); the one-time code in the path is checked by the route.
    if (changes && req.headers["x-app-inventory"] !== "1") return { status: 403, error: "Missing the app's request header." };
    return "";
  }
  if (changes && origin && origin !== publicOrigin && !localHosts.has(origin.replace(/^https?:\/\//, ""))) return { status: 403, error: "Requests from other sites are refused." };
  if (changes && req.headers["x-app-inventory"] !== "1") return { status: 403, error: "Missing the app's request header." };
  if (path === "/api/health") return "";
  // Behind a reverse proxy the socket is the proxy: with config.trustProxy set, this is the real caller.
  const ip = clientAddress(req) || "?";
  const f = failures.get(ip);
  if (f && Date.now() - f.since < WINDOW_MS && f.count >= MAX_FAILURES) return { status: 429, error: "Too many wrong access keys. Wait ten minutes, then try again." };
  const key = String(req.headers["x-app-key"] || "");
  if (key && sameKey(key)) { failures.delete(ip); return ""; }
  if (key) {
    const cur = f && Date.now() - f.since < WINDOW_MS ? f : { count: 0, since: Date.now() };
    cur.count++;
    failures.set(ip, cur);
  }
  return { status: 401, error: key ? "That access key is not right." : "This App Inventory needs its access key." };
}

/** A new one-time code (48 hex characters). */
export const newToken = () => randomBytes(24).toString("hex");
