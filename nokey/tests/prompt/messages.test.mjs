// Checks how NoKey turns the runtime's messages into the model's, and how it compares
// conversations and tool calls.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { AnswerReader } from "../../src/prompt/answer-reader.js";
import { MessageConverter } from "../../src/prompt/messages.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { EventStream } from "../../src/protocol/event-stream.js";
import { TOOLS } from "./sample-tools.mjs";

test("messages become plain roles the chat template accepts", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  const messages = MessageConverter.convert([
    {role: "system", content: "You are the assistant."},
    {role: "user", content: "Add a plate for Lan."},
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {id: "c1", type: "function", function: {name: "website_add_to_cart", arguments: "{\"id\":\"chay\",\"quantity\":1,\"person\":\"Lan\"}"}},
      ],
    },
    {role: "tool", tool_call_id: "c1", content: "{\"ok\":true}"},
    {role: "tool", tool_call_id: "c2", content: "x".repeat(MessageConverter.MAX_RESULT_CHARS + 50)},
  ], usable);
  assert.deepEqual(messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
  assert.match(messages[0].content, /^You are the assistant\.\n\nTOOLS\./);
  assert.match(messages[0].content, /website_add_to_cart/);
  assert.doesNotMatch(messages[0].content, /render_cruse/);
  assert.deepEqual(JSON.parse(messages[2].content), {
    plan: "use a tool",
    next: "website_add_to_cart",
    tool_calls: [{name: "website_add_to_cart", arguments: {id: "chay", quantity: 1, person: "Lan"}}],
  });
  // Two tool results in a row merge into one user message, compacted, and a long one is
  // cut. A reminder of the visitor's language follows the last result.
  assert.match(messages[3].content, /^Result of website_add_to_cart:\nok: true\n/);
  assert.match(messages[3].content, /\[cut: 50 more characters\]\n\n\(If these results answer the visitor, reply now, in English\.\)$/);
  // Each visitor message carries a reminder of its language too.
  assert.equal(messages[1].content, "Add a plate for Lan.\n\n(Language of this message: English.)");
});

test("an earlier answer goes back exactly as the model wrote it", async () => {
  const { AnswerMemory } = await import("../../src/protocol/answer-memory.js");
  const usable = ToolPrompt.usableTools(TOOLS);
  const memory = new Map();
  const raw = "<think>\n</think>\n{\"tool_calls\": [{\"name\": \"website_add_to_cart\", \"arguments\": {\"id\": \"chay\", \"quantity\": 1}}]}";
  const answer = AnswerReader.read(raw, usable);
  AnswerMemory.remember(memory, answer, "nokey-1", raw);
  AnswerMemory.remember(memory, {kind: "reply", text: "Done."}, "nokey-2", "{\"reply\": \"Done.\"}");
  const messages = MessageConverter.convert([
    {role: "system", content: "S"},
    {role: "user", content: "Add a vegetarian plate."},
    {role: "assistant", content: null, tool_calls: [{id: EventStream.callId("nokey-1", 0), type: "function", function: {name: "website_add_to_cart", arguments: "{\"id\":\"chay\",\"quantity\":1}"}}]},
    {role: "tool", tool_call_id: EventStream.callId("nokey-1", 0), content: "{\"ok\":true}"},
    {role: "assistant", content: "Done."},
    {role: "user", content: "Thanks"},
  ], usable, memory);
  assert.equal(messages[2].content, raw);
  assert.equal(messages[4].content, "{\"reply\": \"Done.\"}");
});

test("a call that repeats one made since the visitor's last message is caught", () => {
  const history = [
    {role: "user", content: "Add a plate."},
    {role: "assistant", content: null, tool_calls: [{id: "c1", type: "function", function: {name: "website_add_to_cart", arguments: "{\"quantity\":1,\"id\":\"chay\"}"}}]},
    {role: "tool", tool_call_id: "c1", content: "{\"ok\":true}"},
  ];
  assert.equal(MessageConverter.repeatsEarlierCall(history, [{name: "website_add_to_cart", arguments: {id: "chay", quantity: 1}}]), true);
  assert.equal(MessageConverter.repeatsEarlierCall(history, [{name: "website_add_to_cart", arguments: {id: "chay", quantity: 2}}]), false);
  // A new visitor message starts over: the same call is then a new request.
  assert.equal(MessageConverter.repeatsEarlierCall([...history, {role: "assistant", content: "Done."}, {role: "user", content: "Again"}],
    [{name: "website_add_to_cart", arguments: {id: "chay", quantity: 1}}]), false);
});

test("a condensed history matches the full transcript it came from", () => {
  const m = (role, content) => ({role: role, content: content});
  const transcript = [m("system", "S"), m("user", "P"), m("assistant", "R"), m("user", "u1"), m("assistant", "call"), m("user", "result"), m("assistant", "reply1")];
  assert.equal(MessageConverter.isPrefix(transcript.slice(0, 3), transcript), true);
  assert.equal(MessageConverter.isPrefix([m("system", "X")], transcript), false);
  assert.equal(MessageConverter.isCondensedFrom([m("system", "S"), m("user", "P"), m("assistant", "R"), m("user", "u1"), m("assistant", "reply1")], transcript), true);
  // A different reply, or a message the transcript never had, does not match.
  assert.equal(MessageConverter.isCondensedFrom([m("system", "S"), m("user", "u1"), m("assistant", "other")], transcript), false);
  assert.equal(MessageConverter.isCondensedFrom([m("system", "S"), m("user", "u9"), m("assistant", "reply1")], transcript), false);
});
