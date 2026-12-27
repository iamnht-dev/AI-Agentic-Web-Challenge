// Feature: nokey-grounded-answers, Property 1: Overlap detection finds exactly the copied questions
//
// For any set of site examples and Question_Set questions, overlaps returns exactly the
// examples whose text contains a question's text, after case folding and collapsing white
// space.
//
// **Validates: Requirements 1.5**
//
// The generators build:
// - questions as eval/questions/<site>.json holds them, each with a message and 0 to 2
//   before messages. Some texts are empty or only white space, and some before messages
//   repeat the message in another case and spacing.
// - examples in the shape a site gives NoKey.install(), {visitor, note, answer, result,
//   reply}, whose tool calls have arguments that nest objects and arrays, and examples
//   that are any such value. Strings sit in values and in keys, among numbers, booleans
//   and null.
// - copies of the questions' texts in some of those strings: in another case, with other
//   white space (tabs, line breaks, U+00A0, U+202F, U+2009, U+3000), decomposed (NFD) or
//   composed, inside longer text, or as an object key.
// - near misses, which are not copies: a text with its accents removed or added, with a
//   word left out, or cut in two between a key and its value or between two array items.
//   Half the examples get no copies, so only a near miss or a chance match could make
//   them hold a question.
// The reference finds the expected overlaps without the helpers of contamination.mjs. It
// collects an example's strings itself, and it compares texts composed (NFC) and
// lowercased, with each run of the white space above as one space. Lowercasing folds case
// exactly for the letters the generators write: ASCII, Vietnamese, French and Japanese.
//
// Run: npm test, or node --test eval/tests/contamination.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { overlaps } from "../src/contamination.mjs";

// ----- Texts ----------------------------------------------------------------------------

/**
 * The white space that texts are written with: the space, the tab, line endings, the
 * no-break and narrow no-break spaces of French typography, the thin space and the
 * ideographic space. The reference reads these characters, and only these, as white space.
 */
const WHITE_SPACE = [" ", "\t", "\n", "\r\n", "\u00a0", "\u202f", "\u2009", "\u3000"];

/**
 * The characters of WHITE_SPACE, one by one.
 */
const WHITE = new Set(WHITE_SPACE.join(""));

/**
 * A run of the characters of WHITE_SPACE, which separates a text's words.
 */
const WHITE_RUN = new RegExp(`[${[...WHITE].join("")}]+`, "u");

/**
 * The words of the texts, in the four languages of the Question_Sets. Vietnamese words
 * come with and without their diacritics, as visitors type them. French words carry
 * accents, a cedilla and a ligature, and some Japanese words have voiced kana, which NFD
 * decomposes.
 */
const WORDS = [
  "món", "nào", "rẻ", "nhất", "vậy", "không", "ko", "cay", "cơm", "tấm", "sườn", "trà", "đá", "phở", "mỗi", "người",
  "trả", "bao", "nhiêu", "được", "mon", "nao", "re", "nhat", "vay", "khong", "com", "tam", "suon", "tra", "pho",
  "which", "dishes", "are", "not", "spicy", "the", "cheapest", "room", "tour", "pizza", "for", "two", "is", "how",
  "quels", "plats", "sont", "sans", "sauce", "de", "poisson", "chambre", "moins", "chère", "à", "où", "hôtel", "ça",
  "coûte", "œuf", "辛くない", "料理", "は", "どれ", "ですか", "一番", "安い", "部屋", "ピザ", "ガイド", "予約",
];

/**
 * The pieces of an example's other text: the words, and amounts, a quantity, names and an
 * address, as the examples' notes and replies hold them.
 */
const PIECES = [...WORDS, "45.000 ₫", "51.000 ₫", "$38.00", "20 EUR", "2 ×", "- An:", "Bình", "12 Lê Lợi", "version 4"];

