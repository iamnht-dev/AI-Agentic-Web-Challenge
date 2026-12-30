// Checks eval/src/chat-driver.mjs without Chrome: the request filter, finding Chrome, and
// ChatDriver's visits and turns, driven through a stand-in page and a clock that moves
// only when the driver waits, so a 120-second timeout takes no time.
// Run: npm test, or node --test eval/tests/chat-driver.test.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { ChatDriver, chromePaths, findChrome, isDownloadHost, isOutside, newReplies } from "../src/chat-driver.mjs";

/** The chat selectors; the stand-in page only compares them. */
const CHAT = {input: "#in", send: "#send", newChat: "#new", replies: ".bot", busy: ".busy", confirm: "#yes", recommendedModel: "#model"};

/** A site, as sites.json gives it. */
const SITE = {id: "inn", host: "127.0.0.1", port: 8090, launcher: "#launcher", region: "#cart"};
const URL_OF_SITE = "http://127.0.0.1:8090/";

/** A clock that moves only when the driver sleeps. */
function fakeClock() {
  const clock = {time: 0, now: () => clock.time, sleep: async (ms) => {
    clock.time += ms;
  }};
  return clock;
}

/**
 * A stand-in for ChatPage: a chat whose turns end as answers says, by message text. An
 * answer is {reply, ms, never, dialog, requests}: its reply, shown ms after Send; never,
 * for a turn that does not end; dialog, for a turn that waits for its confirmation
 * dialog; and the requests the page sends meanwhile. nokey lists what nokey() gives in
 * turn, the last one again and again.
 */
class FakePage {
  constructor(clock, {answers = {}, nokey = [{}], examples = [], region = "1 × Dune Room"} = {}) {
    Object.assign(this, {clock, answers, states: [...nokey], examplesValue: examples, region});
    this.calls = [];
    this.sent = [];
    this.steps = [];
    this.onRequest = () => {};
    this.reset();
  }

  reset() {
    this.replies = ["Welcome!"];
    this.turn = null;
  }

  async goto(url) {
    this.calls.push(`goto ${url}`);
    this.reset();
    this.steps = [];
  }

  async openChat(launcher) {
    this.calls.push(`openChat ${launcher}`);
  }

  async click(selector) {
    this.calls.push(`click ${selector}`);
    if (selector === CHAT.newChat) {
      this.reset();
    } else if (selector === CHAT.confirm) {
      this.close("Booked: Dune Room.");
    }
    return true;
  }

  async decline() {
    this.calls.push("decline");
    this.close("Nothing was booked.");
    return true;
  }

  close(reply) {
    Object.assign(this.turn, {dialog: false, reply, endsAt: this.clock.now() + 100});
  }

  async nokey() {
    const state = this.states.length > 1 ? this.states.shift() : this.states[0];
    return {installed: true, state: "ready", warmSeconds: null, offer: false, lastState: "ready", stateAge: 5000, text: "", model: "Qwen3-1.7B-q4f16_1-MLC", ...state};
  }

  async examples() {
    return this.examplesValue;
  }

  async send(text) {
    this.sent.push(text);
    const answer = this.answers[text] ?? {};
    const at = this.clock.now();
    this.turn = {text, at, startsAt: at + 5, endsAt: answer.never || answer.dialog ? Infinity : at + (answer.ms ?? 1000), reply: answer.reply ?? `Reply to ${text}`, dialog: answer.dialog === true, done: false};
    for (const url of answer.requests ?? []) {
      this.onRequest({url, method: "GET"});
    }
    return at;
  }

  async snapshot(since) {
    const now = this.clock.now();
    const turn = this.turn;
    if (turn !== null && !turn.done && now >= turn.endsAt) {
      turn.done = true;
      this.replies.push(turn.reply);
      this.steps.push({input: [{role: "user", content: turn.text}], answer: {kind: "reply", text: turn.reply}});
    }
    const startedAt = turn !== null && turn.at >= since && now >= turn.startsAt ? turn.startsAt : null;
    return {
      busy: turn !== null && !turn.done && now >= turn.startsAt,
      startedAt,
      endedAt: startedAt !== null && turn.done ? turn.endsAt : null,
      replies: [...this.replies],
      review: turn !== null && turn.dialog && now >= turn.startsAt + 50,
      steps: this.steps.length,
    };
  }

  async stepsFrom(index) {
    return this.steps.slice(index);
  }

  async regionText() {
    return this.region;
  }
}

/** A driver on a stand-in page, which passes its requests to the driver. */
function driverFor(options) {
  const clock = fakeClock();
  const page = new FakePage(clock, options);
  const driver = new ChatDriver({page, chat: CHAT, clock});
  page.onRequest = (request) => driver.request(request);
  return {clock, page, driver};
}

