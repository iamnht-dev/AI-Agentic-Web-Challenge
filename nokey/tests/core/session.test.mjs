// Checks the session's Data_Index (Requirements 3.1 and 3.2): each JSON tool result in
// a request is indexed under the name of its tool, a new chat starts again from the
// facts read ahead, and the warmup indexes those facts before the first visitor
// message, while the opening still waits to prime and on a site with nothing to prime.
// A stand-in engine and router take the place of WebLLM, so no test needs WebGPU.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { Session } from "../../src/core/session.js";
import { warmup } from "../../src/core/warmup.js";
import { DEFAULT_MODEL } from "../../src/engine/models.js";

/**
 * The system prompt of the agent the visitor talks to.
 */
const SYSTEM = "You are the assistant of Cơm Tấm Cô Ba.";

/**
 * The facts the Demo_Site gives NoKey to read ahead, with fewer items.
 */
const FACTS = {
  tool: "website_get_restaurant_state",
  note: "the menu and the restaurant's facts",
  result: {
    menu: [
      {id: "suon", name: "Cơm tấm sườn", price: "45.000 ₫", category: "rice", spicy: false},
      {id: "tra-da", name: "Trà đá", price: "3.000 ₫", category: "drink", spicy: false},
    ],
    delivery: {zones: [{id: "near", label: "Under 2 km", fee: "15.000 ₫"}]},
  },
};

/**
 * The lists of FACTS, as listsOf() gives them.
 */
const READ_AHEAD_LISTS = [
  ["menu", FACTS.tool, 2],
  ["delivery.zones", FACTS.tool, 1],
];

/**
 * Make a tool call, as the runtime sends it back in an assistant message.
 *
 * :param id: The call's id.
 * :param name: The tool's name.
 * :return: The call.
 */
function call(id, name) {
  return {id: id, type: "function", function: {name: name, arguments: "{}"}};
}

/**
 * Make a request for the agent the visitor talks to.
 *
 * :param messages: The messages after the system prompt.
 * :return: The request's JSON body.
 */
function request(...messages) {
  return {messages: [{role: "system", content: SYSTEM}, ...messages]};
}

/**
 * Describe a session's lists.
 *
 * :param session: The session.
 * :return: [name, source, number of records] for each list, in the index's order.
 */
function listsOf(session) {
  return session.index.summary().lists.map((list) => [list.name, list.source, list.records]);
}

/**
 * Run the warmup with a stand-in engine, and a router that keeps the priming task
 * without running it, as when the model is still busy.
 *
 * :param session: The session.
 * :param options: install()'s options.
 * :return: The tasks the warmup scheduled.
 */
async function warm(session, options) {
  const scheduled = [];
  await warmup(session, () => ({}), options, {
    router: {schedule: (task) => scheduled.push(task)},
    model: () => DEFAULT_MODEL,
    readyText: () => "ready",
    primed: () => {},
  });
  return scheduled;
}

test("absorb indexes each JSON tool result under the name of the tool that returned it", () => {
  const session = new Session();
  const lists = session.absorb(request(
    {role: "user", content: "Which rooms sleep two?"},
    {role: "assistant", content: null, tool_calls: [call("call_1", "website_get_guesthouse_state"), call("call_2", "website_search_rooms")]},
    {role: "tool", tool_call_id: "call_1", content: JSON.stringify({result: {rooms: [{name: "Garden Room"}, {name: "Lantern Room"}]}})},
    {role: "tool", tool_call_id: "call_2", content: [{type: "text", text: JSON.stringify({matches: [{name: "Garden Room", rates: "$135.00 a night"}]})}]},
    // A result whose call is not in the request names its tool itself.
    {role: "tool", tool_call_id: "call_0", name: "website_get_house_policies", content: JSON.stringify([{title: "Pets", text: "Dogs welcome."}])},
  ));
  assert.deepEqual(lists.map((list) => list.name), ["rooms", "matches", "website_get_house_policies"]);
  assert.deepEqual(listsOf(session), [
    ["rooms", "website_get_guesthouse_state", 2],
    ["matches", "website_search_rooms", 1],
    ["website_get_house_policies", "website_get_house_policies", 1],
  ]);
});

