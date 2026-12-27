// The supported styles of writing a number, which the property tests of numbers.js
// share: the marks that group thousands, the decimal marks and the currency markers of
// each style, the numbers to write, and the writer.
//
// Not a test file: npm test runs only *.test.mjs files.
import * as fc from "fast-check";

/**
 * The spaces Numbers reads between digit groups and between a number and its marker: the
 * space, the no-break space, the thin space and the narrow no-break space.
 */
export const SPACES = [" ", "\u00a0", "\u2009", "\u202f"];

// A currency marker is a [before, after] pair: the text written before the number and the
// text written after it. Every style also writes numbers with no marker.
const NO_MARKER = ["", ""];

/**
 * The đồng markers Numbers reads: the sign and the codes before or after the number, and
 * the names after it.
 */
const DONG = [
  ["", "₫"], ["₫", ""], ["", "VND"], ["VND", ""], ["", "VNĐ"], ["VNĐ", ""],
  ["", "đ"], ["", "đồng"], ["", "dong"], ["", "dongs"], ["", "ドン"],
];

/**
 * The dollar markers Numbers reads: the sign before or after the number, US$ before it
 * and $US after it, the code before or after it, the sign and the code together, and the
 * names after it.
 */
const DOLLAR = [
  ["$", ""], ["", "$"], ["US$", ""], ["", "$US"], ["USD", ""], ["", "USD"], ["$", "USD"],
  ["", "dollars"], ["", "dollar"], ["", "ドル"],
];

/**
 * The euro markers Numbers reads: the sign and the code before or after the number, and
 * the names after it.
 */
const EURO = [["", "€"], ["€", ""], ["", "EUR"], ["EUR", ""], ["", "euros"], ["", "euro"], ["", "ユーロ"]];

/**
 * The supported styles: the marks that group thousands, the decimal marks and the
 * markers each one is written with. The empty group mark writes plain digits.
 */
export const STYLES = {
  "Vietnamese dots": {groups: ["."], decimals: [","], markers: [NO_MARKER, ...DONG]},
  "US commas": {groups: [","], decimals: ["."], markers: [NO_MARKER, ...DOLLAR]},
  "euro decimal comma": {groups: [".", ...SPACES], decimals: [","], markers: [NO_MARKER, ...EURO]},
  "space grouping": {groups: SPACES, decimals: [".", ","], markers: [NO_MARKER, ...DONG, ...DOLLAR, ...EURO]},
  "plain digits": {groups: [""], decimals: [".", ","], markers: [NO_MARKER, ...DONG, ...DOLLAR, ...EURO]},
};

/**
 * The largest whole part whose amount in cents is still a safe integer. Up to it, cents /
 * 100 is the double nearest the written decimal, which is what Number() gives for it.
 */
const MAX_WHOLE = Math.floor((Number.MAX_SAFE_INTEGER - 99) / 100);

/**
 * Whole parts: zero, numbers under 1,000, which have no groups, numbers with one group,
 * and numbers with two to five groups.
 */
const wholes = fc.oneof(
  {arbitrary: fc.constant(0), weight: 1},
  {arbitrary: fc.integer({min: 1, max: 999}), weight: 3},
  {arbitrary: fc.integer({min: 1_000, max: 999_999}), weight: 3},
  {arbitrary: fc.integer({min: 1_000_000, max: MAX_WHOLE}), weight: 3},
);

/**
 * The decimals as written: none, one digit or two digits, so "12", "12,5", "12,50",
 * "12,0" and "12,05" all occur.
 */
const fractions = fc.oneof(
  fc.constant(""),
  fc.integer({min: 0, max: 9}).map(String),
  fc.integer({min: 0, max: 99}).map((cents) => String(cents).padStart(2, "0")),
);

/**
 * Numbers to write: the whole part, the decimals as written, and the value, worked out
 * from the number of cents.
 */
export const amounts = fc.record({whole: wholes, fraction: fractions}).map(({whole, fraction}) => {
  const cents = whole * 100 + Number(fraction.padEnd(2, "0"));
  return {whole: whole, fraction: fraction, value: cents / 100};
});

/**
 * The choices a style leaves open: its group mark, its decimal mark, its marker, and the
 * space, if any, between each side's marker and the number.
 *
 * :param style: One of STYLES.
 * :return: An arbitrary of {group, decimal, marker, spaceBefore, spaceAfter}.
 */
export function writings(style) {
  const gaps = fc.constantFrom("", ...SPACES);
  return fc.record({
    group: fc.constantFrom(...style.groups),
    decimal: fc.constantFrom(...style.decimals),
    marker: fc.constantFrom(...style.markers),
    spaceBefore: gaps,
    spaceAfter: gaps,
  });
}

/**
 * Write a number: the whole part grouped in threes from the right, the decimals after the
 * decimal mark, and the marker on each side with its space.
 *
 * :param amount: One of amounts.
 * :param writing: One of writings(style).
 * :return: The written number, such as "12.345,50 ₫" or "US$ 1,200".
 */
export function write(amount, writing) {
  const whole = String(amount.whole).replace(/\B(?=(?:\d{3})+$)/g, writing.group);
  const number = amount.fraction === "" ? whole : whole + writing.decimal + amount.fraction;
  const [before, after] = writing.marker;
  return (before === "" ? "" : before + writing.spaceBefore) + number + (after === "" ? "" : writing.spaceAfter + after);
}

/**
 * Quote a text for a failure message, with the spaces other than U+0020 and the line
 * separators U+2028 and U+2029 escaped, so they can be told apart.
 *
 * :param text: The text, such as a written number.
 * :return: The quoted text.
 */
export function shown(text) {
  return JSON.stringify(text).replace(/[\u00a0\u2009\u202f\u2028\u2029]/g, (space) => `\\u${space.codePointAt(0).toString(16).padStart(4, "0")}`);
}
