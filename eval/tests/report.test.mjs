// Checks eval/src/report.mjs, which writes a run's results.json and summary.md: the Scores
// by site, by language and by set (Requirements 8.7 and 8.8), the time figures, and the
// first question of each visit apart from the others (Requirement 8.13). The fixture is a
// run of 8 questions on two sites, in both sets and the four languages, with one timeout.
// Run: npm test, or node --test eval/tests/report.test.mjs
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Report } from "../src/report.mjs";

const TEMP = await mkdtemp(path.join(os.tmpdir(), "nokey-report-"));
after(() => rm(TEMP, {recursive: true, force: true}));

/**
 * The run's metadata, as run.mjs records it on the Reference_Laptop.
 */
const RUN = {
  startedAt: "2026-12-27T09:00:00+07:00",
  commit: "59534ba285a28544094c47ed1563920175d7b31a",
  model: "Qwen3-1.7B-q4f16_1-MLC",
  power: "plugged in",
  gpu: {name: "NVIDIA GeForce RTX 3050 Laptop GPU", loadPercent: 3, temperatureC: 58, memoryMB: 717, memoryTotalMB: 4096, loadSamples: [3, 4, 3, 2, 3]},
  timesReliable: true,
  examplesOverlap: [],
  outsideRequests: [],
};

/**
 * One result, as run.mjs writes it in results.json.
 *
 * :param id: The question's id.
 * :param site: Its site.
 * :param set: "dev" or "held-out".
 * :param language: The question's language.
 * :param kind: Its kind.
 * :param score: The reply's Score.
 * :param seconds: The turn's time.
 * :param extra: Fields that replace the defaults, such as message, reply or found.
 * :return: The result.
 */
function result(id, site, set, language, kind, score, seconds, extra = {}) {
  return {
    id, site, set, language, kind, message: `Question ${id}`,
    reply: `Reply to ${id}`, replyLanguage: language, toolCalls: [], lookups: [],
    seconds, firstOfVisit: false, runtimeError: null, score,
    found: [], missed: [], forbiddenFound: [], unknownAmounts: [], ...extra,
  };
}

/**
 * The fixture's results, in run order. ct-01 and gh-01 are the first questions of their
 * visits, ct-03 acts on the page, and gh-02 had no reply within 120 seconds.
 */
const RESULTS = [
  result("ct-01", "com-tam", "held-out", "vi", "filter", "Correct", 21.4, {firstOfVisit: true, message: "mon nao ko cay", found: ["Cơm tấm sườn"]}),
  result("ct-02", "com-tam", "held-out", "en", "rule", "Correct", 5.2, {message: "What time do you close today?", found: ["21:00"]}),
  result("ct-03", "com-tam", "held-out", "fr", "act", "Incomplete", 12.5, {message: "Ajoutez deux trà đá pour An", found: ["Trà đá"], missed: [["2 ×", "deux"]]}),
  result("ct-04", "com-tam", "held-out", "ja", "rank", "Wrong", 7.9, {
    message: "一番安い料理はどれ？", reply: "Cơm tấm chay は 45.000 ₫ です。",
    missed: [["Trà đá", "Tra da"]], forbiddenFound: ["Cơm tấm chay"], unknownAmounts: ["45.000 ₫"],
  }),
  result("gh-01", "guesthouse", "held-out", "en", "rule", "Correct", 18, {firstOfVisit: true, message: "What time is check-out?", found: ["11:00"]}),
  result("gh-02", "guesthouse", "held-out", "vi", "out-of-scope", "Off_Topic", 120, {
    message: "co cho thue xe may ko", reply: "", replyLanguage: null, timedOut: true, missed: ["phòng"],
  }),
  result("gh-03", "guesthouse", "dev", "fr", "filter", "Incomplete", 8, {message: "Quelles chambres acceptent les chiens ?", found: ["Lantern Room"], missed: ["Garden Room"]}),
  result("gh-04", "guesthouse", "dev", "ja", "follow-up", "Correct", 9.6, {message: "その部屋はいくらですか？", found: ["$95.00"]}),
];

/**
 * Score counts in SCORES order.
 */
function scores(Correct, Incomplete, Wrong, Off_Topic) {
  return {Correct, Incomplete, Wrong, Off_Topic};
}

/**
 * Lines joined as the summary joins them.
 */
function lines(...parts) {
  return parts.join("\n");
}

