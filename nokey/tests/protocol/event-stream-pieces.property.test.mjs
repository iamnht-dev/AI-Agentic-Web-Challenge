// Feature: nokey-grounded-answers, Property 16: Reply pieces join back to the reply
//
// For any text and piece size, EventStream.pieces returns pieces no longer than the size,
// which join back to the text.
//
// **Validates: Requirements 6.3**
//
// The generators build a text from up to 40 parts of these kinds: ASCII words and
// punctuation; Vietnamese words with precomposed letters, or with letters and combining
// marks; Japanese, which has no spaces; emoji, with skin tones and ZWJ sequences; flags;
// spaces; no-break spaces; line breaks; and amounts such as "45.000 ₫". A piece size is 1
// to 60 code points, and 1 to 10 half the time, so that graphemes longer than the size,
// of up to 10 code points, are often cut.
//
// The pieces must join back to the text, and each must hold 1 to size code points and no
// half of a surrogate pair. A piece may end inside a grapheme, as Intl.Segmenter finds
// graphemes, only when that grapheme alone has more code points than the size. An empty
// text gives no pieces, and a size below 1 or not a whole number is a RangeError.
//
// Run: npm test, or node --test nokey/tests/protocol/event-stream-pieces.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { EventStream } from "../../src/protocol/event-stream.js";

/**
 * The parts of a text, by kind. The letters with combining marks are made with NFD, and
 * the emoji sequences and the spaces that look alike are written out with escapes.
 */
const PARTS = {
  ascii: ["Hello", "menu", "price", "is", "OK", "x2", "!", ",", ".", "?", "(", ")", "-", "*"],
  // Precomposed, as "ệ" is one code point, and with combining marks, as "ệ" is "e" and
  // two marks.
  vietnamese: ["Cơm tấm", "sườn", "nướng", "Trà đá", "giá", "nhé", "Phở", "Việt"].map((word) => word.normalize("NFC")),
  combining: ["Việt", "Tiếng", "Phở", "nước", "đặc", "ạ"].map((word) => word.normalize("NFD")),
  // "が" written as "か" and the combining voiced sound mark, and "𠮷", outside the BMP.
  japanese: ["今日のおすすめは", "ラーメン", "抹茶ラテ", "です。", "、", "550円", "\u304b\u3099", "\u{20BB7}野家"],
  // 😀, 🍕, 👍🏽, ❤️, 1️⃣, 👩🏽‍💻 and 🏳️‍🌈, the family 👨‍👩‍👧‍👦 and the flag of England, of 7 code
  // points each, and a kiss with two skin tones, of 10.
  emoji: [
    "\u{1F600}", "\u{1F355}", "\u{1F44D}\u{1F3FD}", "\u2764\ufe0f", "1\ufe0f\u20e3", "\u{1F469}\u{1F3FD}\u200d\u{1F4BB}",
    "\u{1F3F3}\ufe0f\u200d\u{1F308}", "\u{1F468}\u200d\u{1F469}\u200d\u{1F467}\u200d\u{1F466}",
    "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
    "\u{1F468}\u{1F3FB}\u200d\u2764\ufe0f\u200d\u{1F48B}\u200d\u{1F468}\u{1F3FC}",
  ],
  // 🇻🇳, 🇯🇵, 🇺🇸 and 🇫🇷, of two regional indicators each.
  flags: ["\u{1F1FB}\u{1F1F3}", "\u{1F1EF}\u{1F1F5}", "\u{1F1FA}\u{1F1F8}", "\u{1F1EB}\u{1F1F7}"],
  spaces: [" ", "  ", "\t"],
  // The no-break space, the figure space, the narrow no-break space and the zero-width
  // no-break space, none of which ends a piece.
  noBreak: ["\u00a0", "\u2007", "\u202f", "\ufeff"],
  // "\r\n" is one grapheme of two code points, and U+2028 separates lines.
  lineBreaks: ["\n", "\r\n", "\n\n", "\u2028"],
  amounts: ["45.000\u00a0₫", "3.000\u202f₫", "45.000đ", "$12.50", "12,50\u00a0€", "¥550", "1.234.567\u00a0₫"],
};

/**
 * Splits a text into graphemes, the characters a reader sees.
 */
const GRAPHEMES = new Intl.Segmenter(undefined, {granularity: "grapheme"});

/**
 * A text: up to 40 parts of any kind, joined, so it may be empty.
 */
const part = fc.oneof(...Object.values(PARTS).map((parts) => fc.constantFrom(...parts)));
const texts = fc.array(part, {maxLength: 40, size: "max"}).map((parts) => parts.join(""));

/**
 * A piece size: 1 to 60 code points, and 1 to 10 half the time.
 */
const sizes = fc.oneof(fc.integer({min: 1, max: 10}), fc.integer({min: 1, max: 60}));

/**
 * Find where the graphemes of a text lie.
 *
 * :param text: The text.
 * :return: [{text, from, to, points}]: each grapheme, where it starts and ends in code
 *   units, and its number of code points.
 */
function graphemesOf(text) {
  return Array.from(GRAPHEMES.segment(text), ({segment, index}) => ({
    text: segment,
    from: index,
    to: index + segment.length,
    points: [...segment].length,
  }));
}

test("pieces fit the size, cut only graphemes longer than it, and join back to the text", async () => {
  // What the generators reached: a text of more than one piece, and a grapheme cut.
  const seen = {several: 0, cut: 0};
  await fc.assert(
    fc.property(texts, sizes, (text, size) => {
      const where = `size ${size}, text ${JSON.stringify(text)}`;
      const pieces = EventStream.pieces(text, size);
      assert.equal(pieces.join(""), text, where);
      assert.deepEqual(EventStream.pieces("", size), [], `size ${size}: an empty text gives pieces`);
      const graphemes = graphemesOf(text);
      let end = 0;
      for (const piece of pieces) {
        const at = `${where}, piece ${JSON.stringify(piece)}`;
        const points = [...piece].length;
        assert.ok(points >= 1 && points <= size, `${at} has ${points} code points`);
        assert.doesNotMatch(piece, /^[\udc00-\udfff]|[\ud800-\udbff]$/, `${at} holds half a surrogate pair`);
        // Where the piece ends, in code units, and the grapheme it ends inside, if any.
        end += piece.length;
        const inside = graphemes.find((grapheme) => grapheme.from < end && end < grapheme.to);
        assert.ok(inside === undefined || inside.points > size, `${at} ends inside ${JSON.stringify(inside?.text)}`);
        seen.cut += Number(inside !== undefined);
      }
      seen.several += Number(pieces.length > 1);
    }),
    {numRuns: 100},
  );
  assert.deepEqual(Object.keys(seen).filter((what) => seen[what] === 0), [], JSON.stringify(seen));
});

test("a size below 1, or not a whole number, is a RangeError for any text", async () => {
  // Whole numbers below 1, numbers that are not whole, NaN and the infinities, and values
  // that are not numbers.
  const invalid = fc.oneof(
    fc.integer({max: 0}),
    fc.double({noInteger: true}),
    fc.constantFrom(-0, Number.NaN, Infinity, -Infinity, "24", null, undefined, true, 24n, [24]),
  );
  await fc.assert(
    fc.property(texts, invalid, (text, size) => {
      assert.throws(() => EventStream.pieces(text, size), RangeError, `size ${String(size)}`);
    }),
    {numRuns: 100},
  );
});
