// Drives a site's own chat in Chrome as a visitor would, with NoKey answering
// (Requirement 8.1), and keeps the requests the page sends to other hosts (8.12).
//
// Usage, in run.mjs:
//   const driver = await ChatDriver.launch({chat, profile});  chat: the selectors of sites.json
//   const visit = await driver.open(site);    NoKey is ready; visit.examples is NoKey.examples
//   const turn = await driver.ask(question);  one question of eval/questions/<site>.json
//   driver.outsideRequests, driver.visits; await driver.close();
//
// Chrome runs with a window, from CHROME_PATH or the usual install paths, on its own
// profile, eval/work/chrome-profile, which keeps the model between runs: one copy per
// site, since each origin keeps its own.
//
// Opening a site: load its page, click its chat launcher if it has one, accept the model
// NoKey recommends when it offers a download (the visit records it), and wait until
// NoKey is ready and its warmup is over: NoKey.warmSeconds is set, or the state has
// stayed ready for TIMING.settleMs, as on a site with nothing to read ahead.
//
// Asking a question:
// - A new chat (the New chat button), unless its kind is follow-up: a follow-up continues
//   the chat of the question asked just before it.
// - Its before messages, each once the turn before has ended, then its message, timed from
//   the click on Send until the turn ends: the chat is not busy and shows the reply. So a
//   follow-up's chat is the previous question's, then its before messages, then its message.
// - The site's dialog that asks to confirm an irreversible action is confirmed for an act
//   question, in its before turns too, and declined for any other kind.
// - A turn that has not ended after TIMING.turnMs times out, and the next question opens
//   the page again. The turn gives the new replies, the NoKey.steps entries its message
//   added, and the visible text of the site's region, which shows what an act changed.
//
// ChatPage runs each step in the page. ChatDriver holds the logic, which tests drive with
// a stand-in page and clock, with neither Chrome nor a GPU.
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { siteUrl } from "./serve.mjs";

/**
 * Milliseconds a turn may take (turnMs); a page may take to load the model and read ahead
 * (readyMs), to install NoKey once loaded (installMs) and to show its chat (chatMs); NoKey
 * must stay ready, with no warmup, before questions start (settleMs); between looks (pollMs).
 */
export const TIMING = Object.freeze({turnMs: 120000, readyMs: 30 * 60 * 1000, installMs: 30000, chatMs: 30000, settleMs: 3000, pollMs: 200});

/**
 * The model download hosts: Hugging Face, with subdomains such as cdn-lfs.huggingface.co
 * and cas-bridge.xethub.hf.co, and GitHub's raw file host, for WebLLM's model library.
 */
export const DOWNLOAD_HOSTS = Object.freeze(["huggingface.co", "hf.co", "raw.githubusercontent.com"]);

/** NoKey's states in which it will not answer, so a visit cannot go on. */
const STUCK_STATES = new Set(["unsupported", "error", "declined"]);

/** Whether a URL's hostname is one of DOWNLOAD_HOSTS, or a subdomain of huggingface.co or hf.co. */
export function isDownloadHost(hostname) {
  const host = String(hostname ?? "").toLowerCase().replace(/\.$/, "");
  return DOWNLOAD_HOSTS.includes(host) || ["huggingface.co", "hf.co"].some((domain) => host.endsWith(`.${domain}`));
}

/**
 * Whether a request to url goes to a host other than the site's own, at the address site
 * such as "http://localhost:8081/", and the model download host (Requirement 8.12). The
 * own host includes the port, so another site on the same address counts. Only http and
 * https count: data:, blob: and the browser's own schemes reach no host.
 */
export function isOutside(url, site) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  const web = target.protocol === "http:" || target.protocol === "https:";
  return web && target.host !== new URL(site).host && !isDownloadHost(target.hostname);
}

/** The paths where Chrome is usually installed, most usual first; env names Windows' program folders. */
export function chromePaths(env = process.env, platform = process.platform) {
  if (platform === "win32") {
    return [env.PROGRAMFILES ?? "C:\\Program Files", env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", env.LOCALAPPDATA]
      .filter(Boolean).map((folder) => path.win32.join(folder, "Google", "Chrome", "Application", "chrome.exe"));
  }
  if (platform === "darwin") {
    return ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  }
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];
}

