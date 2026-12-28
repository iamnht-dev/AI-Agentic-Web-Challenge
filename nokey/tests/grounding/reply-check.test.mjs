// Checks the Reply_Check: the design's verdict, names found longest first, folded, at
// word edges and in a Japanese reply, stray names with and without a lookup, the line
// rule with one, two or no names, the existence rule, cents, a Visitor's own amount and
// the correction note.
// Run: npm test, or node --test nokey/tests/grounding/reply-check.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Numbers } from "../../src/grounding/numbers.js";
import { ReplyCheck } from "../../src/grounding/reply-check.js";

/**
 * The Demo_Site's menu, as the design's Data_Index list holds it.
 */
const MENU = [
  ["suon", "Cơm tấm sườn", "45.000 ₫", "rice", false],
  ["suon-bi-cha", "Cơm tấm sườn bì chả", "60.000 ₫", "rice", false],
  ["suon-sa-ot", "Cơm tấm sườn sả ớt", "50.000 ₫", "rice", true],
  ["ga-nuong", "Cơm tấm gà nướng", "50.000 ₫", "rice", false],
  ["chay", "Cơm tấm chay", "40.000 ₫", "rice", false],
  ["trung-op-la", "Trứng ốp la", "8.000 ₫", "side", false],
  ["canh-kho-qua", "Canh khổ qua", "20.000 ₫", "side", false],
  ["tra-da", "Trà đá", "3.000 ₫", "drink", false],
  ["ca-phe-sua-da", "Cà phê sữa đá", "20.000 ₫", "drink", false],
].map(([id, name, price, category, spicy]) => ({id, name, price, category, spicy}));

/**
 * A cart whose lines name menu items, "Trà đá" twice, and its people, who have no
 * Record_Name.
 */
const CART = {
  lines: [
    {id: "suon", name: "Cơm tấm sườn", person: "An", quantity: 1, lineTotal: "45.000 ₫"},
    {id: "tra-da", name: "Trà đá", person: "An", quantity: 1, lineTotal: "3.000 ₫"},
    {id: "tra-da", name: "Trà đá", person: "Bình", quantity: 2, lineTotal: "6.000 ₫"},
  ],
  people: [{person: "An", subtotal: "48.000 ₫"}, {person: "Bình", subtotal: "6.000 ₫"}],
};

/**
 * Make an index from one tool result.
 *
 * :param value: The tool result.
 * :return: The index.
 */
function indexOf(value) {
  const index = new DataIndex();
  index.add("website_get_state", value);
  return index;
}

/**
 * The Demo_Site's index: menu, cart.lines and cart.people.
 */
const RESTAURANT = indexOf({menu: MENU, cart: CART});

/**
 * Check a reply against the Demo_Site's index, with no lookup.
 *
 * :param reply: The reply.
 * :return: Its wrong amounts.
 */
function wrongIn(reply) {
  return ReplyCheck.check(reply, {index: RESTAURANT}).wrongAmounts;
}

test("the design's verdict: a name the lookup did not return, with another dish's price", () => {
  const verdict = ReplyCheck.check("Món rẻ nhất là Cơm tấm chay: 45.000 ₫", {index: RESTAURANT, lookupNames: ["Trứng ốp la"]});
  assert.deepEqual(verdict, {
    names: ["Cơm tấm chay"],
    strayNames: ["Cơm tấm chay"],
    wrongAmounts: [{text: "45.000 ₫", value: 45000, record: "Cơm tấm chay", expected: [40000]}],
  });
});

test("longer names are found first, and a name inside a longer one does not count", () => {
  const names = ["Trà đá", "Trà đá chanh", "Cơm tấm sườn", "Cơm tấm sườn bì chả"];
  assert.deepEqual(ReplyCheck.mentions("Cho mình một Trà đá chanh nhé", names), ["Trà đá chanh"]);
  assert.deepEqual(ReplyCheck.mentions("Cơm tấm sườn bì chả, Trà đá và Trà đá chanh", names), ["Cơm tấm sườn bì chả", "Trà đá", "Trà đá chanh"]);
  assert.deepEqual(ReplyCheck.mentions("Trà đá, rồi thêm Trà đá", names), ["Trà đá"]);
});

