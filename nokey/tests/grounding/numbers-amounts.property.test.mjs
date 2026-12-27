// Feature: nokey-grounded-answers, Property 12: Every Money_Amount in a reply is found
//
// For any amounts written in the supported styles and embedded in filler text,
// Numbers.moneyAmounts returns their values in order, each with the line it sits on.
//
// **Validates: Requirements 4.3**
//
// Run: npm test, or node --test nokey/tests/grounding/numbers-amounts.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { Numbers } from "../../src/grounding/numbers.js";
import { STYLES, amounts, shown, write, writings } from "./number-styles.mjs";

/**
 * Filler words in Latin letters, in Vietnamese, English and French. Like the Japanese
 * ones, they hold no digit, no currency sign and no currency code or name.
 */
const LATIN_WORDS = [
  "Dạ", "giá", "món", "cơm", "tấm", "sườn", "trà", "đá", "nước", "không", "cay", "rẻ", "nhất", "là", "và", "được", "phần", "miễn", "phí", "ạ",
  "The", "price", "is", "only", "for", "adults", "children", "a", "night", "tour", "pizza", "and", "or", "each", "free",
  "Le", "prix", "est", "de", "la", "plat", "chambre", "nuit", "par", "personne", "et", "ou", "à", "très", "épicé", "c'est", "aujourd’hui", "œuf", "ça",
];

/**
 * Filler words in Japanese, with no kanji numeral and no currency name such as 円 or ドル.
 */
const JAPANESE_WORDS = ["価格は", "です", "合計", "メニュー", "お茶", "ご飯", "おすすめ", "料理", "飲み物", "部屋", "ツアー", "ピザ", "大人", "子ども", "税込", "送料", "は", "と", "の"];

/**
 * The letter cases a marker is written in, since Numbers reads codes and names in any
 * case: "usd", "EUR", "Đồng", "us$".
 */
const LETTER_CASES = {
  "as written": (text) => text,
  lower: (text) => text.toLowerCase(),
  upper: (text) => text.toUpperCase(),
  capitalized: (text) => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase(),
};

/**
 * The supported styles, with only the markers that make a number a Money_Amount.
 */
const MARKED = Object.values(STYLES).map((style) => ({...style, markers: style.markers.filter(([before, after]) => before !== "" || after !== "")}));

/**
 * Money_Amounts as written in one of the styles: the written text, the part that
 * moneyAmounts reports, and the value. A number takes the marker before it when it has
 * one, so "$38 USD" reports "$38" and leaves "USD".
 */
const moneyAmounts = fc.record({
  amount: amounts,
  writing: fc.oneof(...MARKED.map((style) => writings(style))),
  letterCase: fc.constantFrom(...Object.keys(LETTER_CASES)),
}).map(({amount, writing, letterCase}) => {
  const [before, after] = writing.marker.map(LETTER_CASES[letterCase]);
  return {
    written: write(amount, {...writing, marker: [before, after]}),
    reported: write(amount, {...writing, marker: before === "" ? ["", after] : [before, ""]}),
    value: amount.value,
  };
});

/**
 * Punctuation around an amount, as [before, after]: brackets, quotes, Markdown bold, a
 * dash before it, and marks after it.
 */
const WRAPS = [
  ["(", ")"], ["（", "）"], ["“", "”"], ["«\u00a0", "\u00a0»"], ["**", "**"], ["—", ""],
  ["", "!"], ["", "?"], ["", ":"], ["", "."], ["", ","], ["", "…"], ["", "。"],
];

/**
 * What joins two pieces of a line.
 *
 * - Between two amounts, more than a single space, "." or ",": "€5 600 €", "€5.600 €"
 *   and "€5,600 €" hold one number, 5600, as numbers.js notes.
 * - Next to a Japanese word, nothing, a space or Japanese punctuation.
 * - Otherwise a space or punctuation, so no Latin letter touches an amount: a code or
 *   a name needs a word edge, and letters glued to a sign belong to it, as in "US$".
 */
