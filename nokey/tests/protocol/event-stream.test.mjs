// Checks the server-sent events NoKey writes for the runtime.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { EventStream } from "../../src/protocol/event-stream.js";

test("events follow the OpenAI streaming format the runtime reads", () => {
  const calls = EventStream.encode({kind: "calls", calls: [{name: "a", arguments: {x: 1}}, {name: "b", arguments: {}}]}, "nokey/test", "id1", null);
  const chunks = calls.filter((e) => e !== "data: [DONE]\n\n").map((e) => JSON.parse(e.slice(6)));
  assert.equal(chunks[0].choices[0].delta.tool_calls[0].index, 0);
  assert.equal(chunks[1].choices[0].delta.tool_calls[0].index, 1);
  assert.equal(chunks[0].choices[0].delta.tool_calls[0].function.arguments, "{\"x\":1}");
  assert.equal(chunks.at(-1).choices[0].finish_reason, "tool_calls");
  assert.equal(calls.at(-1), "data: [DONE]\n\n");
  const reply = EventStream.encode({kind: "reply", text: "a".repeat(60)}, "m", "id2", {total_tokens: 3});
  const text = reply.slice(0, 3).map((e) => JSON.parse(e.slice(6)).choices[0].delta.content).join("");
  assert.equal(text, "a".repeat(60));
  assert.equal(JSON.parse(reply.at(-2).slice(6)).usage.total_tokens, 3);
});
