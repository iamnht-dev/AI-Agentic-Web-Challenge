// Checks how NoKey reads numbers and Money_Amounts in text: thousands and decimal marks,
// currency signs, codes and names, and the lines amounts sit on.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { Numbers } from "../../src/grounding/numbers.js";

/**
 * Format an amount as a page does with Intl, which puts no-break spaces around digits.
 *
 * :param locale: The page's locale.
 * :param currency: The currency's code.
 * :param value: The amount.
 * :return: The formatted amount.
 */
function money(locale, currency, value) {
  return new Intl.NumberFormat(locale, {style: "currency", currency: currency}).format(value);
}

/**
 * Check that parse reads each written value as its number.
 *
 * :param cases: [written, number] pairs.
 */
function assertParses(cases) {
  for (const [written, number] of cases) {
    assert.equal(Numbers.parse(written), number, JSON.stringify(written));
  }
}

test("parse reads the design's examples and the formats the sites' pages use", () => {
  assertParses([
    ["45.000 ₫", 45000],
    ["$12,345.50", 12345.5],
    ["12,50 €", 12.5],
    ["14500", 14500],
    ["1 200", 1200],
    [money("vi-VN", "VND", 45000), 45000],
    [money("vi-VN", "VND", 1234567), 1234567],
    [money("en-US", "USD", 145), 145],
    [money("en-US", "USD", 12345.5), 12345.5],
    [money("fr-FR", "EUR", 12345.5), 12345.5],
    [money("de-DE", "EUR", 12345.5), 12345.5],
    [money("ja-JP", "JPY", 12345), 12345],
    [money("en-US", "VND", 45000), 45000],
    [money("fr-FR", "USD", 38), 38],
    [money("vi-VN", "USD", 38), 38],
  ]);
});

test("parse reads currency codes and names before or after the number", () => {
  assertParses([
    ["20 EUR", 20],
    ["EUR 20", 20],
    ["usd 38", 38],
    ["45.000 VND", 45000],
    ["45.000 VNĐ", 45000],
    ["45.000đ", 45000],
    ["45.000 đồng", 45000],
    ["45,000 dong", 45000],
    ["38 dollars", 38],
    ["20 euros", 20],
    ["1,200 yen", 1200],
    ["¥1,200", 1200],
    ["1.200円", 1200],
    ["45.000ドン", 45000],
    ["38ドル", 38],
    ["20ユーロ", 20],
    ["US$38.00", 38],
    ["$38 USD", 38],
  ]);
});

test("parse reads zero, decimals and numbers, and nothing else", () => {
  assertParses([
    ["0", 0],
    ["0 ₫", 0],
    ["$0.00", 0],
    ["0,5 €", 0.5],
    ["12.5", 12.5],
    [" 14500\u00a0", 14500],
    [45000, 45000],
    [12.5, 12.5],
    [-3, -3],
  ]);
  const refused = ["", "  ", "abc", "Sleeps 4", "$38 and $22", "10%", "45k", "-5", "1.2.3", "12,34,567", "50¢", null, undefined, true, NaN, Infinity, {}, ["5"]];
  for (const value of refused) {
    assert.equal(Numbers.parse(value), null, String(value));
  }
});

test("a mark before exactly three digits groups thousands, and any other mark is the decimal mark", () => {
  assertParses([
    ["12.500", 12500],
    ["12,500", 12500],
    ["1.234.567", 1234567],
    ["1,234,567", 1234567],
    ["1 234 567", 1234567],
    ["12.50", 12.5],
    ["12,5", 12.5],
    ["0.500", 0.5],
    ["0,500", 0.5],
    ["1234.567", 1234.567],
    ["1234,5", 1234.5],
    ["12.345,50", 12345.5],
    ["12,345.50", 12345.5],
    ["1 234,56", 1234.56],
    ["1 234.56", 1234.56],
  ]);
  // A number grouped with spaces takes at most two decimals, so a space still separates
  // a count from a price written with dots.
  assert.deepEqual(Numbers.all("2 120.000"), [2, 120000]);
});

test("moneyAmounts finds each amount with its text, its value and its line", () => {
  const lines = [
    "Cơm tấm sườn: 45.000 ₫, Trà đá 3.000đ",
    "A room for two: $145.00 a night (USD 145)",
    "Le menu : 12,50 € ou 20 EUR",
    "",
    "合計は1,200円です",
  ];
  assert.deepEqual(Numbers.moneyAmounts(lines.join("\n")), [
    {text: "45.000 ₫", value: 45000, line: lines[0]},
    {text: "3.000đ", value: 3000, line: lines[0]},
    {text: "$145.00", value: 145, line: lines[1]},
    {text: "USD 145", value: 145, line: lines[1]},
    {text: "12,50 €", value: 12.5, line: lines[2]},
    {text: "20 EUR", value: 20, line: lines[2]},
    {text: "1,200円", value: 1200, line: lines[4]},
  ]);
  assert.deepEqual(Numbers.moneyAmounts("Trà đá: 3.000 ₫\r\nIced tea: ₫3,000").map((amount) => amount.line), ["Trà đá: 3.000 ₫", "Iced tea: ₫3,000"]);
});

test("moneyAmounts finds no amount without a marker, and gives a sign to the number it touches", () => {
  for (const text of ["Sleeps 4 in room 12, open 6:00 to 21:00, 10% off", "2 đêm, 3 đơn, 5 dongles, 20 europe, 12 USDT", "50¢ or 50 ￠", "", null]) {
    assert.deepEqual(Numbers.moneyAmounts(text), [], String(text));
  }
  const texts = (text) => Numbers.moneyAmounts(text).map((amount) => amount.text);
  assert.deepEqual(texts("Room 12 $145.00"), ["$145.00"]);
  assert.deepEqual(texts("45.000 ₫ 2 phần"), ["45.000 ₫"]);
  assert.deepEqual(texts("12 € 13"), ["12 €"]);
  assert.deepEqual(texts("USD 12 EUR 13"), ["USD 12", "EUR 13"]);
});

test("all returns every number in a text, money or not", () => {
  assert.deepEqual(Numbers.all("Open 6:00 to 21:00. Cơm tấm 45.000 ₫, $12.50 or 1 200 €; 10% off"), [6, 0, 21, 0, 45000, 12.5, 1200, 10]);
  assert.deepEqual(Numbers.all("27.12.2025"), []);
  assert.deepEqual(Numbers.all("No numbers here."), []);
  assert.deepEqual(Numbers.all(null), []);
});

test("full-width digits and decomposed letters read like the usual ones", () => {
  assert.equal(Numbers.parse("１，２００円"), 1200);
  assert.deepEqual(Numbers.all("１２００円以下"), [1200]);
  const decomposed = "Cơm tấm chay: 40.000 đồng".normalize("NFD");
  assert.deepEqual(Numbers.moneyAmounts(decomposed), [{text: "40.000 đồng", value: 40000, line: decomposed}]);
});