/**
 * How a text's letters are cased: as written, in upper case, in lower case, or with the
 * case swapped for the characters a mask picks.
 */
const CASE = fc.oneof(fc.constantFrom("as written", "upper", "lower"), fc.nat());

/**
 * How a text is encoded: as written, composed (NFC) or decomposed (NFD). Decomposed, an
 * accented letter is the letter followed by combining marks.
 */
const FORM = fc.constantFrom("as written", "NFC", "NFD");

/**
 * Change the case of a text.
 *
 * :param text: The text.
 * :param how: One of CASE.
 * :return: The text in that case.
 */
function recase(text, how) {
  if (how === "as written") {
    return text;
  }
  if (how === "upper") {
    return text.toUpperCase();
  }
  if (how === "lower") {
    return text.toLowerCase();
  }
  const swapped = (char) => (char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase());
  return [...text].map((char, i) => ((how >> (i % 31)) & 1 ? swapped(char) : char)).join("");
}

/**
 * Encode a text.
 *
 * :param text: The text.
 * :param form: One of FORM.
 * :return: The text in that form.
 */
function encode(text, form) {
  return form === "as written" ? text : text.normalize(form);
}

/**
 * The words of a text: what lies between its runs of white space.
 *
 * :param text: The text.
 * :return: Its words, with the punctuation they carry.
 */
function words(text) {
  return text.split(WHITE_RUN).filter((word) => word !== "");
}

/**
 * Write a text's words with other white space between them, and none at either end.
 *
 * :param text: The text.
 * :param runs: The runs of white space to put between the words, taken in turn.
 * :return: The text with that spacing.
 */
function respace(text, runs) {
  return words(text).map((word, i) => (i === 0 ? "" : runs[i % runs.length]) + word).join("");
}

/**
 * A text with its accents changed: removed when it has any, as visitors often type
 * Vietnamese, or else a grave accent added to each vowel.
 *
 * :param text: The text.
 * :return: The text with other accents.
 */
function reaccent(text) {
  const decomposed = text.normalize("NFD");
  const bare = decomposed.replace(/[\u0300-\u036f\u3099\u309a]/gu, "");
  return bare === decomposed ? text.replace(/[aeiou]/giu, (vowel) => `${vowel}\u0300`) : bare;
}

/**
 * A text with one of its words left out, or with the last letter of its only word left
 * out.
 *
 * :param text: The text, which has a word.
 * :param at: Which word to leave out, counted round the words.
 * :return: The shorter text.
 */
function shorten(text, at) {
  const parts = words(text);
  if (parts.length === 1) {
    return [...parts[0].normalize("NFC")].slice(0, -1).join("");
  }
  parts.splice(at % parts.length, 1);
  return parts.join(" ");
}

/**
 * A text cut in two between two of its composed characters, so no accent leaves its
 * letter.
 *
 * :param text: The text.
 * :param at: Where to cut, counted round the places between two characters.
 * :return: The two halves. The second is empty when the text has one character.
 */
function halves(text, at) {
  const chars = [...text.normalize("NFC")];
  const cut = 1 + (at % Math.max(1, chars.length - 1));
  return [chars.slice(0, cut).join(""), chars.slice(cut).join("")];
}

/**
 * A run of one or two white-space characters of any kind.
 */
const RUN = fc.array(fc.constantFrom(...WHITE_SPACE), {minLength: 1, maxLength: 2}).map((run) => run.join(""));

/**
 * The white space between two words of a question: mostly one space.
 */
const GAP = fc.oneof({weight: 3, arbitrary: fc.constant(" ")}, {weight: 1, arbitrary: RUN});

/**
 * Filler text: up to 6 pieces, set apart by white space or punctuation, or glued together.
 */
const FILLER = fc.array(fc.tuple(fc.constantFrom(" ", ", ", ". ", ": ", "\n", "\t", "\u00a0", ""), fc.constantFrom(...PIECES)), {maxLength: 6})
  .map((parts) => parts.map(([gap, piece], i) => (i === 0 ? "" : gap) + piece).join(""));

