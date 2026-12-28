// Feature: nokey-grounded-answers, Property 15: A repeated reply gets exactly one retry
//
// For any previous reply and any new reply equal to it after collapsing white space, the
// responder runs exactly one more generation with the "asks something new" note,
// provided the Visitor's new message differs from the previous one.
//
// **Validates: Requirements 5.1**
//
// The generators:
//
// - A reply: 1 to 8 words with no digit, so no Money_Amount and nothing for the reply
//   check to stop, laid out with white space between each two words and maybe before
//   and after them: spaces, tabs, line breaks, a no-break or an ideographic space. One
//   word in five has an emoji glued before or after it, or standing after it, which the
//   comparison ignores, since the visitor sees replies without emoji.
// - The previous reply R, and the new reply R2: R's words in another layout two times in
//   three, else other words, which differ from R's once the white space is gone.
// - The Visitor messages A and B, laid out with white space as a reply is, without
//   emoji: two of QUESTIONS. One time in three, B is A in another layout, the same
//   message after the folding the responder uses, Language.plainText(); else B is the
//   other question.
// - The answer to a retry: R2 again, R's words in a third layout, or other words.
//
// Turn 1 is a new chat: A, and the model replies R. Turn 2 is the next request of that
// chat, as the Runtime sends it: A, the reply the Runtime got, then B. Its model replies
// R2, then, when NoKey asks again, the answer to the retry, and then a reply that would
// show a third generation. Turn 2 must run two generations, the second with the model's
// R2 and REPEAT_NOTE after it, when R2 repeats R and B is not A, and one otherwise. The
// reply sent is the last generation's, as the visitor sees it, without emoji, so a
// second repeat goes out as it is (Requirement 5.2). make() injects a sleep that does
// not wait, so the reply's pieces go out at once.
//
// Run: npm test, or node --test nokey/tests/core/responder-repeat.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { Guards } from "../../src/core/guards.js";
import { Session } from "../../src/core/session.js";
import { AnswerReader } from "../../src/prompt/answer-reader.js";
import { ask, make, menuSession, pieces, reply, request, scripted } from "./scripted-model.mjs";

/**
 * The words of the replies: no digit, so no Money_Amount, no white space and no emoji.
 */
const WORDS = [
  "Dạ", "quán", "mở", "cửa", "mỗi", "ngày", "giao", "hàng", "tận", "nơi", "We", "deliver", "nearby", "every",
  "evening", "Bonjour", "nous", "livrons", "ici", "はい", "ありがとうございます", "ok", "!", "?", ".", ",",
];

/**
 * The emoji a reply may hold, a flag, a skin tone and joined ones among them, and the
 * white space between words.
 */
const EMOJI = ["😊", "👍", "🍚", "🎉", "❤️", "👨‍🍳", "🇻🇳", "👍🏽", "☕", "✨"];
const SPACES = [" ", "  ", "\n", "\t", " \n", "\n\n", " \t ", "\r\n", "\u00A0", "\u3000", "\n \n"];

/**
 * The Visitor messages, as words. No two are the same after collapsing white space.
 */
const QUESTIONS = [
  ["Quán", "có", "giao", "hàng", "không?"],
  ["Món", "nào", "rẻ", "nhất?"],
  ["Món", "nào", "không", "cay?"],
  ["quan", "co", "mon", "chay", "ko"],
  ["Which", "room", "is", "the", "cheapest?"],
  ["Do", "you", "deliver", "today?"],
  ["Quelles", "pizzas", "ne", "sont", "pas", "épicées", "?"],
  ["一番安いツアーはどれですか？"],
];

/**
 * The reply the scripted model gives after the script, which a third generation in turn
 * 2 would send.
 */
const TAIL = "Happy to help with anything else.";

/**
 * A layout for up to 8 words: the white space before them, between each two tokens and
 * after them, and for each word, when emoji may come, one time in five an emoji glued
 * before it, glued after it, or standing after it as a token of its own.
 *
 * :param emoji: True when the layout may add emoji.
 * :return: The arbitrary of {lead, gaps, trail, marks}.
 */
function layouts(emoji) {
  const mark = fc.record({emoji: fc.constantFrom(...EMOJI), place: fc.constantFrom("before", "after", "alone")}, {noNullPrototype: true});
  const marks = emoji ? fc.oneof({weight: 4, arbitrary: fc.constant(null)}, {weight: 1, arbitrary: mark}) : fc.constant(null);
  return fc.record({
    lead: fc.constantFrom("", ...SPACES),
    gaps: fc.array(fc.constantFrom(...SPACES), {minLength: 16, maxLength: 16}),
    trail: fc.constantFrom("", ...SPACES),
    marks: fc.array(marks, {minLength: 8, maxLength: 8}),
  }, {noNullPrototype: true});
}

/**
 * Lay words out.
 *
 * :param words: 1 to 8 words.
 * :param layout: A layout, from layouts().
 * :return: The text, which is the words joined by single spaces once its emoji are gone
 *   and its white space is collapsed.
 */
