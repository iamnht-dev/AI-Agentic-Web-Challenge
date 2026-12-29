// Feature: nokey-grounded-answers, Property 14: Nothing reaches the Runtime before the check
//
// For any scripted run that ends in a reply, every text event written for the Runtime
// comes after the "checking" progress event, and the text written equals the checked
// reply.
//
// **Validates: Requirements 4.8**
//
// The generators:
//
// - A site: a menu of 3 to 5 records, read ahead, each with an id, a Record_Name unique
//   in the site, a category and a price from few amounts, so prices tie, written as đồng,
//   as dollars or as euros. The last turn: a visitor message and a reply that named some
//   records, with their own prices or none, which the session holds as its lastReply.
// - A script: 0 to 2 nokey_lookup calls, each one that a record of the menu passes, so
//   every lookup returns records. Then up to three replies, as the run needs them, each
//   of four kinds:
//   - plain: filler words, then a line for each of 0 to 3 records that the lookups
//     returned, with no price or with its own, so the check passes it;
//   - a repeat of the last turn's reply, with a space or a line break added or not, so the
//     repeated-reply guard asks once more;
//   - stray: naming a record the lookups did not return, so the last lookup's rows
//     replace it;
//   - wrong: a price the site has for no record, on a record's line, so the amount guard
//     asks once more, and then asks for the fallback sentence.
//   The fallback sentence holds no amount, or holds one, or its generation fails.
//
// The test plays the script as design.md's responder steps answer it (play()), and the
// scripted model gives the answers in the order the run takes them. One timeline records
// the model's answers, the progress events and the events written for the Runtime, as
// they happen (run()). The model's last answer comes before the last "checking" event,
// which comes before the first event written. The text written, and the text the Runtime
// reads, are the reply the guards settle on. No progress event holds a line of a draft.
//
// Run: npm test, or node --test nokey/tests/core/responder-check.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { AnswerLoop } from "../../src/core/answer-loop.js";
import { Guards } from "../../src/core/guards.js";
import { Session } from "../../src/core/session.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { Numbers } from "../../src/grounding/numbers.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { ask, finishOf, lookup, make, pieces, reply, request, scripted } from "./scripted-model.mjs";

/**
 * The tool whose result the site reads ahead, as TOOLS in scripted-model.mjs names it.
 */
const READ = "website_get_restaurant_state";

/**
 * The Record_Names of the records. No name holds another, and no word of FILLER makes
 * one, so a reply mentions exactly the names it lists. No name holds a digit, so the
 * site's numbers are its prices.
 */
const NAMES = [
  "Cơm tấm sườn", "Cơm tấm chay", "Trứng ốp la", "Trà đá", "Chè ba màu", "Bánh flan", "Garden Room", "Sea View Suite",
  "Harbor Cruise", "Pizza Margherita", "抹茶アイス", "親子丼",
];

/**
 * The prices, the ways a site writes them, the categories, and the price that no record
 * has, which makes an amount wrong by both rules of the reply check.
 */
const PRICES = [3, 8, 12, 45];
const STYLES = [(amount) => `${amount}.000 ₫`, (amount) => `$${amount}.50`, (amount) => `${amount},50 €`];
const CATEGORIES = ["rice", "side", "drink"];
const UNKNOWN = 99;

/**
 * The visitor's messages, which hold no number, and the words of the scripted replies,
 * which hold no Record_Name and no number.
 */
const QUESTIONS = ["Món nào rẻ nhất?", "Which dish is the cheapest?", "Quels plats ne sont pas épicés ?", "一番安い料理はどれですか？", "Có món chay không?"];
const FILLER = ["Dạ", "here", "is", "what", "we", "have", "voici", "nos", "choix", "today"];

/**
 * The fallback sentences, which hold no amount, and the ways the last turn's reply comes
 * back, which the repeated-reply guard takes for the same reply. None adds a space
 * before a line break, which AnswerReader.withoutEmoji() would take out.
 */
