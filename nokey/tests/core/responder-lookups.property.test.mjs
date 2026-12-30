// Feature: nokey-grounded-answers, Property 5: Lookups stay inside NoKey
//
// For any scripted sequence of model answers that contains lookup calls and ends in a
// reply or in site tool calls, the events the responder writes for the Runtime contain no
// nokey_lookup call and no lookup result.
//
// **Validates: Requirements 3.5**
//
// The generators:
//
// - A site: a read tool and an action tool, and 1 to 3 lists of 1 to 4 records under
//   their names, wrapped in "result" or "data" or not. Each record has an id, a
//   Record_Name unique in the site, and a price from few amounts, so prices tie, written
//   as đồng, as dollars or as a plain number; and sometimes a category, a spicy flag and a
//   note, most notes with amounts of money, which give the list amount fields when 80
//   percent of its records hold one.
// - The index: Session.absorb() of a request whose result of the read tool holds the
//   lists, or the read-ahead facts, with or without an earlier call of the read tool.
// - A script: 0 to 3 nokey_lookup calls, built from the index's lists and fields: three
//   in five valid, one in five valid but matching nothing, and one in five broken: a list
//   or a field the index does not hold, an operator the field does not take, a value that
//   is no number, or an unknown sortBy. Half the time, a call that repeats the request's
//   earlier call is among them. Last comes a reply, three times in four, or calls of a
//   site tool. A reply joins filler words with 0 to 3 Record_Names and holds no amount,
//   so the reply check passes it unless it names records no lookup returned. Calls repeat
//   the earlier call, or are 1 to 3 calls of the action. That is 1 to 5 answers, and the
//   scripted model has a plain reply after them, for a guard that asks once more.
//
// The test reads the response as the Runtime does. No string in its events, no reply
// text and no tool call may hold nokey_lookup, a lookup's arguments, a line of a lookup's
// result or of the message NoKey gave the model after a lookup call, ROWS_RULE or
// NONE_MATCH. The answer must be what play() makes of the script, from design.md's
// responder steps: the scripted calls or reply, or what a guard puts in their place, after
// as many generations and with the same lookups.
//
// Run: npm test, or node --test nokey/tests/core/responder-lookups.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { AnswerLoop } from "../../src/core/answer-loop.js";
import { Guards } from "../../src/core/guards.js";
import { Session } from "../../src/core/session.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { LookupSchema } from "../../src/grounding/lookup-schema.js";
import { RecordFields } from "../../src/grounding/record-fields.js";
import { MessageConverter } from "../../src/prompt/messages.js";
import { SYSTEM, ask, finishOf, lookup, make, pieces, reply, scripted } from "./scripted-model.mjs";

/**
 * The sites' tools: the one that reads the site's data, and the one that acts.
 */
const SITES = [
  {read: "website_get_restaurant_state", act: "website_add_to_cart"},
  {read: "website_get_guesthouse_state", act: "website_book_room"},
  {read: "website_get_pizza_menu", act: "website_order_pizza"},
];

/**
 * The names of a site's lists, and the Record_Names of its records. No name holds
 * another, and no words of FILLER make one, so a reply mentions exactly the names it joins.
 */
const LISTS = ["menu", "rooms", "tours", "specials"];
const NAMES = [
  "Cơm tấm sườn", "Cơm tấm chay", "Trứng ốp la", "Trà đá", "Chè ba màu", "Bánh flan", "Canh chua", "Garden Room",
  "Lantern Room", "Sea View Suite", "Harbor Cruise", "Whale Watch", "Sunset Sail", "Pizza Margherita", "Quattro Formaggi",
  "Basil Calzone",
];

/**
 * A record's other values: its price and how a list writes prices, its category, and
 * its note.
 */
const PRICES = [3, 8, 12, 45];
const PRICE_STYLES = [(amount) => `${amount}.000 ₫`, (amount) => `$${amount}.50`, (amount) => amount * 1000];
const CATEGORIES = ["main", "side", "drink", "dessert"];
const NOTES = ["Adults $38.00, children $22.00", "From $12.00 a person", "Weekends $15.00", "Ask the staff"];

