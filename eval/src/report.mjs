// Writes what a run of the Evaluation_Harness found, when the run ends:
// - results.json: the run's metadata and one result per question, with its reply, its tool
//   calls, its Score and its time (Requirement 8.7);
// - summary.md: the Scores by site, by language and by set (Requirement 8.8), the time
//   figures of Requirements 9.4 and 9.5, the first question of each visit apart from the
//   others (Requirement 8.13), each Wrong and Off_Topic reply, the requests to other hosts
//   (Requirement 8.12), and every reply with the facts its Score found and missed.
//
// Usage, in run.mjs: await Report.write(folder, {run, results});
//
// run holds what design.md shows: startedAt, commit, model, power, gpu and timesReliable
// from Machine.read(), examplesOverlap from overlaps(), and outsideRequests from the chat
// driver, each a URL or {url, site, questionId, method}. It may hold machineNotes, the
// notes of Machine.read(). Each result has the fields design.md shows, and may also have:
//   message   the question's text, shown next to a Wrong or Off_Topic reply;
//   timedOut  true when the turn had no reply within the driver's 120 seconds. seconds is
//             then the time waited, and the turn counts as over the 90-second limit.
//
// A question that changes nothing on the site is one of every kind but act. The first
// question of each visit may wait for the site's instructions to be read, so the 8-second
// figures leave it out. Its Score still counts in every table.
//
// Everything but write() is pure, and the same input gives the same summary: groups come
// in a fixed order, and numbers in a fixed format. counts() and times() return the figures
// the summary shows, so tests read them without parsing Markdown.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Machine } from "./machine.mjs";

/**
 * The results file and the summary of one run of the Evaluation_Harness.
 */
export class Report {
  /** The Scores, in the order of the summary's columns. */
  static SCORES = Object.freeze(["Correct", "Incomplete", "Wrong", "Off_Topic"]);

  /** The kinds of question. Only an act question changes something on the site. */
  static KINDS = Object.freeze(["filter", "rank", "rule", "act", "follow-up", "out-of-scope"]);

  /** The sets, in the order the summary shows them. */
  static SETS = Object.freeze(["dev", "held-out"]);

  /** The Question_Sets' languages, in the order the summary shows them. Others follow in code point order. */
  static LANGUAGES = Object.freeze(["vi", "en", "fr", "ja"]);

  /**
   * Requirement 9.4: at least half the replies to questions that change nothing on the
   * site complete within this many seconds, leaving out the first question of each visit.
   */
  static FAST_SECONDS = 8;

  /** Requirement 9.5: every reply completes within the Runtime's limit, in seconds. */
  static LIMIT_SECONDS = 90;

  /** The most characters the summary shows of a reply, a message or an example. */
  static EXCERPT = 160;

  /** The files write() makes. */
  static RESULTS_FILE = "results.json";
  static SUMMARY_FILE = "summary.md";

  /**
   * Count the Scores, in all and by site, by language and by set.
   *
   * :param results: The run's results.
   * :return: {total, scores, bySite, byLanguage, bySet}:
   *   - total: the number of results;
   *   - scores: an object from each Score, in SCORES order, to its number of results;
   *   - bySite, byLanguage, bySet: one {key, total, scores} for each site, language or set
   *     the results have, key being that site, language or set. Sites come in code point
   *     order, languages in LANGUAGES order and then code point order, sets in SETS order.
   *   Each result is in one group of each grouping, so the totals of a grouping add up to
   *   total, and the scores of a group add up to its total (Property 18).
   * :raises TypeError: When check() refuses the results.
   */
  static counts(results) {
    Report.check(results);
    return {
      total: results.length,
      scores: tally(results),
      bySite: grouped(results, "site", []),
      byLanguage: grouped(results, "language", Report.LANGUAGES),
      bySet: grouped(results, "set", Report.SETS),
    };
  }