test("a request counts as outside unless it goes to the site's own host or the model download host", () => {
  for (const host of ["huggingface.co", "cdn-lfs.huggingface.co", "hf.co", "cas-bridge.xethub.hf.co", "raw.githubusercontent.com", "HF.CO."]) {
    assert.ok(isDownloadHost(host), host);
  }
  for (const host of ["github.com", "nothuggingface.co", "huggingface.co.example.com", "githubusercontent.com"]) {
    assert.ok(!isDownloadHost(host), host);
  }
  assert.equal(isOutside("http://127.0.0.1:8090/nokey/boot.js", URL_OF_SITE), false);
  assert.equal(isOutside("http://127.0.0.1:8080/", URL_OF_SITE), true, "another site on the same address");
  assert.equal(isOutside("http://localhost:8090/", URL_OF_SITE), true, "another host name");
  assert.equal(isOutside("https://huggingface.co/mlc-ai/model/resolve/main/params.bin", URL_OF_SITE), false);
  assert.equal(isOutside("https://fonts.example.com/a.woff2", URL_OF_SITE), true);
  for (const url of ["data:text/plain,hi", "blob:http://127.0.0.1:8090/1", "chrome-extension://abc/x.js", "not a url"]) {
    assert.equal(isOutside(url, URL_OF_SITE), false, url);
  }
  assert.equal(isOutside("http://[::1]:8083/js/app.js", "http://[::1]:8083/"), false);
});

test("Chrome comes from CHROME_PATH, or else the first usual path that exists, and a miss names the paths tried", () => {
  const env = {PROGRAMFILES: "C:\\Programs", "PROGRAMFILES(X86)": "C:\\Programs (x86)", LOCALAPPDATA: "C:\\Users\\Mai\\AppData\\Local"};
  const paths = chromePaths(env, "win32");
  assert.deepEqual(paths, [
    "C:\\Programs\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Programs (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.win32.join(env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
  ]);
  assert.equal(findChrome({env, platform: "win32", exists: (file) => file === paths[2]}), paths[2]);
  assert.equal(findChrome({env: {...env, CHROME_PATH: "D:\\Chrome\\chrome.exe"}, platform: "win32", exists: () => true}), "D:\\Chrome\\chrome.exe");
  assert.throws(() => findChrome({env: {CHROME_PATH: "/opt/none/chrome"}, platform: "linux", exists: () => false}),
    (error) => error.message.includes("CHROME_PATH names /opt/none/chrome") && error.tried.length === 1);
  const linux = chromePaths({}, "linux");
  assert.throws(() => findChrome({env: {}, platform: "linux", exists: () => false}),
    (error) => linux.every((file) => error.message.includes(file)) && /set CHROME_PATH/.test(error.message));
});

test("opening a site accepts the download offer and waits until NoKey has settled", async () => {
  const {driver, page} = driverFor({
    nokey: [{installed: false}, {state: "offer", offer: true}, {state: "loading", lastState: "loading"}, {state: "ready", stateAge: 0}, {state: "ready", stateAge: 3000}],
    examples: [{visitor: "One iced tea"}],
  });
  const visit = await driver.open(SITE);
  assert.deepEqual(page.calls, [`goto ${URL_OF_SITE}`, "openChat #launcher", "click #model"]);
  const expected = {site: "inn", url: URL_OF_SITE, downloaded: true, readySeconds: 0.8, warmSeconds: null, model: "Qwen3-1.7B-q4f16_1-MLC"};
  assert.deepEqual(visit, {...expected, examples: [{visitor: "One iced tea"}]});
  assert.deepEqual(driver.visits, [expected]);
  // A site whose warmup reads ahead is ready once NoKey.warmSeconds is set.
  const warm = driverFor({nokey: [{state: "warming", lastState: "warming", stateAge: 9000}, {state: "ready", warmSeconds: 4.2, stateAge: 0}]});
  const read = await warm.driver.open({...SITE, launcher: null});
  assert.deepEqual([read.downloaded, read.warmSeconds, read.readySeconds], [false, 4.2, 0.2]);
  assert.deepEqual(warm.page.calls, [`goto ${URL_OF_SITE}`, "openChat null"]);
});

test("a visit stops, naming why, when NoKey cannot answer or is not installed", async () => {
  const stuck = driverFor({nokey: [{state: "loading"}, {state: "unsupported", text: "This browser has no WebGPU."}]});
  await assert.rejects(stuck.driver.open(SITE), /NoKey cannot answer on http:\/\/127\.0\.0\.1:8090\/: its state is unsupported, "This browser has no WebGPU\."/);
  const missing = driverFor({nokey: [{installed: false}]});
  await assert.rejects(missing.driver.open(SITE), /NoKey is not installed on http:\/\/127\.0\.0\.1:8090\/: there is no window\.NoKey 30 s after/);
  await assert.rejects(driverFor().driver.ask({id: "q", kind: "rule", message: "Hi"}), /Open a site before/);
});

