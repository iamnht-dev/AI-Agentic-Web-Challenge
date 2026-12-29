// Checks how NoKey turns the runtime's messages into the model's, and how it compares
// conversations and tool calls.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { AnswerReader } from "../../src/prompt/answer-reader.js";
import { Language } from "../../src/prompt/language.js";
import { MessageConverter } from "../../src/prompt/messages.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { AnswerMemory } from "../../src/protocol/answer-memory.js";
import { EventStream } from "../../src/protocol/event-stream.js";
import { TOOLS } from "./sample-tools.mjs";

/**
 * A menu as a site's state tool returns it.
 */
const MENU = [
  {id: "suon", name: "Cơm tấm sườn", price: "45.000 ₫", category: "rice", spicy: false},
  {id: "tra-da", name: "Trà đá", price: "3.000 ₫", category: "drink", spicy: false},
];

/**
 * An assistant message that calls one tool, as the runtime sends it back.
 *
 * :param id: The call's id.
 * :param name: The tool's name.
 * :param args: The call's arguments.
 * :return: The message.
 */
function call(id, name, args = {}) {
  return {role: "assistant", content: null, tool_calls: [{id: id, type: "function", function: {name: name, arguments: JSON.stringify(args)}}]};
}

/**
 * A tool message with a call's result as JSON.
 *
 * :param id: The call's id.
 * :param value: The result.
 * :return: The message.
 */
function result(id, value) {
  return {role: "tool", tool_call_id: id, content: JSON.stringify(value)};
}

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
  // cut. A reminder follows the last result: report only what happened, in the
  // visitor's language.
  assert.match(messages[3].content, /^Result of website_add_to_cart:\nok: true\n/);
  assert.match(messages[3].content, /\[cut: 50 more characters\]\n\n\(Report only what the results say happened\. If these results answer the visitor, reply now, in English\.\)$/);
  // Each visitor message carries a reminder of its language too.
  assert.equal(messages[1].content, "Add a plate for Lan.\n\n(Language of this message: English.)");
});

test("an earlier answer goes back exactly as the model wrote it", () => {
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
  // The visitor saw the model's own reply, so the next message has no correction note.
  assert.equal(messages[5].content, "Thanks\n\n(Language of this message: the same as the message above.)");
});

test("a tool result that brings lists is followed by a note that names them", () => {
  const visitor = "Which dish is the cheapest?";
  const messages = MessageConverter.convert([
    {role: "system", content: "S"},
    {role: "user", content: visitor},
    call("c1", "website_get_state"),
    result("c1", {result: {menu: MENU, open: true}}),
    call("c2", "website_add_to_cart", {id: "suon", quantity: 1}),
    result("c2", {ok: true, message: "Added."}),
  ], ToolPrompt.usableTools(TOOLS));
  const note = Lookup.listsNote(new DataIndex().listsIn({menu: MENU}, "website_get_state"));
  assert.match(note, /^Lists that nokey_lookup can filter and sort:\n- menu \(2 records\): .*price \(number\)/);
  // The note comes after the result it describes, before the reminder, which then asks
  // for the lookup and for no second call of the tool.
  assert.match(messages[3].content, /^Result of website_get_state:\n/);
  assert.ok(messages[3].content.endsWith(`\n\n${note}\n\n${Language.reminder(visitor, true, true)}`), messages[3].content);
  assert.match(Language.reminder(visitor, true, true), /do not call that tool again.*call nokey_lookup on it first.*reply now, in English\.\)$/);
  // A result with no list of records gets no note.
  assert.equal(messages[5].content, `Result of website_add_to_cart:\nok: true\nmessage: Added.\n\n${Language.reminder(visitor, true)}`);
});

test("each lists note and the system message stay the same as more results arrive", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  const lan = {id: "suon", name: "Cơm tấm sườn", person: "Lan", quantity: 1};
  const first = [
    {role: "system", content: "You are the assistant."},
    {role: "user", content: "Add a plate of sườn for Lan."},
    call("c1", "website_add_to_cart", {id: "suon", quantity: 1, person: "Lan"}),
    result("c1", {ok: true, cart: {lines: [lan]}}),
  ];
  // The next result holds the same list with one more record, and the menu.
  const later = [
    ...first,
    call("c2", "website_add_to_cart", {id: "tra-da", quantity: 1, person: "Lan"}),
    result("c2", {ok: true, cart: {lines: [lan, {...lan, id: "tra-da", name: "Trà đá"}]}, menu: MENU}),
  ];
  const before = MessageConverter.convert(first, usable);
  const after = MessageConverter.convert(later, usable);
  assert.match(before[3].content, /\n- cart\.lines \(1 record\): /);
  assert.match(after[5].content, /\n- cart\.lines \(2 records\): /);
  assert.match(after[5].content, /\n- menu \(2 records\): /);
  // Every earlier message, with the first note and the system message, is unchanged.
  assert.equal(MessageConverter.isPrefix(before, after), true);
  assert.equal(after[0].content, before[0].content);
  assert.doesNotMatch(after[0].content, /Lists that|cart\.lines/);
});

test("the visitor message after a reply NoKey replaced says which reply the visitor saw", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  const memory = new Map();
  const noteFor = (place) => (place === 2 ? "The cart is empty." : "");
  // The model wrote a wrong price. The visitor saw another reply, and the model's own
  // answer is remembered under it.
  const raw = JSON.stringify({plan: "answer", next: "reply", language: "English", reply: "- Cơm tấm sườn: 40.000 ₫"});
  const shown = "- Cơm tấm sườn: 45.000 ₫";
  AnswerMemory.remember(memory, {kind: "reply", text: shown}, "nokey-1", raw);
  const turn = [
    {role: "system", content: "S"},
    {role: "user", content: "How much is the sườn plate?"},
    {role: "assistant", content: shown},
    {role: "user", content: "And for two people?"},
  ];
  const first = MessageConverter.convert(turn, usable, memory, noteFor);
  assert.equal(first[2].content, raw);
  assert.equal(first[3].content, [
    "And for two people?",
    "[Not from the visitor: the visitor saw this reply in place of your last one:\n- Cơm tấm sườn: 45.000 ₫]",
    "[From the page, not from the visitor: The cart is empty.]",
    "(Language of this message: English.)",
  ].join("\n\n"));
  assert.doesNotMatch(first[1].content, /Not from the visitor/);
  // Later requests repeat the note exactly. A reply the visitor saw as the model wrote
  // it brings none.
  const reply = "Two plates are 90.000 ₫.";
  AnswerMemory.remember(memory, {kind: "reply", text: reply}, "nokey-2", JSON.stringify({plan: "answer", next: "reply", language: "English", reply: reply}));
  const later = MessageConverter.convert([...turn, {role: "assistant", content: reply}, {role: "user", content: "Add them for Lan."}], usable, memory, noteFor);
  assert.equal(MessageConverter.isPrefix(first, later), true);
  assert.equal(later[5].content, "Add them for Lan.\n\n(Language of this message: English.)");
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