/**
 * Find Chrome's program file: CHROME_PATH when it is set, or else the first of
 * chromePaths() that exists. options: {env, platform, exists}, exists(file) as existsSync.
 *
 * :raises Error: When CHROME_PATH names a missing file, or no usual path exists. The
 *   message names the paths tried, and its tried field lists them.
 */
export function findChrome({env = process.env, platform = process.platform, exists = existsSync} = {}) {
  const given = env.CHROME_PATH?.trim();
  const tried = given ? [given] : chromePaths(env, platform);
  const found = tried.find((file) => exists(file));
  if (found !== undefined) {
    return found;
  }
  const error = new Error(given
    ? `CHROME_PATH names ${given}, which does not exist. Set it to Chrome's program file.`
    : ["Chrome was not found. These paths were tried:", ...tried.map((file) => `  ${file}`), "Install Chrome, or set CHROME_PATH to its program file."].join("\n"));
  error.tried = tried;
  throw error;
}

/**
 * The clock a driver reads and waits with: real time. sleep(ms, signal) rejects with the
 * signal's reason when the run is stopped. Tests give their own clock.
 */
export const REAL_CLOCK = Object.freeze({
  now: () => performance.now(),
  sleep: (ms, signal) => delay(ms, undefined, signal ? {signal} : undefined),
});

// ----- In the page ----------------------------------------------------------------------

/**
 * What the driver adds to each page before its own scripts: a log of NoKey's nokey:state
 * events, and of when the busy selector started and stopped matching, read each time the
 * page changes. It only listens. It runs in the page, so it uses nothing else.
 */
function watchPage(busy) {
  const log = {model: null, state: null, text: "", stateAt: 0, busy: false, starts: [], ends: []};
  Object.defineProperty(window, "__nokeyEval", {value: log});
  window.addEventListener("nokey:state", (event) => {
    const detail = event.detail ?? {};
    log.model = detail.model ?? log.model;
    log.state = detail.state ?? null;
    log.text = String(detail.text ?? "");
    log.stateAt = performance.now();
  });
  new MutationObserver(() => {
    const now = document.querySelector(busy) !== null;
    if (now !== log.busy) {
      log.busy = now;
      const times = now ? log.starts : log.ends;
      times.push(performance.now());
      times.splice(0, Math.max(0, times.length - 20));
    }
  }).observe(document, {attributes: true, childList: true, subtree: true});
}

/** One Chrome tab. Each method runs one short script in the page, through the chat selectors. */
class ChatPage {
  constructor(page, chat) {
    Object.assign(this, {page, chat});
  }

  /** Take the first tab, watch its pages with watchPage(), and pass each request to onRequest({url, method}). */
  static async create(browser, chat, onRequest) {
    const [first] = await browser.pages();
    const page = first ?? await browser.newPage();
    await page.evaluateOnNewDocument(watchPage, chat.busy);
    page.on("request", (request) => onRequest({url: request.url(), method: request.method()}));
    // A page's alert() or confirm() would stop it until someone answers.
    page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
    return new ChatPage(page, chat);
  }

  async goto(url) {
    await this.page.goto(url, {waitUntil: "load", timeout: 60000});
  }

  /** Click the launcher, when there is one, then wait until the message input shows. */
  async openChat(launcher, ms) {
    if (launcher) {
      await this.page.waitForSelector(launcher, {timeout: ms});
      await this.click(launcher);
    }
    await this.page.waitForSelector(this.chat.input, {visible: true, timeout: ms});
  }

  /** Click the element a selector matches. :return: False when there is none. */
  click(selector) {
    return this.page.evaluate((target) => {
      const element = document.querySelector(target);
      element?.click();
      return element !== null;
    }, selector);
  }

  /**
   * Where NoKey is: {installed, state, warmSeconds, offer, lastState, stateAge, text,
   * model}. offer is whether its download offer shows; lastState, text and model come from
   * its last nokey:state event, stateAge milliseconds ago, or null before the first.
   */
  nokey() {
    return this.page.evaluate((offer) => {
      const log = window.__nokeyEval;
      return {
        installed: window.NoKey !== undefined,
        state: window.NoKey?.state ?? null,
        warmSeconds: window.NoKey?.warmSeconds ?? null,
        offer: document.querySelector(offer) !== null,
        lastState: log?.state ?? null,
        stateAge: log && log.stateAt > 0 ? performance.now() - log.stateAt : null,
        text: log?.text ?? "",
        model: log?.model ?? null,
      };
    }, this.chat.recommendedModel);
  }

