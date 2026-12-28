// Feature: nokey-grounded-answers, Property 13: The amount verdict follows the two rules
//
// For any records, known numbers and reply lines, ReplyCheck.check marks an amount wrong
// in exactly two cases: it sits on a line with exactly one record name and matches none
// of that name's record values, directly or as cents; or neither it nor 100 times it is
// among the known numbers.
//
// **Validates: Requirements 4.4, 4.5**
//
// The generators build one list of 1 to 6 records with distinct names in Vietnamese and
// English, some inside others, such as "Trà đá" and "Trà đá chanh". Each record has a
// price: a number, a text in one of the supported styles, or a number of cents, as
// "priceCents": 1250 keeps $12.50. Some also have a text with one or two amounts, such as
// "Adults $38.00, children $22.00". Some prices repeat across records.
//
// A reply has 1 to 4 lines, each with 0 to 2 record names (the same one twice too), 0 to
// 2 amounts and 0 to 3 filler words, in any order. An amount is a value of a record named
// on its line, a value of another record, a number whose 100 times a record holds, one of
// the Visitor's numbers, or a fresh number, which the extra known numbers may hold as it
// is or as cents. The test passes the index's numbers and those extras as knownNumbers.
//
// The test keeps every number as a whole count of hundredths, at most 15 digits, so its
// own rules compare whole numbers and 100 times an amount is exact. reply-check.js
// rounds 100 times an amount to 15 significant digits, which is the same up to there.
//
// The reply is written as task 6.3's property test writes one: filler holds no digit,
// currency sign, code or name; two amounts have more than a space, "." or "," between
// them; and no Latin letter touches an amount. Names add rules, which the test checks
// first: no filler word, joint or currency marker holds a word of a record name, and two
// names have punctuation or a word between them. So the names on each line are exactly
// the ones the test put there.
//
// Run: npm test, or node --test nokey/tests/grounding/reply-amounts.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Numbers } from "../../src/grounding/numbers.js";
import { ReplyCheck } from "../../src/grounding/reply-check.js";
import { STYLES, amounts, shown, write, writings } from "./number-styles.mjs";

/**
 * Record names, in Vietnamese and English. Some hold others, word for word.
 */
const NAMES = [
  "Cơm tấm sườn", "Cơm tấm sườn bì chả", "Cơm tấm chay", "Trứng ốp la", "Canh khổ qua", "Trà đá", "Trà đá chanh",
  "Cà phê sữa đá", "Bún bò Huế", "Bánh mì", "Chả giò",
  "Garden Room", "Garden Room Deluxe", "Harbor Room", "Sunset Cruise", "Whale Watch", "Margherita", "Garlic Bread",
  "Lemon Tea", "Iced Coffee",
];

/**
 * Filler words in Latin letters, in Vietnamese, English and French, and in Japanese. They
 * hold no digit, currency sign, code or name, and no word of a record name.
 */
const LATIN_WORDS = [
  "giá", "chỉ", "có", "món", "này", "được", "không", "nhé", "ạ", "rất", "ngon", "bạn", "nên", "thử", "hôm", "nay", "mỗi", "phần",
  "The", "price", "is", "only", "for", "each", "a", "night", "costs", "per", "person", "with", "today", "our", "best",
  "Le", "prix", "est", "de", "par", "nuit", "très", "épicé", "c'est", "aujourd’hui",
];
const JAPANESE_WORDS = ["価格は", "です", "合計", "は", "と", "の", "おすすめ", "料理", "飲み物", "部屋"];

/**
 * The words before the amounts in a record's text, such as "Adults $38.00".
 */
const LABELS = ["Adults", "children", "thêm", "từ", "from", "dès", "en semaine"];

/**
 * What joins two pieces of a line.
 *
 * - Between two amounts, more than a single space, "." or ",", as in task 6.3.
 * - Between two names, punctuation or a word, so that they never read as a longer name.
 * - Next to a Japanese word, nothing, a space or Japanese punctuation.
 * - Otherwise a space or punctuation, so no Latin letter touches an amount or a name.
 */