test("counts() groups the Scores by site, by language and by set, in a fixed order, and the summary shows them", () => {
  assert.deepEqual(Report.counts(RESULTS), {
    total: 8,
    scores: scores(4, 2, 1, 1),
    bySite: [
      {key: "com-tam", total: 4, scores: scores(2, 1, 1, 0)},
      {key: "guesthouse", total: 4, scores: scores(2, 1, 0, 1)},
    ],
    byLanguage: [
      {key: "vi", total: 2, scores: scores(1, 0, 0, 1)},
      {key: "en", total: 2, scores: scores(2, 0, 0, 0)},
      {key: "fr", total: 2, scores: scores(0, 2, 0, 0)},
      {key: "ja", total: 2, scores: scores(1, 0, 1, 0)},
    ],
    bySet: [
      {key: "dev", total: 2, scores: scores(1, 1, 0, 0)},
      {key: "held-out", total: 6, scores: scores(3, 1, 1, 1)},
    ],
  });
  // The groups' order does not follow the results' order, and a fifth language comes last.
  const counts = Report.counts([result("pz-01", "pizza", "held-out", "de", "rank", "Correct", 4.1), ...RESULTS]);
  assert.deepEqual(counts.bySite.map((group) => group.key), ["com-tam", "guesthouse", "pizza"]);
  assert.deepEqual(counts.byLanguage.map((group) => group.key), ["vi", "en", "fr", "ja", "de"]);
  assert.deepEqual(counts.bySet.map((group) => group.key), ["dev", "held-out"]);
  const summary = Report.summary({run: RUN, results: RESULTS});
  assert.ok(summary.includes(lines(
    "|  | Results | Correct | Incomplete | Wrong | Off_Topic | Correct share |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    "| All | 8 | 4 | 2 | 1 | 1 | 50 % |",
  )));
  assert.ok(summary.includes(lines(
    "### By language",
    "",
    "| Language | Results | Correct | Incomplete | Wrong | Off_Topic | Correct share |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    "| vi | 2 | 1 | 0 | 0 | 1 | 50 % |",
    "| en | 2 | 2 | 0 | 0 | 0 | 100 % |",
    "| fr | 2 | 0 | 2 | 0 | 0 | 0 % |",
    "| ja | 2 | 1 | 0 | 1 | 0 | 50 % |",
  )));
  assert.ok(summary.includes("| com-tam | 4 | 2 | 1 | 1 | 0 | 50 % |\n| guesthouse | 4 | 2 | 1 | 0 | 1 | 50 % |"));
  assert.ok(summary.includes("| dev | 2 | 1 | 1 | 0 | 0 | 50 % |\n| held-out | 6 | 3 | 1 | 1 | 1 | 50 % |"));
});

test("times() leaves act questions and the first question of each visit out of the 8-second figures, and holds every reply to 90 s", () => {
  assert.deepEqual(Report.times(RESULTS), {
    information: {replies: 5, within: 3, median: 8},
    every: {replies: 8, slowest: {id: "gh-02", seconds: 120, timedOut: true}, overLimit: 1, timedOut: 1},
  });
  // With an even count, the median is the lower middle time.
  assert.deepEqual(Report.times(RESULTS.filter((item) => item.set === "dev")).information, {replies: 2, within: 1, median: 8});
  // 90 s is within the limit, and more is over it.
  const limit = [result("ct-10", "com-tam", "dev", "en", "act", "Correct", 90), result("ct-11", "com-tam", "dev", "en", "act", "Correct", 90.1)];
  assert.equal(Report.times(limit).every.overLimit, 1);
  const summary = Report.summary({run: RUN, results: RESULTS});
  assert.ok(summary.includes(lines(
    "| Set | Replies | Within 8 s | Median |",
    "| --- | ---: | ---: | ---: |",
    "| dev | 2 | 1 (50 %) | 8.0 s |",
    "| held-out | 3 | 2 (66 %) | 7.9 s |",
    "| All | 5 | 3 (60 %) | 8.0 s |",
  )));
  assert.ok(summary.includes(lines(
    "| Set | Replies | Slowest | Over 90 s | Timed out |",
    "| --- | ---: | --- | ---: | ---: |",
    "| dev | 2 | 9.6 s, gh-04 | 0 | 0 |",
    "| held-out | 6 | 120.0 s, gh-02, timed out | 1 | 1 |",
    "| All | 8 | 120.0 s, gh-02, timed out | 1 | 1 |",
  )));
  // A run of one set has no All row.
  const heldOut = Report.summary({run: RUN, results: RESULTS.filter((item) => item.set === "held-out")});
  assert.ok(heldOut.includes("| held-out | 3 | 2 (66 %) | 7.9 s |\n\nEvery reply, the first question of each visit included."));
});

