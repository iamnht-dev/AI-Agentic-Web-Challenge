// Checks how a chat starts after the warmup (task 12.2): the primed opening's answer is
// fixed and not a reply, the chat's first visitor message says the opening was a
// warm-up, and each visitor message's note gives the visitor's date, the same in every
// request. A stand-in engine takes the place of WebLLM, so no test needs WebGPU.
// Run: npm test, or node --test nokey/tests/core/new-chat.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { Session } from "../../src/core/session.js";
import { PRIME_SCHEMA, PRIME_USER, primeCache } from "../../src/core/warmup.js";
import { MAX_ANSWER_TOKENS } from "../../src/engine/models.js";
import { MessageConverter } from "../../src/prompt/messages.js";
import { AnswerMemory } from "../../src/protocol/answer-memory.js";

const SYSTEM = "You are the assistant of the Tidewhistle Guesthouse.";

/**
 * A stand-in engine that logs each request and answers it with the next item: a raw
 * answer, or an Error to throw.
 *
 * :param answers: The answers, in order.
 * :return: The engine, whose requests field logs {messages, schema, max_tokens}.
 */
function engineOf(...answers) {
  const requests = [];
  return {
    requests: requests,
    chat: {completions: {create: async (params) => {
      requests.push({messages: params.messages, schema: JSON.parse(params.response_format.schema), max_tokens: params.max_tokens});
      const answer = answers.shift();
      if (answer instanceof Error) {
        throw answer;
      }
      return (async function* chunks() {
        yield {choices: [{delta: {content: answer}, finish_reason: "stop"}]};
        yield {choices: [], usage: {prompt_tokens: 3600, completion_tokens: 8}};
      })();
    }}},
  };
}

test("the warmup compiles the answer grammar with a one-token answer, then primes a fixed answer that is no reply", async () => {
  const opening = [{role: "system", content: SYSTEM}, {role: "user", content: PRIME_USER}];
  const lookup = {anyOf: [{const: "with nokey_lookup"}]};
  const plain = {anyOf: [{const: "without"}]};
  const engine = engineOf(new Error("GrammarMatcherInitError"), "{", "{\"warmup\":\"done\"}");
  const result = await primeCache(engine, opening, [lookup, plain]);
  assert.deepEqual(engine.requests.map((request) => [request.schema, request.max_tokens]), [
    [lookup, 1],
    [plain, 1],
    [PRIME_SCHEMA, MAX_ANSWER_TOKENS],
  ]);
  // Compiling reads the opening message alone; the opening is read once, at the end.
  assert.deepEqual(engine.requests[0].messages, [{role: "user", content: PRIME_USER}]);
  assert.deepEqual(engine.requests[2].messages, opening);
  assert.equal(result.raw, "{\"warmup\":\"done\"}");
  assert.equal(result.finishReason, "stop");
  assert.deepEqual(PRIME_SCHEMA.properties.warmup.enum, ["done"], "the answer is fixed and has no reply");
  // When every grammar fails, the warmup primes nothing.
  await assert.rejects(primeCache(engineOf(new Error("Aborted()")), opening, [plain]), /Aborted/);
});

test("a chat after the primed opening starts with the new-chat note, the same in every request", () => {
  const session = new Session();
  // The warmup primes the system message as the converter writes it.
  const system = MessageConverter.convert([{role: "system", content: SYSTEM}], [])[0].content;
  session.prime = {system: system, user: PRIME_USER, raw: "{\"warmup\":\"done\"}"};
  const noteFor = (place, text) => session.noteFor(place, text);
  const first = [{role: "system", content: SYSTEM}, {role: "user", content: "minh di cung 1 con cho, co phong nao o duoc ko?"}];
  const sent = session.plan(MessageConverter.convert(first, [], session.memory, noteFor));
  assert.deepEqual(sent.slice(1, 3).map((message) => message.content), [PRIME_USER, session.prime.raw]);
  assert.ok(sent[3].content.startsWith(`${Session.NEW_CHAT_NOTE}\n\nminh di cung 1 con cho`), sent[3].content);
  assert.equal(sent.filter((message) => message.content.includes(Session.NEW_CHAT_NOTE)).length, 1);
  session.track(sent, {raw: "{\"plan\":\"search rooms\"}", usage: {prompt_tokens: 40, completion_tokens: 9}}, "reused");
  // The chat's next request continues the cache exactly.
  const later = [...first, {role: "assistant", content: "Phòng Garden Room nhận chó."}, {role: "user", content: "Giá bao nhiêu?"}];
  session.memory.set(AnswerMemory.replyKey("Phòng Garden Room nhận chó."), "{\"plan\":\"search rooms\"}");
  const next = session.plan(MessageConverter.convert(later, [], session.memory, noteFor));
  assert.deepEqual(next.slice(0, sent.length), sent);
  assert.equal(session.cacheCheck(next), "reused");
  // Without the primed opening, nothing comes before the visitor's message.
  const unprimed = new Session().plan(MessageConverter.convert(first, [], undefined, undefined));
  assert.equal(unprimed.some((message) => message.content.includes(Session.NEW_CHAT_NOTE)), false);
});

