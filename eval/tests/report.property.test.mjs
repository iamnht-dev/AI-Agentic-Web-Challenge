// Feature: nokey-grounded-answers, Property 18: The summary counts every result once per grouping
//
// For any list of results, the summary's counts by site, by language and by set each add
// up to the number of results, and each group's Score counts add up to the group's size.
//
// **Validates: Requirements 8.8**
//
// The generators build 0 to 60 results as run.mjs writes them in results.json: every kind
// and Score, both sets, seconds from 0 to 200, the first question of a visit or not, and a
// timedOut that is true, false or missing. Sites and languages come from small pools whose
// names sort one way by code point and another way by other rules.
// The test checks Report.counts() against a reference that counts the results itself. The
// reference takes the groups' order from the pools, which list their names in the order
// the summary gives them. The first question of each visit counts like any other. The
// test also counts the results again in another order, and reads the All row of the
// summary's Scores table.
//
// Run: npm test, or node --test eval/tests/report.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { Report } from "../src/report.mjs";

// ----- Pools ----------------------------------------------------------------------------

/**
 * The sites, listed in code point order, the order the summary gives them. Besides the
 * four sites of the evaluation, the pool has names that other rules sort another way:
 * - "Pizza": a capital letter comes before every small letter, where a dictionary puts it
 *   next to "pizza";
 * - "site10" and "site9": digits compare one by one, where a numeric order puts 9 first;
 * - "éclair" (U+00E9): an accented letter comes after every ASCII letter, where a
 *   dictionary puts it among the e's;
 * - "ｐｉｚｚａ" in fullwidth letters (U+FF50 on) and "🍕 pizza" (U+1F355): JavaScript's
 *   "<" compares UTF-16 code units, which put the emoji's first surrogate, U+D83C, before
 *   U+FF50.
 */
const SITES = [
  "Pizza", "com-tam", "guesthouse", "harbor-tours", "pizza", "site10", "site9",
  "\u00e9clair", "\uff50\uff49\uff5a\uff5a\uff41", "\u{1f355} pizza",
];

/**
 * The Question_Sets' languages, in the order the summary gives them.
 */
const QUESTION_LANGUAGES = ["vi", "en", "fr", "ja"];

/**
 * Other languages, which the summary gives after those four, in code point order, as
 * listed here. "EN" is not "en", and its capital letters put it first.
 */
const OTHER_LANGUAGES = ["EN", "de", "ko", "pt-BR", "zh-Hant"];

/**
 * The sets, in the order the summary gives them.
 */
const SETS = ["dev", "held-out"];

/**
 * The kinds of question.
 */
const KINDS = ["filter", "rank", "rule", "act", "follow-up", "out-of-scope"];

/**
 * The Scores, in the order of the summary's columns.
 */
const SCORES = ["Correct", "Incomplete", "Wrong", "Off_Topic"];

/**
 * The three groupings of Report.counts(): the field each groups the results by, and the
 * order of its groups.
 */
const GROUPINGS = [
  {name: "bySite", field: "site", order: SITES},
  {name: "byLanguage", field: "language", order: [...QUESTION_LANGUAGES, ...OTHER_LANGUAGES]},
  {name: "bySet", field: "set", order: SETS},
];

// ----- Results --------------------------------------------------------------------------

/**
 * The fields of one result that Report.check() reads: the site, set, language and Score,
 * which the counts group and count, and the kind, seconds, first-of-visit mark and
 * timedOut, which the counts ignore. A timedOut is true, false or missing, since a result
 * may leave it out. Most results are in the Question_Sets' languages.
 */
const DRAFT = fc.record({
  site: fc.constantFrom(...SITES),
  set: fc.constantFrom(...SETS),
  language: fc.oneof(
    {weight: 4, arbitrary: fc.constantFrom(...QUESTION_LANGUAGES)},
    {weight: 1, arbitrary: fc.constantFrom(...OTHER_LANGUAGES)},
  ),
  kind: fc.constantFrom(...KINDS),
  score: fc.constantFrom(...SCORES),
  seconds: fc.double({min: 0, max: 200, noNaN: true}),
  firstOfVisit: fc.boolean(),
  timedOut: fc.boolean(),
}, {requiredKeys: ["site", "set", "language", "kind", "score", "seconds", "firstOfVisit"]});

/**
 * A run's results, 0 to 60, each with every field that design.md shows for results.json.
 * fast-check makes arrays of at most 10 items unless told to use the whole length.
 */
const RESULTS = fc.array(DRAFT, {maxLength: 60, size: "max"}).map((drafts) => drafts.map((draft, i) => {
  const id = `q-${i + 1}`;
  return {
    id, message: `Question ${id}`, reply: draft.timedOut ? "" : `Reply to ${id}`,
    replyLanguage: draft.timedOut ? null : draft.language, toolCalls: [], lookups: [],
    runtimeError: null, found: [], missed: [], forbiddenFound: [], unknownAmounts: [], ...draft,
  };
}));

/**
 * A run's results, and the same results in another order.
 */