  /** NoKey.examples, or null when this copy of NoKey has no such field. */
  examples() {
    return this.page.evaluate(() => (window.NoKey && "examples" in window.NoKey ? window.NoKey.examples : null));
  }

  /**
   * Put a message in the chat's input and click Send, as the site's suggestions do.
   *
   * :return: The page's clock, performance.now(), at the click, or null when the chat has
   *   no input or no Send button.
   */
  send(text) {
    return this.page.evaluate((input, send, message) => {
      const field = document.querySelector(input);
      const button = document.querySelector(send);
      if (!field || !button) {
        return null;
      }
      field.focus();
      field.value = message;
      field.dispatchEvent(new Event("input", {bubbles: true}));
      const at = performance.now();
      button.click();
      return at;
    }, this.chat.input, this.chat.send, text);
  }

  /**
   * How the chat is: {busy, startedAt, endedAt, replies, review, steps}. busy is whether a
   * turn runs; startedAt is when the first turn after since (a time on the page's clock)
   * started, and endedAt when it then ended, or null; replies holds each reply's text;
   * review is whether a confirmation dialog shows; steps is NoKey.steps' length.
   */
  snapshot(since) {
    return this.page.evaluate((chat, after) => {
      const log = window.__nokeyEval;
      const startedAt = log?.starts.find((at) => at >= after) ?? null;
      return {
        busy: document.querySelector(chat.busy) !== null,
        startedAt,
        endedAt: startedAt === null ? null : log.ends.find((at) => at >= startedAt) ?? null,
        replies: [...document.querySelectorAll(chat.replies)].map((element) => element.innerText.trim()),
        review: document.querySelector(chat.confirm) !== null,
        steps: window.NoKey?.steps?.length ?? 0,
      };
    }, this.chat, since);
  }

  /** Close the confirmation dialog without confirming, which declines the action. */
  decline() {
    return this.page.evaluate((confirm) => {
      const dialog = document.querySelector(confirm)?.closest("dialog");
      dialog?.close();
      return Boolean(dialog);
    }, this.chat.confirm);
  }

  /** The NoKey.steps entries from an index on, as plain JSON. */
  stepsFrom(index) {
    return this.page.evaluate((from) => JSON.parse(JSON.stringify((window.NoKey?.steps ?? []).slice(from))), index);
  }

  /** The visible text of each shown element a selector matches, one per line. */
  regionText(region) {
    return this.page.evaluate((selector) => [...document.querySelectorAll(selector)]
      .filter((element) => (element.checkVisibility ? element.checkVisibility() : element.getClientRects().length > 0))
      .map((element) => element.innerText.trim())
      .filter((text) => text !== "")
      .join("\n"), region);
  }
}

// ----- The driver -----------------------------------------------------------------------

/**
 * Asks questions through a site's own chat, one site at a time.
 */
export class ChatDriver {
  /**
   * :param options: a ChatPage or a stand-in with its methods; the chat selectors; {now,
   *   sleep}; values that replace TIMING's; an AbortSignal that stops every wait; and an
   *   async function that closes the browser.
   */
  constructor({page, chat, clock = REAL_CLOCK, timing = {}, signal, close = async () => {}}) {
    Object.assign(this, {page, chat, clock, signal, closeBrowser: close, closing: null});
    this.timing = {...TIMING, ...timing};
    // The site open now, its address, its visit, and the id of the question being asked.
    Object.assign(this, {site: null, url: null, visit: null, asking: null});
    /** Each request to another host: {url, site, questionId, method}, questionId null between questions. */
    this.outsideRequests = [];
    /** Each visit, in order: {site, url, downloaded, readySeconds, warmSeconds, model}. */
    this.visits = [];
  }