/**
 * The visitor's messages, and the words of the scripted replies, which hold no
 * Record_Name and no number.
 */
const QUESTIONS = ["Món nào rẻ nhất?", "Which room is the cheapest?", "Quelles pizzas ne sont pas épicées ?", "一番安いツアーはどれですか？"];
const FILLER = ["Dạ", "here", "is", "what", "we", "have", "voici", "nos", "choix", "today"];

/**
 * The reply the scripted model gives after the script, and the ways to break a lookup
 * call.
 */
const TAIL = {kind: "reply", names: [], text: "Happy to help with anything else."};
const BREAKS = ["list", "field", "op", "value", "sortBy"];

/**
 * A site, from a draft: its tools, its data under its lists' names, where NoKey reads the
 * data, and the visitor's message. source is "tool result", for a request whose result of
 * the read tool holds the data; "read-ahead", for the read-ahead facts and a request with
 * the visitor's message alone; or "read-ahead and a call", for the read-ahead facts and a
 * request with an earlier call of the read tool, whose result holds no list. history
 * tells whether the request has that earlier call.
 */
const sites = fc.record({
  tools: fc.constantFrom(...SITES),
  lists: fc.shuffledSubarray(LISTS, {minLength: 1, maxLength: 3}),
  drafts: fc.array(fc.record({
    style: fc.nat({max: PRICE_STYLES.length - 1}),
    notes: fc.boolean(),
    records: fc.array(fc.record({
      price: fc.constantFrom(...PRICES),
      category: fc.option(fc.constantFrom(...CATEGORIES)),
      spicy: fc.option(fc.boolean()),
      note: fc.constantFrom(...NOTES),
    }, {noNullPrototype: true}), {minLength: 1, maxLength: 4}),
  }, {noNullPrototype: true}), {minLength: 3, maxLength: 3}),
  names: fc.shuffledSubarray(NAMES, {minLength: 12, maxLength: 12}),
  wrapper: fc.constantFrom(null, "result", "data"),
  source: fc.constantFrom("tool result", "read-ahead", "read-ahead and a call"),
  question: fc.constantFrom(...QUESTIONS),
}, {noNullPrototype: true}).map(({tools, lists, drafts, names, wrapper, source, question}) => {
  const data = {};
  let made = 0;
  lists.forEach((list, at) => {
    const {style, notes, records} = drafts[at];
    data[list] = records.map((draft) => {
      made += 1;
      return {id: `r${made}`, name: names[made - 1], price: PRICE_STYLES[style](draft.price),
        ...(draft.category === null ? {} : {category: draft.category}),
        ...(draft.spicy === null ? {} : {spicy: draft.spicy}),
        ...(notes ? {note: draft.note} : {})};
    });
  });
  const value = wrapper === null ? data : {[wrapper]: data};
  return {read: tools.read, act: tools.act, value: value, source: source, history: source !== "read-ahead", question: question};
});

/**
 * Make the request the Runtime sends for a site: the system prompt, the visitor's
 * message, and, with history, the earlier call of the read tool and its result.
 *
 * :param site: The site.
 * :return: The request's JSON body.
 */
function requestOf(site) {
  const messages = [{role: "system", content: SYSTEM}, {role: "user", content: site.question}];
  if (site.history) {
    messages.push(
      {role: "assistant", content: null, tool_calls: [{id: "c1", type: "function", function: {name: site.read, arguments: "{}"}}]},
      {role: "tool", tool_call_id: "c1", content: site.source === "tool result" ? JSON.stringify(site.value) : "{\"ok\":true}"},
    );
  }
  const tools = [
    {type: "function", function: {name: site.read, description: "Gives the site's data.", parameters: {type: "object", properties: {}}}},
    {type: "function", function: {name: site.act, description: "Adds an item.", parameters: {
      type: "object",
      properties: {id: {type: "string"}, quantity: {type: "integer", minimum: 1}},
      required: ["id", "quantity"],
    }}},
  ];
  return {messages: messages, tools: tools};
}

