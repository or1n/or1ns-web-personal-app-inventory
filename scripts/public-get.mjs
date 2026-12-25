// Reads public web pages only. Addresses come from outside data (winget manifests, article links), so:
// http and https only, no user names in the address, every address a name resolves to must be public (checked
// in the connection's own lookup, so it cannot change in between), and every redirect is checked the same way.
import http from "node:http";
import https from "node:https";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { createGunzip, createInflate, createBrotliDecompress } from "node:zlib";

const blocked4 = new BlockList();
/** @type {[net: string, bits: number][]} */
const NETS4 = [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]];
for (const [net, bits] of NETS4) blocked4.addSubnet(net, bits, "ipv4");
// IPv6 is the other way round: only global unicast passes, so loopback, link-local, unique-local, multicast,
// IPv4-mapped and translated forms are all refused. Tunnels that carry an IPv4 address are taken out again.
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const special6 = new BlockList();
/** @type {[net: string, bits: number][]} */
const NETS6 = [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]];
for (const [net, bits] of NETS6) special6.addSubnet(net, bits, "ipv6");

export function isPublicAddress(ip) {
  const family = isIP(ip);
  if (family === 4) return !blocked4.check(ip, "ipv4");
  if (family === 6) return !ip.includes("%") && global6.check(ip, "ipv6") && !special6.check(ip, "ipv6");
  return false;
}

/** What can be told from the address alone. Names are checked again, by the addresses they resolve to. */
export function isPublicUrl(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return false;
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (isIP(host)) return isPublicAddress(host);
  return host.includes(".") && !/\.(local|localhost|internal|lan|home\.arpa)$/.test(host);
}

const systemResolve = (host) => lookup(host, { all: true });

/** A lookup for http(s).request that answers only when every address of the name is public. */
export const publicLookup = (resolve = systemResolve) => (host, options, callback) => {
  resolve(host).then((list) => {
    if (!list.length || !list.every((a) => isPublicAddress(a.address))) throw new Error(`${host} does not resolve to public addresses only`);
    if (options.all) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  }).catch((err) => callback(err));
};

const DECODERS = { gzip: createGunzip, deflate: createInflate, br: createBrotliDecompress };

/** One request, no redirects followed. The body is cut off at maxBytes. */
export function sendOnce(url, { headers, signal, maxBytes, resolve }) {
  return new Promise((ok, fail) => {
    const req = (url.protocol === "https:" ? https : http).request(url, { headers, signal, lookup: publicLookup(resolve) }, (res) => {
      const decoder = DECODERS[res.headers["content-encoding"]];
      const body = decoder ? res.pipe(decoder()) : res;
      const chunks = [];
      let size = 0;
      const done = () => { ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }); res.destroy(); };
      res.on("error", fail);
      body.on("error", fail);
      body.on("data", (c) => {
        chunks.push(c.subarray(0, maxBytes - size));
        size += c.length;
        if (size >= maxBytes) done();
      });
      body.on("end", done);
    });
    req.on("error", fail);
    req.end();
  });
}

/** The page at url as { url, type, text }, or null when it is refused or not found. Network errors are thrown. */
export async function publicGet(url, { headers = {}, timeoutMs = 15000, maxBytes = 5_000_000, maxRedirects = 5, resolve = undefined, send = sendOnce } = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  let at = String(url);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isPublicUrl(at)) return null;
    const target = new URL(at);
    const res = await send(target, { headers: { "Accept-Encoding": "identity", ...headers }, signal, maxBytes, resolve });
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      try { at = new URL(res.headers.location, target).href; } catch { return null; }
      continue;
    }
    if (res.status < 200 || res.status >= 300) return null;
    return { url: target.href, type: res.headers["content-type"] || "", text: res.body.toString("utf8") };
  }
  return null;
}