  /**
   * Start Chrome with a window on its profile, made when missing, and take its first tab.
   * chromePath is findChrome()'s by default, which throws when there is none, and launch
   * is puppeteer-core's launch().
   */
  static async launch({chat, profile, chromePath, launch, signal, timing}) {
    const executablePath = chromePath ?? findChrome();
    const start = launch ?? (await import("puppeteer-core")).default.launch;
    await mkdir(profile, {recursive: true});
    const browser = await start({
      executablePath,
      headless: false,
      userDataDir: profile,
      defaultViewport: null,
      // Chrome runs as a visitor's does, with the component updates Puppeteer turns off.
      ignoreDefaultArgs: ["--disable-component-update"],
      args: ["--window-size=1280,900"],
      // run.mjs stops the run on Ctrl+C itself: it writes what it has, then closes Chrome.
      handleSIGINT: false,
      handleSIGTERM: false,
    });
    let driver = null;
    try {
      const page = await ChatPage.create(browser, chat, (request) => driver?.request(request));
      driver = new ChatDriver({page, chat, signal, timing, close: () => browser.close()});
    } catch (error) {
      await browser.close();
      throw error;
    }
    return driver;
  }

  /** Keep a request, {url, method}, when it goes to another host. */
  request({url, method}) {
    if (this.url !== null && isOutside(url, this.url)) {
      this.outsideRequests.push({url, site: this.site.id, questionId: this.asking, method});
    }
  }

  /**
   * Open a site of sites.json and wait until NoKey can answer.
   *
   * :return: {site, url, downloaded, readySeconds, warmSeconds, model, examples}, examples
   *   being NoKey.examples, or null when the page's NoKey has no such field.
   * :raises Error: When the page shows no chat or has no NoKey, or NoKey cannot answer or
   *   is not ready within TIMING.readyMs.
   */
  async open(site) {
    Object.assign(this, {site, url: siteUrl(site), visit: null, asking: null});
    const started = this.clock.now();
    await this.page.goto(this.url);
    try {
      await this.page.openChat(site.launcher, this.timing.chatMs);
    } catch (error) {
      const parts = site.launcher ? `its launcher ${site.launcher}, then its message input ${this.chat.input}` : `its message input ${this.chat.input}`;
      throw new Error(`The chat of ${this.url} did not show ${parts} within ${this.timing.chatMs / 1000} s: ${error.message}`);
    }
    const {downloaded, nokey} = await this.ready(started);
    const visit = {site: site.id, url: this.url, downloaded, readySeconds: seconds(this.clock.now() - started), warmSeconds: nokey.warmSeconds, model: nokey.model};
    this.visits.push(visit);
    const examples = await this.page.examples();
    this.visit = {questions: 0, stale: false};
    return {...visit, examples};
  }

  /**
   * Wait until NoKey can answer, accepting its download offer when it shows. started is
   * when the visit started. :return: {downloaded, nokey}, nokey the last ChatPage.nokey().
   */
  async ready(started) {
    const {installMs, readyMs, settleMs, pollMs} = this.timing;
    const loaded = this.clock.now();
    let downloaded = false;
    for (;;) {
      const nokey = await this.page.nokey();
      const state = `its state is ${nokey.state}${nokey.text ? `, "${nokey.text}"` : ""}`;
      if (!nokey.installed) {
        if (this.clock.now() - loaded >= installMs) {
          throw new Error(`NoKey is not installed on ${this.url}: there is no window.NoKey ${installMs / 1000} s after the page loaded. The page must load nokey/boot.js before its own scripts.`);
        }
      } else if (nokey.offer) {
        downloaded = (await this.page.click(this.chat.recommendedModel)) || downloaded;
      } else if (STUCK_STATES.has(nokey.state)) {
        throw new Error(`NoKey cannot answer on ${this.url}: ${state}.`);
      } else if (nokey.state === "ready" && (nokey.warmSeconds !== null || (nokey.lastState === "ready" && nokey.stateAge >= settleMs))) {
        return {downloaded, nokey};
      }
      if (this.clock.now() - started >= readyMs) {
        throw new Error(`NoKey on ${this.url} was not ready within ${readyMs / 60000} minutes: ${state}.`);
      }
      await this.clock.sleep(pollMs, this.signal);
    }
  }

