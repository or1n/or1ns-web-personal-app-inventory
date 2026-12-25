// The online lookups read public addresses only, also after a redirect or a name that points inside. No network used.
import assert from "node:assert/strict";
import { isPublicAddress, isPublicUrl, publicGet } from "../scripts/public-get.mjs";

for (const ip of ["127.0.0.1", "0.0.0.0", "10.0.0.1", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "224.0.0.1", "255.255.255.255",
  "::", "::1", "fe80::1", "fc00::1", "fd12::5", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "nonsense"]) {
  assert.equal(isPublicAddress(ip), false, ip);
}
for (const ip of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPublicAddress(ip), true, ip);

for (const url of ["file:///c:/x", "ftp://example.com/", "steam://run/1", "http://localhost/", "http://printer/", "http://nas.local/", "http://router.lan./",
  "http://127.1/", "http://2130706433/", "http://0x7f.0.0.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://[fd00::1]/", "http://user:pw@example.com/", "not a url"]) {
  assert.equal(isPublicUrl(url), false, url);
}
assert.equal(isPublicUrl("https://example.com/a?b=1"), true);

// A public-looking name that resolves inside is refused before anything is connected.
for (const addresses of [["127.0.0.1"], ["93.184.216.34", "10.0.0.1"], []]) {
  const resolve = async () => addresses.map((address) => ({ address, family: 4 }));
  await assert.rejects(publicGet("http://example.com/", { resolve }), /public addresses only/, addresses.join());
}

const answers = (list) => {
  const asked = [];
  return { asked, send: async (url) => { asked.push(url.href); return { headers: {}, body: Buffer.from("page"), ...list[asked.length - 1] }; } };
};
const to = (location) => ({ status: 302, headers: { location } });

let fake = answers([to("/b"), to("https://other.example/c"), { status: 200 }]);
assert.deepEqual(await publicGet("https://example.com/a", { send: fake.send }), { url: "https://other.example/c", type: "", text: "page" });
assert.equal(fake.asked.length, 3);

for (const bad of ["http://127.0.0.1:8780/api/profiles", "//[::1]/x", "file:///etc/passwd"]) {
  fake = answers([to(bad), { status: 200 }]);
  assert.equal(await publicGet("https://example.com/", { send: fake.send }), null, bad);
  assert.equal(fake.asked.length, 1, `${bad} is never asked`);
}

fake = answers(Array(20).fill(to("/again")));
assert.equal(await publicGet("https://example.com/", { send: fake.send }), null);
assert.equal(fake.asked.length, 6);
assert.equal(await publicGet("https://example.com/", { send: answers([{ status: 404 }]).send }), null);

console.log("public-get tests passed");
