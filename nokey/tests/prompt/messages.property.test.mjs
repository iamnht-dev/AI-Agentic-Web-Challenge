// Feature: nokey-grounded-answers, Property 10: The system prompt does not change as data arrives
//
// For any sequence of tool results added to a conversation, the system message that
// MessageConverter.convert produces is the same text at every step.
//
// **Validates: Requirements 3.14**
//
// Each case plays one conversation as the Runtime sends it, one request per model step:
// the system prompt and the site's tools, a visitor message, the model's tool calls and
// their results, until the model replies and the next visitor message comes. As the
// Runtime does, the next turn's request holds the earlier turns as the visitor messages
// and the replies the visitor saw, without their tool steps. The tool results are JSON
// with lists of records of varied shapes, JSON with no list, and plain text.
//
// A real Session absorbs each request, so its Data_Index grows, and gives convert its
// memory, its page notes and the site's examples, as the responder does. A played model
// answers each step; its raw answers are remembered as the responder remembers them, and
// some of its replies are replaced, so the next visitor message has a correction note.
//
// At every step, the test checks that the system message is byte-identical to the one
// convert gives before any data arrives. It also checks the rule Session.plan() relies
// on to reuse the engine's cache: within a turn, the previous step's messages and the
// model's raw answer start the new ones (MessageConverter.isPrefix); at a new turn,
// every message but the newest is, in order, among those the engine has seen, ending
// with its last answer (MessageConverter.isCondensedFrom). It checks them on convert's
// messages, not through plan() itself, which also gives up the cache when the newest
// message would not fit in the context window.
//
// Run: npm test, or node --test nokey/tests/prompt/messages.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { Session } from "../../src/core/session.js";
import { MessageConverter } from "../../src/prompt/messages.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { AnswerMemory } from "../../src/protocol/answer-memory.js";
import { EventStream } from "../../src/protocol/event-stream.js";
import { TOOLS } from "./sample-tools.mjs";

/**
 * The Runtime's system prompts: the agent's instructions, or its default.
 */
const SYSTEMS = [
  "You are the assistant of Cơm Tấm Cô Ba. Answer from the tools.",
  "You are the front desk of Tidewhistle Guesthouse.\nUse the tools for rooms and rates.",
  "You are a helpful agent.",
];

/**
 * The site's tools as the Runtime sends them: the sample tools, website_add_to_cart and
 * the runtime's render_cruse, which NoKey leaves out, and two more.
 */
const SITE_TOOLS = [
  ...TOOLS,
  {type: "function", function: {name: "website_get_state", description: "Gives the page's state: the menu, the order and the hours.", parameters: {type: "object", properties: {}}}},
  {type: "function", function: {
    name: "website_search_rooms",
    description: "Finds the rooms that sleep a number of guests.",
    parameters: {type: "object", required: ["guests"], properties: {guests: {type: "integer", minimum: 1, maximum: 6}}},
  }},
];

/**
 * The site's examples for the system prompt, in the Demo_Site's shapes: a tool call with
 * its result and the reply after it, and a call of a tool the request may not offer.
 */
const EXAMPLES = [
  {
    visitor: "Add two plates for Lan and one for Minh.",
    note: "The order is empty.",
    answer: {plan: "add the plates", next: "website_add_to_cart", tool_calls: [
      {name: "website_add_to_cart", arguments: {id: "suon", quantity: 2, person: "Lan"}},
      {name: "website_add_to_cart", arguments: {id: "suon", quantity: 1, person: "Minh"}},
    ]},
    result: "ok: true",
    reply: {plan: "confirm", next: "reply", language: "English", reply: "Added."},
  },
  {visitor: "Place the order.", answer: {plan: "place it", next: "website_place_demo_order", tool_calls: [{name: "website_place_demo_order", arguments: {}}]}},
];

/**
 * Visitor messages in the four languages, Vietnamese also without diacritics.
 */
const VISITORS = [
  "Món nào không cay?", "mon nao re nhat vay", "co mon chay ko", "Which room is the cheapest?",
  "Add a plate of sườn for Lan.", "Quels plats ne sont pas épicés ?", "一番安いピザはどれですか？", "ok", "Thanks!",
];

/**
 * The model's replies, and the replies NoKey shows in place of one.
 */