const JOINTS = {
  amounts: [", ", "; ", " — ", "—", " – ", ". ", "! ", "? ", ": ", "、", " / ", " | ", "  "],
  names: [", ", "; ", " và ", " and ", " / ", " — ", " hoặc ", " or ", " et "],
  japanese: ["", "、", "。", " ", "：", "！", "？"],
  latin: [" ", ": ", " — ", "—", ", ", ". ", "! ", "? ", "; ", " - "],
};

/**
 * What a line may start with, and the line breaks of JavaScript, which end a line.
 */
const PREFIXES = ["", "- ", "* ", "• ", "・", "> "];
const BREAKS = ["\n", "\r\n", "\r", "\u2028", "\u2029"];

/**
 * The supported styles, with only the markers that make a number a Money_Amount, for the
 * reply. A record's texts use every marker, and none.
 */
const MARKED = Object.values(STYLES).map((style) => ({...style, markers: style.markers.filter(([before, after]) => before !== "" || after !== "")}));

/**
 * Whole parts stay below 10^11, so a count of hundredths has at most 13 digits, and the
 * cents of a record kept in cents at most 15.
 */
const WHOLE_LIMIT = 1e11;

/**
 * Prices that sites share, as hundredths: 3.000, 40.000, 45.000 and 50.000 ₫, $12.50 and
 * $0.29, so that records sometimes hold the same value.
 */
const COMMON = [300_000, 4_000_000, 4_500_000, 5_000_000, 1_250, 29];

/**
 * Numbers as whole counts of hundredths: the amounts of number-styles.mjs, below the
 * limit, or a common price.
 */
const hundredths = fc.oneof(
  {arbitrary: amounts.map(({whole, fraction}) => (whole % WHOLE_LIMIT) * 100 + Number(fraction.padEnd(2, "0"))), weight: 4},
  {arbitrary: fc.constantFrom(...COMMON), weight: 1},
);

/**
 * Give the amount to write for a count of hundredths, as number-styles.mjs writes one.
 *
 * :param count: The hundredths.
 * :param digits: A natural number that picks the decimals to write, of those that keep
 *   the value: two; one, when the second is 0; or none, for a whole number.
 * :return: {whole, fraction, value}.
 */
function amountOf(count, digits) {
  const rest = count % 100;
  const fractions = [String(rest).padStart(2, "0")];
  if (rest % 10 === 0) {
    fractions.push(String(rest / 10));
  }
  if (rest === 0) {
    fractions.push("");
  }
  return {whole: Math.floor(count / 100), fraction: fractions[digits % fractions.length], value: count / 100};
}

/**
 * A number to write in a record's text, in any style, with a marker or none.
 */
const recordNumbers = fc.record({count: hundredths, digits: fc.nat(), writing: fc.oneof(...Object.values(STYLES).map((style) => writings(style)))});

/**
 * Records with distinct names. The price is a number field, a text, or a number of cents
 * in "priceCents". The note, when present, is a text with one or two amounts.
 */
const recordSpecs = fc.uniqueArray(
  fc.record({
    name: fc.constantFrom(...NAMES),
    form: fc.constantFrom("number", "text", "cents"),
    price: recordNumbers,
    note: fc.array(fc.record({label: fc.constantFrom(...LABELS), number: recordNumbers}), {maxLength: 2}),
  }),
  {minLength: 1, maxLength: 6, selector: (spec) => spec.name},
);

/**
 * The pieces of a line, each with a rank, which orders them, and a seed, which picks the
 * joint before it. A name picks a record. An amount has a kind, as the notes at the top
 * say, the picks it needs, a fresh number, whether the extra known numbers hold that
 * number, and a writing with a marker.
 */