/**
 * Filler before a text: none, or filler glued to it or set apart from it.
 */
const LEAD = fc.oneof(
  fc.constant(""),
  fc.tuple(FILLER, fc.constantFrom("", " ", ": ", "\n", "«\u00a0")).map(([filler, gap]) => filler + gap),
);

/**
 * Filler after a text: none, or filler glued to it or set apart from it.
 */
const TAIL = fc.oneof(
  fc.constant(""),
  fc.tuple(fc.constantFrom("", " ", "\u00a0»", "\n"), FILLER).map(([gap, filler]) => gap + filler),
);

// ----- Questions ------------------------------------------------------------------------

/**
 * A question's text that has words: one to four words, mostly one space apart, sometimes
 * with an end mark and white space at either end, in any case and form.
 */
const WORDED = fc.record({
  parts: fc.array(fc.tuple(GAP, fc.constantFrom(...WORDS)), {minLength: 1, maxLength: 4}),
  mark: fc.constantFrom("", "?", " ?", "\u202f?", "!", "."),
  start: fc.constantFrom("", " ", "\n"),
  end: fc.constantFrom("", " ", "\u3000"),
  how: CASE,
  form: FORM,
}).map(({parts, mark, start, end, how, form}) => {
  const text = parts.map(([gap, word], i) => (i === 0 ? "" : gap) + word).join("");
  return encode(recase(start + text + mark + end, how), form);
});

/**
 * A question's text that is empty or only white space, which no example can be said to
 * hold.
 */
const BLANK = fc.array(fc.constantFrom(...WHITE_SPACE), {maxLength: 3}).map((run) => run.join(""));

/**
 * A question's message, or one of its before messages.
 */
const TEXT = fc.oneof({weight: 5, arbitrary: WORDED}, {weight: 1, arbitrary: BLANK});

/**
 * A before message: another text, or the question's message again in another case,
 * spacing and form, so it compares the same as the message.
 */
const BEFORE = fc.oneof(
  {weight: 3, arbitrary: TEXT.map((text) => ({text}))},
  {weight: 1, arbitrary: fc.record({again: CASE, form: FORM})},
);

/**
 * A site's questions, 1 to 4, with every field of a question file's entry. Facts that a
 * reply must or must not include are not question texts, though examples often hold them.
 */
const QUESTIONS = fc.array(fc.record({
  message: TEXT,
  before: fc.array(BEFORE, {maxLength: 2}),
  language: fc.constantFrom("vi", "en", "fr", "ja"),
  kind: fc.constantFrom("filter", "rank", "rule", "act", "follow-up", "out-of-scope"),
  mustInclude: fc.array(fc.array(fc.constantFrom(...WORDS), {minLength: 1, maxLength: 2}), {maxLength: 2}),
  mustNotInclude: fc.array(fc.constantFrom(...WORDS), {maxLength: 2}),
}), {minLength: 1, maxLength: 4}).map((drafts) => drafts.map((draft, i) => ({
  id: `q-${i + 1}`,
  set: i % 2 === 0 ? "dev" : "held-out",
  language: draft.language,
  kind: draft.kind,
  before: draft.before.map((before) => ("text" in before
    ? before.text
    : encode(` ${respace(recase(draft.message, before.again), ["  "])}\t`, before.form))),
  message: draft.message,
  mustInclude: draft.mustInclude,
  mustNotInclude: draft.mustNotInclude,
  state: null,
})));

// ----- Examples -------------------------------------------------------------------------

/**
 * Copies of the questions' texts, each in a string of its own: in any case, with the
 * text's own spacing or other white space between its words, and inside filler or alone.
 *
 * :param texts: The texts to copy.
 * :return: An arbitrary of strings.
 */