test("names are found whatever their case, accents and spaces, and names that fold alike are one", () => {
  const names = MENU.map((item) => item.name);
  assert.deepEqual(ReplyCheck.mentions("CA PHE SUA DA và  com tam   CHAY", names), ["Cà phê sữa đá", "Cơm tấm chay"]);
  assert.deepEqual(ReplyCheck.mentions("Trứng Ốp La", names), ["Trứng ốp la"]);
  assert.deepEqual(ReplyCheck.mentions("Trà đá".normalize("NFD"), names), ["Trà đá"]);
  assert.deepEqual(ReplyCheck.mentions("tra da", ["Trà đá", "TRA DA"]), ["Trà đá"]);
});

test("names count only at word edges, and never across two lines", () => {
  const names = ["Tea", "7 Up", "Garden Room"];
  assert.deepEqual(ReplyCheck.mentions("Steak, teapots and 17 Up", names), []);
  assert.deepEqual(ReplyCheck.mentions("(tea) 7 Up! The Garden Room's view", names), ["Tea", "7 Up", "Garden Room"]);
  assert.deepEqual(ReplyCheck.mentions("Garden\nRoom", names), []);
});

test("a Japanese reply: names in kana need no edges, and Latin names may touch kana", () => {
  const cafe = [{id: "matcha-latte", name: "抹茶ラテ", price: "¥550"}, {id: "latte", name: "ラテ", price: "¥450"}];
  const index = indexOf({menu: MENU, cafe: cafe});
  const reply = "Cơm tấm chayは40.000 ₫です。\n抹茶ラテとラテもあります。";
  assert.deepEqual(ReplyCheck.mentions(reply, index.recordNames()), ["Cơm tấm chay", "抹茶ラテ", "ラテ"]);
  assert.deepEqual(ReplyCheck.check(reply, {index: index}).wrongAmounts, []);
  assert.deepEqual(ReplyCheck.check("抹茶ラテは¥450です。", {index: index}).wrongAmounts, [
    {text: "¥450", value: 450, record: "抹茶ラテ", expected: [550]},
  ]);
});

test("stray names are the mentioned names the lookup did not return, and none with no lookup", () => {
  const reply = "Trứng ốp la (8.000 ₫) và Trà đá (3.000 ₫)";
  const stray = (lookupNames, text = reply) => ReplyCheck.check(text, {index: RESTAURANT, lookupNames: lookupNames}).strayNames;
  assert.deepEqual(stray(["Trứng ốp la"]), ["Trà đá"]);
  assert.deepEqual(stray(new Set(["Trà đá", "Trứng ốp la"])), []);
  assert.deepEqual(stray(["Trứng ốp la"], "TRUNG OP LA nhé"), []);
  // A lookup that returned no record makes every mentioned name stray.
  assert.deepEqual(stray([]), ["Trứng ốp la", "Trà đá"]);
  for (const lookupNames of [null, undefined]) {
    const verdict = ReplyCheck.check(reply, {index: RESTAURANT, lookupNames: lookupNames});
    assert.deepEqual(verdict.names, ["Trứng ốp la", "Trà đá"]);
    assert.deepEqual(verdict.strayNames, []);
  }
});

test("the line rule: an amount on a line with one name must be a value of a record with that name", () => {
  // 45.000 ₫ is in the data, as another dish's price.
  assert.deepEqual(wrongIn("Cơm tấm chay giá 45.000 ₫"), [{text: "45.000 ₫", value: 45000, record: "Cơm tấm chay", expected: [40000]}]);
  assert.deepEqual(wrongIn("Cơm tấm chay giá 40.000 ₫"), []);
  // Every record with the name counts: the menu's item and the cart's lines.
  assert.deepEqual(wrongIn("2 ly Trà đá: 6.000 ₫"), []);
  // Two names, or none: only the existence rule.
  assert.deepEqual(wrongIn("Cơm tấm sườn và Trà đá: 3.000 ₫"), []);
  assert.deepEqual(wrongIn("Tạm tính: 48.000 ₫"), []);
  assert.deepEqual(wrongIn("Cơm tấm sườn và Trà đá: 49.000 ₫"), [{text: "49.000 ₫", value: 49000, record: null, expected: []}]);
});