  /**
   * The time figures of Requirements 9.4 and 9.5.
   *
   * :param results: The run's results, or some of them, such as one set's.
   * :return: {information, every}:
   *   - information: {replies, within, median} for the replies to questions of every kind
   *     but act, leaving out the first question of each visit: how many there are, how
   *     many completed within FAST_SECONDS, and their median seconds, or null when there
   *     is none. With an even count, the median is the lower of the two middle times, so
   *     it is at most FAST_SECONDS exactly when at least half the replies are.
   *   - every: {replies, slowest, overLimit, timedOut} for all the results: how many there
   *     are, the slowest as {id, seconds, timedOut} (the first of equal ones, or null when
   *     there is none), how many timed out or took over LIMIT_SECONDS, and how many timed
   *     out. A turn that timed out never counts as within FAST_SECONDS.
   * :raises TypeError: When check() refuses the results.
   */
  static times(results) {
    Report.check(results);
    const information = results.filter((result) => result.kind !== "act" && !result.firstOfVisit);
    const sorted = information.map((result) => result.seconds).sort((a, b) => a - b);
    const slowest = results.reduce((top, result) => (top === null || result.seconds > top.seconds ? result : top), null);
    return {
      information: {
        replies: information.length,
        within: information.filter((result) => !result.timedOut && result.seconds <= Report.FAST_SECONDS).length,
        median: sorted.length > 0 ? sorted[Math.ceil(sorted.length / 2) - 1] : null,
      },
      every: {
        replies: results.length,
        slowest: slowest === null ? null : {id: slowest.id, seconds: slowest.seconds, timedOut: slowest.timedOut === true},
        overLimit: results.filter((result) => result.timedOut || result.seconds > Report.LIMIT_SECONDS).length,
        timedOut: results.filter((result) => result.timedOut).length,
      },
    };
  }

  /**
   * The text of summary.md.
   *
   * :param report: {run, results}, as write() takes it.
   * :return: Markdown with LF line endings: warnings for an invalid run, unreliable times
   *   and requests to other hosts, then the run's machine, the Scores, the times, the first
   *   question of each visit, the Wrong and Off_Topic replies, the requests to other hosts,
   *   and every reply with the facts its Score found and missed.
   * :raises TypeError: When the report is not {run, results}, or check() refuses the results.
   */
  static summary(report) {
    if (!isObject(report) || !isObject(report.run)) {
      throw new TypeError("A report must be {run, results}, where run is an object with the run's metadata.");
    }
    const {run, results} = report;
    const counts = Report.counts(results);
    const blocks = [
      `# NoKey evaluation${isText(run.startedAt) ? `, ${inline(run.startedAt)}` : ""}`,
      ...warnings(run),
      ...machineBlocks(run),
      ...scoreBlocks(counts),
      ...timeBlocks(results, counts.bySet.map((group) => group.key), run.timesReliable === true),
      ...firstBlocks(results),
      ...problemBlocks(results),
      ...requestBlocks(run.outsideRequests),
      ...everyBlocks(results),
    ];
    return `${blocks.join("\n\n")}\n`;
  }

  /**
   * Write results.json and summary.md into a folder, making the folder when it is missing.
   * Both are built before either is written, so a report that is refused writes nothing.
   *
   * :param folder: The folder, such as eval/work/results/<time>/.
   * :param report: {run, results}: the run's metadata and its results.
   * :return: {results, summary}: the paths of the two files.
   * :raises TypeError: When summary() refuses the report.
   */
  static async write(folder, report) {
    const summary = Report.summary(report);
    const json = `${JSON.stringify({run: report.run, results: report.results}, null, 2)}\n`;
    await mkdir(folder, {recursive: true});
    const files = {results: path.join(folder, Report.RESULTS_FILE), summary: path.join(folder, Report.SUMMARY_FILE)};
    await writeFile(files.results, json);
    await writeFile(files.summary, summary);
    return files;
  }