function copies(texts) {
  return fc.record({
    text: fc.constantFrom(...texts),
    how: CASE,
    runs: fc.option(fc.array(RUN, {minLength: 1, maxLength: 3}), {nil: null}),
    lead: LEAD,
    tail: TAIL,
  }).map(({text, how, runs, lead, tail}) => lead + recase(runs === null ? text : respace(text, runs), how) + tail);
}

/**
 * Near misses of the questions' texts, each in a string of its own: the text with its
 * accents changed or a word left out, in any case, inside filler or alone.
 *
 * :param texts: The texts to come near.
 * :return: An arbitrary of strings.
 */
function nearMisses(texts) {
  return fc.record({
    text: fc.constantFrom(...texts),
    change: fc.constantFrom("accents", "word"),
    at: fc.nat(),
    how: CASE,
    lead: LEAD,
    tail: TAIL,
  }).map(({text, change, at, how, lead, tail}) => lead + recase(change === "accents" ? reaccent(text) : shorten(text, at), how) + tail);
}

/**
 * The questions' texts cut in two strings that sit side by side: a key and its value, or
 * two items of an array.
 *
 * :param texts: The texts to cut.
 * :return: An arbitrary of objects and arrays.
 */
function splits(texts) {
  return fc.record({text: fc.constantFrom(...texts), at: fc.nat(), how: CASE, form: FORM, asKey: fc.boolean()})
    .map(({text, at, how, form, asKey}) => {
      const [left, right] = halves(recase(text, how), at).map((half) => encode(half, form));
      return asKey ? {[left]: right} : [left, right];
    });
}

/**
 * One example: mostly in the shape a site gives NoKey.install(), sometimes any value of
 * strings, numbers, booleans, null, arrays and objects, nested up to 3 deep.
 *
 * :param text: The arbitrary of the example's strings, both keys and values.
 * :param texts: The questions' texts, which the example may hold cut in two.
 * :return: An arbitrary of examples.
 */
function example(text, texts) {
  const {value} = fc.letrec((tie) => ({
    value: fc.oneof(
      {depthSize: "small", maxDepth: 3},
      text,
      fc.integer({min: 0, max: 100_000}),
      fc.boolean(),
      fc.constant(null),
      fc.array(tie("value"), {maxLength: 3}),
      fc.array(fc.tuple(text, tie("value")), {maxLength: 3}).map(Object.fromEntries),
      ...(texts.length === 0 ? [] : [splits(texts)]),
    ),
  }));
  const tool = fc.constantFrom("website_add_to_cart", "website_place_demo_order", "website_get_guesthouse_state");
  const reply = fc.record({
    plan: text,
    next: fc.constant("reply"),
    language: fc.constantFrom("Vietnamese", "English", "French", "Japanese"),
    reply: text,
  });
  const calls = fc.record({
    plan: text,
    next: tool,
    tool_calls: fc.array(
      fc.record({name: tool, arguments: fc.array(fc.tuple(text, value), {maxLength: 3}).map(Object.fromEntries)}),
      {minLength: 1, maxLength: 2},
    ),
  });
  const shaped = fc.record(
    {visitor: text, note: text, answer: fc.oneof(calls, reply), result: text, reply},
    {requiredKeys: ["visitor", "answer"]},
  );
  return fc.oneof({weight: 4, arbitrary: shaped}, {weight: 1, arbitrary: value});
}

/**
 * The examples of a site: 1 to 4, or sometimes none, as an empty array, undefined or null.
 * Half the examples hold copies of the questions' texts among their strings. All of them
 * hold near misses and filler.
 *
 * :param texts: The questions' texts that are not blank.
 * :return: An arbitrary of examples.
 */