function render(words, {lead, gaps, trail, marks}) {
  const tokens = words.flatMap((word, at) => {
    const mark = marks[at];
    return mark === null ? [word] : mark.place === "before" ? [`${mark.emoji}${word}`]
      : mark.place === "after" ? [`${word}${mark.emoji}`] : [word, mark.emoji];
  });
  return `${lead}${tokens.map((token, at) => (at === 0 ? token : `${gaps[at - 1]}${token}`)).join("")}${trail}`;
}

/**
 * The words of a reply, and words that differ from given words once the white space is
 * gone, so that no layout of them repeats a reply of those.
 */
const wordsOf = fc.array(fc.constantFrom(...WORDS), {minLength: 1, maxLength: 8});
const otherThan = (words) => wordsOf.filter((other) => other.join("") !== words.join(""));

/**
 * A case: whether the session holds the menu read ahead, so the grammar offers
 * nokey_lookup; the questions for A and B, whether B is A, and their layouts; R's words
 * and layout; R2, with repeats true when its words are R's; and the answer to a retry,
 * whose kind is "again" for R2 again, "repeats" for R's words in a third layout, or
 * "new" for other words.
 */
const cases = wordsOf.chain((words) => fc.record({
  readAhead: fc.boolean(),
  questions: fc.shuffledSubarray(QUESTIONS, {minLength: 2, maxLength: 2}),
  sameMessage: fc.oneof({weight: 1, arbitrary: fc.constant(true)}, {weight: 2, arbitrary: fc.constant(false)}),
  asked: fc.tuple(layouts(false), layouts(false)),
  words: fc.constant(words),
  first: layouts(true),
  next: fc.oneof(
    {weight: 2, arbitrary: layouts(true).map((layout) => ({repeats: true, words: words, layout: layout}))},
    {weight: 1, arbitrary: fc.tuple(otherThan(words), layouts(true)).map(([other, layout]) => ({repeats: false, words: other, layout: layout}))},
  ),
  retry: fc.oneof(
    fc.constant({kind: "again"}),
    layouts(true).map((layout) => ({kind: "repeats", words: words, layout: layout})),
    fc.tuple(otherThan(words), layouts(true)).map(([other, layout]) => ({kind: "new", words: other, layout: layout})),
  ),
}, {noNullPrototype: true}));

test("a reply that repeats the last turn's for a new message gets exactly one more generation, with the note", async () => {
  // What the generators reached: a retry whose answer repeats once more, and one whose
  // answer is new; a repeat for the same message; and a new reply for a new message.
  const seen = {repeatsAgain: 0, newAnswer: 0, sameMessage: 0, newReply: 0};
  await fc.assert(
    fc.asyncProperty(cases, async (drawn) => {
      const [asked, other] = drawn.questions;
      const visitorA = render(asked, drawn.asked[0]);
      const visitorB = render(drawn.sameMessage ? asked : other, drawn.asked[1]);
      const previous = render(drawn.words, drawn.first);
      const next = render(drawn.next.words, drawn.next.layout);
      const answer = drawn.retry.kind === "again" ? next : render(drawn.retry.words, drawn.retry.layout);
      const model = scripted(reply(previous), reply(next), reply(answer), reply(TAIL));
      const made = make(drawn.readAhead ? menuSession() : new Session(), model);
      // Turn 1 starts a new chat, so it has no reply to repeat.
      const shown = pieces(await ask(made, request({role: "user", content: visitorA}))).join("");
      assert.equal(model.runs.length, 1);
      assert.equal(shown, AnswerReader.withoutEmoji(previous));
      const chunks = await ask(made, request(
        {role: "user", content: visitorA},
        {role: "assistant", content: shown},
        {role: "user", content: visitorB},
      ));
      const retried = drawn.next.repeats && !drawn.sameMessage;
      const turn = model.runs.slice(1);
      assert.equal(turn.length, retried ? 2 : 1, `turn 2 ran ${turn.length} generations`);
      const noted = model.runs.filter((run) => run.messages.some((message) => String(message.content).includes(Guards.REPEAT_NOTE)));
      assert.equal(noted.length, retried ? 1 : 0, `${noted.length} generations read the note`);
      if (retried) {
        // The retry goes on from turn 2's first generation: its answer R2, then the note.
        const [first, second] = turn;
        assert.deepEqual(second.messages.slice(0, first.messages.length), first.messages);
        assert.deepEqual(second.messages.slice(first.messages.length), [
          {role: "assistant", content: reply(next)},
          {role: "user", content: Guards.note(Guards.REPEAT_NOTE, visitorB)},
        ]);
      }
      // The last generation's reply goes out as it is, without emoji: a second repeat too.
      assert.equal(pieces(chunks).join(""), AnswerReader.withoutEmoji(retried ? answer : next));
      assert.deepEqual(made.responder.steps.map((step) => step.guard), retried ? [null, "repeated-reply", null] : [null, null]);
      seen.repeatsAgain += Number(retried && drawn.retry.kind !== "new");
      seen.newAnswer += Number(retried && drawn.retry.kind === "new");
      seen.sameMessage += Number(drawn.next.repeats && drawn.sameMessage);
      seen.newReply += Number(!drawn.next.repeats && !drawn.sameMessage);
    }),
    {numRuns: 100},
  );
  assert.deepEqual(Object.keys(seen).filter((what) => seen[what] === 0), [], JSON.stringify(seen));
});