  /**
   * Check the fields of each result that the counts, the times and the summary read.
   *
   * :param results: The run's results.
   * :raises TypeError: When results is not an array, or a result is not an object, lacks an
   *   id, a site or a language, has a set, kind or Score outside SETS, KINDS or SCORES, has
   *   no seconds of 0 or more, or has a firstOfVisit, or a timedOut, that is not a boolean.
   *   The message names the result and each wrong field.
   */
  static check(results) {
    if (!Array.isArray(results)) {
      throw new TypeError("The results must be an array.");
    }
    results.forEach((result, index) => {
      if (!isObject(result)) {
        throw new TypeError(`The result at index ${index} must be an object.`);
      }
      const choices = [["set", Report.SETS], ["kind", Report.KINDS], ["score", Report.SCORES]];
      const wrong = [
        ...["id", "site", "language"].filter((key) => !isText(result[key])).map((key) => `${key} must be a text`),
        ...choices.filter(([key, values]) => !values.includes(result[key])).map(([key, values]) => `${key} must be one of ${values.join(", ")}`),
        !(Number.isFinite(result.seconds) && result.seconds >= 0) && "seconds must be a number, 0 or more",
        typeof result.firstOfVisit !== "boolean" && "firstOfVisit must be true or false",
        result.timedOut !== undefined && typeof result.timedOut !== "boolean" && "timedOut must be true or false when it is given",
      ].filter(Boolean);
      if (wrong.length > 0) {
        throw new TypeError(`The result ${isText(result.id) ? result.id : `at index ${index}`} is wrong: ${wrong.join("; ")}.`);
      }
    });
  }
}

// ----- Counting -------------------------------------------------------------------------

/** Count checked results by Score: each Score, in SCORES order, to its count, 0 included. */
function tally(results) {
  const scores = Object.fromEntries(Report.SCORES.map((score) => [score, 0]));
  for (const {score} of results) {
    scores[score] += 1;
  }
  return scores;
}

/**
 * Group checked results by one field ("site", "language" or "set"), and count each group's
 * Scores. The values in order come first, in that order, and the others follow in code
 * point order. Returns one {key, total, scores} per value of the field.
 */
function grouped(results, field, order) {
  const place = (key) => (order.includes(key) ? order.indexOf(key) : order.length);
  const keys = [...new Set(results.map((result) => result[field]))]
    .sort((a, b) => place(a) - place(b) || byCodePoint(a, b));
  return keys.map((key) => {
    const members = results.filter((result) => result[field] === key);
    return {key, total: members.length, scores: tally(members)};
  });
}

/**
 * Compare two texts in code point order, for sort(). JavaScript's "<" compares UTF-16
 * code units instead, which puts a character above U+FFFF, such as an emoji, before one
 * from U+E000 to U+FFFF.
 */
function byCodePoint(a, b) {
  const x = Array.from(a, (char) => char.codePointAt(0));
  const y = Array.from(b, (char) => char.codePointAt(0));
  for (let i = 0; i < x.length && i < y.length; i += 1) {
    if (x[i] !== y[i]) {
      return x[i] - y[i];
    }
  }
  return x.length - y.length;
}

// ----- The summary's parts --------------------------------------------------------------
// Each returns its section's blocks, which summary() joins with blank lines.

/**
 * The warnings at the top: an invalid run (Requirement 1.5), unreliable times (Requirement
 * 8.10), and requests to other hosts (Requirement 9.7). One blockquote per warning.
 */
function warnings(run) {
  const blocks = [];
  if (isText(run.stoppedEarly)) {
    blocks.push(`> **Incomplete run.** The run stopped early: ${inline(run.stoppedEarly)} Scores below describe only recorded results, not the full planned set.`);
  }
  const overlaps = run.examplesOverlap;
  if (!Array.isArray(overlaps)) {
    blocks.push("> **Validity unknown.** The run records no check of NoKey's examples for question text (Requirement 1.5).");
  } else if (overlaps.length > 0) {
    blocks.push([
      "> **Invalid run.** NoKey's examples hold the text of a question, so this run does not measure what NoKey does on its own (Requirement 1.5):",
      ">",
      ...overlaps.map(({index, example, questionId, text, site}) => {
        const where = isText(site) ? ` on ${inline(site)}` : "";
        return `> - examples[${index}]${where} holds "${inline(excerpt(text))}", the text of ${inline(questionId)}: ${inline(excerpt(JSON.stringify(example)))}`;
      }),
    ].join("\n"));
  }
  if (run.timesReliable !== true) {
    blocks.push(`> **Times unreliable.** ${timingText(run)} Do not compare these times with other runs' (Requirement 8.10).`);
  }
  if (Array.isArray(run.outsideRequests) && run.outsideRequests.length > 0) {
    const count = run.outsideRequests.length;
    blocks.push(`> **Requests to other hosts.** The pages sent ${count} ${count === 1 ? "request" : "requests"} to hosts other than the site's own and the model download host (Requirement 9.7). "Requests to other hosts" lists them.`);
  }
  return blocks;
}