const SENTENCES = [
  "I could not confirm the answer. The page shows the details.",
  "Mình chưa xác nhận được câu trả lời. Trang có thông tin chi tiết.",
  "回答を確認できませんでした。ページに詳細があります。",
];
const AGAIN = [(text) => text, (text) => ` ${text}`, (text) => `${text} `, (text) => `${text}\n`];

/**
 * The keys a progress event may have: none of them holds reply text.
 */
const PROGRESS_KEYS = ["phase", "plan", "tool", "afterTool"];
/**
 * A site, from a draft: its menu; the price no record has, written as the menu writes
 * prices; and the visitor's message of the last turn and of this one, which differ.
 */
const sites = fc.record({
  names: fc.shuffledSubarray(NAMES, {minLength: 3, maxLength: 5}),
  prices: fc.array(fc.constantFrom(...PRICES), {minLength: 5, maxLength: 5}),
  categories: fc.array(fc.constantFrom(...CATEGORIES), {minLength: 5, maxLength: 5}),
  style: fc.nat({max: STYLES.length - 1}),
  questions: fc.shuffledSubarray(QUESTIONS, {minLength: 2, maxLength: 2}),
}, {noNullPrototype: true}).map(({names, prices, categories, style, questions}) => ({
  menu: names.map((name, at) => ({id: `dish-${"abcde"[at]}`, name: name, price: STYLES[style](prices[at]), category: categories[at]})),
  unknown: STYLES[style](UNKNOWN),
  previous: questions[0],
  question: questions[1],
}));

/**
 * Make a new session for a site, with the menu read ahead.
 *
 * :param site: The site.
 * :param last: The last turn's reply, which becomes the session's lastReply, or null.
 * :return: The session.
 */
function sessionOf(site, last = null) {
  const session = new Session();
  session.absorbReadAhead({tool: READ, note: "the menu", result: {menu: site.menu}});
  session.lastReply = last === null ? null : {visitor: site.previous, reply: last.text};
  return session;
}

/**
 * Make this turn's request: the last turn's visitor message and reply, then the visitor's
 * new message. With an earlier answer in it, the request starts no new chat, so the
 * session keeps its lastReply.
 *
 * :param item: A case.
 * :return: The request's JSON body.
 */
function requestOf({site, last}) {
  return request(
    {role: "user", content: site.previous},
    {role: "assistant", content: last.text},
    {role: "user", content: site.question},
  );
}

/**
 * Make a nokey_lookup call that a record of the menu passes: with no filter, with the
 * record's category, or with a price at most the record's; sorted by price or not, either
 * way; with a limit of 0 to 3. So every call returns one record or more.
 *
 * :param site: The site.
 * :return: The arbitrary of the call's arguments.
 */
function calls(site) {
  return fc.tuple(
    fc.constantFrom(...site.menu),
    fc.constantFrom("none", "category", "price"),
    fc.constantFrom("", "price"),
    fc.constantFrom("smallest first", "largest first"),
    fc.integer({min: 0, max: 3}),
  ).map(([record, filter, sortBy, order, limit]) => ({
    list: "menu",
    filters: filter === "category" ? [{field: "category", op: "equals", value: record.category}]
      : filter === "price" ? [{field: "price", op: "atMost", value: Numbers.parse(record.price)}] : [],
    sortBy: sortBy,
    order: order,
    limit: limit,
  }));
}
/**
 * Make a reply: 1 to 4 filler words, then one line for each of some records, "- " and
 * the record's name, with ": " and an amount or not. The first line ends with ":" before
 * records, or with "." when there are none.
 *
 * :param site: The site.
 * :param from: {first, rest, amounts, wrong}: first, the records the first line may name,
 *   or null when the reply may name none; rest, the records the other lines may name, at
 *   most 3 lines in all; amounts, what a line may hold: null for no amount, "own" for the
 *   record's own price, "unknown" for the site's unknown price; and wrong, true to give
 *   the first line the unknown price.
 * :return: The arbitrary of {text, names, wrong}: names, the records the text names, in
 *   order; wrong, true when a line holds the unknown price.
 */
