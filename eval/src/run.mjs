// The Evaluation_Harness's command: asks the Question_Sets through each site's own chat
// in Chrome, with NoKey answering, scores the replies, and writes the results and their
// summary (Requirements 8.1 to 8.13).
//
// Usage:
//   node eval/src/run.mjs [--site <id>]... [--set dev|held-out|all] [--report]
//   npm run eval -- --set dev
//
//   --site    a site of eval/sites.json to run, which may be repeated; every site by default
//   --set     the questions to ask: dev, the default, held-out or all. The held-out
//             questions run only for reports, never while NoKey is being tuned.
//   --report  also copy summary.md to eval/reports/<time>-<set>.md
//
// A run, in order:
//   1. reads eval/questions/<site>.json for each site, a JSON array of questions or an
//      object whose questions field holds them, and checks each question as the scorer
//      does. A missing file stops the run, naming it. A follow-up continues the chat of
//      the question before it in its file, so the two must be in the same set.
//   2. finds Chrome, then reads the machine (machine.mjs) before anything else starts;
//   3. serves the sites (serve.mjs), which stops, naming a taken port, before any page opens;
//   4. opens each site in Chrome (chat-driver.mjs) and checks NoKey's examples for the text
//      of the site's questions, both sets (contamination.mjs): an overlap marks the run
//      invalid (Requirement 1.5). Then it asks the site's chosen questions in file order,
//      and scores each reply (score.mjs) with what the turn's NoKey.steps give (turn-data.mjs);
//   5. writes results.json and summary.md in eval/work/results/<time>/ (report.mjs), and
//      steps.jsonl there as it goes: each question's raw NoKey.steps, one line each.
// Chrome and the servers always stop, also on an error and on Ctrl+C. A run that stops
// early keeps the results and an explicitly incomplete summary with stoppedEarly, the
// reason. A second Ctrl+C ends the process at once.
//
// Exit codes: 0 when the run completes, 1 when it cannot run or stops early, 2 on a bad
// argument, 130 after Ctrl+C.
import { realpathSync } from "node:fs";
import { appendFile, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { NokeySync } from "../../scripts/sync-nokey.mjs";
import { ChatDriver, findChrome } from "./chat-driver.mjs";
import { overlaps } from "./contamination.mjs";
import { Machine } from "./machine.mjs";
import { PATHS, readSites } from "./prepare.mjs";
import { Report } from "./report.mjs";
import { Score } from "./score.mjs";
import { serve } from "./serve.mjs";
import { TurnData } from "./turn-data.mjs";
import { sourceSnapshot, verifySourceSnapshots } from "./source-snapshot.mjs";

/**
 * The folders a run reads and writes, from the repository: prepare.mjs's PATHS, and the
 * question files, the runs' results, the committed reports and Chrome's profile. Tests
 * name temporary ones.
 */
export const RUN_PATHS = Object.freeze({
  ...PATHS,
  questions: path.join(PATHS.root, "eval", "questions"),
  results: path.join(PATHS.root, "eval", "work", "results"),
  reports: path.join(PATHS.root, "eval", "reports"),
  profile: path.join(PATHS.root, "eval", "work", "chrome-profile"),
});

/** The values of --set: one set, or all, whose questions then run in file order. */
export const SET_CHOICES = Object.freeze([...Report.SETS, "all"]);

/** The command line, printed for --help and after an argument error. */
const USAGE = "Usage: node eval/src/run.mjs [--site <id>]... [--set dev|held-out|all] [--report]\n"
  + "  Asks each site's questions in Chrome, with NoKey answering, and writes eval/work/results/<time>/.\n"
  + "  --set is dev by default. --report also copies the summary to eval/reports/.";

/**
 * Read the command line.
 *
 * :param argv: The arguments after the script's name.
 * :return: {sites, set, report, help}: the site ids given, or null for every site; the set;
 *   whether to copy the summary to eval/reports/; and whether --help was given.
 * :raises Error: On an unknown option, a value outside SET_CHOICES, or a stray argument.
 */
export function parseArguments(argv) {
  const {values} = parseArgs({
    args: argv,
    options: {
      site: {type: "string", multiple: true},
      set: {type: "string", default: "dev"},
      report: {type: "boolean", default: false},
      help: {type: "boolean", short: "h", default: false},
    },
  });
  if (!SET_CHOICES.includes(values.set)) {
    throw new Error(`--set must be one of ${SET_CHOICES.join(", ")}, not ${JSON.stringify(values.set)}.`);
  }
  return {sites: values.site ?? null, set: values.set, report: values.report, help: values.help};
}

// ----- The questions --------------------------------------------------------------------

/**
 * Read a site's question file, eval/questions/<id>.json, and check each question.
 *
 * :param site: A site of sites.json.
 * :param paths: The folders, as in RUN_PATHS.
 * :return: The questions, in file order.
 * :raises Error: Naming the file when it is missing, is not JSON or holds no list, and
 *   the question and each wrong field when a question is wrong.
 */
export async function loadQuestions(site, paths = RUN_PATHS) {
  const shown = NokeySync.shown(questionFile(site, paths));
  let parsed;
  try {
    parsed = JSON.parse(await readFile(questionFile(site, paths), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(`The site "${site.id}" has no questions: ${shown} is missing. Write it, or leave the site out with --site.`);
    }
    throw new Error(`${shown} cannot be read as JSON: ${error.message}`);
  }
  const questions = Array.isArray(parsed) ? parsed : parsed?.questions;
  if (!Array.isArray(questions)) {
    throw new Error(`${shown} must hold an array of questions, or an object whose questions field holds them.`);
  }
  const ids = new Set();
  questions.forEach((question, index) => {
    if (!isObject(question)) {
      throw new Error(`The question at index ${index} in ${shown} must be an object.`);
    }
    const wrong = [
      !isText(question.id) && "id must be a text",
      ids.has(question.id) && "an earlier question has the same id",
      !Report.SETS.includes(question.set) && `set must be one of ${Report.SETS.join(", ")}`,
      !Report.KINDS.includes(question.kind) && `kind must be one of ${Report.KINDS.join(", ")}`,
      !isText(question.message) && "message must be a text",
      question.before != null && !(Array.isArray(question.before) && question.before.every(isText)) && "before must be a list of texts",
    ].filter(Boolean);
    if (wrong.length === 0) {
      try {
        // The scorer's own check of the facts, the language and the state.
        Score.score({question, reply: ""});
      } catch (error) {
        wrong.push(error.message.replace(/^Question [^:]*: /, ""));
      }
    }
    if (wrong.length > 0) {
      throw new Error(`The question ${isText(question.id) ? question.id : `at index ${index}`} in ${shown} is wrong: ${wrong.join("; ")}.`);
    }
    ids.add(question.id);
  });
  return questions;
}

/** A site's question file. */
function questionFile(site, paths) {
  return path.join(paths.questions, `${site.id}.json`);
}

/**
 * Choose a site's questions for a set, in file order, and check that each follow-up can
 * continue the chat of the question before it in the file: that question must run too.
 *
 * :param questions: The site's questions, as loadQuestions() gives them.
 * :param set: One of SET_CHOICES.
 * :param file: The question file, to name in errors.
 * :return: The chosen questions.
 * :raises Error: When a chosen follow-up is the file's first question, or follows a
 *   question of the other set.
 */
export function chooseQuestions(questions, set, file = "the question file") {
  const chosen = set === "all" ? [...questions] : questions.filter((question) => question.set === set);
  for (const question of chosen.filter((entry) => entry.kind === "follow-up")) {
    const previous = questions[questions.indexOf(question) - 1];
    if (previous === undefined) {
      throw new Error(`${question.id} in ${file} is a follow-up, but no question comes before it.`);
    }
    if (!chosen.includes(previous)) {
      throw new Error(`${question.id} in ${file} follows ${previous.id}, which is in the ${previous.set} set. A follow-up continues the chat of the question before it, so both must be in the same set.`);
    }
  }
  return chosen;
}

// ----- One result -----------------------------------------------------------------------

/**
 * The result of one question, as report.mjs reads it, from the turn the chat driver gave.
 *
 * The reply is scored with the turn's knownAmounts and recordNames (turn-data.mjs) and the
 * region's text. The result has every field design.md shows, and the question's message.
 * An act question with a state also gets the state facts the scorer found and missed.
 *
 * :param siteId: The site's id.
 * :param question: The question.
 * :param turn: {reply, seconds, timedOut, firstOfVisit, steps, pageText, runtimeError},
 *   as ChatDriver.ask() gives it.
 * :return: The result.
 */
export function resultOf(siteId, question, turn) {
  const steps = Array.isArray(turn.steps) ? turn.steps : [];
  const reply = turn.reply ?? "";
  const timedOut = turn.timedOut === true || steps.some(step => step.guard === "turn-timeout");
  const scored = Score.score({
    question,
    reply,
    timedOut,
    pageText: turn.pageText ?? "",
    knownAmounts: TurnData.knownAmounts(steps),
    recordNames: TurnData.recordNames(steps),
  });
  const result = {
    id: question.id,
    site: siteId,
    set: question.set,
    language: question.language,
    kind: question.kind,
    message: question.message,
    reply,
    replyLanguage: scored.replyLanguage,
    toolCalls: TurnData.toolCalls(steps),
    lookups: TurnData.lookups(steps),
    seconds: turn.seconds,
    firstOfVisit: turn.firstOfVisit === true,
    timedOut,
    runtimeError: turn.runtimeError ?? runtimeErrorOf(reply),
    score: scored.score,
    found: scored.found,
    missed: scored.missed,
    forbiddenFound: scored.forbiddenFound,
    unknownAmounts: scored.unknownAmounts,
  };
  if (question.state) {
    Object.assign(result, {stateFound: scored.stateFound, stateMissed: scored.stateMissed, stateForbiddenFound: scored.stateForbiddenFound});
  }
  return result;
}

/**
 * The Runtime's error in a reply: its chat shows a failed turn as "⚠️ " and the error.
 *
 * :param reply: The reply's text.
 * :return: The error's text, or null when the reply is no error.
 */
export function runtimeErrorOf(reply) {
  return reply.startsWith("⚠") ? reply.replace(/^⚠\uFE0F?\s*/u, "") : null;
}

/**
 * A time as ISO 8601 in the machine's own time zone, with its offset, such as
 * "2026-12-27T09:00:00+07:00".
 */
export function localIso(date) {
  const offset = -date.getTimezoneOffset();
  const local = new Date(date.getTime() + offset * 60000).toISOString().slice(0, 19);
  const pad = (value) => String(Math.floor(value)).padStart(2, "0");
  return `${local}${offset < 0 ? "-" : "+"}${pad(Math.abs(offset) / 60)}:${pad(Math.abs(offset) % 60)}`;
}

/** A run's folder name from its start: "2026-12-27T09-00-00" for "2026-12-27T09:00:00+07:00". */
export function runName(startedAt) {
  return startedAt.slice(0, 19).replace(/:/g, "-");
}

/** The model of the visits: each model once, joined by ", ", or null when none is known. */
function modelOf(visits) {
  const models = [...new Set(visits.map((visit) => visit.model).filter(isText))];
  return models.length > 0 ? models.join(", ") : null;
}

/** Whether a value is a JSON object: not null, not an array. */
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Whether a value is a text with something besides white space. */
function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}

// ----- The command ----------------------------------------------------------------------

/** The chat selectors the driver needs from sites.json. */
const CHAT_KEYS = ["input", "send", "newChat", "replies", "busy", "confirm", "recommendedModel"];

/**
 * Run the command.
 *
 * :param argv: The arguments after the script's name.
 * :param options: All optional: paths, as RUN_PATHS; out, an object with log and error,
 *   such as console; and use, which replaces what the run uses, for tests: readMachine(),
 *   findChrome(), serve(sites, {paths}), launchDriver({chat, profile, chromePath, signal}),
 *   now(), the start time, signals, which emits SIGINT and SIGTERM, and exit(code).
 * :return: The process exit code.
 */
export async function main(argv, options = {}) {
  const {paths = RUN_PATHS, out = console} = options;
  const use = {
    readMachine: () => Machine.read(),
    findChrome,
    serve,
    launchDriver: (settings) => ChatDriver.launch(settings),
    now: () => new Date(),
    signals: process,
    exit: (code) => process.exit(code),
    ...options.use,
  };
  let args;
  try {
    args = parseArguments(argv);
  } catch (error) {
    out.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    out.log(USAGE);
    return 0;
  }
  let chat;
  let chromePath;
  const plan = [];
  try {
    const sites = await readSites(paths.sites);
    const unknown = (args.sites ?? []).filter((id) => !sites.sites.some((site) => site.id === id));
    if (unknown.length > 0) {
      out.error(`${NokeySync.shown(paths.sites)} has no site ${unknown.join(", ")}. Its sites: ${sites.sites.map((site) => site.id).join(", ")}.\n${USAGE}`);
      return 2;
    }
    chat = sites.chat ?? {};
    const missing = CHAT_KEYS.filter((key) => !isText(chat[key]));
    if (missing.length > 0) {
      throw new Error(`The chat block of ${NokeySync.shown(paths.sites)} lacks the selectors ${missing.join(", ")}.`);
    }
    for (const site of sites.sites.filter((entry) => args.sites === null || args.sites.includes(entry.id))) {
      const all = await loadQuestions(site, paths);
      const chosen = chooseQuestions(all, args.set, NokeySync.shown(questionFile(site, paths)));
      if (chosen.length > 0) {
        plan.push({site, all, chosen});
      } else {
        out.log(`skipping  ${site.id}: it has no ${args.set} questions`);
      }
    }
    if (plan.length === 0) {
      throw new Error(`No site has ${args.set} questions to ask.`);
    }
    chromePath = use.findChrome();
  } catch (error) {
    out.error(`Run failed: ${error.message}`);
    return 1;
  }
  return execute({args, chat, plan, chromePath, paths, out, use});
}

/**
 * Read the machine, serve the sites, ask the questions and write the results, as the
 * file's header says. Chrome and the servers stop whatever happens.
 *
 * :param context: {args, chat, plan, chromePath, paths, out, use}, as main() works them
 *   out; plan holds one {site, all, chosen} per site with questions to ask.
 * :return: The process exit code.
 */
async function execute({args, chat, plan, chromePath, paths, out, use}) {
  const startedAt = localIso(use.now());
  const folder = path.join(paths.results, runName(startedAt));
  out.log("Reading the machine: the GPU's load for 5 s, the power state and NoKey's commit.");
  const machine = await use.readMachine();
  const run = {
    startedAt, commit: machine.commit, model: null, power: machine.power, gpu: machine.gpu,
    timesReliable: machine.timesReliable, machineNotes: machine.notes, set: args.set,
    examplesOverlap: [], outsideRequests: [], visits: [],
  };
  run.sourceSnapshot = await sourceSnapshot(paths.root);
  const results = [];
  const total = plan.reduce((sum, {chosen}) => sum + chosen.length, 0);
  run.plannedQuestions = total;
  const stop = new AbortController();
  const onSignal = () => {
    if (stop.signal.aborted) {
      use.exit(130);
      return;
    }
    out.error("Stopping the run. Press Ctrl+C again to end at once.");
    stop.abort(new Error("The run was stopped with Ctrl+C."));
  };
  use.signals.on("SIGINT", onSignal);
  use.signals.on("SIGTERM", onSignal);
  let served = null;
  let driver = null;
  let failure = null;
  try {
    served = await use.serve(plan.map(({site}) => site), {paths});
    await verifySourceSnapshots(run.sourceSnapshot, served.servers);
    driver = await use.launchDriver({chat, profile: paths.profile, chromePath, signal: stop.signal});
    await mkdir(folder, {recursive: true});
    for (const {site, all, chosen} of plan) {
      stop.signal.throwIfAborted();
      const visit = await driver.open(site);
      out.log(`opened    ${site.id} at ${visit.url}: ready after ${visit.readySeconds} s${visit.downloaded ? ", with the model's download" : ""}, model ${visit.model ?? "unknown"}`);
      if (visit.examples === null) {
        throw new Error(`NoKey on ${visit.url} has no NoKey.examples, so its examples cannot be checked for question text (Requirement 1.5). Its copy of nokey/ is older than nokey/nokey.js: run "npm run sync" and "npm run eval:prepare", then run this again.`);
      }
      for (const overlap of overlaps(visit.examples, all)) {
        run.examplesOverlap.push({site: site.id, ...overlap});
        out.error(`Invalid run: examples[${overlap.index}] on ${site.id} holds the text of the question ${overlap.questionId}.`);
      }
      for (const question of chosen) {
        const turn = await driver.ask(question);
        const result = resultOf(site.id, question, turn);
        results.push(result);
        await appendFile(path.join(folder, "steps.jsonl"), `${JSON.stringify({id: question.id, site: site.id, steps: turn.steps ?? []})}\n`);
        const notes = [result.timedOut && "timed out", result.firstOfVisit && "first of visit"].filter(Boolean);
        out.log(`[${results.length}/${total}] ${site.id} ${question.id} (${question.set}, ${question.kind}, ${question.language}): ${result.score} in ${result.seconds.toFixed(1)} s${notes.length > 0 ? `, ${notes.join(", ")}` : ""}`);
      }
    }
    await verifySourceSnapshots(run.sourceSnapshot, served.servers);
  } catch (error) {
    failure = stop.signal.aborted ? stop.signal.reason : error;
  } finally {
    use.signals.off("SIGINT", onSignal);
    use.signals.off("SIGTERM", onSignal);
    if (driver !== null) {
      Object.assign(run, {model: modelOf(driver.visits), visits: driver.visits, outsideRequests: driver.outsideRequests});
      await driver.close().catch((error) => out.error(`Chrome did not close: ${error.message}`));
    }
    await served?.stop();
  }
  if (failure !== null) {
    if (results.length > 0) {
      run.stoppedEarly = failure.message;
      await finish({args, run, results, folder, startedAt, paths, out});
    }
    out.error(`Run failed: ${failure.message}`);
    return stop.signal.aborted ? 130 : 1;
  }
  return finish({args, run, results, folder, startedAt, paths, out});
}

/**
 * Write results.json and summary.md, copy the summary to eval/reports/ for --report, and
 * print the Scores and the warnings the summary starts with.
 *
 * :return: The process exit code: 0, or 1 when the report cannot be written. The results
 *   are then written as they are, so the run is not lost.
 */
async function finish({args, run, results, folder, startedAt, paths, out}) {
  let files;
  try {
    files = await Report.write(folder, {run, results});
  } catch (error) {
    const file = path.join(folder, Report.RESULTS_FILE);
    await writeFile(file, `${JSON.stringify({run, results}, null, 2)}\n`);
    out.error(`Run failed: the summary could not be written: ${error.message} The results are in ${NokeySync.shown(file)}.`);
    return 1;
  }
  const {total, scores} = Report.counts(results);
  out.log(`${run.stoppedEarly ? "Stopped" : "Done"}: ${total} ${total === 1 ? "question" : "questions"}: ${Report.SCORES.map((score) => `${scores[score]} ${score}`).join(", ")}.`);
  if (run.examplesOverlap.length > 0) {
    out.error(`INVALID RUN: NoKey's examples hold the text of ${run.examplesOverlap.length === 1 ? "a question" : `${run.examplesOverlap.length} questions`} (Requirement 1.5).`);
  }
  if (run.outsideRequests.length > 0) {
    out.error(`The pages sent ${run.outsideRequests.length} ${run.outsideRequests.length === 1 ? "request" : "requests"} to other hosts (Requirement 9.7).`);
  }
  if (run.timesReliable !== true) {
    out.log("The times are unreliable: starting GPU load or external power did not meet the reference conditions. See the report for details.");
  }
  out.log(`Results: ${NokeySync.shown(files.results)}\nSummary: ${NokeySync.shown(files.summary)}`);
  if (args.report) {
    const report = path.join(paths.reports, `${runName(startedAt)}-${args.set}${run.stoppedEarly ? "-incomplete" : ""}.md`);
    await mkdir(paths.reports, {recursive: true});
    await copyFile(files.summary, report);
    out.log(`Report: ${NokeySync.shown(report)}`);
  }
  return 0;
}

/**
 * Whether Node runs this file as its main script, rather than a module importing it.
 *
 * :return: True for `node eval/src/run.mjs`.
 */
function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    // Node resolves links in the main script's path before it sets import.meta.url.
    return pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isMain()) {
  process.exitCode = await main(process.argv.slice(2));
}