test("the existence rule: an amount in no Site_Data is wrong, wherever it is", () => {
  assert.deepEqual(wrongIn("Giao hàng: 25.000 ₫\nCơm tấm chay: 40.000 ₫, giảm còn 39.000 ₫"), [
    {text: "25.000 ₫", value: 25000, record: null, expected: []},
    {text: "39.000 ₫", value: 39000, record: "Cơm tấm chay", expected: [40000]},
  ]);
  // knownNumbers stands in for the index's numbers.
  const known = ReplyCheck.check("Giao hàng: 25.000 ₫\nTạm tính: 48.000 ₫", {index: RESTAURANT, knownNumbers: [25000]});
  assert.deepEqual(known.wrongAmounts, [{text: "48.000 ₫", value: 48000, record: null, expected: []}]);
  assert.deepEqual(ReplyCheck.check("Le menu coûte 10 €.").wrongAmounts, [{text: "10 €", value: 10, record: null, expected: []}]);
});

test("an amount matches when 100 times it is known, for prices kept in cents", () => {
  const index = indexOf({pizzas: [{name: "Margherita", priceCents: 1250}, {name: "Garlic dip", priceCents: 29}]});
  const wrong = (reply) => ReplyCheck.check(reply, {index: index}).wrongAmounts;
  assert.deepEqual(wrong("Margherita: $12.50"), []);
  // 0.29 * 100 is 28.999999999999996 in floating point.
  assert.deepEqual(wrong("Garlic dip: $0.29"), []);
  assert.equal(ReplyCheck.cents(0.29), 29);
  assert.deepEqual(wrong("Margherita: $0.29"), [{text: "$0.29", value: 0.29, record: "Margherita", expected: [1250]}]);
  assert.deepEqual(wrong("Total: $13.00"), [{text: "$13.00", value: 13, record: null, expected: []}]);
});

test("an amount from the Visitor's messages is known", () => {
  const reply = "Với 100.000 ₫, bạn mua được Cơm tấm sườn và Trà đá.";
  assert.deepEqual(wrongIn(reply), [{text: "100.000 ₫", value: 100000, record: null, expected: []}]);
  const visitorNumbers = new Set(Numbers.all("mình có 100.000đ, ăn gì được?"));
  assert.deepEqual(ReplyCheck.check(reply, {index: RESTAURANT, visitorNumbers: visitorNumbers}).wrongAmounts, []);
});

test("the correction note names the wrong amounts and gives the values of the records the reply names", () => {
  const verdict = ReplyCheck.check("Cơm tấm chay: 45.000 ₫\nTrà đá: 3.000 ₫\nTổng: 49.000 ₫", {index: RESTAURANT});
  const rewrite = "Write your reply again with the site's values, and leave out any amount that the site's data does not give.";
  assert.equal(ReplyCheck.correctionNote(verdict, RESTAURANT), [
    "Your reply has amounts that do not match the site's data: 45.000 ₫ for Cơm tấm chay; 49.000 ₫.",
    "The site's values for the records your reply names:",
    "menu:",
    "- Cơm tấm chay; price: 40.000 ₫; category: rice; spicy: false",
    "- Trà đá; price: 3.000 ₫; category: drink; spicy: false",
    "cart.lines:",
    "- Trà đá; person: An; quantity: 1; lineTotal: 3.000 ₫",
    "- Trà đá; person: Bình; quantity: 2; lineTotal: 6.000 ₫",
    rewrite,
  ].join("\n"));
  // A verdict with no names gives the records of its wrong amounts; with none, no values.
  assert.equal(ReplyCheck.correctionNote({strayNames: [], wrongAmounts: verdict.wrongAmounts.slice(0, 1)}, RESTAURANT), [
    "Your reply has amounts that do not match the site's data: 45.000 ₫ for Cơm tấm chay.",
    "The site's values for the records your reply names:",
    "menu:",
    "- Cơm tấm chay; price: 40.000 ₫; category: rice; spicy: false",
    rewrite,
  ].join("\n"));
  assert.equal(ReplyCheck.correctionNote(ReplyCheck.check("Tổng: 49.000 ₫", {index: RESTAURANT}), RESTAURANT), [
    "Your reply has amounts that do not match the site's data: 49.000 ₫.",
    rewrite,
  ].join("\n"));
  assert.equal(ReplyCheck.correctionNote(ReplyCheck.check("Trà đá: 3.000 ₫", {index: RESTAURANT}), RESTAURANT), "");
});