  /**
   * Ask one question of eval/questions/<site>.json, as the file's header says.
   *
   * :return: {reply, seconds, timedOut, firstOfVisit, steps, pageText, runtimeError}, as
   *   turn() gives them, with the NoKey.steps entries the message added and the region's
   *   visible text. When a before message times out, the question is not sent: timedOut
   *   is true, the reply is empty and runtimeError says so.
   */
  async ask(question) {
    if (this.visit === null) {
      throw new Error("Open a site before asking a question.");
    }
    if (this.visit.stale) {
      if (question.kind === "follow-up") {
        return {reply: "", seconds: 0, timedOut: true, steps: [], pageText: "", firstOfVisit: false,
          runtimeError: "Follow-up not sent: the previous turn timed out and its conversation is unavailable."};
      }
      await this.open(this.site);
    }
    const confirm = question.kind === "act";
    const firstOfVisit = this.visit.questions === 0;
    this.visit.questions += 1;
    this.asking = question.id;
    let turn = null;
    try {
      if (question.kind !== "follow-up" && !(await this.page.click(this.chat.newChat))) {
        throw new Error(`The chat of ${this.url} has no New chat button, ${this.chat.newChat}.`);
      }
      for (const text of question.before ?? []) {
        const earlier = await this.turn(text, confirm);
        if (earlier.timedOut) {
          const runtimeError = `The earlier message ${JSON.stringify(text)} had no reply within ${this.timing.turnMs / 1000} s, so the question was not sent.`;
          turn = {reply: "", seconds: earlier.seconds, timedOut: true, steps: [], pageText: "", runtimeError};
          break;
        }
      }
      if (turn === null) {
        const asked = await this.turn(question.message, confirm);
        const steps = await this.page.stepsFrom(asked.fromStep);
        const pageText = await this.page.regionText(this.site.region);
        turn = {reply: asked.reply, seconds: asked.seconds, timedOut: asked.timedOut, steps, pageText, runtimeError: null};
      }
    } finally {
      this.asking = null;
    }
    // A turn that timed out may still run, so the next question opens the page again.
    this.visit.stale = turn.timedOut;
    return {...turn, firstOfVisit};
  }

  /**
   * Send one message and wait until its turn ends, or TIMING.turnMs has passed,
   * confirming (confirm true) or declining a confirmation dialog that shows meanwhile.
   *
   * :return: {reply, seconds, timedOut, fromStep}: the new replies, joined by a blank line;
   *   the seconds from the click on Send to the turn's end, on the page's clock, or those
   *   waited when it timed out; and NoKey.steps' length before the message.
   * :raises Error: When the chat has no input or Send button, or stays busy before it.
   */
  async turn(text, confirm) {
    const {pollMs, turnMs} = this.timing;
    const idle = this.clock.now();
    let before = await this.page.snapshot(0);
    while (before.busy) {
      if (this.clock.now() - idle >= turnMs) {
        throw new Error(`The chat of ${this.url} stayed busy for ${turnMs / 1000} s, so no message could be sent.`);
      }
      await this.clock.sleep(pollMs, this.signal);
      before = await this.page.snapshot(0);
    }
    const sentAt = await this.page.send(text);
    if (sentAt === null) {
      throw new Error(`The chat of ${this.url} has no message input, ${this.chat.input}, or no Send button, ${this.chat.send}.`);
    }
    const started = this.clock.now();
    for (;;) {
      await this.clock.sleep(pollMs, this.signal);
      const now = await this.page.snapshot(sentAt);
      const reply = newReplies(before.replies, now.replies);
      if (now.review) {
        await (confirm ? this.page.click(this.chat.confirm) : this.page.decline());
      } else if (now.startedAt !== null && now.endedAt !== null && !now.busy) {
        return {reply, seconds: seconds(now.endedAt - sentAt), timedOut: /^⚠(?:\uFE0F)?\s*The agents did not finish within the \d+(?:\.\d+)? seconds each message gets\./u.test(reply), fromStep: before.steps};
      }
      const waited = this.clock.now() - started;
      if (waited >= turnMs) {
        return {reply, seconds: seconds(waited), timedOut: true, fromStep: before.steps};
      }
    }
  }

  /** Close the browser, once: a second call returns the first call's promise. */
  close() {
    this.closing ??= this.closeBrowser();
    return this.closing;
  }
}

/** Milliseconds as seconds, to the hundredth. */
function seconds(ms) {
  return Math.round(ms / 10) / 100;
}

/** The replies after the ones the chat had before a turn, joined by a blank line, or "". */
export function newReplies(before, after) {
  return after.slice(before.length).filter((text) => text !== "").join("\n\n");
}
