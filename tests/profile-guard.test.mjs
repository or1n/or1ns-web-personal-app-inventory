// Real profile data must stay outside the repo: nothing tracked may look like profile storage, and data/ stays ignored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { trackedRealData, ignoresData } from "../../../shared/node/real-data-guard.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("no tracked file matches real profile storage", () => {
  assert.deepEqual(trackedRealData(ROOT, [/^data\/(claude-descriptions|descriptions|latest-overrides)\.json$/]), []);
});
test(".gitignore keeps the data folder out of git", () => {
  assert.ok(ignoresData(ROOT));
});