test("absorb adds no list for a tool result that is not JSON, only its numbers", () => {
  const session = new Session();
  const lists = session.absorb(request(
    {role: "user", content: "Đặt món giúp mình"},
    {role: "assistant", content: null, tool_calls: [call("call_1", "website_place_demo_order"), call("call_2", "website_get_restaurant_state")]},
    {role: "tool", tool_call_id: "call_1", content: "Order placed: total 48.000 ₫, ready at 12:10."},
    {role: "tool", tool_call_id: "call_2", content: "{\"menu\": [{\"name\": \"Trà đá\""},
  ));
  assert.deepEqual(lists, []);
  assert.equal(session.index.isEmpty(), true);
  assert.ok(session.index.knownNumbers().has(48000), "the reply check should know the total");
});

test("a new chat is one visitor message and no earlier answer, for the agent the visitor talks to", () => {
  const session = new Session();
  const first = request({role: "user", content: "Xin chào"});
  assert.equal(session.isNewChat(first), true);
  session.absorb(first);
  assert.equal(session.isNewChat(request({role: "user", content: "Món nào cay?"})), true);
  assert.equal(session.isNewChat(request(
    {role: "user", content: "Xin chào"},
    {role: "assistant", content: "Chào bạn!"},
    {role: "user", content: "Món nào cay?"},
  )), false);
  assert.equal(session.isNewChat(request(
    {role: "user", content: "Món nào cay?"},
    {role: "assistant", content: null, tool_calls: [call("call_1", "website_get_restaurant_state")]},
    {role: "tool", tool_call_id: "call_1", content: "{}"},
  )), false);
  // An agent that the site's agents call, in the middle of a turn.
  assert.equal(session.isNewChat({messages: [
    {role: "system", content: "You place and cancel bookings."},
    {role: "user", content: "Book the Garden Room for two nights."},
  ]}), false);
});

test("reset keeps the prime and the read-ahead lists, and clears what the conversation added", () => {
  const session = new Session({contextNote: () => "The order is empty."});
  session.absorbReadAhead(FACTS);
  const prime = {system: SYSTEM, user: "(opening)", raw: "{\"reply\":\"Ready.\"}"};
  session.prime = prime;
  session.transcript = [{role: "system", content: SYSTEM}, {role: "assistant", content: prime.raw}];
  // The chat brings a newer menu and the order.
  session.absorb(request(
    {role: "user", content: "Thêm 1 trà đá"},
    {role: "assistant", content: null, tool_calls: [call("call_1", "website_add_to_cart")]},
    {role: "tool", tool_call_id: "call_1", content: JSON.stringify({menu: FACTS.result.menu.slice(1), cart: {lines: [{name: "Trà đá", quantity: 1}]}})},
  ));
  assert.equal(session.index.list("menu").records.length, 1);
  session.noteFor(1, "Thêm 1 trà đá");
  session.memory.set("reply:Đã thêm.", "{\"reply\":\"Đã thêm.\"}");
  session.lastReply = {visitor: "Thêm 1 trà đá", reply: "Đã thêm."};
  session.correction = "Đã thêm 1 trà đá.";
  session.reset();
  assert.deepEqual(listsOf(session), READ_AHEAD_LISTS);
  assert.equal(session.lastReply, null);
  assert.equal(session.correction, null);
  assert.equal(session.memory.size, 0);
  assert.equal(session.notes.size, 0);
  assert.equal(session.prime, prime);
  assert.equal(session.transcript.length, 2, "what the engine's cache holds stays");
});

test("the warmup indexes the read-ahead lists before the first message, while the opening waits to prime", async () => {
  const session = new Session();
  session.primeSource = {system: SYSTEM, tools: []};
  const scheduled = await warm(session, {readAhead: async () => FACTS});
  assert.equal(scheduled.length, 1, "the opening waits its turn in the router's queue");
  assert.equal(session.prime, null);
  assert.deepEqual(listsOf(session), READ_AHEAD_LISTS);
  // The first message starts a new chat, which keeps them.
  const first = request({role: "user", content: "Món nào rẻ nhất?"});
  assert.equal(session.isNewChat(first), true);
  session.reset();
  session.absorb(first);
  assert.deepEqual(listsOf(session), READ_AHEAD_LISTS);
});

test("the warmup indexes the read-ahead lists on a site with nothing to prime", async () => {
  const session = new Session();
  const scheduled = await warm(session, {readAhead: async () => FACTS});
  assert.equal(scheduled.length, 0);
  assert.deepEqual(listsOf(session), READ_AHEAD_LISTS);
});