/** Conditions that prevent comparing latency with a plugged-in reference run. */
function timingText(run) {
  if (run.power === "on battery") return "The machine ran on battery; power limits can affect inference times.";
  if (run.power !== "plugged in") return "External power was not confirmed; timing conditions are unknown.";
  return loadText(run.gpu);
}

/** Why GPU conditions prevent comparing latency. */
function loadText(gpu) {
  const load = gpu?.loadPercent;
  if (typeof load !== "number") {
    return "The GPU's load at the start is unknown, so nothing shows that the GPU was free.";
  }
  return load > Machine.MAX_LOAD_PERCENT
    ? `The GPU's load at the start was ${load} %, above ${Machine.MAX_LOAD_PERCENT} %, so another program may have slowed NoKey.`
    : `The run does not mark its times as reliable, though the GPU's load at the start was ${load} %.`;
}

/** The machine the run started on (Requirement 8.9), with the commit cut to 7 characters. */
function machineBlocks(run) {
  const items = [
    `- Started: ${known(run.startedAt)}`,
    ...(Number.isInteger(run.plannedQuestions) ? [`- Planned questions: ${run.plannedQuestions}`] : []),
    `- NoKey version: ${isText(run.commit) ? inline(run.commit.slice(0, 7)) : "unknown"}`,
    `- Model: ${known(run.model)}`,
    `- Power: ${known(run.power)}`,
    `- GPU: ${gpuText(run.gpu)}`,
    `- Times reliable: ${run.timesReliable === true ? "yes" : "no"}`,
  ];
  if (run.sourceSnapshot?.sha256) items.push(`- Library source SHA-256: ${inline(run.sourceSnapshot.sha256)} (${run.sourceSnapshot.files} files; includes working-tree changes)`);
  const notes = Array.isArray(run.machineNotes) ? run.machineNotes : [];
  if (notes.length > 0) {
    items.push("- Notes from reading the machine:", ...notes.map((note) => `  - ${inline(note)}`));
  }
  return ["## Run", items.join("\n")];
}

/**
 * The GPU in one line: its name, load and load samples, temperature and memory, or
 * "unknown" when nvidia-smi gave no reading.
 */
function gpuText(gpu) {
  if (!isObject(gpu)) {
    return "unknown";
  }
  const number = (value) => typeof value === "number" && Number.isFinite(value);
  const loads = Array.isArray(gpu.loadSamples) ? gpu.loadSamples.map((load) => (number(load) ? load : "–")) : [];
  const parts = isText(gpu.name) ? [inline(gpu.name)] : [];
  parts.push(number(gpu.loadPercent) ? `load ${gpu.loadPercent} %${loads.length > 1 ? ` (samples ${loads.join(", ")})` : ""}` : "load unknown");
  parts.push(number(gpu.temperatureC) ? `${gpu.temperatureC} °C` : "temperature unknown");
  if (number(gpu.memoryMB)) {
    parts.push(number(gpu.memoryTotalMB) ? `${gpu.memoryMB} of ${gpu.memoryTotalMB} MB used` : `${gpu.memoryMB} MB used`);
  }
  return parts.join(", ");
}

/**
 * The Scores in all, then by site, by language and by set (Requirement 8.8), from what
 * Report.counts() returned.
 */
function scoreBlocks(counts) {
  const columns = ["Results", ...Report.SCORES, "Correct share"];
  const align = `l${"r".repeat(columns.length)}`;
  const row = (label, group) => [inline(label), String(group.total), ...Report.SCORES.map((score) => String(group.scores[score])), percent(group.scores.Correct, group.total)];
  const by = (title, groups) => [`### By ${title.toLowerCase()}`, table([title, ...columns], align, groups.map((group) => row(group.key, group)))];
  return [
    "## Scores",
    table(["", ...columns], align, [row("All", counts)]),
    "Shares are rounded down, so a share shown as 70 % is at least 70 %.",
    ...by("Site", counts.bySite),
    ...by("Language", counts.byLanguage),
    ...by("Set", counts.bySet),
  ];
}

