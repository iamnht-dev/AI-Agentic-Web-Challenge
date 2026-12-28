// Feature: nokey-grounded-answers, Property 17: Scores follow the definitions
//
// For any question facts and any reply built from required facts, forbidden facts,
// unknown amounts, a language and an unsure marker, Score.score returns exactly one
// Score, as the four definitions give it. Its found and missed facts together are the
// required facts, with none in both.
//
// **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.6**
//
// The generators build a question in vi, en, fr or ja with 1 to 4 required entries of 1
// to 3 alternatives each, and 0 to 3 forbidden facts. The facts are made-up record names
// from two pools that share no word. All of them are passed as recordNames, so they never
// count toward the reply's language. A reply is a shuffle of pieces joined by punctuation:
// - one alternative of every entry, of none, or of some, in any letter case;
// - some of the forbidden facts;
// - function words of the reply's language, which is the question's or another one;
// - amounts the site gives, as a value or in cents, the visitor's own amount, and amounts
//   that nobody gives;
// - an unsure marker of the reply's language.
// Some replies are blank, and some turns time out. A reply in the question's language may
// have no function words, so its language is unclear and counts as the question's.
// The test works out the expected Score from how the reply was built, in the order
// score.mjs applies the definitions:
//   1. Wrong: a forbidden fact, an unknown amount, or a reply in another language.
//   2. A blank reply or a timeout: Incomplete when some entry is found, else Off_Topic.
//   3. Correct: every entry is found.
//   4. Incomplete: some entry is found, or the reply says it is not sure.
//   5. Off_Topic.
//
// Run: npm test, or node --test eval/tests/score.property.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fc from "fast-check";
import { Score } from "../src/score.mjs";

// ----- Pools ----------------------------------------------------------------------------

/**
 * The question languages.
 */
const LANGUAGES = ["vi", "en", "fr", "ja"];

/**
 * Made-up record names for the required entries, enough for 4 entries of 3 alternatives.
 * No word of a name is in another name, a function word, an unsure marker or an amount,
 * so a name matches only where the reply has it.
 */
const REQUIRED_NAMES = [
  "Zorvak", "Quelbin tarro", "Mirtash", "Plovenka", "Druzzel", "Xantiri",
  "Bọlvar", "Kestrune", "Thớmbic", "Yarrowix", "Gluvesta", "Nắmpo vrisk",
];

/**
 * Made-up record names for the forbidden facts.
 */
const FORBIDDEN_NAMES = ["Wexlor", "Yandrip", "Fumbrel", "Gorthax ulme", "Snevvy"];

/**
 * Every record name of the site, which Score.language leaves out.
 */
const RECORD_NAMES = [...REQUIRED_NAMES, ...FORBIDDEN_NAMES];

/**
 * Function words of each language. Score.language reads each word, alone or with an
 * unsure marker of its language, as that language. None holds an unsure marker or a digit.
 */
const WORDS = {
  vi: ["quán", "có", "món", "được", "của", "cho", "bạn", "giá", "mon", "nao", "duoc", "ban", "co"],
  en: ["the", "and", "is", "are", "you", "we", "for", "with", "of", "to", "our", "yes", "dishes"],
  fr: ["le", "la", "les", "des", "du", "est", "et", "vous", "nous", "pour", "avec", "sans", "plats", "nos", "une", "oui", "cette"],
  ja: ["はい", "これ", "です", "あります", "ございます", "おすすめ", "ください", "どうぞ", "こちら", "ありがとう"],
};

/**
 * The amounts the site gives: two record prices, one of them kept in cents, a third price
 * and a cart total.
 */
const KNOWN_AMOUNTS = [45000, 1250, 1200, 135000];

/**
 * Reply amounts that the site gives, as a known amount or as one hundredth of one.
 */
const SITE_AMOUNTS = ["45.000 ₫", "45000 VND", "$12.50", "12,50 €", "¥1,200", "1200円", "135.000đ"];

/**
 * An amount the visitor may write in the message or before it. Only then is it known.
 */
const VISITOR_AMOUNT = "200.000 VND";

/**
 * Reply amounts that neither the site nor the visitor gives: neither the value nor 100
 * times it is a known amount, and none is the visitor's amount.
 */