test("each visitor message's note gives the visitor's date, made once for its place", () => {
  const session = new Session({contextNote: () => "The order is empty."});
  let now = new Date("2026-12-29T18:30:00Z");
  session.clock = () => now;
  session.timeZone = () => "Asia/Ho_Chi_Minh";
  // 01:30 on Wednesday in Ho Chi Minh City.
  const note = "The visitor's date today is Wednesday 2026-12-30 (time zone Asia/Ho_Chi_Minh). The order is empty.";
  assert.equal(session.noteFor(1, "Which rooms sleep three?"), note);
  assert.equal(session.siteNoteFor(1, "Which rooms sleep three?"), "The order is empty.");
  now = new Date("2027-01-02T09:00:00Z");
  assert.equal(session.noteFor(1, "Which rooms sleep three?"), note, "a later request repeats it byte for byte");
  assert.match(session.noteFor(2, "And for two?"), /^The visitor's date today is Saturday 2027-01-02 \(time zone Asia\/Ho_Chi_Minh\)\. /);
  assert.equal(Session.dateNote(new Date("2026-12-29T18:30:00Z"), "America/Los_Angeles"), "The visitor's date today is Tuesday 2026-12-29 (time zone America/Los_Angeles).");
  // A site with no note of its own still gets the date, and no system message holds it.
  const bare = new Session();
  bare.clock = () => now;
  bare.timeZone = () => "UTC";
  assert.equal(bare.noteFor(1, "Hi"), "The visitor's date today is Saturday 2027-01-02 (time zone UTC).");
  const converted = MessageConverter.convert([{role: "system", content: SYSTEM}, {role: "user", content: "Hi"}], [], undefined, (place, text) => bare.noteFor(place, text));
  assert.equal(converted[0].content.includes("2027-01-02"), false);
  assert.match(converted[1].content, /\[From the page, not from the visitor: The visitor's date today is Saturday 2027-01-02/);
});

test("the warmup compiles the grammar the first answer uses, also with no facts read ahead, and names the lists read ahead", async () => {
  // Task 12.2: one answer grammar with the site's tools per page, so WebLLM's grammar
  // compiler, which keeps every grammar, compiles no second one.
  const {FACTS, TOOLS, ask, make, menuSession, reply, request, scripted} = await import("./scripted-model.mjs");
  const {ToolPrompt} = await import("../../src/prompt/tool-prompt.js");
  const {warmupGrammars, primedUser} = await import("../../src/core/warmup.js");
  const usable = ToolPrompt.usableTools(TOOLS);
  for (const session of [new Session(), menuSession()]) {
    const model = scripted(reply("Xin chào!"));
    await ask(make(session, model), request({role: "user", content: "Xin chào"}));
    assert.equal(JSON.stringify(model.runs[0].schema), JSON.stringify(warmupGrammars(usable)[0]));
  }
  // The primed opening ends with the lists note of the facts read ahead.
  const session = menuSession();
  const user = primedUser({tool: FACTS.tool, note: "the menu", result: FACTS.result}, session.index.lists());
  assert.ok(user.startsWith(`${PRIME_USER}\n\nResult of ${FACTS.tool}, read ahead`), user);
  assert.match(user, /\n\nLists that nokey_lookup can filter and sort:\n- menu \(/);
  assert.equal(primedUser(null, []), PRIME_USER);
});

test("while the index holds lists, each visitor message's note says to pick from them with nokey_lookup, once made", async () => {
  const {menuSession} = await import("./scripted-model.mjs");
  const {Language} = await import("../../src/prompt/language.js");
  const session = menuSession();
  session.clock = () => new Date("2027-01-02T03:00:00Z");
  session.timeZone = () => "UTC";
  const note = session.noteFor(1, "Món nào rẻ nhất?");
  assert.equal(note, `The visitor's date today is Saturday 2027-01-02 (time zone UTC). ${Language.LISTS_RULE}`);
  assert.equal(session.siteNoteFor(1, "Món nào rẻ nhất?"), "", "the site's part has no rule");
  // Made once: the same words in later requests, as the cache needs.
  session.index = new Session().index;
  assert.equal(session.noteFor(1, "Món nào rẻ nhất?"), note);
  assert.doesNotMatch(session.noteFor(2, "Xin chào"), /nokey_lookup/, "an empty index gets no rule");
});
