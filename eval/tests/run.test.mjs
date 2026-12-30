// Checks eval/src/run.mjs without Chrome or servers: its command line, how it reads and
// chooses questions, the result it builds from a turn, and whole runs with a stand-in
// machine, servers and chat driver, which write results.json, summary.md and the report.
// Run: npm test, or node --test eval/tests/run.test.mjs
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { chooseQuestions, loadQuestions, localIso, main, parseArguments, resultOf, RUN_PATHS, runName, runtimeErrorOf } from "../src/run.mjs";

const TEMP = await mkdtemp(path.join(os.tmpdir(), "nokey-run-"));
after(() => rm(TEMP, {recursive: true, force: true}));

const CHAT = {input: "#ns-input", send: "#ns-send", newChat: "#ns-newchat", replies: ".bot", busy: ".busy", confirm: "#yes", recommendedModel: "#model"};
const SITES = [
  {id: "inn", name: "Demo Inn", source: "inn", prepare: "as-is", listen: "127.0.0.1", host: "127.0.0.1", port: 8090, launcher: null, region: "#booking"},
  {id: "cafe", name: "Demo Cafe", source: "cafe", prepare: "as-is", listen: "127.0.0.1", host: "localhost", port: 8091, launcher: "#chat-launcher", region: "#cart"},
];

/** A question, with every field a question file gives it. */
function question(id, fields = {}) {
  return {id, set: "dev", language: "en", kind: "rank", before: [], message: `Message of ${id}`, mustInclude: [["Dune Room"]], mustNotInclude: ["Tide Suite"], state: null, ...fields};
}

/** Folders for one test: a sites file with SITES, and the question files given by site id. */
async function folders(name, files) {
  const root = path.join(TEMP, name);
  const paths = {
    ...RUN_PATHS, root, sites: path.join(root, "sites.json"), work: path.join(root, "work", "sites"), questions: path.join(root, "questions"),
    results: path.join(root, "results"), reports: path.join(root, "reports"), profile: path.join(root, "profile"),
  };
  await mkdir(paths.questions, {recursive: true});
  await writeFile(paths.sites, JSON.stringify({chat: CHAT, sites: SITES}));
  for (const [id, content] of Object.entries(files)) {
    await writeFile(path.join(paths.questions, `${id}.json`), typeof content === "string" ? content : JSON.stringify(content));
  }
  return paths;
}

test("the command line gives the sites, the set, dev by default, and --report", () => {
  assert.deepEqual(parseArguments([]), {sites: null, set: "dev", report: false, help: false});
  assert.deepEqual(parseArguments(["--site", "inn", "--site=cafe", "--set", "held-out", "--report"]), {sites: ["inn", "cafe"], set: "held-out", report: true, help: false});
  assert.equal(parseArguments(["--set", "all"]).set, "all");
  assert.throws(() => parseArguments(["--set", "test"]), /--set must be one of dev, held-out, all, not "test"/);
  assert.throws(() => parseArguments(["--sets", "dev"]), /Unknown option/);
  assert.throws(() => parseArguments(["inn"]), /Unexpected argument/);
});

test("a question file holds an array or an object with questions, and a wrong question is named with its fields", async () => {
  const paths = await folders("load", {inn: [question("in-1"), question("in-2", {set: "held-out"})], cafe: {site: "cafe", questions: [question("ca-1")]}});
  assert.deepEqual((await loadQuestions(SITES[0], paths)).map((entry) => entry.id), ["in-1", "in-2"]);
  assert.deepEqual((await loadQuestions(SITES[1], paths)).map((entry) => entry.id), ["ca-1"]);
  const file = path.join(paths.questions, "inn.json");
  const refused = async (content, pattern) => {
    await writeFile(file, typeof content === "string" ? content : JSON.stringify(content));
    await assert.rejects(loadQuestions(SITES[0], paths), pattern);
  };
  await refused([question("in-1", {kind: "ranking", set: "test"})], /The question in-1 in .*inn\.json is wrong: set must be one of dev, held-out; kind must be one of filter, /);
  await refused([question("in-1"), question("in-1")], /The question in-1 in .*inn\.json is wrong: an earlier question has the same id\./);
  await refused([question("in-1", {mustInclude: []})], /The question in-1 in .*inn\.json is wrong: mustInclude must be a non-empty array/);
  await refused([question("in-1", {before: ["Hi", 3]})], /before must be a list of texts/);
  await refused("{not json", /inn\.json cannot be read as JSON/);
  await refused({questions: "none"}, /inn\.json must hold an array of questions/);
  await rm(file);
  await assert.rejects(loadQuestions(SITES[0], paths), /The site "inn" has no questions: .*inn\.json is missing\./);
});