const REPLIES = [
  "Trà đá is the cheapest, at 3.000 ₫.", "Món không cay:\n- Cơm tấm sườn\n- Trà đá",
  "The Garden Room sleeps two, at $135.00 a night.", "Je ne suis pas sûr.", "I can help with the menu and your order here.",
  "ピザ・マルゲリータが一番安いです。",
];
const SHOWN = ["- Trứng ốp la: 8.000 ₫", "- Garden Room: $135.00\n- Lantern Room: $125.00", "I could not confirm this answer. The page shows the details."];

/**
 * Tool results that are plain text, one of them cut-off JSON.
 */
const TEXT_RESULTS = ["Order placed: total 48.000 ₫, ready at 12:10.", "Sorry, the Garden Room is not free on those nights.", "Added 2 × Trà đá for Lan.", "", "{\"menu\": [{\"name\": \"Trà đá\""];

/**
 * Scalars as sites write them: names, choices, rules, prices in the supported styles,
 * whole numbers, booleans and null.
 */
const scalars = fc.oneof(
  {arbitrary: fc.constantFrom("Cơm tấm sườn", "Trà đá", "Garden Room", "Margherita", "rice", "drink", "Dogs on a lead welcome.",
    "45.000 ₫", "$145.00 a night, $175.00 on Friday and Saturday nights", "Adults $38.00, children $22.00", "12,50 €", "1 200", ""), weight: 4},
  {arbitrary: fc.integer({min: 0, max: 300000}), weight: 2},
  {arbitrary: fc.boolean(), weight: 1},
  {arbitrary: fc.constant(null), weight: 1},
);

/**
 * Plain objects with unique keys, in the order the keys come.
 *
 * :param keys: The keys to choose from.
 * :param values: The arbitrary of the values.
 * :param maxLength: The most keys.
 * :return: The arbitrary of the objects.
 */
function objects(keys, values, maxLength) {
  return fc.uniqueArray(fc.tuple(fc.constantFrom(...keys), values), {selector: ([key]) => key, maxLength: maxLength})
    .map((entries) => Object.fromEntries(entries));
}

/**
 * Records of varied shapes: fields of each kind, and nested objects and arrays, which
 * stay part of the record. A list holds one to six of them, or, now and then, copies of
 * one record numbered by n, near and past the 200 records a list keeps, and often longer
 * than the 6,000 characters the prompt keeps of a result.
 */
const records = objects(["id", "name", "title", "label", "price", "category", "spicy", "sleeps", "rates", "times"], fc.oneof(
  {arbitrary: scalars, weight: 6},
  {arbitrary: fc.array(scalars, {maxLength: 3}), weight: 1},
  {arbitrary: objects(["adult", "child"], scalars, 2), weight: 1},
  {arbitrary: fc.array(objects(["time", "seats"], scalars, 2), {minLength: 1, maxLength: 2}), weight: 1},
), 6);
const lists = fc.oneof(
  {arbitrary: fc.array(records, {minLength: 1, maxLength: 6}), weight: 9},
  {arbitrary: fc.tuple(fc.integer({min: 190, max: 215}), records).map(([length, record]) => Array.from({length: length}, (_, n) => ({...record, n: n}))), weight: 1},
);

/**
 * Put a value in an object at a path, making the objects on the way.
 *
 * :param target: The object.
 * :param path: The keys.
 * :param value: The value.
 */
function put(target, path, value) {
  let node = target;
  for (const key of path.slice(0, -1)) {
    node[key] = node[key] && typeof node[key] === "object" && !Array.isArray(node[key]) ? node[key] : {};
    node = node[key];
  }
  node[path[path.length - 1]] = value;
}

/**
 * JSON with one to three lists of records, at the top or under ordinary and wrapper
 * keys at several depths, with scalars beside them.
 */
const withLists = fc.record({
  top: fc.boolean(),
  placed: fc.uniqueArray(fc.tuple(fc.constantFrom("menu", "rooms", "tours", "lines", "zones"), fc.constantFrom([], ["result"], ["data"], ["cart"], ["result", "cart"]), lists),
    {selector: ([key]) => key, minLength: 1, maxLength: 3}),
  extras: objects(["ok", "open", "message", "total"], scalars, 2),
}).map(({top, placed, extras}) => {
  if (top && placed.length === 1) {
    return placed[0][2];
  }
  const value = {...extras};
  for (const [key, path, items] of placed) {
    put(value, [...path, key], items);
  }
  return value;
});

