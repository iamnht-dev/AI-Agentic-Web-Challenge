// Checks the server-sent events NoKey writes for the runtime.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { EventStream } from "../../src/protocol/event-stream.js";

test("events follow the OpenAI streaming format the runtime reads", () => {
  const calls = EventStream.encode({kind: "calls", calls: [{name: "a", arguments: {x: 1}}, {name: "b", arguments: {}}]}, "nokey/test", "id1", null);
  const chunks = calls.filter((e) => e !== "data: [DONE]\n\n").map((e) => JSON.parse(e.slice(6)));
  assert.equal(chunks[0].choices[0].delta.tool_calls[0].index, 0);
  assert.equal(chunks[1].choices[0].delta.tool_calls[0].index, 1);
  assert.equal(chunks[0].choices[0].delta.tool_calls[0].function.arguments, "{\"x\":1}");
  assert.equal(chunks.at(-1).choices[0].finish_reason, "tool_calls");
  assert.equal(calls.at(-1), "data: [DONE]\n\n");
  const reply = EventStream.encode({kind: "reply", text: "a".repeat(60)}, "m", "id2", {total_tokens: 3});
  const text = reply.slice(0, 3).map((e) => JSON.parse(e.slice(6)).choices[0].delta.content).join("");
  assert.equal(text, "a".repeat(60));
  assert.equal(JSON.parse(reply.at(-2).slice(6)).usage.total_tokens, 3);
});

/**
 * The code points of a text in composed form, each one grapheme in the samples below.
 *
 * :param text: Text of composed letters, kana, kanji or ASCII.
 * :return: Its graphemes.
 */
const letters = (text) => [...text.normalize("NFC")];

/**
 * Texts written grapheme by grapheme, so a test knows where each character ends. The
 * letters with combining marks and the emoji sequences are written out with escapes.
 */
const SAMPLES = {
  // "Việt" and "Tiếng" with "e" and two combining marks; a no-break space before "₫".
  vietnamese: [...letters("Cơm tấm 45.000\u00a0₫, "), "V", "i", "e\u0323\u0302", "t", " ", "T", "i", "e\u0302\u0301", "n", "g", ...letters(" ngon!")],
  // "が" written as "か" and the combining voiced sound mark.
  japanese: [...letters("今日のおすすめは"), "\u304b\u3099", ...letters("んもどきです。")],
  // 👍🏽, the family 👨‍👩‍👧‍👦 (7 code points), the flag 🇻🇳, ❤️ and 😀.
  emoji: [...letters("Ngon "), "\u{1F44D}\u{1F3FD}", ...letters(" cả nhà "), "\u{1F468}\u200d\u{1F469}\u200d\u{1F467}\u200d\u{1F466}", " ", "\u{1F1FB}\u{1F1F3}", "\u2764\ufe0f", "\u{1F600}"],
};

test("pieces of Vietnamese, Japanese and emoji text fit the size, keep characters whole and join back", () => {
  for (const [name, graphemes] of Object.entries(SAMPLES)) {
    const text = graphemes.join("");
    // Where each grapheme ends, in code units, and the longest grapheme in code points.
    const ends = new Set(graphemes.map((_, i) => graphemes.slice(0, i + 1).join("").length));
    const longest = Math.max(...graphemes.map((grapheme) => [...grapheme].length));
    for (let size = 1; size <= 12; size += 1) {
      const pieces = EventStream.pieces(text, size);
      assert.equal(pieces.join(""), text, `${name}, size ${size}`);
      let at = 0;
      for (const piece of pieces) {
        const where = `${name}, size ${size}, piece ${JSON.stringify(piece)}`;
        assert.ok(piece.length > 0 && [...piece].length <= size, where);
        assert.doesNotMatch(piece, /^[\udc00-\udfff]|[\ud800-\udbff]$/, `${where} cuts a surrogate pair`);
        at += piece.length;
        // Only a grapheme longer than the size may be cut.
        assert.ok(size < longest || ends.has(at), `${where} ends inside a character`);
      }
    }
  }
});

test("an empty text gives no pieces, and so no text events", () => {
  assert.deepEqual(EventStream.pieces("", 5), []);
  assert.deepEqual(EventStream.text("id", "m", ""), []);
});

test("size 1 gives one code point a piece, cutting only graphemes longer than that", () => {
  assert.deepEqual(EventStream.pieces("a\u{1F600}\u1ebf", 1), ["a", "\u{1F600}", "\u1ebf"]);
  // "ế" written as "e" and two marks, and 👍🏽, have more code points than the size.
  assert.deepEqual(EventStream.pieces("e\u0302\u0301\u{1F44D}\u{1F3FD}", 1), ["e", "\u0302", "\u0301", "\u{1F44D}", "\u{1F3FD}"]);
});

test("a size as large as the text, or larger, gives the whole text as one piece", () => {
  const text = "Trà đá 3.000\u00a0₫ \u{1F600}";
  assert.deepEqual(EventStream.pieces(text, 100), [text]);
  assert.deepEqual(EventStream.pieces(text, [...text].length), [text]);
});

test("a piece ends after its last space while the text goes on, but not at a no-break space", () => {
  assert.deepEqual(EventStream.pieces("Cơm tấm sườn nướng", 10), ["Cơm tấm ", "sườn nướng"]);
  assert.deepEqual(EventStream.pieces("Hello world", 5), ["Hello", " ", "world"]);
  assert.deepEqual(EventStream.pieces("giá 45.000\u00a0₫ nhé", 12), ["giá ", "45.000\u00a0₫ nhé"]);
  // Japanese has no spaces, so its pieces end where the size does.
  assert.deepEqual(EventStream.pieces("今日のおすすめです", 4), ["今日のお", "すすめで", "す"]);
});

test("a piece size below 1, or not a whole number, is an error", () => {
  for (const size of [0, -3, 1.5, Number.NaN, Infinity]) {
    assert.throws(() => EventStream.pieces("abc", size), RangeError, `size ${size}`);
  }
});

test("the pause after each piece types a reply out at about 400 characters a second", () => {
  assert.equal(EventStream.CHARS_PER_SECOND, 400);
  assert.equal(EventStream.pauseAfter("a".repeat(EventStream.PIECE)), 60);
  // It counts code points, as pieces() does: four emoji are 8 code units.
  assert.equal(EventStream.pauseAfter("\u{1F600}".repeat(4)), 10);
  assert.equal(EventStream.pauseAfter(""), 0);
  // 400 code points take a second in all, however the pieces fall.
  const reply = "Trà đá 3k ".repeat(40);
  const pieces = EventStream.pieces(reply, EventStream.PIECE);
  assert.equal([...reply].length, 400);
  assert.equal(pieces.reduce((ms, piece) => ms + EventStream.pauseAfter(piece), 0), 1000);
});

test("text() writes one event per piece, so no event holds half a character", () => {
  const text = `a${"\u{1F600}".repeat(30)}`;
  const contents = EventStream.text("id", "m", text).map((event) => JSON.parse(event.slice(6)).choices[0].delta.content);
  assert.deepEqual(contents, EventStream.pieces(text, EventStream.PIECE));
  assert.deepEqual(contents, [`a${"\u{1F600}".repeat(23)}`, "\u{1F600}".repeat(7)]);
});
