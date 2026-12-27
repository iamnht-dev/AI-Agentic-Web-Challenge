// Feature: nokey-grounded-answers, Property 7: Numbers survive formatting and parsing
//
// For any non-negative number with at most two decimals, written in any supported style,
// Numbers.parse returns the number. The styles are Vietnamese dots with ₫, US commas with
// $, a euro decimal comma, space grouping and plain digits.
//
// **Validates: Requirements 3.10**
//
// Run: npm test, or node --test nokey/tests/grounding/numbers-parse.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { Numbers } from "../../src/grounding/numbers.js";
import { STYLES, amounts, shown, write, writings } from "./number-styles.mjs";

test("parse reads a number written in each supported style as that number", async () => {
  const styles = fc.record(Object.fromEntries(Object.entries(STYLES).map(([name, style]) => [name, writings(style)])));
  await fc.assert(
    fc.property(amounts, styles, (amount, chosen) => {
      for (const [name, writing] of Object.entries(chosen)) {
        const written = write(amount, writing);
        const read = Numbers.parse(written);
        assert.equal(read, amount.value, `${name}: ${shown(written)} reads as ${read}, not ${amount.value}`);
      }
    }),
    {numRuns: 100},
  );
});