/**
 * JSON with no list of records: objects of scalars, arrays of scalars and empty arrays,
 * such as an emptied cart, which removes the index's list of its name.
 */
const noLists = fc.oneof(
  {arbitrary: objects(["ok", "open", "message", "total", "cart", "tags"], fc.oneof(
    scalars, fc.array(scalars, {maxLength: 3}), objects(["lines", "total"], fc.oneof(scalars, fc.constant([])), 2),
  ), 4), weight: 4},
  {arbitrary: fc.array(scalars, {maxLength: 4}), weight: 1},
);

/**
 * A tool's result, as the Runtime sends it: JSON with lists, JSON without, compact or
 * indented, or plain text; as a string or as content parts.
 */
const results = fc.record({
  text: fc.oneof(
    {arbitrary: fc.tuple(withLists, fc.constantFrom(0, 2)).map(([value, indent]) => JSON.stringify(value, null, indent)), weight: 3},
    {arbitrary: noLists.map((value) => JSON.stringify(value)), weight: 2},
    {arbitrary: fc.oneof(fc.constantFrom(...TEXT_RESULTS), fc.string({maxLength: 40})), weight: 2},
  ),
  asParts: fc.boolean(),
}).map(({text, asParts}) => (asParts ? [{type: "text", text: text}] : text));

/**
 * One model step that calls tools: one of the request's tools, as NoKey's grammar
 * allows, called one to three times, each call with its result. tool picks the tool
 * among those NoKey offers, modulo their number.
 */
const toolSteps = fc.record({
  tool: fc.nat({max: 9}),
  plan: fc.constantFrom("look at the menu", "find the rooms", "add the plates"),
  calls: fc.array(fc.record({args: fc.constantFrom({}, {id: "suon", quantity: 1}, {guests: 2}), result: results}), {minLength: 1, maxLength: 3}),
});

/**
 * One turn: the visitor's message, zero to three tool steps, and the model's reply. When
 * shown is not null, NoKey showed the visitor that reply in place of the model's.
 */
const turns = fc.record({
  visitor: fc.constantFrom(...VISITORS),
  steps: fc.array(toolSteps, {maxLength: 3}),
  reply: fc.constantFrom(...REPLIES),
  shown: fc.oneof({arbitrary: fc.constant(null), weight: 2}, {arbitrary: fc.constantFrom(...SHOWN), weight: 1}),
});

/**
 * One conversation: the system prompt, as a string or content parts; the site's tools,
 * at least one of them offered by NoKey; the site's examples, if any; whether the site
 * gives page notes; and one to four turns.
 */
const conversations = fc.record({
  system: fc.constantFrom(...SYSTEMS),
  systemAsParts: fc.boolean(),
  tools: fc.shuffledSubarray(SITE_TOOLS, {minLength: 1}).filter((tools) => ToolPrompt.usableTools(tools).length > 0),
  examples: fc.constantFrom(undefined, [], EXAMPLES),
  noted: fc.boolean(),
  turns: fc.array(turns, {minLength: 1, maxLength: 4}),
});

/**
 * A site's contextNote: a note for each new visitor message, which changes as the page
 * does. This one counts the messages it was asked about, and gives no note for every
 * third one.
 *
 * :return: The function.
 */
function pageNotes() {
  let asked = 0;
  return () => {
    asked += 1;
    return asked % 3 === 0 ? "" : `The order has ${asked} lines.`;
  };
}

/**
 * Make a reply's text unique in its conversation. AnswerMemory keeps one raw answer per
 * reply text the visitor saw, so two turns that showed the same text would share one,
 * and the engine's cache would stop matching for a reason outside convert.
 *
 * :param text: The reply.
 * :param used: The AnswerMemory keys of the replies so far, which it adds to.
 * :return: The text, or the text followed by " (2)", " (3)" and so on.
 */
function unique(text, used) {
  let out = text;
  for (let n = 2; used.has(AnswerMemory.replyKey(out)); n += 1) {
    out = `${text} (${n})`;
  }
  used.add(AnswerMemory.replyKey(out));
  return out;
}

/**
 * Say where two conversations first differ, for an assertion's message.
 *
 * :param before: The messages that should start `after`.
 * :param after: The messages.
 * :return: The first message that changed, with both texts, or what `after` added.
 */