/**
 * Make a new session for a site: with the read-ahead facts, unless the request's tool
 * result brings the data.
 *
 * :param site: The site.
 * :return: The session.
 */
function sessionOf(site) {
  const session = new Session();
  if (site.source !== "tool result") {
    session.absorbReadAhead({tool: site.read, note: "the site's data", result: site.value});
  }
  return session;
}

/**
 * Build the index that the responder's session holds while it answers the site's
 * request: the session's, once Session.absorb() has read the request.
 *
 * :param site: The site.
 * :return: The Data_Index.
 */
function indexOf(site) {
  const session = sessionOf(site);
  session.absorb(requestOf(site));
  return session.index;
}

/**
 * Make a filter on one of a list's fields: an operator the field's kind takes, and a
 * value it takes for that operator. A boolean takes "true" or "false"; a number, one of
 * the list's values or any whole number; a choice's equals and notEquals, one of its
 * values; and any other test, the start of a value of the list, or "zzz", which none
 * holds.
 *
 * :param list: The list, as the index holds it.
 * :return: The arbitrary of {field, op, value}.
 */
function filterOf(list) {
  return fc.constantFrom(...list.fields).chain((field) => fc.constantFrom(...LookupSchema.operators(field)).chain((op) => {
    const present = list.records.map((record) => RecordFields.value(record, field)).filter((value) => value !== null);
    const exact = op === "equals" || op === "notEquals";
    const values = field.kind === "boolean" ? fc.constantFrom("true", "false")
      : field.kind === "number" ? fc.oneof(fc.constantFrom(...present), fc.integer({min: 0, max: 50000}))
        : field.kind === "choice" && exact ? fc.constantFrom(...field.values)
          : fc.constantFrom(...present.map((value) => String(value).slice(0, 4)), "zzz");
    return values.map((value) => ({field: field.name, op: op, value: value}));
  }));
}

/**
 * Break a valid call in one way: a list or a field the index does not hold, an operator
 * the field does not take, a value that is no number for the price, which every list has
 * as a number field, or a sortBy the list does not hold.
 *
 * :param index: The Data_Index.
 * :param args: A valid call.
 * :param how: One of BREAKS.
 * :return: The broken call, which Lookup.run() answers with an error.
 */
function broken(index, args, how) {
  const added = {
    field: {field: "colour", op: "equals", value: "red"},
    op: {field: index.list(args.list).fields[0].name, op: "between", value: "a"},
    value: {field: "price", op: "atLeast", value: "cheap"},
  };
  return how === "list" ? {...args, list: "dishes"} : how === "sortBy" ? {...args, sortBy: "colour"}
    : {...args, filters: [...args.filters, added[how]]};
}

/**
 * Make an answer that calls nokey_lookup: three in five times a valid call on one of the
 * index's lists, with 0 to 2 filters, a sortBy among its number fields or none, either
 * order and a limit of 0 to 3; one in five such a call with one more filter, which no
 * price passes, so it matches nothing; and one in five such a call broken.
 *
 * :param index: The Data_Index.
 * :return: The arbitrary of {kind: "lookup", args}.
 */
function lookups(index) {
  const valid = fc.constantFrom(...index.lists()).chain((list) => fc.tuple(
    fc.array(filterOf(list), {maxLength: 2}),
    fc.constantFrom("", ...list.fields.filter((field) => field.kind === "number").map((field) => field.name)),
    fc.constantFrom("smallest first", "largest first"),
    fc.integer({min: 0, max: 3}),
  ).map(([filters, sortBy, order, limit]) => ({list: list.name, filters: filters, sortBy: sortBy, order: order, limit: limit})));
  const none = valid.map((args) => ({...args, filters: [...args.filters, {field: "price", op: "atLeast", value: 1000000}]}));
  const invalid = fc.tuple(valid, fc.constantFrom(...BREAKS)).map(([args, how]) => broken(index, args, how));
  return fc.oneof({weight: 3, arbitrary: valid}, {weight: 1, arbitrary: none}, {weight: 1, arbitrary: invalid})
    .map((args) => ({kind: "lookup", args: args}));
}

