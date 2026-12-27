// Feature: nokey-grounded-answers, Property 8: Money in text becomes number fields at the 80 percent threshold
//
// For any list whose text field holds Money_Amounts, the list gets <field>.amount1 to
// amountN fields, N at most 3, with the amounts' values in order, if and only if at least
// 80 percent of its records hold an amount.
//
// **Validates: Requirements 3.11**
//
// Run: npm test, or node --test nokey/tests/grounding/data-index-amounts.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Numbers } from "../../src/grounding/numbers.js";
import { RecordFields } from "../../src/grounding/record-fields.js";
import { STYLES, amounts, shown, write, writings } from "./number-styles.mjs";

/**
 * Requirement 3.11's numbers: the share of a list's records, in percent, that must hold a
 * Money_Amount in a text field, and how many of the text's amounts become fields.
 */
const PERCENT = 80;
const MOST = 3;

/**
 * Filler words in Latin letters, in English, Vietnamese and French, and in Japanese. They
 * hold no digit, no currency sign and no currency code or name, so they add no amount.
 */
const LATIN_WORDS = [
  "Adults", "children", "a", "night", "on", "Friday", "and", "Saturday", "nights", "per", "tour", "free", "under",
  "Giá", "người", "lớn", "trẻ", "em", "mỗi", "đêm", "phòng", "miễn", "phí",
  "Tarif", "la", "chambre", "nuit", "enfants", "à", "partir", "de", "c'est", "été",
];
const JAPANESE_WORDS = ["大人", "子ども", "料金", "税込", "平日", "週末", "部屋", "は", "と", "の", "です"];

/**
 * The letter cases a currency marker is written in, since Numbers reads codes and names
 * in any case: "usd", "EUR", "Đồng".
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
 * Money_Amounts written in one of the styles, as pieces of a text: {money, text, value}.
 */
const moneys = fc.record({
  amount: amounts,
  writing: fc.oneof(...MARKED.map((style) => writings(style))),
  letterCase: fc.constantFrom(...Object.keys(LETTER_CASES)),
}).map(({amount, writing, letterCase}) => ({
  money: true,
  text: write(amount, {...writing, marker: writing.marker.map(LETTER_CASES[letterCase])}),
  value: amount.value,
}));

/**
 * Filler words, as pieces of a text: {word, japanese}.
 */
const words = fc.oneof(
  {arbitrary: fc.constantFrom(...LATIN_WORDS).map((word) => ({word: word, japanese: false})), weight: 2},
  {arbitrary: fc.constantFrom(...JAPANESE_WORDS).map((word) => ({word: word, japanese: true})), weight: 1},
);

/**
 * What joins two pieces of a text, as in the property test of Numbers.moneyAmounts, or a
 * line break.
 *
 * - Between two amounts, more than a single space, "." or ",": "€5 600 €", "€5.600 €"
 *   and "€5,600 €" hold one number, 5600, as numbers.js notes.
 * - Next to a Japanese word, nothing, a space or Japanese punctuation.
 * - Otherwise a space or punctuation, so no Latin letter touches an amount: a code or
 *   a name needs a word edge, and letters glued to a sign belong to it, as in "US$".
 */