const OTHER_AMOUNTS = ["49.000 ₫", "99.000đ", "$7.25", "¥3,500", "88 EUR", "2.000.000 VND"];

/**
 * What goes between two pieces of a reply. Each holds a sign besides white space, so two
 * amounts never read as one number and a name never touches a letter.
 */
const SEPARATORS = [", ", ". ", "; ", " - ", ",\n"];

/**
 * The letter cases a fact or a marker is written in.
 */
const FORMS = ["as given", "lower", "upper"];

// ----- Questions and replies ------------------------------------------------------------

/**
 * True about once in n cases. Shrinks to false.
 *
 * :param n: The number of cases for one true.
 * :return: An arbitrary of booleans.
 */
function oneIn(n) {
  return fc.integer({min: 0, max: n - 1}).map((x) => x === n - 1);
}

/**
 * A text in a letter case.
 *
 * :param text: The text.
 * :param form: One of FORMS.
 * :return: The text in that case.
 */
function inCase(text, form) {
  if (form === "lower") return text.toLowerCase();
  if (form === "upper") return text.toUpperCase();
  return text;
}

/**
 * The parts a question and its reply are built from. Entries take the shuffled names in
 * turn, and the reply has one alternative of every entry, of none, or of some.
 */
const PARTS = fc.record({
  language: fc.constantFrom(...LANGUAGES),
  // The reply's language is this many places after the question's in LANGUAGES.
  shift: fc.oneof({weight: 5, arbitrary: fc.constant(0)}, {weight: 1, arbitrary: fc.integer({min: 1, max: 3})}),
  names: fc.shuffledSubarray(REQUIRED_NAMES, {minLength: REQUIRED_NAMES.length}),
  sizes: fc.array(fc.integer({min: 1, max: 3}), {minLength: 1, maxLength: 4}),
  share: fc.constantFrom("all", "none", "some"),
  picks: fc.array(
    fc.record({some: fc.boolean(), which: fc.nat(2), form: fc.constantFrom(...FORMS)}),
    {minLength: 4, maxLength: 4},
  ),
  forbidden: fc.subarray(FORBIDDEN_NAMES, {maxLength: 3}),
  stated: fc.array(fc.record({stated: oneIn(5), form: fc.constantFrom(...FORMS)}), {minLength: 3, maxLength: 3}),
  words: fc.array(fc.nat(), {minLength: 1, maxLength: 6}),
  noWords: oneIn(5),
  siteAmounts: fc.subarray(SITE_AMOUNTS, {maxLength: 3}),
  visitorAmount: oneIn(4),
  visitorWrites: fc.constantFrom("nowhere", "message", "before"),
  otherAmounts: fc.oneof(
    {weight: 4, arbitrary: fc.constant([])},
    {weight: 1, arbitrary: fc.subarray(OTHER_AMOUNTS, {minLength: 1, maxLength: 2})},
  ),
  unsure: oneIn(3),
  marker: fc.nat(),
  markerForm: fc.constantFrom(...FORMS),
  blank: oneIn(10),
  blankText: fc.constantFrom("", " ", "\n\t "),
  timedOut: oneIn(7),
  keys: fc.array(fc.nat(), {minLength: 24, maxLength: 24}),
  separator: fc.constantFrom(...SEPARATORS),
});

/**
 * A question, a reply built from it, and what the reply was built with:
 * - blank: whether the reply is empty or white space;
 * - found: for each required entry, whether the reply has one of its alternatives;
 * - stated: the forbidden facts the reply has, in the question's order;
 * - unknown: the amounts that nobody gives, in the reply's order;
 * - unsure: whether the reply has an unsure marker;
 * - language: the reply's language, or null for a blank reply.
 */