/**
 * Make a reply: 1 to 5 words of FILLER, then, three times in four, 1 to 3 of the index's
 * Record_Names, joined with commas or as a list, one name a line.
 *
 * :param index: The Data_Index.
 * :return: The arbitrary of {kind: "reply", names, text}, with names the Record_Names the
 *   text mentions.
 */
function replies(index) {
  const names = index.recordNames();
  return fc.tuple(
    fc.array(fc.constantFrom(...FILLER), {minLength: 1, maxLength: 5}),
    fc.oneof({weight: 1, arbitrary: fc.constant([])}, {weight: 3, arbitrary: fc.subarray(names, {minLength: 1, maxLength: Math.min(3, names.length)})}),
    fc.boolean(),
  ).map(([words, names, listed]) => {
    const start = words.join(" ");
    const text = names.length === 0 ? `${start}.` : listed ? `${start}:\n- ${names.join("\n- ")}` : `${start}: ${names.join(", ")}.`;
    return {kind: "reply", names: names, text: text};
  });
}

/**
 * Make the answer that calls the site's read tool again, as the request's earlier call
 * did, so that the repeated-call guard acts on it once when the request has that call.
 */
const again = (site) => ({kind: "calls", repeat: true, calls: [{name: site.read, arguments: {}}]});

/**
 * Make an answer that calls a site tool: the read tool again, or the action 1 to 3 times.
 *
 * :param site: The site.
 * :return: The arbitrary of {kind: "calls", repeat, calls}, with calls as [{name, arguments}].
 */
function siteCalls(site) {
  // The ids of the site's own records, since a code-like value that nobody gave gets the
  // invented-value guard's retry.
  const ids = [...JSON.stringify(site.value).matchAll(/"id":"(r\d+)"/g)].map((found) => found[1]);
  const act = fc.array(fc.tuple(fc.constantFrom(...ids), fc.integer({min: 1, max: 3})), {minLength: 1, maxLength: 3})
    .map((items) => ({kind: "calls", repeat: false, calls: items.map(([id, quantity]) => ({name: site.act, arguments: {id: id, quantity: quantity}}))}));
  return fc.oneof(fc.constant(again(site)), act);
}

/**
 * Make a script for a site: 0 to 3 lookup calls, half the time with the read tool's
 * repeated call among them, then a reply, three times in four, or calls of a site tool.
 *
 * :param site: The site.
 * :param index: The index the responder's session holds for the site.
 * :return: The arbitrary of the answers, 1 to 5 of them.
 */
function scripts(site, index) {
  return fc.tuple(
    fc.array(lookups(index), {maxLength: 3}),
    fc.option(fc.nat({max: 3}), {freq: 2}),
    fc.oneof({weight: 3, arbitrary: replies(index)}, {weight: 1, arbitrary: siteCalls(site)}),
  ).map(([looked, at, last]) => {
    const script = [...looked];
    if (at !== null) {
      script.splice(Math.min(at, script.length), 0, again(site));
    }
    return [...script, last];
  });
}

/**
 * A site and a script for it.
 */
const cases = sites.chain((site) => scripts(site, indexOf(site)).map((script) => ({site: site, script: script})));

/**
 * Write an answer as the model writes it under ToolPrompt.answerSchema().
 *
 * :param answer: An answer of a script.
 * :return: The raw answer.
 */
function rawOf(answer) {
  return answer.kind === "lookup" ? lookup(answer.args) : answer.kind === "reply" ? reply(answer.text)
    : JSON.stringify({plan: "use a tool", next: answer.calls[0].name, tool_calls: answer.calls});
}