const ORDER = {rank: fc.nat(), seed: fc.nat()};
const namePieces = fc.record({type: fc.constant("name"), pick: fc.nat(), ...ORDER});
const amountPieces = fc.record({
  type: fc.constant("amount"),
  kind: fc.constantFrom("own", "other", "cents", "visitor", "fresh"),
  pick: fc.nat(),
  which: fc.nat(),
  count: hundredths,
  listed: fc.constantFrom("no", "as it is", "as cents"),
  digits: fc.nat(),
  writing: fc.oneof(...MARKED.map((style) => writings(style))),
  ...ORDER,
});
const wordPieces = fc.oneof(
  {arbitrary: fc.record({type: fc.constant("word"), word: fc.constantFrom(...LATIN_WORDS), japanese: fc.constant(false), ...ORDER}), weight: 2},
  {arbitrary: fc.record({type: fc.constant("word"), word: fc.constantFrom(...JAPANESE_WORDS), japanese: fc.constant(true), ...ORDER}), weight: 1},
);

/**
 * Cases: the records, 1 to 4 lines, whether a break ends the last line, the Visitor's
 * numbers, and extra known numbers, all as hundredths.
 */
const cases = fc.record({
  records: recordSpecs,
  lines: fc.array(fc.record({
    names: fc.array(namePieces, {maxLength: 2}),
    amounts: fc.array(amountPieces, {maxLength: 2}),
    words: fc.array(wordPieces, {maxLength: 3}),
    prefix: fc.constantFrom(...PREFIXES),
    end: fc.constantFrom(...BREAKS),
  }), {minLength: 1, maxLength: 4}),
  endsWithBreak: fc.boolean(),
  visitors: fc.array(hundredths, {maxLength: 2}),
  extras: fc.array(hundredths, {maxLength: 2}),
});

/**
 * Write a number of a record's text.
 *
 * :param number: One of recordNumbers.
 * :return: The text, such as "45.000 ₫" or "1 200".
 */
function written(number) {
  return write(amountOf(number.count, number.digits), number.writing);
}

/**
 * Make a record from its spec.
 *
 * :param spec: One of recordSpecs.
 * :return: {record, name, held}: the record as the site writes it, its name, and a Set of
 *   the hundredths of every number it holds. A record kept in cents holds the price's
 *   hundredths as a number, so it holds 100 times that many hundredths.
 */
function recordOf(spec) {
  const record = {name: spec.name};
  const held = [];
  if (spec.form === "cents") {
    record.priceCents = spec.price.count;
    held.push(100 * spec.price.count);
  } else {
    record.price = spec.form === "number" ? spec.price.count / 100 : written(spec.price);
    held.push(spec.price.count);
  }
  if (spec.note.length > 0) {
    record.note = spec.note.map((item) => `${item.label} ${written(item.number)}`).join(", ");
    held.push(...spec.note.map((item) => item.number.count));
  }
  return {record: record, name: spec.name, held: new Set(held)};
}

/**
 * Choose an amount's hundredths, as its kind says. A kind that has nothing to choose
 * from falls back: "other" with every record named to any record, "cents" with no whole
 * number to the record's own value, and "visitor" with no Visitor number to a fresh one.
 *
 * :param piece: One of amountPieces.
 * :param records: The records, as recordOf() makes them.
 * :param named: The indexes of the records named on the amount's line, once each.
 * :param built: {visitors, extras}, as hundredths. A fresh number that the extras hold
 *   as it is, or as cents, is added to extras.
 * :return: The hundredths.
 */
function countOf(piece, records, named, built) {
  const all = records.map((_, at) => at);
  const others = all.filter((at) => !named.includes(at));
  const pick = (choices) => choices[piece.pick % choices.length];
  if (piece.kind === "own" || piece.kind === "other" || piece.kind === "cents") {
    const from = piece.kind === "other" ? (others.length > 0 ? others : all) : named.length > 0 ? named : all;
    const values = [...records[pick(from)].held];
    // An amount whose 100 times is a whole number the record holds.
    const wholes = values.filter((count) => count % 100 === 0).map((count) => count / 100);
    const choices = piece.kind === "cents" && wholes.length > 0 ? wholes : values;
    return choices[piece.which % choices.length];
  }
  if (piece.kind === "visitor" && built.visitors.length > 0) {
    return pick(built.visitors);
  }
  if (piece.listed !== "no") {
    built.extras.push(piece.listed === "as cents" ? 100 * piece.count : piece.count);
  }
  return piece.count;
}

