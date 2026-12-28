// Feature: nokey-grounded-answers, Property 11: Mentioned names are found, each once
//
// For any set of record names and any reply that joins some of them with filler text
// containing no record name, ReplyCheck.mentions returns exactly the joined names. A name
// found only inside a longer joined name is not returned.
//
// **Validates: Requirements 4.1**
//
// The generators build 1 to 12 record names, one step at a time. A step makes a new name
// from the words of one language: Vietnamese dishes with their diacritics, English or
// French words, or Japanese names in kana and kanji. Or it makes a longer name from an
// earlier one, with one more word before or after it, so "Trà đá" gives "Trà đá chanh",
// "Pizza" gives "Pizza Margherita" and "ラテ" gives "抹茶ラテ". Or it writes an earlier
// name another way that folds alike, as the next paragraph lists, or the same again.
//
// A reply joins up to 6 of the names, a name maybe more than once, each written as given,
// in upper or lower case, without its accents, decomposed or with its spaces doubled,
// since mentions() folds names and text as Lookup.fold() does. Filler goes before, between
// and after them: words in the four languages, numbers, prices and an emoji. Next to each
// name the filler has a space, punctuation, a line break or Japanese text, none of which
// continues a word, so every joined name stands at word edges.
//
// The generator then checks the folded reply. Every place where a name's folded text
// appears, as any substring and not only at word edges, must lie inside one joined name.
// So no filler holds a name, even after folding, and no name crosses a joint between a
// name and the filler next to it. A reply that fails the check is generated again.
//
// The expected mentions are then the joined names, once each, in the order the reply
// joins them, each as the first name of `names` that folds like it.
//
// Run: npm test, or node --test nokey/tests/grounding/reply-mentions.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { Lookup } from "../../src/grounding/lookup.js";
import { ReplyCheck } from "../../src/grounding/reply-check.js";

/**
 * The words of names, by language. A new name is a head with up to two more words, and a
 * longer name adds one more word before or after an earlier name. Japanese words join
 * with no space, and the more words of a new Japanese name go before its head.
 */
const WORDS = {
  vi: {
    heads: ["Cơm tấm", "Trà", "Cà phê", "Bánh mì", "Phở", "Bún", "Chè", "Gỏi cuốn", "Canh", "Nước"],
    more: ["sườn", "bì chả", "đá", "chanh", "sữa", "đen", "bò", "gà", "chay", "nướng", "đậu xanh", "mía", "khổ qua", "ốp la", "Huế", "đặc biệt"],
  },
  en: {
    heads: ["Pizza", "Garden", "Iced", "Lemon", "Harbor", "Sunset", "Family", "Garlic", "Pepperoni"],
    more: ["Margherita", "Room", "Tea", "Tour", "Cruise", "Suite", "Bread", "Dip", "Large", "Special"],
  },
  fr: {
    heads: ["Crème brûlée", "Café", "Thé", "Croque", "Tarte", "Soupe", "Crêpe", "Pâté", "Œuf"],
    more: ["au lait", "glacé", "monsieur", "madame", "Tatin", "à l'oignon", "au citron", "maison", "à la française"],
  },
  ja: {
    heads: ["ラテ", "カレー", "ラーメン", "天ぷら", "ガパオ", "おにぎり", "焼きそば"],
    more: ["抹茶", "ほうじ茶", "カツ", "味噌", "海老", "鮭", "うどん", "セット", "大盛り"],
  },
};

/**
 * The ways to write a name that fold alike, for a joined name and for a name's twin in
 * the data: as given, in upper or lower case, without accents as a Visitor types it, in
 * decomposed form (NFD), and with each space doubled.
 */
const STYLES = {
  given: (name) => name,
  upper: (name) => name.toUpperCase(),
  lower: (name) => name.toLowerCase(),
  plain: (name) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").replace(/đ/g, "d").replace(/Đ/g, "D"),
  decomposed: (name) => name.normalize("NFD"),
  spaced: (name) => name.replace(/ /g, "  "),
};

/**
 * The words of filler, in the four languages, with numbers, prices and an emoji outside
 * the BMP. None holds a name, which the generator checks for each reply anyway.
 */
const FILLER_WORDS = [
  "và", "rồi", "giá", "nhé", "có", "không cay", "ngon", "rẻ nhất", "món", "hôm nay", "một phần", "mình gợi ý", "ạ",
  "and", "is", "costs", "lowest price", "also", "or", "for you", "today", "please", "we have", "only",
  "et", "puis", "coûte", "avec", "aussi", "très bon", "merci", "voici", "ou", "pas épicé",
  "おすすめ", "あります", "安い", "ありがとう", "いかがですか", "辛くない", "一番",
  "3.000 ₫", "45.000đ", "$12.50", "20 EUR", "12,50 €", "¥550", "550円", "x2", "🍕",
];

/**
 * What a filler starts with, just after a name (LEADS), and ends with, just before one
 * (TRAILS): spaces, punctuation, line breaks or Japanese text, none of which continues a
 * word.
 */