/**
 * Play a script as design.md's responder steps answer it, for the answers this test
 * writes, whose replies hold no amount and come with no last reply to repeat:
 *
 * - A request runs at most MAX_GENERATIONS generations. A lookup is offered while the
 *   grammar is the whole answer's, fewer than MAX_LOOKUPS ran, errors included, and two
 *   generations are left. An offered lookup runs. One not offered gets a note and the
 *   reply grammar, or, with no generation left, UNCONFIRMED.
 * - Calls that repeat the request's earlier call, while a generation is left, get the
 *   earlier result under the same grammar the first time, and a note and the reply
 *   grammar after that. Other calls go to the Runtime.
 * - A reply that names a record no lookup returned, after a lookup that ran, becomes the
 *   rows of the last lookup that ran, or, when it returned none, gets one more try under
 *   the reply grammar while a generation is left, and then UNCONFIRMED. Any other reply
 *   goes to the Runtime.
 *
 * :param script: The answers, in order.
 * :param index: The index the responder's session holds.
 * :param history: True when the request has the earlier call.
 * :return: {answer, generations, lookups}: answer, {kind: "calls", calls} or {kind:
 *   "reply", text}, as the Runtime gets it; the generations run; and the results of the
 *   lookups run, in order, from Lookup.run().
 */
function play(script, index, history) {
  const ran = [];
  const used = new Set();
  let mode = "answer";
  for (let at = 0; at < AnswerLoop.MAX_GENERATIONS; at += 1) {
    const offered = mode === "answer" && ran.length < AnswerLoop.MAX_LOOKUPS && AnswerLoop.MAX_GENERATIONS - at >= 2;
    const left = AnswerLoop.MAX_GENERATIONS - at - 1;
    const answer = script[at];
    const end = (sent) => ({answer: sent, generations: at + 1, lookups: ran});
    if (answer.kind === "lookup") {
      if (offered) {
        ran.push(Lookup.run(index, answer.args));
      } else if (left < 1) {
        return end({kind: "reply", text: Guards.UNCONFIRMED});
      } else {
        mode = "reply";
      }
      continue;
    }
    if (answer.kind === "calls") {
      if (answer.repeat && history) {
        if (left < 1) return end({kind: "reply", text: Guards.UNCONFIRMED});
        mode = !used.has("repeated-call") && answer.calls.some(call => index.lists().some(list => list.source === call.name)) && left >= 2 ? "answer" : "reply";
        used.add("repeated-call"); continue;
      }
      return end({kind: "calls", calls: answer.calls});
    }
    const ok = ran.filter((found) => found.ok);
    const returned = new Set(ok.flatMap((found) => found.names));
    if (ok.length > 0 && answer.names.some((name) => !returned.has(name))) {
      const last = ok[ok.length - 1];
      if (last.rows.length > 0) {
        return end({kind: "reply", text: Lookup.rowsReply(last)});
      }
      if (!used.has("none-match") && left >= 1) {
        used.add("none-match");
        mode = "reply";
        continue;
      }
      return end({kind: "reply", text: Guards.UNCONFIRMED});
    }
    return end({kind: "reply", text: answer.text});
  }
  return {answer: {kind: "reply", text: Guards.UNCONFIRMED}, generations: AnswerLoop.MAX_GENERATIONS, lookups: ran};
}

/**
 * Give every text the responder wrote for the Runtime: the chunks as JSON, each string in
 * them at any depth, which holds each reply piece and each tool call's name and
 * arguments, and the reply's pieces joined, since a text may span two pieces.
 *
 * :param chunks: The response's chunks, from ask().
 * :return: The texts.
 */
function written(chunks) {
  const texts = [JSON.stringify(chunks), pieces(chunks).join("")];
  const collect = (value) => {
    if (typeof value === "string") {
      texts.push(value);
    } else if (value !== null && typeof value === "object") {
      Object.values(value).forEach(collect);
    }
  };
  collect(chunks);
  return texts;
}

/**
 * Give the texts that must stay inside NoKey: the lookup's name, ROWS_RULE and
 * NONE_MATCH; and for each lookup call of the script, its arguments as JSON, as written
 * and with sorted keys, each line of its result from Lookup.run(), an error's text after
 * "Error from nokey_lookup: " too, and each line of the message NoKey gave the model
 * after it: its result and the reminder, or the note when NoKey did not run it.
 *
 * :param script: The answers.
 * :param index: The index the responder's session holds.
 * :param runs: The scripted model's runs, one per generation, in the script's order.
 * :return: The texts.
 */