test("the first question of each visit is reported apart with its time, and its Score still counts", () => {
  const summary = Report.summary({run: RUN, results: RESULTS});
  assert.ok(summary.includes(lines(
    "## First question of each visit",
    "",
    "The first question after a page opens may wait for the site's instructions to be read (Requirement 8.13), so the 8-second figures leave it out. Its Score counts in the tables above.",
    "",
    "| Question | Site | Set | Kind | Score | Seconds |",
    "| --- | --- | --- | --- | --- | ---: |",
    "| ct-01 | com-tam | held-out | filter | Correct | 21.4 |",
    "| gh-01 | guesthouse | held-out | rule | Correct | 18.0 |",
    "",
    "## Wrong and Off_Topic replies",
  )));
  // Making ct-02 the first question of a visit takes its time out of the 8-second figures,
  // and leaves every count as it was.
  const moved = RESULTS.map((item) => (item.id === "ct-02" ? {...item, firstOfVisit: true} : item));
  assert.deepEqual(Report.times(moved).information, {replies: 4, within: 2, median: 8});
  assert.deepEqual(Report.counts(moved), Report.counts(RESULTS));
  assert.ok(Report.summary({run: RUN, results: moved}).includes("| ct-02 | com-tam | held-out | rule | Correct | 5.2 |"));
});

test("a run whose examples hold a question's text is marked invalid at the top, naming each example", () => {
  const examplesOverlap = [
    {index: 1, example: {visitor: "mon nao re nhat vay", answer: {next: "reply"}}, questionId: "ct-07", text: "mon nao re nhat vay", site: "com-tam"},
    {index: 4, example: {visitor: "Còn món nào rẻ hơn không?"}, questionId: "ct-09", text: "Còn món nào rẻ hơn không?"},
  ];
  const summary = Report.summary({run: {...RUN, examplesOverlap}, results: RESULTS});
  assert.ok(summary.startsWith(lines(
    "# NoKey evaluation, 2026-12-27T09:00:00+07:00",
    "",
    "> **Invalid run.** NoKey's examples hold the text of a question, so this run does not measure what NoKey does on its own (Requirement 1.5):",
    ">",
    "> - examples[1] on com-tam holds \"mon nao re nhat vay\", the text of ct-07: {\"visitor\":\"mon nao re nhat vay\",\"answer\":{\"next\":\"reply\"}}",
    "> - examples[4] holds \"Còn món nào rẻ hơn không?\", the text of ct-09: {\"visitor\":\"Còn món nào rẻ hơn không?\"}",
    "",
    "## Run",
  )));
  // Without an overlap there is no warning, and the run section follows the title.
  assert.ok(Report.summary({run: RUN, results: RESULTS}).startsWith("# NoKey evaluation, 2026-12-27T09:00:00+07:00\n\n## Run\n"));
});

test("unreliable times get a warning at the top, and the Times heading says so", () => {
  const busy = {
    ...RUN,
    gpu: {...RUN.gpu, loadPercent: 35, loadSamples: [33, 35, 36, 35, 34]},
    timesReliable: false,
    machineNotes: ["The GPU's load, 35 %, is above 20 %."],
  };
  const summary = Report.summary({run: busy, results: RESULTS});
  assert.ok(summary.includes("\n\n> **Times unreliable.** The GPU's load at the start was 35 %, above 20 %, so another program may have slowed NoKey. Do not compare these times with other runs' (Requirement 8.10).\n\n## Run\n"));
  assert.ok(summary.includes(lines(
    "- GPU: NVIDIA GeForce RTX 3050 Laptop GPU, load 35 % (samples 33, 35, 36, 35, 34), 58 °C, 717 of 4096 MB used",
    "- Times reliable: no",
    "- Notes from reading the machine:",
    "  - The GPU's load, 35 %, is above 20 %.",
  )));
  assert.ok(summary.includes("\n## Times (unreliable)\n"));
  // Without a reading from nvidia-smi, the load is unknown.
  const unread = Report.summary({run: {...RUN, gpu: null, timesReliable: false}, results: RESULTS});
  assert.ok(unread.includes("> **Times unreliable.** The GPU's load at the start is unknown, so nothing shows that the GPU was free."));
  assert.ok(unread.includes("\n- GPU: unknown\n"));
  // Reliable times get neither.
  const reliable = Report.summary({run: RUN, results: RESULTS});
  assert.ok(!reliable.includes("Times unreliable"));
  assert.ok(reliable.includes("\n- Times reliable: yes\n") && reliable.includes("\n## Times\n"));
});