const LEADS = [" ", ", ", ": ", " - ", "! ", "? ", ". ", ") ", "\n", "\r\n", "\n\n", "\t", "、", "。", "は", "と", "も", "です。"];
const TRAILS = [" ", ", ", ": ", " (", "- ", "\n", "\n* ", "「", "、", "は", "と", "・"];

/**
 * The line breaks that end a reply's lines, as ReplyCheck splits a reply, and the
 * characters of Japanese names.
 */
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;
const JAPANESE = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u;

/**
 * Make the names that a list of steps describes, as the notes at the top tell.
 *
 * :param steps: [{kind, lang, head, more, of, before, style}], as `steps` gives them.
 * :return: The names, in order.
 */
function namesOf(steps) {
  const made = [];
  for (const step of steps) {
    const earlier = made.length === 0 || step.kind === "new" ? null : made[step.of % made.length];
    if (earlier === null) {
      const words = WORDS[step.lang];
      const head = words.heads[step.head % words.heads.length];
      const more = step.more.map((at) => words.more[at % words.more.length]);
      made.push({lang: step.lang, name: step.lang === "ja" ? [...more, head].join("") : [head, ...more].join(" ")});
    } else if (step.kind === "longer") {
      const more = WORDS[earlier.lang].more;
      const word = more[step.head % more.length];
      const glue = earlier.lang === "ja" ? "" : " ";
      made.push({lang: earlier.lang, name: step.before ? word + glue + earlier.name : earlier.name + glue + word});
    } else {
      made.push({lang: earlier.lang, name: STYLES[step.style](earlier.name)});
    }
  }
  return made.map((item) => item.name);
}

/**
 * Write one filler: its lead, its words and its trail. The filler before the first name
 * has no lead and the one after the last name no trail, and either may be bare, empty.
 *
 * :param filler: {lead, words, trail, bare}, as `samples` gives it.
 * :param first: True for the filler before the first name.
 * :param last: True for the filler after the last name.
 * :return: The text.
 */
function fillerText({lead, words, trail, bare}, first, last) {
  if ((first || last) && bare) {
    return "";
  }
  return (first ? "" : lead) + words.join(" ") + (last ? "" : trail);
}

/**
 * Lay out a reply from its fillers and joined names, and fold each of its lines. Each
 * name first stands as one private-use character, which Lookup.fold() leaves as it is,
 * and the folded name then takes that character's place. So the folded lines, and where
 * each joined name sits in them, are known without searching for any name.
 *
 * :param fillers: The fillers' texts, one more than the names.
 * :param written: The joined names, as the reply writes them.
 * :return: {reply, lines}: the reply, and for each of its lines {folded, spans}, where
 *   spans holds {from, to, pick} for each name on the line: where its folded text starts
 *   and ends in folded, and its place among the joined names.
 */
function layout(fillers, written) {
  const mark = (at) => String.fromCodePoint(0xe000 + at);
  const reply = fillers.map((filler, at) => filler + (written[at] ?? "")).join("");
  const sketch = fillers.map((filler, at) => filler + (at < written.length ? mark(at) : "")).join("");
  const lines = sketch.split(LINE_BREAK).map((line) => {
    let folded = "";
    const spans = [];
    for (const char of Lookup.fold(line)) {
      const pick = char.codePointAt(0) - 0xe000;
      if (pick >= 0 && pick < written.length) {
        const key = Lookup.fold(written[pick]);
        spans.push({from: folded.length, to: folded.length + key.length, pick: pick});
        folded += key;
      } else {
        folded += char;
      }
    }
    return {folded: folded, spans: spans};
  });
  return {reply: reply, lines: lines};
}

/**
 * Give the folded texts of names, once each, without "".
 *
 * :param names: The names.
 * :return: The folded texts, in the order of names.
 */
function keysOf(names) {
  return [...new Set(names.map((name) => Lookup.fold(name)))].filter((key) => key !== "");
}

/**
 * Tell whether every place where a name's folded text appears in a folded reply, as any
 * substring, lies inside one joined name: so no filler holds a name, and no name crosses
 * a joint.
 *
 * :param lines: The reply's lines, as layout() gives them.
 * :param keys: The names' folded texts, as keysOf() gives them.
 * :return: True when every place does.
 */
function clean(lines, keys) {
  return lines.every(({folded, spans}) => keys.every((key) => {
    for (let at = folded.indexOf(key); at !== -1; at = folded.indexOf(key, at + 1)) {
      if (!spans.some((span) => span.from <= at && at + key.length <= span.to)) {
        return false;
      }
    }
    return true;
  }));
}

/**
 * The steps that make 1 to 12 names: a new name half the time, else a longer name or a
 * twin that folds alike, made from an earlier name.
 */
