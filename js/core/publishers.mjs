// Publishers: read the name from every source, drop certificate strings, and merge spellings and brands into one name.
import { normalizeName } from "./names.mjs";

const LEGAL = /\b(incorporated|inc|corporation|corp|company|co|llc|llp|ltd|limited|gmbh|plc|pty|bv|ag|sa)\b\.?/gi;

/** Key for one publisher written in different ways: "Adobe Inc." and "Adobe Systems Incorporated" -> "adobe". */
export function publisherKey(p) {
  return String(p || "").toLowerCase().replace(/[.,]/g, " ").replace(LEGAL, " ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

/** Certificate subjects (CN=...), GUID-only and "ms-resource:" placeholders are not names: they return "". */
export function cleanPublisher(p, aliases = {}) {
  let s = String(p || "").trim();
  if (/^ms-resource:/i.test(s)) return "";
  if (/^CN=/i.test(s)) { const m = s.match(/CN=([^,]+)/i); s = m ? m[1].trim() : ""; }
  if (!s || /^[0-9A-F-]{20,}$/i.test(s) || /^[0-9A-F]{8}-[0-9A-F]{4}-/i.test(s)) return "";
  s = s.replace(/\s+/g, " ");
  const key = publisherKey(s);
  if (aliases[key]) return aliases[key];
  return s.replace(/[,.\s-]*\b(Inc|Incorporated|Corporation|Corp|LLC|LLP|Ltd|Limited|GmbH|FZ-LLC)\.?$/i, "").replace(/[\s,.\-]+$/, "").trim();
}

/**
 * The brand a publisher belongs to (rules/brands.json): "Advanced Micro Devices, Inc." -> "AMD", "Proton AG" -> "Proton",
 * "Microsoft Platform Extensions" -> "Microsoft". Falls back to the cleaned publisher name.
 */
export function canonicalPublisher(p, aliases, brands = []) {
  const clean = cleanPublisher(p, aliases);
  if (!clean) return "";
  for (const b of brands) {
    if (b.publisher && new RegExp(b.publisher, "i").test(clean)) return b.publisherName || b.name;
  }
  return clean;
}

/** Publisher from rules/publishers.json: exact entry first, then the longest matching prefix of the app's key. */
export function publisherFallback(key, pub) {
  if (!pub) return null;
  if (pub.exact?.[key]) return pub.exact[key].publisher;
  let best = null;
  for (const p of pub.prefixes || []) {
    if (key.startsWith(p.prefix) && (!best || p.prefix.length > best.prefix.length)) best = p;
  }
  return best ? best.publisher : null;
}

export { normalizeName };