/**
 * The time figures of Requirements 9.4 and 9.5: one row per set the results have, in SETS
 * order, and a row for all of them unless there is exactly one set.
 */
function timeBlocks(results, sets, reliable) {
  const rows = sets.map((set) => [set, Report.times(results.filter((result) => result.set === set))]);
  if (sets.length !== 1) {
    rows.push(["All", Report.times(results)]);
  }
  const fast = Report.FAST_SECONDS;
  const limit = Report.LIMIT_SECONDS;
  return [
    `## Times${reliable ? "" : " (unreliable)"}`,
    `Replies to questions that change nothing on the site (every kind but act), leaving out the first question of each visit. Requirement 9.4 asks that at least half complete within ${fast} s. With an even count, the median is the lower of the two middle times, so it is at most ${fast} s exactly when at least half the replies are.`,
    table(["Set", "Replies", `Within ${fast} s`, "Median"], "lrrr", rows.map(([set, {information: {replies, within, median}}]) => [
      inline(set), String(replies), `${within} (${percent(within, replies)})`, median === null ? "–" : `${median.toFixed(1)} s`,
    ])),
    `Every reply, the first question of each visit included. Requirement 9.5 asks that each complete within ${limit} s. A turn that timed out counts as over ${limit} s.`,
    table(["Set", "Replies", "Slowest", `Over ${limit} s`, "Timed out"], "lrlrr", rows.map(([set, {every: {replies, slowest, overLimit, timedOut}}]) => [
      inline(set),
      String(replies),
      slowest === null ? "–" : `${slowest.seconds.toFixed(1)} s, ${inline(slowest.id)}${slowest.timedOut ? ", timed out" : ""}`,
      String(overLimit),
      String(timedOut),
    ])),
  ];
}

/** The first question of each visit, apart from the others (Requirement 8.13). */
function firstBlocks(results) {
  const first = results.filter((result) => result.firstOfVisit);
  return [
    "## First question of each visit",
    `The first question after a page opens may wait for the site's instructions to be read (Requirement 8.13), so the ${Report.FAST_SECONDS}-second figures leave it out. Its Score counts in the tables above.`,
    first.length === 0 ? "None." : table(["Question", "Site", "Set", "Kind", "Score", "Seconds"], "lllllr", first.map((result) => [
      inline(result.id), inline(result.site), result.set, result.kind, result.score, `${result.seconds.toFixed(1)}${result.timedOut ? ", timed out" : ""}`,
    ])),
  ];
}

/**
 * Each Wrong and Off_Topic reply, in run order, with what made it so: a heading and a
 * list for each.
 */
function problemBlocks(results) {
  const problems = results.filter((result) => result.score === "Wrong" || result.score === "Off_Topic");
  if (problems.length === 0) {
    return ["## Wrong and Off_Topic replies", "None."];
  }
  return ["## Wrong and Off_Topic replies", ...problems.flatMap((result) => {
    const language = isText(result.replyLanguage) ? `, in ${inline(result.replyLanguage)}` : "";
    const listed = (label, values) => Array.isArray(values) && values.length > 0 && `- ${label}: ${inline(facts(values))}`;
    const items = [
      `- ${inline(result.site)}, ${result.set} set, ${result.kind} question, asked in ${inline(result.language)}.`,
      isText(result.message) && `- Message: ${inline(excerpt(result.message))}`,
      isText(result.reply) ? `- Reply${language}: ${inline(excerpt(result.reply))}` : "- No reply.",
      listed("Forbidden facts found", result.forbiddenFound),
      listed("Unknown amounts", result.unknownAmounts),
      listed("Required facts missed", result.missed),
      result.timedOut && `- Timed out after ${result.seconds.toFixed(1)} s.`,
      isText(result.runtimeError) && `- Runtime error: ${inline(excerpt(result.runtimeError))}`,
    ];
    return [`### ${inline(result.id)}: ${result.score}`, items.filter(Boolean).join("\n")];
  })];
}