test("questions are chosen by set in file order, and a follow-up needs the question before it in the same set", () => {
  const questions = [question("q1"), question("q2", {kind: "follow-up"}), question("q3", {set: "held-out"}), question("q4", {set: "held-out", kind: "follow-up"}), question("q5")];
  const ids = (set) => chooseQuestions(questions, set).map((entry) => entry.id);
  assert.deepEqual(ids("dev"), ["q1", "q2", "q5"]);
  assert.deepEqual(ids("held-out"), ["q3", "q4"]);
  assert.deepEqual(ids("all"), ["q1", "q2", "q3", "q4", "q5"]);
  const split = [question("q1", {set: "held-out"}), question("q2", {kind: "follow-up"})];
  assert.throws(() => chooseQuestions(split, "dev", "inn.json"), /q2 in inn\.json follows q1, which is in the held-out set\. A follow-up continues the chat/);
  assert.deepEqual(chooseQuestions(split, "all").map((entry) => entry.id), ["q1", "q2"]);
  assert.throws(() => chooseQuestions([question("q1", {kind: "follow-up"})], "dev", "inn.json"), /q1 in inn\.json is a follow-up, but no question comes before it\./);
});

/** A tool result as the Runtime sends it, in a step's input. */
const ROOMS_STEP = {
  input: [{role: "tool", content: JSON.stringify({rooms: [{name: "Dune Room", rate: "$120"}, {name: "Tide Suite", rate: "$180"}]})}],
  answer: {kind: "calls", calls: [{name: "website_get_rooms", arguments: {}}]},
};

test("a result is scored with the amounts and names its turn's steps give, and keeps the turn's facts", () => {
  const rank = question("in-1");
  const turn = {reply: "The cheapest room is the Dune Room, at $120.", seconds: 4.5, timedOut: false, firstOfVisit: true, steps: [ROOMS_STEP], pageText: "", runtimeError: null};
  assert.deepEqual(resultOf("inn", rank, turn), {
    id: "in-1", site: "inn", set: "dev", language: "en", kind: "rank", message: "Message of in-1",
    reply: turn.reply, replyLanguage: "en", toolCalls: [{name: "website_get_rooms", arguments: {}}], lookups: [],
    seconds: 4.5, firstOfVisit: true, timedOut: false, runtimeError: null,
    score: "Correct", found: [["Dune Room"]], missed: [], forbiddenFound: [], unknownAmounts: [],
  });
  // Without the tool result in the steps, $120 is an amount from nowhere.
  const unknown = resultOf("inn", rank, {...turn, steps: []});
  assert.deepEqual([unknown.score, unknown.unknownAmounts], ["Wrong", ["$120"]]);
  // The Runtime's error, and the state facts of an act question from the page region.
  assert.equal(runtimeErrorOf("⚠️ The model request failed."), "The model request failed.");
  assert.equal(runtimeErrorOf("All set."), null);
  const act = question("in-2", {kind: "act", mustInclude: [["booked"]], state: {mustInclude: [["Dune Room"]], mustNotInclude: ["Tide Suite"]}});
  const booked = resultOf("inn", act, {...turn, reply: "⚠️ Network error", pageText: "Dune Room, 2 nights", steps: []});
  assert.equal(booked.runtimeError, "Network error");
  assert.deepEqual([booked.stateFound, booked.stateMissed, booked.stateForbiddenFound], [[["Dune Room"]], [], []]);
});

