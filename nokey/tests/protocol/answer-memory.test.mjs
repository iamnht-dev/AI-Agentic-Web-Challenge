// Checks how NoKey keeps the model's raw answers, to send them back for cache reuse.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";

test("a kept reply is found again whatever its white space", async () => {
  const { AnswerMemory } = await import("../../src/protocol/answer-memory.js");
  assert.equal(AnswerMemory.replyKey("  Xin chào!\n"), AnswerMemory.replyKey("Xin chào!"));
});