const JOINTS = {
  amounts: [", ", "; ", " — ", "—", " – ", ". ", "! ", "? ", ": ", "、", " / ", " | ", "  ", "\n"],
  japanese: ["", "、", "。", " ", "：", "！", "？", "\n"],
  latin: [" ", ": ", " — ", "—", ", ", ". ", "! ", "? ", "; ", " - ", "\n"],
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
 * What a record is made from:
 *
 * - its text field's filler words, up to four amounts with the place of each among the
 *   words, and the seeds of the joints;
 * - count, how many of the amounts the text holds when the record holds any;
 * - none, what the field holds when the record holds no amount: words, nothing, null or
 *   white space;
 * - the values of the other fields.
 */
const drafts = fc.record({
  words: fc.array(words, {minLength: 1, maxLength: 4}),
  moneys: fc.array(fc.tuple(moneys, fc.nat()), {minLength: 4, maxLength: 4}),
  seeds: fc.array(fc.nat(), {minLength: 7, maxLength: 7}),
  count: fc.integer({min: 1, max: 4}),
  none: fc.constantFrom("words", "missing", "null", "blank"),
  sleeps: fc.integer({min: 1, max: 12}),
  open: fc.boolean(),
  price: fc.record({amount: amounts, writing: fc.oneof(...Object.values(STYLES).map((style) => writings(style)))}),
});

/**
 * Write a record's text: its words, with its first amounts placed among them, joined.
 * There is always a word, so the text is never one number, which would make the field a
 * number field.
 *
 * :param draft: One of drafts.
 * :param count: How many amounts the text holds, 0 to 4.
 * :return: {text, values}: the text, and its amounts' values in the order of the text.
 */
function textOf(draft, count) {
  const pieces = [...draft.words];
  for (const [money, place] of draft.moneys.slice(0, count)) {
    pieces.splice(place % (pieces.length + 1), 0, money);
  }
  const text = pieces.map((piece, at) => (at > 0 ? joint(pieces[at - 1], piece, draft.seeds[at - 1]) : "") + (piece.money ? piece.text : piece.word)).join("");
  return {text: text, values: pieces.filter((piece) => piece.money).map((piece) => piece.value)};
}

/**
 * The other fields a list's records may have, none with a Money_Amount in a text: a name
 * and a note in words, an id with a digit, a number, a boolean, and a price that is one
 * number, with or without a currency marker, which makes a number field.
 */
const OTHERS = {
  name: (draft) => draft.words.map((piece) => piece.word).join(" "),
  id: (draft, at) => `item-${at}`,
  sleeps: (draft) => draft.sleeps,
  open: (draft) => draft.open,
  price: (draft) => write(draft.price.amount, draft.price.writing),
  note: (draft) => draft.words.map((piece) => piece.word).join(", "),
};

/**
 * The shares of a list's records that hold an amount: none, the most that stays below 80
 * percent, exactly 80 percent, above it, all, and any.
 */
const SHARES = ["none", "below", "at", "above", "all", "any"];

/**
 * How many of a list's records hold an amount, for a share.
 *
 * :param share: One of SHARES.
 * :param size: How many records the list has, 1 to 30, and a multiple of 5 for "at".
 * :return: An arbitrary of the number, 0 to size.
 */
function holdingOf(share, size) {
  // The fewest records that make 80 percent, and whether they make exactly 80 percent.
  const least = Math.ceil((PERCENT * size) / 100);
  const exact = (PERCENT * size) % 100 === 0;
  const choices = {
    none: fc.constant(0),
    below: fc.constant(least - 1),
    at: fc.constant(least),
    above: fc.integer({min: exact ? least + 1 : least, max: size}),
    all: fc.constant(size),
    any: fc.integer({min: 0, max: size}),
  };
  return choices[share];
}

/**
 * Lists of 1 to 30 records in which a share of the records hold 1 to 4 Money_Amounts in
 * a text field, among filler words, and sometimes other fields. A record that holds no
 * amount has words, nothing, null or white space in the field.
 *
 * Each is {share, field, name, records, values}: values holds the values of each record's
 * amounts, in the order of its text, and [] for a record that holds none.
 */
const lists = fc.constantFrom(...SHARES).chain((share) =>
  (share === "at" ? fc.integer({min: 1, max: 6}).map((fifths) => 5 * fifths) : fc.integer({min: 1, max: 30})).chain((size) =>
    fc.record({
      share: fc.constant(share),
      holding: holdingOf(share, size),
      order: fc.shuffledSubarray([...Array(size).keys()], {minLength: size, maxLength: size}),
      drafts: fc.array(drafts, {minLength: size, maxLength: size}),
      field: fc.constantFrom("rates", "fares", "prices", "details", "tarifs", "料金"),
      others: fc.subarray(Object.keys(OTHERS)),
      name: fc.constantFrom("rooms", "tours", "menu", "pizzas"),
    }),
  ),
).map(({share, holding, order, drafts, field, others, name}) => {
  const holders = new Set(order.slice(0, holding));
  const values = [];
  const records = drafts.map((draft, at) => {
    const record = Object.fromEntries(others.map((key) => [key, OTHERS[key](draft, at)]));
    const text = textOf(draft, holders.has(at) ? draft.count : 0);
    values.push(text.values);
    if (holders.has(at) || draft.none === "words") {
      record[field] = text.text;
    } else if (draft.none === "null") {
      record[field] = null;
    } else if (draft.none === "blank") {
      record[field] = " \u00a0";
    }
    return record;
  });
  return {share: share, field: field, name: name, records: records, values: values};
});

/**
 * Show a list's text field for a failure message: what each record holds in it, and the
 * values of the amounts placed there.
 *
 * :param list: One of lists.
 * :return: One record per line.
 */
function described(list) {
  return list.records.map((record, at) => `\n  ${at}: ${Object.hasOwn(record, list.field) ? shown(record[list.field]) : "no field"} with [${list.values[at].join(", ")}]`).join("");
}

test("a text field gets amount fields when at least 80 percent of the records hold an amount", async () => {
  // The filler holds no digit, currency sign, code or name, so it adds no amount.
  const marker = new RegExp(String.raw`[\p{N}\p{Sc}]|${Numbers.CJK_NAMES}|^(?:${Numbers.CODES}|${Numbers.NAMES})$`, "iu");
  assert.deepEqual([...LATIN_WORDS, ...JAPANESE_WORDS].filter((word) => marker.test(word)), []);
  await fc.assert(
    fc.property(lists, (list) => {
      const index = new DataIndex();
      index.add("website_get_state", {[list.name]: list.records});
      const indexed = index.list(list.name);
      const holding = list.values.filter((values) => values.length > 0).length;
      const most = Math.min(MOST, Math.max(...list.values.map((values) => values.length)));
      const expected = 100 * holding >= PERCENT * list.records.length
        ? Array.from({length: most}, (_, at) => ({name: `${list.field}.amount${at + 1}`, kind: "number", from: list.field, position: at + 1}))
        : [];
      const found = indexed.fields.filter((field) => field.from !== undefined);
      const context = `${holding} of ${list.records.length} records (${list.share}) hold an amount in ${list.field}:${described(list)}`;
      assert.deepEqual(found, expected, `Amount fields of ${list.name}; ${context}`);
      indexed.records.forEach((record, at) => {
        const read = expected.map((field) => RecordFields.value(record, field));
        assert.deepEqual(read, expected.map((_, position) => list.values[at][position] ?? null), `Record ${at}'s amounts; ${context}`);
      });
    }),
    {numRuns: 100},
  );
});