/**
 * The joint between two pieces of a line, as JOINTS says.
 *
 * :param left: The piece before it.
 * :param right: The piece after it, whose seed picks the joint.
 * :return: The joint.
 */
function joint(left, right) {
  const kinds = [left, right].map((piece) => (piece.type === "word" && piece.japanese ? "japanese" : piece.type));
  let joints = JOINTS.latin;
  if (kinds[0] === "amount" && kinds[1] === "amount") {
    joints = JOINTS.amounts;
  } else if (kinds[0] === "name" && kinds[1] === "name") {
    joints = JOINTS.names;
  } else if (kinds.includes("japanese")) {
    joints = JOINTS.japanese;
  }
  return joints[right.seed % joints.length];
}

/**
 * Build a case: its records, its reply, and what the test knows about the reply.
 *
 * :param spec: One of cases.
 * :return: {records, visitors, extras, lines, text}: records as recordOf() makes them;
 *   visitors and extras as hundredths, extras with the fresh numbers it holds; lines,
 *   one per line, as {named, amounts}, with named the indexes of the records the line
 *   names, once each, and amounts the line's amounts in order, as {count, text}, where
 *   text is what moneyAmounts reports: a number takes the marker before it when it has
 *   one, so "$38 USD" reports "$38"; and text, the reply.
 */
function build(spec) {
  const records = spec.records.map(recordOf);
  const built = {records: records, visitors: spec.visitors, extras: [...spec.extras], lines: [], text: ""};
  spec.lines.forEach((line, row) => {
    const names = line.names.map((piece) => ({...piece, record: piece.pick % records.length}));
    const named = [...new Set(names.map((piece) => piece.record))];
    const amounts = line.amounts.map((piece) => ({...piece, count: countOf(piece, records, named, built)}));
    const pieces = [...names, ...amounts, ...line.words].sort((a, b) => a.rank - b.rank);
    const found = [];
    let text = line.prefix;
    pieces.forEach((piece, at) => {
      if (at > 0) {
        text += joint(pieces[at - 1], piece);
      }
      if (piece.type === "name") {
        text += records[piece.record].name;
      } else if (piece.type === "word") {
        text += piece.word;
      } else {
        const amount = amountOf(piece.count, piece.digits);
        const [before, after] = piece.writing.marker;
        text += write(amount, piece.writing);
        found.push({count: piece.count, text: write(amount, {...piece.writing, marker: before === "" ? ["", after] : [before, ""]})});
      }
    });
    built.lines.push({named: named, amounts: found});
    built.text += text + (row < spec.lines.length - 1 || spec.endsWithBreak ? line.end : "");
  });
  return built;
}

/**
 * Tell whether a set of hundredths holds a number or 100 times it.
 *
 * :param counts: The Set of hundredths.
 * :param count: The number's hundredths.
 * :return: True when it does.
 */
function matches(counts, count) {
  return counts.has(count) || counts.has(100 * count);
}

/**
 * Judge each amount of a reply by the two rules of Property 13, from what the test put in
 * the records and the reply.
 *
 * :param built: A case, as build() makes it.
 * :return: One judgement per amount, in the reply's order: {amount, record, lineRule,
 *   unknown, byCents}: record, the one record its line names, or null; lineRule, whether
 *   that record holds neither the amount nor 100 times it; unknown, whether the known
 *   numbers hold neither; byCents, whether they hold 100 times it but not the amount.
 */
function judged(built) {
  const known = new Set([...built.records.flatMap((record) => [...record.held]), ...built.extras, ...built.visitors]);
  return built.lines.flatMap((line) => line.amounts.map((amount) => {
    const record = line.named.length === 1 ? built.records[line.named[0]] : null;
    return {
      amount: amount,
      record: record,
      lineRule: record !== null && !matches(record.held, amount.count),
      unknown: !matches(known, amount.count),
      byCents: !known.has(amount.count) && known.has(100 * amount.count),
    };
  }));
}