function replies(site, {first = null, rest, amounts, wrong = false}) {
  return fc.tuple(
    fc.array(fc.constantFrom(...FILLER), {minLength: 1, maxLength: 4}),
    first === null ? fc.constant([]) : fc.constantFrom(...first).map((record) => [record]),
    fc.subarray(rest, {maxLength: Math.min(first === null ? 3 : 2, rest.length)}),
    fc.array(fc.constantFrom(...amounts), {minLength: 3, maxLength: 3}),
  ).map(([words, lead, more, kinds]) => {
    const named = [...lead, ...more.filter((record) => !lead.includes(record))];
    const lines = named.map((record, at) => {
      const kind = wrong && at === 0 ? "unknown" : kinds[at];
      const amount = kind === null ? "" : `: ${kind === "own" ? record.price : site.unknown}`;
      return `- ${record.name}${amount}`;
    });
    return {
      text: [`${words.join(" ")}${named.length === 0 ? "." : ":"}`, ...lines].join("\n"),
      names: named.map((record) => record.name),
      wrong: lines.some((line) => line.endsWith(`: ${site.unknown}`)),
    };
  });
}

/**
 * Make a reply of one of four kinds, as the header notes: plain, a repeat of the last
 * turn's reply, stray when a lookup ran and left a record out, or wrong.
 *
 * :param site: The site.
 * :param last: The last turn's reply.
 * :param returned: The Set of the names the lookups returned, or null when none ran.
 * :param weights: {plain, repeat, stray, wrong}: how often each kind comes.
 * :return: The arbitrary of {text, names, wrong}.
 */
function kinds(site, last, returned, weights) {
  const allowed = returned === null ? site.menu : site.menu.filter((record) => returned.has(record.name));
  const strays = returned === null ? [] : site.menu.filter((record) => !returned.has(record.name));
  const options = [
    {weight: weights.plain, arbitrary: replies(site, {rest: allowed, amounts: [null, "own"]})},
    {weight: weights.repeat, arbitrary: fc.constantFrom(...AGAIN).map((again) => ({...last, text: again(last.text)}))},
    {weight: weights.wrong, arbitrary: replies(site, {first: allowed, rest: allowed, amounts: [null, "own", "unknown"], wrong: true})},
  ];
  if (strays.length > 0) {
    options.push({weight: weights.stray, arbitrary: replies(site, {first: strays, rest: site.menu, amounts: [null, "own", "unknown"]})});
  }
  return fc.oneof(...options);
}

/**
 * A case: a site, its lookup calls, the last turn's reply, three replies for the model to
 * give in turn, of which the run takes as many as its guards ask for, and the fallback
 * sentence: {text, amount}, with amount true when the text holds one, or null for a
 * generation that fails. After the first reply, a wrong one comes more often, so that the
 * runs reach the fallback.
 */