test("a question starts a new chat, sends its before messages first, and keeps only its message's steps", async () => {
  const {driver, page} = driverFor({answers: {"Which room is cheapest?": {reply: "The Dune Room, $120.", ms: 1234}}});
  await driver.open(SITE);
  page.calls.length = 0;
  const turn = await driver.ask({id: "q1", kind: "rank", before: ["Hello", "We are two"], message: "Which room is cheapest?"});
  assert.deepEqual(page.sent, ["Hello", "We are two", "Which room is cheapest?"]);
  assert.deepEqual(page.calls, ["click #new"]);
  assert.deepEqual(turn, {
    reply: "The Dune Room, $120.",
    seconds: 1.23,
    timedOut: false,
    steps: [{input: [{role: "user", content: "Which room is cheapest?"}], answer: {kind: "reply", text: "The Dune Room, $120."}}],
    pageText: "1 × Dune Room",
    runtimeError: null,
    firstOfVisit: true,
  });
  // A follow-up continues the same chat: no new chat, and only its own reply.
  const next = await driver.ask({id: "q2", kind: "follow-up", message: "And for three nights?"});
  assert.deepEqual(page.calls, ["click #new"]);
  assert.equal(next.reply, "Reply to And for three nights?");
  assert.equal(next.firstOfVisit, false);
  assert.equal(next.steps.length, 1);
  assert.equal(newReplies(["Welcome!"], ["Welcome!", "", "One", "Two"]), "One\n\nTwo");
});

test("an act question confirms the site's dialog, and any other kind declines it", async () => {
  const {driver, page} = driverFor({answers: {"Book the Dune Room": {dialog: true}}});
  await driver.open(SITE);
  const act = await driver.ask({id: "a1", kind: "act", message: "Book the Dune Room"});
  assert.equal(act.reply, "Booked: Dune Room.");
  assert.ok(page.calls.includes("click #yes") && !page.calls.includes("decline"), page.calls.join(", "));
  const rule = await driver.ask({id: "r1", kind: "rule", message: "Book the Dune Room"});
  assert.equal(rule.reply, "Nothing was booked.");
  assert.equal(page.calls.filter((call) => call === "click #yes").length, 1);
  assert.ok(page.calls.includes("decline"));
});

test("a turn times out after 120 s, the next question opens the page again, and outside requests keep their question", async () => {
  const requests = ["https://tracker.example.com/t", "https://huggingface.co/model.bin", "http://127.0.0.1:8090/api/state"];
  const {driver, page} = driverFor({answers: {"Which rooms allow dogs?": {never: true, requests}}});
  await driver.open(SITE);
  const hung = await driver.ask({id: "h1", kind: "filter", message: "Which rooms allow dogs?"});
  assert.deepEqual([hung.timedOut, hung.seconds, hung.reply], [true, 120, ""]);
  driver.request({url: "https://cdn.example.org/font.woff2", method: "GET"});
  const after = await driver.ask({id: "h2", kind: "filter", message: "Which rooms have a sea view?"});
  assert.deepEqual([after.timedOut, after.firstOfVisit], [false, true]);
  assert.equal(page.calls.filter((call) => call.startsWith("goto")).length, 2);
  assert.equal(driver.visits.length, 2);
  assert.deepEqual(driver.outsideRequests, [
    {url: "https://tracker.example.com/t", site: "inn", questionId: "h1", method: "GET"},
    {url: "https://cdn.example.org/font.woff2", site: "inn", questionId: null, method: "GET"},
  ]);
});

test("a before message that times out leaves the question unsent", async () => {
  const {driver, page} = driverFor({answers: {Hello: {never: true}}});
  await driver.open(SITE);
  const turn = await driver.ask({id: "b1", kind: "rank", before: ["Hello"], message: "Which room is cheapest?"});
  assert.deepEqual(page.sent, ["Hello"]);
  assert.deepEqual([turn.timedOut, turn.seconds, turn.reply, turn.steps], [true, 120, "", []]);
  assert.match(turn.runtimeError, /The earlier message "Hello" had no reply within 120 s, so the question was not sent\./);
});


test("runtime timeout warnings invalidate follow-ups and reopen for independent questions", async () => {
  const warning = "⚠️ The agents did not finish within the 90 seconds each message gets. Try again.";
  const {driver, page} = driverFor({answers: {Slow: {reply: warning, ms: 90000}}});
  await driver.open(SITE);
  const slow = await driver.ask({id: "slow", kind: "act", message: "Slow"});
  assert.equal(slow.timedOut, true);
  assert.equal(slow.seconds, 90);
  const follow = await driver.ask({id: "follow", kind: "follow-up", message: "And the total?"});
  assert.equal(follow.timedOut, true);
  assert.match(follow.runtimeError, /Follow-up not sent/);
  assert.deepEqual(page.sent, ["Slow"]);
  const independent = await driver.ask({id: "next", kind: "rule", message: "Hours?"});
  assert.equal(independent.timedOut, false);
  assert.equal(independent.firstOfVisit, true);
  assert.equal(page.calls.filter(call => call.startsWith("goto")).length, 2);
});

test("a runtime timeout in setup also leaves the actual question unsent", async () => {
  const {driver, page} = driverFor({answers: {Setup: {reply: "⚠ The agents did not finish within the 90 seconds each message gets.", ms: 90000}}});
  await driver.open(SITE);
  const result = await driver.ask({id: "q", kind: "rank", before: ["Setup"], message: "And the total?"});
  assert.equal(result.timedOut, true);
  assert.match(result.runtimeError, /question was not sent/);
  assert.deepEqual(page.sent, ["Setup"]);
});