const RUNS = RESULTS.chain((results) => fc.shuffledSubarray(results, {minLength: results.length, maxLength: results.length})
  .map((shuffled) => ({results, shuffled})));

/**
 * The run's metadata, which the summary needs and the counts do not read.
 */
const RUN = {
  startedAt: "2026-12-27T09:00:00+07:00",
  commit: "59534ba285a28544094c47ed1563920175d7b31a",
  model: "Qwen3-1.7B-q4f16_1-MLC",
  power: "plugged in",
  gpu: {name: "NVIDIA GeForce RTX 3050 Laptop GPU", loadPercent: 3, temperatureC: 58, memoryMB: 717},
  timesReliable: true,
  examplesOverlap: [],
  outsideRequests: [],
};

// ----- Reference ------------------------------------------------------------------------

/**
 * Add numbers up.
 *
 * :param numbers: The numbers.
 * :return: Their sum, 0 for none.
 */
function sum(numbers) {
  return numbers.reduce((total, number) => total + number, 0);
}

/**
 * Count results by Score.
 *
 * :param results: The results.
 * :return: An object from each of the four Scores to its number of results, 0 included.
 */
function tally(results) {
  return Object.fromEntries(SCORES.map((score) => [score, results.filter((result) => result.score === score).length]));
}

/**
 * The groups Property 18 expects for one grouping: one per value of the field that the
 * results have, in the grouping's order, each with the number of results that have that
 * value and their Scores.
 *
 * :param results: The results.
 * :param field: "site", "language" or "set".
 * :param order: Every value the generators give the field, in the summary's order.
 * :return: The groups, as {key, total, scores}.
 */
function expectedGroups(results, field, order) {
  return order
    .map((key) => ({key, members: results.filter((result) => result[field] === key)}))
    .filter(({members}) => members.length > 0)
    .map(({key, members}) => ({key, total: members.length, scores: tally(members)}));
}

// ----- The summary ----------------------------------------------------------------------

/**
 * The header and alignment lines of the summary's Scores table, whose one row is All.
 */
const SCORES_HEADER = "|  | Results | Correct | Incomplete | Wrong | Off_Topic | Correct share |";
const SCORES_ALIGN = "| --- | ---: | ---: | ---: | ---: | ---: | ---: |";

/**
 * The cells of the All row of the summary's Scores table. The times tables have All rows
 * too, so the row is the one under the Scores table's header, which the summary has once.
 *
 * :param summary: The text of summary.md.
 * :return: The row's cells, as the summary writes them.
 */
function allRow(summary) {
  const lines = summary.split("\n");
  const header = lines.indexOf(SCORES_HEADER);
  assert.notEqual(header, -1, "the summary has the Scores table");
  assert.equal(lines.indexOf(SCORES_HEADER, header + 1), -1, "the summary has one Scores table");
  assert.equal(lines[header + 1], SCORES_ALIGN);
  const row = lines[header + 2];
  assert.match(row, /^\| .* \|$/u);
  return row.slice(2, -2).split(" | ");
}

test("counts() counts each result once in every grouping, in any order, and the summary's All row shows the counts", async () => {
  await fc.assert(
    fc.property(RUNS, ({results, shuffled}) => {
      const counts = Report.counts(results);
      // In all: one count per result, under its Score, with the four Scores in the
      // summary's order.
      assert.equal(counts.total, results.length);
      assert.deepEqual(Object.keys(counts.scores), SCORES);
      assert.deepEqual(counts.scores, tally(results));
      for (const {name, field, order} of GROUPINGS) {
        const groups = counts[name];
        // The grouping's totals add up to the number of results, and each group's Scores
        // add up to its total.
        assert.equal(sum(groups.map((group) => group.total)), results.length, `the totals of ${name} add up to the number of results`);
        for (const group of groups) {
          assert.deepEqual(Object.keys(group.scores), SCORES, `${name} ${group.key} has the four Scores in order`);
          assert.equal(sum(SCORES.map((score) => group.scores[score])), group.total, `the Scores of ${name} ${group.key} add up to its total`);
        }
        // Summed over the grouping's groups, each Score has its count in all.
        for (const score of SCORES) {
          assert.equal(sum(groups.map((group) => group.scores[score])), counts.scores[score], `${score} summed over ${name}`);
        }
        // Each result is in exactly one group: the one whose key is its site, language or set.
        for (const result of results) {
          assert.equal(groups.filter((group) => group.key === result[field]).length, 1, `${result.id} is in one group of ${name}`);
        }
        // The groups are the values the results have, in the summary's order, and each
        // holds exactly the results with its key.
        assert.deepEqual(groups, expectedGroups(results, field, order), `the groups of ${name}`);
      }
      // The results' order changes no count, and no group's place.
      assert.deepEqual(Report.counts(shuffled), counts);
      // The summary's All row shows the total and the four Score counts.
      const cells = allRow(Report.summary({run: RUN, results}));
      assert.equal(cells.length, 7);
      assert.deepEqual(cells.slice(0, 6), ["All", String(counts.total), ...SCORES.map((score) => String(counts.scores[score]))]);
    }),
    {numRuns: 100},
  );
});