const cases = sites.chain((site) => {
  const index = sessionOf(site).index;
  const lastReplies = replies(site, {rest: site.menu, amounts: [null, "own"]});
  return fc.tuple(fc.array(calls(site), {maxLength: 2}), lastReplies).chain(([looked, last]) => {
    const returned = looked.length === 0 ? null : new Set(looked.flatMap((args) => Lookup.run(index, args).names));
    const sentence = fc.constantFrom(...SENTENCES);
    return fc.record({
      first: kinds(site, last, returned, {plain: 1, repeat: 1, stray: 1, wrong: 1}),
      later: fc.array(kinds(site, last, returned, {plain: 1, repeat: 1, stray: 1, wrong: 2}), {minLength: 2, maxLength: 2}),
      fallback: fc.oneof(
        {weight: 2, arbitrary: sentence.map((text) => ({text: text, amount: false}))},
        {weight: 1, arbitrary: sentence.map((text) => ({text: `${text} (${site.menu[0].price})`, amount: true}))},
        {weight: 1, arbitrary: fc.constant(null)},
      ),
    }, {noNullPrototype: true}).map(({first, later, fallback}) => ({site: site, calls: looked, last: last, replies: [first, ...later], fallback: fallback}));
  });
});
/**
 * Play a case as design.md's responder steps answer it, for the answers this test writes.
 * The lookups all run, since a request runs up to two, and each returns records. Each
 * reply then meets the guards in the order Guards.review() gives, with the generations
 * left after its own, of the AnswerLoop.MAX_GENERATIONS a request runs:
 *
 * 1. The same as the last turn's reply, ignoring white space, while the visitor's message
 *    differs: once, while one generation is left, the model gets one more.
 * 2. Naming a record that no lookup returned: the last lookup's rows replace it.
 * 3. Holding the unknown price: once, while two are left, the model gets one more; else,
 *    while one is left, it writes the fallback sentence, which goes out unless it holds
 *    an amount or its generation fails; else UNCONFIRMED goes out.
 * 4. Otherwise it goes out as it is.
 *
 * :param item: A case.
 * :param index: The index the responder's session holds.
 * :return: {script, text, used, end}: the model's answers in the order the run takes
 *   them, with an Error for a generation that fails; the reply the guards settle on; the
 *   Set of the guards that asked once more; and what settled the reply: "sent", "rows",
 *   "fallback" or "unconfirmed".
 */
function play({calls, last, replies, fallback}, index) {
  const found = calls.map((args) => Lookup.run(index, args));
  const returned = new Set(found.flatMap((result) => result.names));
  const script = calls.map((args) => lookup(args));
  const used = new Set();
  const settle = (text, end) => ({script: script, text: text, used: used, end: end});
  const squeezed = (text) => text.replace(/\s+/g, "");
  for (const item of replies) {
    script.push(reply(item.text));
    const left = AnswerLoop.MAX_GENERATIONS - script.length;
    if (!used.has("repeated-reply") && left >= 1 && squeezed(item.text) === squeezed(last.text)) {
      used.add("repeated-reply");
      continue;
    }
    if (found.length > 0 && item.names.some((name) => !returned.has(name))) {
      return settle(Lookup.rowsReply(found.at(-1)), "rows");
    }
    if (!item.wrong) {
      return settle(item.text, "sent");
    }
    if (!used.has("wrong-amounts") && left >= 2) {
      used.add("wrong-amounts");
      continue;
    }
    if (left < 1) {
      return settle(Guards.UNCONFIRMED, "unconfirmed");
    }
    script.push(fallback === null ? new Error("GPU device lost")
      : JSON.stringify({plan: ToolPrompt.FALLBACK_PLAN, next: "reply", language: "English", reply: fallback.text}));
    return fallback === null || fallback.amount ? settle(Guards.UNCONFIRMED, "unconfirmed") : settle(fallback.text, "fallback");
  }
  throw new Error("the case has too few replies for its guards");
}

/**
 * Answer a request with a scripted model, and record one timeline of what happens, in
 * order: {answer} when a generation gives the model's answer, numbered from 1, but not
 * when it fails; {progress} for each progress event; and {written} for each event the
 * responder writes for the Runtime, at the moment it writes it, parsed, or "[DONE]".
 * The responder's answer() gets the response's output wrapped, so the writes join the
 * timeline as they happen, not when the Runtime reads them.
 *
 * :param session: The session.
 * :param script: The model's answers, in order.
 * :param body: The request's JSON body.
 * :return: A promise of {timeline, chunks, runs}: the timeline; the response's chunks,
 *   read as the Runtime reads them, from ask(); and the scripted model's runs, one per
 *   generation.
 */