const JOINTS = {
  amounts: [", ", "; ", " — ", "—", " – ", ". ", "! ", "? ", ": ", "、", " / ", " | ", "  "],
  japanese: ["", "、", "。", " ", "：", "！", "？"],
  latin: [" ", ": ", " — ", "—", ", ", ". ", "! ", "? ", "; ", " - "],
};

/**
 * The joint between two pieces.
 *
 * :param left: The piece before it.
 * :param right: The piece after it.
 * :param seed: A natural number that picks the joint.
 * :return: The joint.
 */
function joint(left, right, seed) {
  const joints = left.money && right.money ? JOINTS.amounts : left.japanese || right.japanese ? JOINTS.japanese : JOINTS.latin;
  return joints[seed % joints.length];
}

/**
 * The pieces of a line: filler words and amounts, with or without punctuation around.
 */
const pieces = fc.oneof(
  {arbitrary: fc.record({word: fc.constantFrom(...LATIN_WORDS), japanese: fc.constant(false)}), weight: 2},
  {arbitrary: fc.record({word: fc.constantFrom(...JAPANESE_WORDS), japanese: fc.constant(true)}), weight: 1},
  {arbitrary: fc.record({money: moneyAmounts, wrap: fc.oneof(fc.constant(["", ""]), fc.constantFrom(...WRAPS))}), weight: 2},
);

/**
 * What a line may start with: nothing, or a list bullet or a quote mark.
 */
const PREFIXES = ["", "- ", "* ", "• ", "・", "> "];

/**
 * The line breaks of JavaScript, which end a line in a reply.
 */
const BREAKS = ["\n", "\r\n", "\r", "\u2028", "\u2029"];

/**
 * Lines of a reply: the text, the break after it, and the amounts on it as moneyAmounts
 * should report them. A line may hold no piece, or only words.
 */
const lines = fc.record({
  prefix: fc.constantFrom(...PREFIXES),
  pieces: fc.array(fc.tuple(pieces, fc.nat()), {maxLength: 8}),
  end: fc.constantFrom(...BREAKS),
}).map(({prefix, pieces, end}) => {
  let text = prefix;
  const found = [];
  pieces.forEach(([piece, seed], at) => {
    if (at > 0) {
      text += joint(pieces[at - 1][0], piece, seed);
    }
    if (piece.money) {
      found.push({text: piece.money.reported, value: piece.money.value});
      text += piece.wrap[0] + piece.money.written + piece.wrap[1];
    } else {
      text += piece.word;
    }
  });
  return {text: text, end: end, amounts: found.map((amount) => ({...amount, line: text}))};
});

/**
 * Replies of one to five lines, with or without a break after the last one, and the
 * amounts they hold, in order.
 */
const replies = fc.record({lines: fc.array(lines, {minLength: 1, maxLength: 5}), endsWithBreak: fc.boolean()}).map(({lines, endsWithBreak}) => ({
  text: lines.map((line, at) => line.text + (at < lines.length - 1 || endsWithBreak ? line.end : "")).join(""),
  amounts: lines.flatMap((line) => line.amounts),
}));

/**
 * Show amounts for a failure message.
 *
 * :param found: [{text, value, line}].
 * :return: One amount per line, or "none".
 */
function listed(found) {
  return found.map((amount) => `\n  ${shown(amount.text)} = ${amount.value} on ${shown(amount.line)}`).join("") || " none";
}

test("moneyAmounts finds every amount in a reply, in order, with its value and its line", async () => {
  // The filler holds no digit, currency sign, code or name, so it adds no amount.
  const marker = new RegExp(String.raw`[\p{N}\p{Sc}]|${Numbers.CJK_NAMES}|^(?:${Numbers.CODES}|${Numbers.NAMES})$`, "iu");
  assert.deepEqual([...LATIN_WORDS, ...JAPANESE_WORDS].filter((word) => marker.test(word)), []);
  await fc.assert(
    fc.property(replies, (reply) => {
      const found = Numbers.moneyAmounts(reply.text);
      assert.deepEqual(found, reply.amounts, `In ${shown(reply.text)}\nfound:${listed(found)}\nexpected:${listed(reply.amounts)}`);
    }),
    {numRuns: 100},
  );
});
