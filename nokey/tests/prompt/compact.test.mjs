// Checks how NoKey writes JSON tool results compactly for the model.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { CompactText } from "../../src/prompt/compact.js";

test("tool results are compacted without losing facts", () => {
  const compact = CompactText.of(JSON.stringify({
    status: "succeeded",
    result: {
      menu: [{id: "chay", name: "Cơm tấm chay", spicy: false, note: "", tags: ["vegan", "no fish sauce"]}],
      cart: {version: 3, lines: []},
      latestOrder: null,
    },
  }));
  assert.equal(compact, "status: succeeded\nresult:\n  menu:\n    - id: chay; name: Cơm tấm chay; spicy: false; tags: vegan, no fish sauce\n  cart:\n    version: 3");
  assert.equal(CompactText.of("Error from tool: no"), "Error from tool: no");
});