function difference(before, after) {
  const at = before.findIndex((message, n) => after[n]?.role !== message.role || after[n]?.content !== message.content);
  if (at < 0) {
    return `${after.length - before.length} messages added`;
  }
  return `message ${at} was ${JSON.stringify(before[at].content).slice(0, 300)}, then ${JSON.stringify(after[at]?.content).slice(0, 300)}`;
}

test("the system message is the same text at every step as tool results arrive, and earlier messages stay as the engine saw them", async () => {
  // How many conversations had a list in the index at some step, or a correction note.
  const seen = {indexed: 0, corrected: 0};
  await fc.assert(
    fc.property(conversations, ({system, systemAsParts, tools, examples, noted, turns}) => {
      const usable = ToolPrompt.usableTools(tools);
      const first = {role: "system", content: systemAsParts ? [{type: "text", text: system}] : system};
      const session = new Session({examples: examples, contextNote: noted ? pageNotes() : undefined});
      const noteFor = (place, text) => session.noteFor(place, text);
      // The system message before any data arrives: no session and no tool result.
      const opening = MessageConverter.convert([first], usable, undefined, undefined, examples)[0];
      // Every message the engine has seen, as Session.plan() sends them when the cache
      // matches: the first request's, then each request's newest, each followed by the
      // model's answer.
      const engine = [];
      const history = [];
      const used = new Set();
      let indexed = false;
      let corrected = false;
      let answers = 0;
      turns.forEach((turn, at) => {
        const messages = [first, ...history, {role: "user", content: turn.visitor}];
        let previous = null;
        for (let place = 0; place <= turn.steps.length; place += 1) {
          const where = `turn ${at + 1}, request ${place + 1}`;
          session.absorb({messages: messages, tools: tools});
          indexed ||= !session.index.isEmpty();
          const converted = MessageConverter.convert(messages, usable, session.memory, noteFor, session.options.examples);
          assert.equal(converted[0].role, "system", where);
          assert.equal(converted[0].content, opening.content, `The system message changed at ${where}`);
          corrected ||= converted.some((message) => message.content.includes("[Not from the visitor: the visitor saw this reply"));
          if (previous !== null) {
            assert.ok(MessageConverter.isPrefix(previous, converted) && converted.length === previous.length + 1,
              `At ${where}, ${difference(previous, converted)}`);
          } else if (engine.length > 0) {
            assert.ok(MessageConverter.isCondensedFrom(converted.slice(0, -1), engine), `At ${where}, the earlier turns are not as the engine saw them`);
          }
          engine.push(...(engine.length === 0 ? converted : converted.slice(-1)));
          // The model answers: the turn's next tool calls, then its reply.
          const id = `nokey-${answers += 1}`;
          let raw = "";
          if (place < turn.steps.length) {
            const {tool, plan, calls} = turn.steps[place];
            const name = usable[tool % usable.length].name;
            const made = calls.map((call) => ({name: name, arguments: call.args}));
            raw = `<think>\n</think>\n${JSON.stringify({plan: plan, next: name, tool_calls: made})}`;
            AnswerMemory.remember(session.memory, {kind: "calls", calls: made}, id, raw);
            messages.push({role: "assistant", content: null, tool_calls: calls.map((call, n) => ({
              id: EventStream.callId(id, n), type: "function", function: {name: name, arguments: JSON.stringify(call.args)},
            }))});
            calls.forEach((call, n) => messages.push({role: "tool", tool_call_id: EventStream.callId(id, n), name: name, content: call.result}));
          } else {
            const own = unique(turn.reply, used);
            const shown = turn.shown === null ? own : unique(turn.shown, used);
            raw = `<think>\n</think>\n${JSON.stringify({plan: "answer the visitor", next: "reply", language: "the visitor's", reply: own})}`;
            // A replaced reply is remembered under the text the visitor saw, as the
            // responder keeps the model's own answer for the cache.
            AnswerMemory.remember(session.memory, {kind: "reply", text: shown}, id, raw);
            history.push({role: "user", content: turn.visitor}, {role: "assistant", content: shown});
          }
          engine.push({role: "assistant", content: raw});
          previous = [...converted, {role: "assistant", content: raw}];
        }
      });
      seen.indexed += indexed ? 1 : 0;
      seen.corrected += corrected ? 1 : 0;
    }),
    {numRuns: 100},
  );
  // The generators reach what the property is about: data in the index, and a reply
  // NoKey replaced.
  assert.ok(seen.indexed > 0 && seen.corrected > 0, JSON.stringify(seen));
});