const steps = fc.array(fc.record({
  kind: fc.constantFrom("new", "new", "longer", "alike"),
  lang: fc.constantFrom(...Object.keys(WORDS)),
  head: fc.nat(),
  more: fc.array(fc.nat(), {maxLength: 2}),
  of: fc.nat(),
  before: fc.boolean(),
  style: fc.constantFrom(...Object.keys(STYLES)),
}), {minLength: 1, maxLength: 12, size: "max"});

/**
 * A reply: its names, up to 6 joined names, each a pick among the names and a way to
 * write it, and 7 fillers, of which it uses one more than the joined names. Replies that
 * clean() rejects are left out.
 */
const samples = fc.record({
  steps: steps,
  picks: fc.array(fc.record({of: fc.nat(), style: fc.constantFrom(...Object.keys(STYLES))}), {maxLength: 6}),
  fillers: fc.array(fc.record({
    lead: fc.constantFrom(...LEADS),
    words: fc.array(fc.constantFrom(...FILLER_WORDS), {maxLength: 3}),
    trail: fc.constantFrom(...TRAILS),
    bare: fc.boolean(),
  }), {minLength: 7, maxLength: 7}),
}).map(({steps, picks, fillers}) => {
  const names = namesOf(steps);
  const joined = picks.map((pick) => {
    const name = names[pick.of % names.length];
    return {name: name, style: pick.style, written: STYLES[pick.style](name)};
  });
  const texts = fillers.slice(0, joined.length + 1).map((filler, at) => fillerText(filler, at === 0, at === joined.length));
  return {names: names, joined: joined, ...layout(texts, joined.map((pick) => pick.written))};
}).filter(({names, lines}) => clean(lines, keysOf(names)));

test("the generator's model of a reply: its folded lines, where the joined names sit, and what is clean", () => {
  const {reply, lines} = layout(["", ", và ", "は\n- ", ""], ["TRÀ  ĐÁ", "抹茶ラテ", "Pizza"]);
  assert.equal(reply, "TRÀ  ĐÁ, và 抹茶ラテは\n- Pizza");
  assert.deepEqual(lines, [
    {folded: "tra da, va 抹茶ラテは", spans: [{from: 0, to: 6, pick: 0}, {from: 11, to: 15, pick: 1}]},
    {folded: "- pizza", spans: [{from: 2, to: 7, pick: 2}]},
  ]);
  assert.deepEqual(reply.split(LINE_BREAK).map((line) => Lookup.fold(line)), lines.map((line) => line.folded));
  assert.equal(clean(lines, keysOf(["Trà đá", "ラテ", "抹茶ラテ", "Pizza"])), true);
  // A name in a filler, or one across a joint, is not clean.
  assert.equal(clean(lines, ["va"]), false);
  assert.equal(clean(lines, ["ラテは"]), false);
  assert.deepEqual(ReplyCheck.mentions(reply, ["Pizza", "ラテ", "Trà đá", "抹茶ラテ"]), ["Trà đá", "抹茶ラテ", "Pizza"]);
});

test("mentions() returns exactly the joined names, each once, in the order of the reply", async () => {
  const seen = {none: 0, repeated: 0, inside: 0, alike: 0, japanese: 0, lines: 0};
  for (const style of Object.keys(STYLES)) {
    seen[style] = 0;
  }
  await fc.assert(
    fc.property(samples, ({names, joined, reply, lines}) => {
      const where = JSON.stringify({names: names, reply: reply});
      // The generator's model of folding holds for this reply, and each way of writing a
      // name folds like the name.
      assert.deepEqual(reply.split(LINE_BREAK).map((line) => Lookup.fold(line)), lines.map((line) => line.folded), where);
      const keys = joined.map((pick) => Lookup.fold(pick.name));
      assert.deepEqual(joined.map((pick) => Lookup.fold(pick.written)), keys, where);
      // Of names that fold alike, the first stands for all of them.
      const first = new Map();
      for (const name of names) {
        if (!first.has(Lookup.fold(name))) {
          first.set(Lookup.fold(name), name);
        }
      }
      const expected = [...new Set(keys)].map((key) => first.get(key));
      assert.deepEqual(ReplyCheck.mentions(reply, names), expected, where);
      // What the generators reached.
      const others = [...first.keys()].filter((key) => !keys.includes(key));
      seen.none += Number(joined.length === 0);
      seen.repeated += Number(new Set(keys).size < keys.length);
      seen.inside += Number(keys.some((key) => others.some((other) => key.includes(other))));
      seen.alike += Number(keys.some((key) => new Set(names.filter((name) => Lookup.fold(name) === key)).size > 1));
      seen.japanese += Number(joined.some((pick) => JAPANESE.test(pick.name)));
      seen.lines += Number(lines.filter((line) => line.spans.length > 0).length > 1);
      for (const pick of joined) {
        seen[pick.style] += 1;
      }
    }),
    {numRuns: 100},
  );
  // The generators reach every case that the notes name.
  assert.deepEqual(Object.keys(seen).filter((what) => seen[what] === 0), [], JSON.stringify(seen));
});