function insideTexts(script, index, runs) {
  const lines = (text) => text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const texts = [Lookup.NAME, Lookup.ROWS_RULE, Lookup.NONE_MATCH];
  script.forEach((answer, at) => {
    if (answer.kind === "lookup") {
      const found = Lookup.run(index, answer.args);
      const after = runs[at + 1]?.messages.at(-1).content ?? "";
      texts.push(JSON.stringify(answer.args), MessageConverter.canonical(answer.args), ...lines(found.text), ...lines(after));
      if (!found.ok) {
        texts.push(found.text.slice(`Error from ${Lookup.NAME}: `.length));
      }
    }
  });
  return texts;
}

test("no lookup call, argument or result reaches the Runtime, and the scripted answer arrives as the guards leave it", async () => {
  // What the generators reached: lookups that ran and that failed; the guards on a lookup
  // past the limit, on a repeated call, on stray names after a lookup with records, and on
  // stray names after a lookup that matched none; and calls and replies for the Runtime.
  const seen = {ran: 0, error: 0, limit: 0, repeated: 0, rows: 0, noneMatch: 0, calls: 0, reply: 0};
  await fc.assert(
    fc.asyncProperty(cases, async ({site, script}) => {
      const index = indexOf(site);
      const played = [...script, TAIL];
      const model = scripted(...played.map((answer) => rawOf(answer)));
      const made = make(sessionOf(site), model);
      const chunks = await ask(made, requestOf(site));
      const texts = written(chunks);
      for (const inside of insideTexts(script, index, model.runs)) {
        const text = texts.find((item) => item.includes(inside));
        assert.equal(text, undefined, `the Runtime got ${JSON.stringify(inside)} in ${JSON.stringify(text)}`);
      }
      const calls = chunks.flatMap((chunk) => chunk.choices?.[0]?.delta?.tool_calls ?? [])
        .map((item) => ({name: item.function.name, arguments: JSON.parse(item.function.arguments)}));
      const asked = new Set(script.filter((answer) => answer.kind === "lookup").map((answer) => MessageConverter.canonical(answer.args)));
      assert.ok(calls.every((item) => item.name !== Lookup.NAME && !asked.has(MessageConverter.canonical(item.arguments))),
        `a call for the Runtime is a lookup: ${JSON.stringify(calls)}`);
      // The answer is the script's, after as many generations and the same lookups as
      // the responder steps give.
      const want = play(played, index, site.history);
      assert.equal(model.runs.length, want.generations);
      const steps = made.responder.steps;
      assert.deepEqual(steps.filter((step) => step.lookup).map((step) => [step.lookup.ok, step.lookup.names]), want.lookups.map((found) => [found.ok, found.names]));
      if (want.answer.kind === "calls") {
        assert.deepEqual(calls, want.answer.calls);
        assert.deepEqual(pieces(chunks), []);
        assert.equal(finishOf(chunks), "tool_calls");
      } else {
        assert.deepEqual(calls, []);
        assert.equal(pieces(chunks).join(""), want.answer.text);
        assert.equal(finishOf(chunks), "stop");
      }
      const guards = steps.map((step) => step.guard);
      seen.ran += Number(want.lookups.some((found) => found.ok));
      seen.error += Number(want.lookups.some((found) => !found.ok));
      seen.limit += Number(guards.includes("lookup-limit"));
      seen.repeated += Number(guards.includes("repeated-call"));
      seen.rows += Number(guards.includes("stray-names"));
      seen.noneMatch += Number(guards.includes("none-match"));
      seen[want.answer.kind] += 1;
    }),
    {numRuns: 100},
  );
  assert.deepEqual(Object.keys(seen).filter((what) => seen[what] === 0), [], JSON.stringify(seen));
});