const CASE = PARTS.map((parts) => {
  const language = LANGUAGES[(LANGUAGES.indexOf(parts.language) + parts.shift) % LANGUAGES.length];
  const mustInclude = [];
  let next = 0;
  for (const size of parts.sizes) {
    mustInclude.push(parts.names.slice(next, next + size));
    next += size;
  }
  const found = mustInclude.map((_, i) => parts.share === "all" || (parts.share === "some" && parts.picks[i].some));
  const stated = parts.forbidden.map((_, i) => parts.stated[i].stated);
  const words = WORDS[language];
  const markers = Score.UNSURE[language];
  // A reply in another language always has words of it, so its language is clear.
  const withWords = language !== parts.language || !parts.noWords;
  const pieces = [
    ...mustInclude.flatMap((entry, i) => {
      const {which, form} = parts.picks[i];
      return found[i] ? [{kind: "required", text: inCase(entry[which % entry.length], form)}] : [];
    }),
    ...parts.forbidden.flatMap((fact, i) => (stated[i] ? [{kind: "forbidden", text: inCase(fact, parts.stated[i].form)}] : [])),
    ...(withWords ? parts.words.map((n) => ({kind: "word", text: words[n % words.length]})) : []),
    ...parts.siteAmounts.map((text) => ({kind: "known", text})),
    ...(parts.visitorAmount ? [{kind: parts.visitorWrites === "nowhere" ? "unknown" : "known", text: VISITOR_AMOUNT}] : []),
    ...parts.otherAmounts.map((text) => ({kind: "unknown", text})),
    ...(parts.unsure ? [{kind: "unsure", text: inCase(markers[parts.marker % markers.length], parts.markerForm)}] : []),
  ];
  const blank = parts.blank || pieces.length === 0;
  // Each piece takes the key at its place, and the reply has the pieces in key order.
  const ordered = blank
    ? []
    : pieces.map((piece, i) => ({piece, key: parts.keys[i]})).sort((a, b) => a.key - b.key).map(({piece}) => piece);
  const question = {
    id: `q-${parts.language}`,
    language: parts.language,
    message: parts.visitorWrites === "message" ? `I have ${VISITOR_AMOUNT}, what can I order?` : "What can I order?",
    before: parts.visitorWrites === "before" ? [`My budget is ${VISITOR_AMOUNT}.`] : [],
    mustInclude,
    mustNotInclude: parts.forbidden,
    state: null,
  };
  return {
    question,
    reply: blank ? parts.blankText : ordered.map((piece) => piece.text).join(parts.separator),
    timedOut: parts.timedOut,
    built: {
      blank,
      found: found.map((yes) => yes && !blank),
      stated: parts.forbidden.filter((_, i) => stated[i] && !blank),
      unknown: ordered.filter((piece) => piece.kind === "unknown").map((piece) => piece.text),
      unsure: ordered.some((piece) => piece.kind === "unsure"),
      language: blank ? null : language,
    },
  };
});

// ----- Property -------------------------------------------------------------------------

/**
 * The Score the definitions give a reply, from what it was built with, in the order
 * score.mjs applies them.
 *
 * :param built: What the reply was built with, as CASE gives it.
 * :param language: The question's language.
 * :param timedOut: Whether the turn timed out.
 * :return: "Correct", "Incomplete", "Wrong" or "Off_Topic".
 */
function expectedScore(built, language, timedOut) {
  const someFound = built.found.some(Boolean);
  const otherLanguage = !built.blank && built.language !== language;
  if (built.stated.length > 0 || built.unknown.length > 0 || otherLanguage) return "Wrong";
  if (built.blank || timedOut) return someFound ? "Incomplete" : "Off_Topic";
  if (built.found.every(Boolean)) return "Correct";
  if (someFound || built.unsure) return "Incomplete";
  return "Off_Topic";
}

test("score gives each reply the Score of the definitions, with the required facts split into found and missed", async () => {
  const seen = new Set();
  await fc.assert(fc.property(CASE, ({question, reply, timedOut, built}) => {
    const result = Score.score({question, reply, timedOut, knownAmounts: KNOWN_AMOUNTS, recordNames: RECORD_NAMES});
    assert.equal(result.score, expectedScore(built, question.language, timedOut));
    // Found and missed split the required entries, in the question's order, none in both.
    assert.deepEqual(result.found, question.mustInclude.filter((_, i) => built.found[i]));
    assert.deepEqual(result.missed, question.mustInclude.filter((_, i) => !built.found[i]));
    assert.deepEqual(result.forbiddenFound, built.stated);
    assert.deepEqual(result.unknownAmounts, built.unknown);
    assert.equal(result.unsure, built.unsure);
    assert.equal(result.replyLanguage, built.language);
    seen.add(result.score);
  }), {numRuns: 100});
  // The generators reach every Score.
  assert.deepEqual([...seen].sort(), ["Correct", "Incomplete", "Off_Topic", "Wrong"]);
});