function siteExamples(texts) {
  const encoded = (strings) => fc.tuple(strings, FORM).map(([string, form]) => encode(string, form));
  const clean = texts.length === 0
    ? FILLER
    : fc.oneof({weight: 3, arbitrary: FILLER}, {weight: 1, arbitrary: nearMisses(texts)});
  const copying = texts.length === 0
    ? FILLER
    : fc.oneof({weight: 3, arbitrary: FILLER}, {weight: 2, arbitrary: copies(texts)}, {weight: 1, arbitrary: nearMisses(texts)});
  const one = fc.oneof(example(encoded(clean), texts), example(encoded(copying), texts));
  return fc.oneof(
    {weight: 9, arbitrary: fc.array(one, {minLength: 1, maxLength: 4})},
    {weight: 1, arbitrary: fc.constantFrom([], undefined, null)},
  );
}

/**
 * A site's questions and the examples it gives NoKey, built around the questions' texts.
 */
const SITES = QUESTIONS.chain((questions) => {
  const texts = questions.flatMap((question) => [question.message, ...question.before]).filter((text) => folded(text) !== "");
  return siteExamples(texts).map((examples) => ({questions, examples}));
});

// ----- Reference ------------------------------------------------------------------------

/**
 * A text in the form the property compares: composed and lowercased, with each run of
 * white space as one space and none at either end.
 *
 * :param text: A text written with the generators' letters and white space.
 * :return: The text in that form.
 */
function folded(text) {
  let form = "";
  let gap = false;
  for (const char of text.normalize("NFC").toLowerCase()) {
    if (WHITE.has(char)) {
      gap = form !== "";
    } else {
      form += (gap ? " " : "") + char;
      gap = false;
    }
  }
  return form;
}

/**
 * Every string in a value, at any depth, object keys included.
 *
 * :param value: An example.
 * :return: Its strings.
 */
function strings(value) {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(strings);
  }
  if (value !== null && typeof value === "object") {
    return Object.keys(value).flatMap((key) => [key, ...strings(value[key])]);
  }
  return [];
}

/**
 * The overlaps Property 1 expects, as {index, questionId, text}.
 *
 * Each question seeks its message, then its before messages, but not a text that is blank
 * when folded, nor one that folds the same as an earlier text of the question. An example
 * holds a sought text when one of its strings, folded, contains the folded text. The
 * overlaps go by example, then by question, then by the question's texts.
 *
 * :param examples: The examples, or undefined or null.
 * :param questions: The questions.
 * :return: The overlaps.
 */
function expectedOverlaps(examples, questions) {
  const sought = questions.flatMap((question) => {
    const forms = new Set();
    return [question.message, ...question.before].flatMap((text) => {
      const form = folded(text);
      if (form === "" || forms.has(form)) {
        return [];
      }
      forms.add(form);
      return [{questionId: question.id, text, form}];
    });
  });
  const held = (examples ?? []).map((one) => strings(one).map(folded));
  const rows = sought.flatMap(({questionId, text, form}, rank) => held.flatMap((parts, index) => (
    parts.some((part) => part.includes(form)) ? [{index, rank, questionId, text}] : []
  )));
  rows.sort((a, b) => a.index - b.index || a.rank - b.rank);
  return rows.map(({index, questionId, text}) => ({index, questionId, text}));
}

/**
 * An overlap as text that compares by value: its example's index, its question and its
 * text.
 *
 * :param overlap: An overlap.
 * :return: The key.
 */
function key({index, questionId, text}) {
  return JSON.stringify([index, questionId, text]);
}

test("overlaps returns exactly the examples that hold a question's text, in order", async () => {
  await fc.assert(
    fc.property(SITES, ({questions, examples}) => {
      const found = overlaps(examples, questions);
      const expected = expectedOverlaps(examples, questions);
      // The same overlaps, then in the same order.
      assert.deepEqual(found.map(key).sort(), expected.map(key).sort());
      assert.deepEqual(found.map(key), expected.map(key));
      for (const overlap of found) {
        assert.equal(overlap.example, examples[overlap.index]);
      }
    }),
    {numRuns: 100},
  );
});