/**
 * Give the words of a text, folded further than Lookup.fold() folds: no marks at all,
 * "đ" as "d", and lower case. So the checks of the pools below are stricter than needed.
 *
 * :param text: The text.
 * :return: Its runs of letters and digits.
 */
function wordsOf(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d").match(/[\p{L}\p{N}]+/gu) ?? [];
}

test("the filler, the joints and the markers hold no word of a record name, and the names are distinct", () => {
  // Filler, labels and names hold no digit, currency sign, code or name, so they add no
  // number and no amount, and a name never reads as a marker next to an amount.
  const marker = new RegExp(String.raw`[\p{N}\p{Sc}]|${Numbers.CJK_NAMES}|^(?:${Numbers.CODES}|${Numbers.NAMES})$`, "iu");
  const nameWords = NAMES.flatMap((name) => name.split(" "));
  assert.deepEqual([...LATIN_WORDS, ...JAPANESE_WORDS, ...LABELS, ...nameWords].filter((word) => marker.test(word)), []);
  const folded = new Set(NAMES.flatMap(wordsOf));
  const markers = Object.values(STYLES).flatMap((style) => style.markers.flat());
  const others = [...LATIN_WORDS, ...JAPANESE_WORDS, ...Object.values(JOINTS).flat(), ...PREFIXES, ...markers];
  assert.deepEqual(others.flatMap(wordsOf).filter((word) => folded.has(word)), []);
  assert.equal(new Set(NAMES.map((name) => wordsOf(name).join(" "))).size, NAMES.length);
});

test("check marks an amount wrong exactly when the line rule or the existence rule does", async () => {
  // How often each case came up, so a weak generator shows.
  const seen = {"wrong by the line rule": 0, "wrong by the existence rule alone": 0, "right on a line with one name": 0, "known only as cents": 0};
  await fc.assert(
    fc.property(cases, (spec) => {
      const built = build(spec);
      const index = new DataIndex();
      index.add("website_get_state", {menu: built.records.map((record) => record.record)});
      // The records hold the numbers the test wrote into them, as the line rule reads them.
      index.list("menu").records.forEach((record, at) => {
        const numbers = new Set();
        DataIndex.addNumbers(record, numbers);
        assert.deepEqual(numbers, new Set([...built.records[at].held].map((count) => count / 100)), `Numbers of ${JSON.stringify(record)}`);
      });
      const knownNumbers = [...index.knownNumbers(), ...built.extras.map((count) => count / 100)];
      const visitorNumbers = built.visitors.map((count) => count / 100);
      const verdict = ReplyCheck.check(built.text, {index: index, knownNumbers: knownNumbers, visitorNumbers: visitorNumbers});
      const judgements = judged(built);
      const expected = judgements
        .filter((item) => item.lineRule || item.unknown)
        .map((item) => ({text: item.amount.text, value: item.amount.count / 100, record: item.lineRule ? item.record.name : null}));
      const actual = verdict.wrongAmounts.map(({text, value, record}) => ({text, value, record}));
      assert.deepEqual(actual, expected, [
        `In ${shown(built.text)}`,
        `records: ${JSON.stringify(built.records.map((record) => record.record))}`,
        `extra known numbers: ${JSON.stringify(built.extras.map((count) => count / 100))}; Visitor numbers: ${JSON.stringify(visitorNumbers)}`,
        `wrong: ${JSON.stringify(actual)}`,
        `expected: ${JSON.stringify(expected)}`,
      ].join("\n"));
      for (const item of judgements) {
        seen["wrong by the line rule"] += item.lineRule ? 1 : 0;
        seen["wrong by the existence rule alone"] += !item.lineRule && item.unknown ? 1 : 0;
        seen["right on a line with one name"] += item.record !== null && !item.lineRule && !item.unknown ? 1 : 0;
        seen["known only as cents"] += item.byCents ? 1 : 0;
      }
    }),
    {numRuns: 100},
  );
  assert.ok(Object.values(seen).every((count) => count > 0), `Cases seen: ${JSON.stringify(seen)}`);
});