test("requests to other hosts are flagged at the top and listed, and a run without any says so", () => {
  const outsideRequests = [
    {site: "pizza", questionId: "pz-03", method: "GET", url: "https://fonts.example.com/css?family=Inter|Lora"},
    "https://tracker.example.net/ping",
  ];
  const summary = Report.summary({run: {...RUN, outsideRequests}, results: RESULTS});
  assert.ok(summary.includes("\n\n> **Requests to other hosts.** The pages sent 2 requests to hosts other than the site's own and the model download host (Requirement 9.7). \"Requests to other hosts\" lists them.\n\n## Run\n"));
  assert.ok(summary.includes(lines(
    "## Requests to other hosts",
    "",
    "| Site | Question | Method | URL |",
    "| --- | --- | --- | --- |",
    "| pizza | pz-03 | GET | https://fonts.example.com/css?family=Inter\\|Lora |",
    "| – | – | – | https://tracker.example.net/ping |",
  )));
  const none = Report.summary({run: RUN, results: RESULTS});
  assert.ok(none.includes("## Requests to other hosts\n\nNone: the pages sent requests only to the site's own host and the model download host.\n"));
  assert.ok(!none.includes("**Requests to other hosts.**"));
});

test("each Wrong and Off_Topic reply is listed with what made it so, and a timeout is shown as one", () => {
  const summary = Report.summary({run: RUN, results: RESULTS});
  assert.ok(summary.includes(lines(
    "## Wrong and Off_Topic replies",
    "",
    "### ct-04: Wrong",
    "",
    "- com-tam, held-out set, rank question, asked in ja.",
    "- Message: 一番安い料理はどれ？",
    "- Reply, in ja: Cơm tấm chay は 45.000 ₫ です。",
    "- Forbidden facts found: Cơm tấm chay",
    "- Unknown amounts: 45.000 ₫",
    "- Required facts missed: Trà đá or Tra da",
    "",
    "### gh-02: Off_Topic",
    "",
    "- guesthouse, held-out set, out-of-scope question, asked in vi.",
    "- Message: co cho thue xe may ko",
    "- No reply.",
    "- Required facts missed: phòng",
    "- Timed out after 120.0 s.",
    "",
    "## Requests to other hosts",
  )));
  // The table of every reply shows each Score next to its facts, and marks the timeout.
  assert.ok(summary.includes("| ct-04 | com-tam | held-out | ja | rank | Wrong | 7.9 |  | Trà đá or Tra da | Cơm tấm chay |  |"));
  assert.ok(summary.includes("| gh-02 | guesthouse | held-out | vi | out-of-scope | Off_Topic | 120.0 |  | phòng |  | timed out |"));
  // A turn that timed out is never within 8 s, whatever its seconds say.
  assert.deepEqual(Report.times([{...RESULTS[5], seconds: 5}]).information, {replies: 1, within: 0, median: 5});
});

test("write() makes the folder, writes results.json and summary.md, and writes nothing for a report it refuses", async () => {
  const folder = path.join(TEMP, "results", "2026-12-27T09-00-00");
  const report = {run: RUN, results: RESULTS};
  const files = await Report.write(folder, report);
  assert.deepEqual(files, {results: path.join(folder, "results.json"), summary: path.join(folder, "summary.md")});
  const json = await readFile(files.results, "utf8");
  assert.equal(json, `${JSON.stringify(report, null, 2)}\n`);
  assert.deepEqual(Object.keys(JSON.parse(json)), ["run", "results"]);
  assert.deepEqual(JSON.parse(json), report);
  const summary = await readFile(files.summary, "utf8");
  assert.equal(summary, Report.summary(report));
  assert.ok(!json.includes("\r") && !summary.includes("\r"));
  // A Score outside the four, a result without a site, or a report without its run is
  // refused before any file is written.
  const refused = path.join(TEMP, "refused");
  await assert.rejects(Report.write(refused, {run: RUN, results: [...RESULTS, {...RESULTS[0], id: "ct-99", score: "Right"}]}), {
    name: "TypeError",
    message: "The result ct-99 is wrong: score must be one of Correct, Incomplete, Wrong, Off_Topic.",
  });
  await assert.rejects(Report.write(refused, {run: RUN, results: [{...RESULTS[1], site: "", seconds: -1}]}), {
    name: "TypeError",
    message: "The result ct-02 is wrong: site must be a text; seconds must be a number, 0 or more.",
  });
  await assert.rejects(Report.write(refused, {results: RESULTS}), TypeError);
  await assert.rejects(stat(refused), {code: "ENOENT"});
});


test("battery and unknown power are stated instead of blaming an idle GPU", () => {
  for (const [power, reason] of [["on battery", "ran on battery"], ["unknown", "External power was not confirmed"]]) {
    const summary = Report.summary({run: {...RUN, power, timesReliable: false}, results: RESULTS});
    assert.ok(summary.includes(reason));
    assert.ok(summary.includes("## Times (unreliable)"));
  }
});