async function run(session, script, body) {
  const timeline = [];
  const model = scripted(...script);
  const generate = async (...args) => {
    const result = await model.generate(...args);
    timeline.push({answer: model.runs.length});
    return result;
  };
  const status = {setState: () => {}, busy: () => {}, progress: (detail) => timeline.push({progress: detail})};
  const made = make(session, {generate: generate}, {status: status});
  const answer = made.responder.answer.bind(made.responder);
  made.responder.answer = (context, output, signal) => answer(context, {
    get open() {
      return output.open;
    },
    get cancelled() {
      return output.cancelled;
    },
    write(events) {
      for (const event of events) {
        const data = event.replace(/^data: /, "").trim();
        timeline.push({written: data === "[DONE]" ? data : JSON.parse(data)});
      }
      output.write(events);
    },
    close() {
      output.close();
    },
  }, signal);
  return {timeline: timeline, chunks: await ask(made, body), runs: model.runs};
}

test("a reply reaches the Runtime only after its check, and the text written is the reply the guards settle on", async () => {
  // What the generators reached: runs with lookups; the guards that asked once more, on a
  // repeated reply and on a wrong amount; and each way the reply was settled.
  const seen = {lookups: 0, repeat: 0, amount: 0, sent: 0, rows: 0, fallback: 0, unconfirmed: 0};
  await fc.assert(
    fc.asyncProperty(cases, async (item) => {
      const want = play(item, sessionOf(item.site).index);
      const {timeline, chunks, runs} = await run(sessionOf(item.site, item.last), want.script, requestOf(item));
      const places = (match) => timeline.flatMap((entry, at) => (match(entry) ? [at] : []));
      const answers = places((entry) => "answer" in entry);
      const checks = places((entry) => entry.progress?.phase === "checking");
      const writes = places((entry) => "written" in entry);
      // The run takes the script's answers, and the model's last answer is checked before
      // anything is written for the Runtime. A generation that fails gives no answer. Its
      // "checking" event can then be the one before it, since progress() drops an event
      // that repeats the last one.
      assert.equal(runs.length, want.script.length);
      assert.ok(checks.length > 0, "the reply was checked");
      assert.ok(answers.at(-1) < checks.at(-1), "the model's last answer comes before the last check");
      assert.ok(writes.length > 0, "the responder wrote events");
      assert.ok(checks.at(-1) < writes[0], `the first event written is at ${writes[0]}, before the last check at ${checks.at(-1)}`);
      // The text written, and the text the Runtime reads, are the reply the guards settle on.
      const texts = timeline.map((entry) => entry.written?.choices?.[0]?.delta?.content).filter((text) => typeof text === "string");
      assert.equal(texts.join(""), want.text);
      assert.equal(pieces(chunks).join(""), want.text);
      assert.equal(finishOf(chunks), "stop");
      // No progress event holds a line of a draft: a reply the model wrote, the last
      // turn's, or the fallback sentence.
      const drafts = [item.last, ...item.replies, ...(item.fallback === null ? [] : [item.fallback])];
      const lines = drafts.flatMap((draft) => draft.text.split("\n")).map((line) => line.trim()).filter((line) => line !== "");
      for (const {progress} of timeline.filter((entry) => entry.progress)) {
        assert.deepEqual(Object.keys(progress).filter((key) => !PROGRESS_KEYS.includes(key)), [], JSON.stringify(progress));
        const leak = lines.find((line) => Object.values(progress).some((value) => typeof value === "string" && value.includes(line)));
        assert.equal(leak, undefined, `a progress event holds a draft's line: ${JSON.stringify(progress)}`);
      }
      seen.lookups += Number(item.calls.length > 0);
      seen.repeat += Number(want.used.has("repeated-reply"));
      seen.amount += Number(want.used.has("wrong-amounts"));
      seen[want.end] += 1;
    }),
    {numRuns: 100},
  );
  assert.deepEqual(Object.keys(seen).filter((what) => seen[what] === 0), [], JSON.stringify(seen));
});