/**
 * Every request the pages sent to a host other than the site's own and the model download
 * host (Requirement 8.12). Each is a URL or {url, site, questionId, method}.
 */
function requestBlocks(requests) {
  const heading = "## Requests to other hosts";
  if (!Array.isArray(requests)) {
    return [heading, "Not recorded."];
  }
  if (requests.length === 0) {
    return [heading, "None: the pages sent requests only to the site's own host and the model download host."];
  }
  return [heading, table(["Site", "Question", "Method", "URL"], "llll", requests.map((request) => {
    const entry = isObject(request) ? request : {url: request};
    return [entry.site, entry.questionId, entry.method, entry.url].map((value) => (isText(value) ? inline(value) : "–"));
  }))];
}

/**
 * Every reply, in run order, with its Score next to the facts it found and missed and the
 * forbidden facts it found (Requirement 8.6).
 */
function everyBlocks(results) {
  const headers = ["Question", "Site", "Set", "Language", "Kind", "Score", "Seconds", "Found", "Missed", "Forbidden found", "Notes"];
  return ["## Every reply", table(headers, "llllllrllll", results.map((result) => {
    const notes = [
      result.firstOfVisit && "first of visit",
      result.timedOut && "timed out",
      isText(result.replyLanguage) && result.replyLanguage !== result.language && `replied in ${result.replyLanguage}`,
      isText(result.runtimeError) && `runtime error: ${excerpt(result.runtimeError, 60)}`,
    ].filter(Boolean);
    return [
      inline(result.id), inline(result.site), result.set, inline(result.language), result.kind, result.score, result.seconds.toFixed(1),
      inline(facts(result.found)), inline(facts(result.missed)), inline(facts(result.forbiddenFound)), inline(notes.join("; ")),
    ];
  }))];
}

// ----- Markdown -------------------------------------------------------------------------

/**
 * A Markdown table from header cells, one alignment letter per column ("l" or "r"), and
 * rows of cells, all as Markdown.
 */
function table(headers, align, rows) {
  const line = (cells) => `| ${cells.join(" | ")} |`;
  return [line(headers), line([...align].map((side) => (side === "r" ? "---:" : "---"))), ...rows.map(line)].join("\n");
}

/**
 * Any value as Markdown on one line, safe in a table cell: each run of white space becomes
 * one space, backslashes and pipes are escaped, and "<" cannot start HTML. null and
 * undefined give "".
 */
function inline(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim().replace(/[\\|]/g, "\\$&").replace(/</g, "&lt;");
}

/**
 * The start of a text on one line, at most size code points long with its "…", as plain
 * text. null and undefined give "".
 */
function excerpt(value, size = Report.EXCERPT) {
  const characters = Array.from(String(value ?? "").replace(/\s+/gu, " ").trim());
  return characters.length > size ? `${characters.slice(0, size - 1).join("").trimEnd()}…` : characters.join("");
}

/**
 * A result's found, missed, forbiddenFound or unknownAmounts as one text. Each fact is a
 * text, an amount's {text}, or a list of alternatives, joined with " or ". The facts are
 * joined with "; ", and none give "".
 */
function facts(values) {
  const fact = (value) => (Array.isArray(value) ? value.map(fact).join(" or ")
    : isObject(value) && typeof value.text === "string" ? value.text
      : typeof value === "string" ? value : JSON.stringify(value));
  return Array.isArray(values) ? values.map(fact).join("; ") : "";
}

/** A share as a whole percent, rounded down, such as "66 %", or "–" when whole is 0. */
function percent(part, whole) {
  return whole > 0 ? `${Math.floor((100 * part) / whole)} %` : "–";
}

/** A metadata text as Markdown, or "unknown" when the run did not record it. */
function known(value) {
  return isText(value) ? inline(value) : "unknown";
}

/** Whether a value is a JSON object: not null, not an array. */
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Whether a value is a text with something besides white space. */
function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}
