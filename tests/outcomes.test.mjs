import assert from "node:assert/strict";
import { OUTCOMES, outcomeCode, adviceByCode, outcomeLabel } from "../js/core/outcomes.mjs";
import { adviceFor } from "../js/core/history.mjs";

for (const o of OUTCOMES) new RegExp(o.re, "i");
assert.equal(new Set(OUTCOMES.map((o) => o.code)).size, OUTCOMES.length, "codes are unique");
assert.equal(outcomeCode("done"), "done");
assert.equal(outcomeCode("dry run: nothing changed"), "dry");
assert.equal(outcomeCode("failed: The folder is still there (locked: x.dll)."), "locked");
assert.equal(outcomeCode("failed: 3 file(s) are deleted when you restart Windows (they were in use)."), "restart");
assert.equal(outcomeCode("failed: skipped, administrator rights were not given"), "admin");
assert.equal(outcomeCode("failed: winget (0x80072EFD)"), "network");
assert.equal(outcomeCode("failed: ???"), "other");
// The code the script wrote wins over the message; older runs without a code use the message.
assert.match(adviceByCode("network", "failed: whatever"), /network/i);
assert.match(adviceFor("failed: Access is denied"), /locked/i);
assert.equal(adviceFor("done"), "");
assert.equal(outcomeLabel("locked"), "Locked or in use");
console.log("outcome tests passed");