test("a run's start is local ISO time with its offset, and names its folder", () => {
  const date = new Date("2026-12-27T02:03:04.567Z");
  const iso = localIso(date);
  assert.match(iso, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  assert.equal(new Date(iso).getTime(), Date.parse("2026-12-27T02:03:04Z"));
  assert.equal(runName("2026-12-27T09:00:00+07:00"), "2026-12-27T09-00-00");
});

/**
 * Stand-ins for what main() uses: a machine, servers, and a chat driver that answers each
 * question with turns[id]. events records each step in order. onAsk(question, driver)
 * runs before each answer, and may throw.
 */
function stand(turns, {examples = [], onAsk = async () => {}} = {}) {
  const events = [];
  const signals = new EventEmitter();
  const driver = {
    visits: [],
    outsideRequests: [{url: "https://tracker.example.com/t", site: "inn", questionId: "in-1", method: "GET"}],
    async open(site) {
      events.push(`open ${site.id}`);
      const visit = {site: site.id, url: `http://${site.host}:${site.port}/`, downloaded: false, readySeconds: 2, warmSeconds: null, model: "Qwen3-1.7B-q4f16_1-MLC"};
      this.visits.push(visit);
      return {...visit, examples};
    },
    async ask(entry) {
      events.push(`ask ${entry.id}`);
      await onAsk(entry, driver);
      return turns[entry.id] ?? {reply: "", seconds: 1, timedOut: false, firstOfVisit: false, steps: [], pageText: "", runtimeError: null};
    },
    async close() {
      events.push("close");
    },
  };
  const use = {
    readMachine: async () => {
      events.push("machine");
      return {commit: "0123456789abcdef", power: "plugged in", gpu: {name: "RTX 3050", loadPercent: 3, temperatureC: 50, memoryMB: 700}, timesReliable: true, notes: []};
    },
    findChrome: () => "chrome",
    serve: async (sites) => {
      events.push(`serve ${sites.map((site) => site.id).join(",")}`);
      return {servers: [], stop: async () => events.push("stop")};
    },
    launchDriver: async (settings) => {
      events.push(`launch ${path.basename(settings.profile)}`);
      driver.signal = settings.signal;
      return driver;
    },
    now: () => new Date("2026-12-27T02:00:00Z"),
    signals,
    exit: (code) => events.push(`exit ${code}`),
  };
  return {events, use, signals, driver};
}

/** An out for main() that keeps the lines it prints. */
function printer() {
  const lines = [];
  return {lines, log: (line) => lines.push(line), error: (line) => lines.push(line)};
}

/** A turn that replied, with one step. */
function replied(text, fields = {}) {
  return {reply: text, seconds: 3.5, timedOut: false, firstOfVisit: false, steps: [{input: [{role: "user", content: "x"}], answer: {kind: "reply", text}}], pageText: "", runtimeError: null, ...fields};
}

test("a run asks each site's chosen questions, checks the examples, and writes results, summary, steps and report", async () => {
  const paths = await folders("full", {
    inn: [question("in-1", {message: "Which room is cheapest?"}), question("in-2", {kind: "follow-up"}), question("in-3", {set: "held-out"})],
    cafe: [question("ca-1", {mustInclude: [["Trà đá"]], mustNotInclude: []})],
  });
  const menu = {input: [{role: "tool", content: JSON.stringify({menu: [{name: "Trà đá", price: "3.000 ₫"}]})}]};
  const {events, use} = stand({
    "in-1": replied("The Dune Room is the cheapest.", {firstOfVisit: true}),
    "in-2": replied("Then the Tide Suite."),
    "ca-1": replied("Trà đá is the cheapest.", {firstOfVisit: true, steps: [menu]}),
  }, {examples: [{visitor: "which room is  cheapest?", reply: "The Dune Room."}]});
  const out = printer();
  assert.equal(await main(["--report"], {paths, out, use}), 0, out.lines.join("\n"));
  assert.deepEqual(events, ["machine", "serve inn,cafe", "launch profile", "open inn", "ask in-1", "ask in-2", "open cafe", "ask ca-1", "close", "stop"]);
  const name = runName(localIso(use.now()));
  const folder = path.join(paths.results, name);
  const {run, results} = JSON.parse(await readFile(path.join(folder, "results.json"), "utf8"));
  assert.deepEqual(results.map((result) => [result.id, result.site, result.score, result.firstOfVisit]), [
    ["in-1", "inn", "Correct", true], ["in-2", "inn", "Wrong", false], ["ca-1", "cafe", "Correct", true],
  ]);
  // Each site's examples are checked against its own questions, both sets.
  assert.deepEqual(run.examplesOverlap.map(({site, index, questionId}) => [site, index, questionId]), [["inn", 0, "in-1"]]);
  assert.deepEqual([run.model, run.commit, run.set, run.visits.length, run.outsideRequests.length], ["Qwen3-1.7B-q4f16_1-MLC", "0123456789abcdef", "dev", 2, 1]);
  const summary = await readFile(path.join(folder, "summary.md"), "utf8");
  assert.match(summary, /\*\*Invalid run\.\*\*/);
  assert.equal(await readFile(path.join(paths.reports, `${name}-dev.md`), "utf8"), summary);
  const steps = (await readFile(path.join(folder, "steps.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(steps.map((entry) => [entry.id, entry.site, entry.steps.length]), [["in-1", "inn", 1], ["in-2", "inn", 1], ["ca-1", "cafe", 1]]);
  assert.ok(out.lines.includes("[1/3] inn in-1 (dev, rank, en): Correct in 3.5 s, first of visit"), out.lines.join("\n"));
  assert.ok(out.lines.some((line) => line.startsWith("INVALID RUN")));
});

test("a run that fails midway closes Chrome, stops the servers and keeps the results it has", async () => {
  const paths = await folders("fail", {inn: [question("in-1"), question("in-2")], cafe: [question("ca-1")]});
  const {events, use} = stand({"in-1": replied("The Dune Room.")}, {
    onAsk: async (entry) => {
      if (entry.id === "in-2") {
        throw new Error("Chrome went away.");
      }
    },
  });
  const out = printer();
  assert.equal(await main(["--report"], {paths, out, use}), 1);
  assert.deepEqual(events.slice(-3), ["ask in-2", "close", "stop"]);
  const folder = path.join(paths.results, runName(localIso(use.now())));
  assert.deepEqual((await readdir(folder)).sort(), ["results.json", "steps.jsonl", "summary.md"]);
  const saved = JSON.parse(await readFile(path.join(folder, "results.json"), "utf8"));
  assert.deepEqual([saved.run.stoppedEarly, saved.results.map((result) => result.id)], ["Chrome went away.", ["in-1"]]);
  const summary = await readFile(path.join(folder, "summary.md"), "utf8");
  assert.match(summary, /\*\*Incomplete run\.\*\*/);
  assert.match(summary, /Planned questions: 3/);
  const report = await readFile(path.join(paths.reports, `${runName(localIso(use.now()))}-dev-incomplete.md`), "utf8");
  assert.equal(report, summary);
  assert.ok(out.lines.includes("Run failed: Chrome went away."), out.lines.join("\n"));
});

test("Ctrl+C stops the run and ends with 130, and a second Ctrl+C ends the process", async () => {
  const paths = await folders("stop", {inn: [question("in-1")], cafe: [question("ca-1")]});
  const {events, use, signals} = stand({}, {
    onAsk: async (entry, driver) => {
      signals.emit("SIGINT");
      signals.emit("SIGINT");
      driver.signal.throwIfAborted();
    },
  });
  const out = printer();
  assert.equal(await main([], {paths, out, use}), 130);
  assert.deepEqual(events.slice(-4), ["ask in-1", "exit 130", "close", "stop"]);
  assert.equal(signals.listenerCount("SIGINT") + signals.listenerCount("SIGTERM"), 0);
  assert.ok(out.lines.includes("Run failed: The run was stopped with Ctrl+C."), out.lines.join("\n"));
});

test("a run stops before any page opens on a taken port, before anything on a missing file, and on an old NoKey", async () => {
  const paths = await folders("stops", {inn: [question("in-1")]});
  const taken = stand({});
  taken.use.serve = async () => {
    throw new Error("Port 8090 is in use, so no site was served.");
  };
  const out = printer();
  assert.equal(await main(["--site", "inn"], {paths, out, use: taken.use}), 1);
  assert.deepEqual(taken.events, ["machine"]);
  assert.ok(out.lines.includes("Run failed: Port 8090 is in use, so no site was served."), out.lines.join("\n"));
  const missing = stand({});
  const said = printer();
  assert.equal(await main([], {paths, out: said, use: missing.use}), 1);
  assert.deepEqual(missing.events, []);
  assert.match(said.lines.join("\n"), /The site "cafe" has no questions: .*cafe\.json is missing/);
  assert.equal(await main(["--site", "nowhere"], {paths, out: printer(), use: missing.use}), 2);
  const old = stand({}, {examples: null});
  const warned = printer();
  assert.equal(await main(["--site", "inn"], {paths, out: warned, use: old.use}), 1);
  assert.deepEqual(old.events.slice(-3), ["open inn", "close", "stop"]);
  assert.match(warned.lines.join("\n"), /has no NoKey\.examples, so its examples cannot be checked/);
});


test("local generation deadlines are counted as timeouts instead of successful unsure replies", () => {
  const q = question("deadline");
  const scored = resultOf("inn", q, replied("I could not confirm the result within the time limit.", {
    seconds: 80, steps: [{input: [], kind: "error", guard: "turn-timeout"}],
  }));
  assert.equal(scored.timedOut, true);
  assert.notEqual(scored.score, "Correct");
});
