// Calls to the server. Every JSON response goes through one place, so errors are shown the same way.
// The X-App-Inventory header tells the server the request comes from this page (other sites cannot add it).
// Hosted on a domain, every call also carries the access key (X-App-Key); the page asks for it once, the first time
// the server says it is needed, and keeps it on this device.
// A call that takes more than a moment shows the thin bar along the top of the window (shared/js/feedback.mjs),
// except { quiet: true } calls: the page's own regular checks, and long jobs that have their own progress panel.
import { track } from "/shared/js/feedback.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { t as tl } from "../i18n.mjs";

const KEY_STORE = "appinventory.accessKey";
let accessKey = "";
try { accessKey = localStorage.getItem(KEY_STORE) || ""; } catch { /* storage blocked */ }
let asking = null;

/** Shown instead of the browser's bare "Failed to fetch" when the server cannot be reached. */
export let OFFLINE_MESSAGE = "The App Inventory server is not running, so this could not be done. "
  + "Start it again: double-click \"Start App Inventory.cmd\" in the app folder (or run npm start there), then try again.";
/** Hosted, the server is someone else's computer: the message says so. */
export function setHostedMessages() {
  OFFLINE_MESSAGE = "The App Inventory server does not answer, so this could not be done. Check the internet connection, or ask whoever runs the server, then try again.";
}

const listeners = new Set();
let online = true;

/** Calls fn(isOnline) whenever the server goes away or comes back. */
export function onServerState(fn) { listeners.add(fn); }

function setOnline(value) {
  if (value === online) return;
  online = value;
  listeners.forEach((fn) => fn(value));
}

/** Asks for the access key once (several calls that need it share the same question). */
function askKey(reason) {
  asking ||= ask({
    title: tl("accessKey"), ok: tl("openAppInventory"),
    text: `${reason} Whoever set up this App Inventory chose the key (APP_ACCESS_KEY). It is kept on this device, so you are asked once.`,
    input: { label: tl("accessKey"), value: "", type: "password" },
  }).then((typed) => {
    asking = null;
    if (!typed) return false;
    accessKey = typed.trim();
    try { localStorage.setItem(KEY_STORE, accessKey); } catch { /* storage blocked: asked again next time */ }
    return true;
  });
  return asking;
}

/** Forgets the access key on this device (the next call asks again). */
export function forgetKey() {
  accessKey = "";
  try { localStorage.removeItem(KEY_STORE); } catch { /* storage blocked */ }
}

export function api(path, opts = {}) {
  const { quiet = false, ...init } = opts;
  const call = request(path, init);
  return quiet ? call : track(call);
}

async function request(path, opts, tries = 0) {
  let res;
  try {
    res = await fetch(path, { ...opts, headers: { Accept: "application/json", "X-App-Inventory": "1", ...(accessKey ? { "X-App-Key": accessKey } : {}), ...(opts?.headers || {}) } });
  } catch {
    // fetch only throws when no answer came back at all: the server is stopped, or its window was closed.
    setOnline(false);
    throw Object.assign(new Error(OFFLINE_MESSAGE), { offline: true });
  }
  setOnline(true);
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && body.needKey && tries < 3) {
    if (await askKey(body.error || "This App Inventory needs its access key.")) return request(path, opts, tries + 1);
    throw new Error("App Inventory needs its access key to show anything.");
  }
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

export const post = (path, body, opts = {}) => api(path, { ...opts, method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** True when the server answers. Used by the page's regular check and the "Check again" button. */
export async function checkServer() {
  try { await api("/api/health", { quiet: true }); return true; } catch { return false; }
}

/** Reads a file shipped with the app (rules/*.json). Missing files give the fallback instead of an error. */
export async function readRule(path, fallback) {
  try {
    const res = await fetch(path, { cache: "no-store" });
    if (!res.ok) return fallback;
    return await res.json();
  } catch {
    return fallback;
  }
}
