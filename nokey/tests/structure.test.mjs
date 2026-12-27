// Checks NoKey's layout and the rules its code keeps (Requirements 1.1, 2.3, 9.6 and
// 10.1 to 10.4): files under 500 lines, a folder for each concern under src/, no
// browser globals in the modules Node tests import, a Demo_Site that loads NoKey only
// through nokey.js or boot.js, no settle hook, no table of question wording, and models
// under 1 GB. When agentic-web/ is here, the Demo_Site's runtime must be the skill's.
// The scans read code, not comments or literals: see source-scan.mjs.
// Run: npm test, or node --test nokey/tests/structure.test.mjs
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MODELS } from "../src/engine/models.js";
import { SourceScan } from "./source-scan.mjs";

/**
 * The repository, NoKey, the Demo_Site, and the skill's runtime, which only a local
 * clone of the challenge repository in agentic-web/ holds.
 */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const NOKEY = path.join(ROOT, "nokey");
const SITE = path.join(ROOT, "com-tam_agentified");
const SKILL_RUNTIME = path.join(ROOT, "agentic-web", "skills", "agentify-website", "runtime");

/**
 * The concern folders under src/.
 */
const FOLDERS = ["core", "engine", "grounding", "prompt", "protocol", "ui"];

/**
 * Folders a later task adds, which may be missing until then. Remove grounding from
 * this list when task 6.1 adds src/grounding/.
 */
const PLANNED = {grounding: "task 6.1 adds src/grounding/"};

/**
 * The folders whose modules must load in Node, with no browser APIs.
 */
const PURE = ["prompt", "grounding", "protocol"];

/**
 * The only NoKey files a site may load: the public interface and the Drop_In_Installer.
 */
const PUBLIC = ["nokey.js", "boot.js"];

/**
 * The most lines a file may have.
 */
const MAX_LINES = 499;

/**
 * Every file under a folder.
 *
 * :param folder: The folder.
 * :param skip: Folders under it to leave out, as relative paths with forward slashes.
 * :return: The files' paths relative to the folder, with forward slashes, sorted.
 */
async function filesIn(folder, skip = []) {
  const files = [];
  for (const name of await readdir(folder, {recursive: true})) {
    const file = name.split(path.sep).join("/");
    if (!skip.some((part) => file === part || file.startsWith(`${part}/`)) && (await stat(path.join(folder, name))).isFile()) {
      files.push(file);
    }
  }
  return files.sort();
}

/**
 * NoKey's own code: nokey.js, boot.js, worker.js and the modules under src/.
 *
 * :return: The files' paths relative to nokey/.
 */
async function nokeyCode() {
  const modules = (await filesIn(path.join(NOKEY, "src"))).filter((file) => /\.m?js$/.test(file));
  return ["nokey.js", "boot.js", "worker.js", ...modules.map((file) => `src/${file}`)];
}

/**
 * Count the lines of a text. A final newline ends the last line; it starts none.
 *
 * :param text: The text.
 * :return: The number of lines.
 */
function lineCount(text) {
  return text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/**
 * The NoKey file that an import or a script's src points at.
 *
 * :param from: The path of the file that loads it.
 * :param item: {url, kind, partial} from SourceScan.imports() or htmlScripts(). kind
 *   "src" is a URL relative to the page, "import" a module specifier.
 * :return: The file's path in nokey/ or in the Demo_Site's copy of it, with "…" after
 *   the start of a path that a template leaves open, or null when it points elsewhere.
 */
function nokeyFile(from, {url, kind, partial}) {
  const clean = url.split(/[?#]/)[0];
  let target;
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(clean)) {
    // Another scheme or another host.
    return null;
  }
  if (clean.startsWith("/")) {
    target = path.join(SITE, clean);
  } else if (kind === "src" || /^\.\.?\//.test(clean)) {
    target = path.resolve(path.dirname(from), clean);
  } else if (clean.startsWith("nokey/")) {
    // A bare specifier, which an import map would point at the site's copy.
    target = path.join(SITE, clean);
  } else {
    return null;
  }
  for (const folder of [path.join(SITE, "nokey"), NOKEY]) {
    const inside = path.relative(folder, target);
    if (!inside.startsWith("..") && !path.isAbsolute(inside)) {
      return `${inside.split(path.sep).join("/")}${partial ? "…" : ""}`;
    }
  }
  return null;
}

/**
 * Read a file with CRLF line endings made LF, byte for byte otherwise.
 *
 * :param file: The file.
 * :return: Its content, one character per byte.
 */
async function lfText(file) {
  return (await readFile(file)).toString("latin1").replace(/\r\n/g, "\n");
}

test("every file in nokey/ outside vendor/ is under 500 lines", async () => {
  const files = await filesIn(NOKEY, ["vendor"]);
  assert.ok(files.includes("nokey.js") && files.includes("README.md"), "the scan found no nokey.js or README.md");
  const long = [];
  for (const file of files) {
    const lines = lineCount(await readFile(path.join(NOKEY, file), "utf8"));
    if (lines > MAX_LINES) {
      long.push(`${file}: ${lines} lines`);
    }
  }
  assert.deepEqual(long, []);
});

for (const folder of FOLDERS) {
  const present = statSync(path.join(NOKEY, "src", folder), {throwIfNoEntry: false})?.isDirectory() === true;
  const skip = PLANNED[folder] && !present ? `planned: ${PLANNED[folder]}` : false;
  test(`nokey/src/${folder}/ exists`, {skip: skip}, () => {
    assert.ok(present, `nokey/src/${folder}/ is missing`);
  });
}

test("src/prompt, src/grounding and src/protocol use no window, document or navigator", async () => {
  const uses = [];
  let checked = 0;
  for (const folder of PURE) {
    const base = path.join(NOKEY, "src", folder);
    // A folder that does not exist yet has nothing to check.
    if (!existsSync(base)) {
      continue;
    }
    for (const file of (await filesIn(base)).filter((name) => /\.m?js$/.test(name))) {
      checked++;
      for (const use of SourceScan.browserGlobals(await readFile(path.join(base, file), "utf8"))) {
        uses.push(`src/${folder}/${file}:${use.line} ${use.name}`);
      }
    }
  }
  assert.ok(checked > 0, "found no module to check");
  assert.deepEqual(uses, []);
});

test("the scans for browser globals and settle hooks read code, not comments or literals", () => {
  // window, document and navigator in a function body, at the top level and inside
  // ${...}, on lines 4 to 6, after the same words where they are not code.
  const planted = [
    "// window in a comment, and /* document */ in another",
    "const words = \"navigator\" + 'window' + `document`;",
    "const pattern = /window|document/;",
    "export function width() { return window.innerWidth; }",
    "const gpu = navigator.gpu;",
    "const note = `${document.title} is open`;",
  ].join("\n");
  assert.deepEqual(SourceScan.browserGlobals(planted), [{name: "window", line: 4}, {name: "navigator", line: 5}, {name: "document", line: 6}]);
  // The settle hook of commit a1f562a, after a comment that only uses the word.
  const hook = [
    "// A promise that settles when the answer is complete.",
    "const settle = NoKey.options && NoKey.options.settle;",
    "const answer = typeof settle === \"function\" ? settle(request) : options[\"settle\"];",
  ].join("\n");
  assert.deepEqual(SourceScan.settleHooks(hook).map((found) => found.line), [2, 3]);
});

test("the question-table scan finds phrases in visitors' languages, not letters or codes", () => {
  // A question's wording and a topic's words, as the removed answer code listed them,
  // then lists that are not about questions: the letters of scripts, currency codes.
  const tables = [
    "const CHEAP = /rẻ nhất|re nhat|giá rẻ nhất|cheapest|least expensive|moins cher|安い|가장 싼/iu;",
    "const words = [\"fish\", \"fish sauce\", \"nước mắm\", \"hải sản\", \"fruits de mer\", \"ナンプラー\"];",
    "const letters = [/[\\u3040-\\u30ff]/g, /[ăâđêôơư]/gi];",
    "const codes = /₫|đ|vnd|vnđ|usd|eur|円|원/i;",
  ].join("\n");
  assert.deepEqual(SourceScan.questionTables(tables).map((found) => found.line), [1, 2]);
});

test("the Demo_Site loads NoKey only through nokey/nokey.js or nokey/boot.js", async () => {
  const loads = [];
  for (const file of (await filesIn(SITE, ["nokey", "runtime"])).filter((name) => /\.(?:m?js|html)$/.test(name))) {
    const text = await readFile(path.join(SITE, file), "utf8");
    const found = file.endsWith(".html")
      ? SourceScan.htmlScripts(text)
      : SourceScan.imports(text).map((item) => ({url: item.specifier, kind: "import", partial: item.partial, line: item.line}));
    for (const item of found) {
      const target = nokeyFile(path.join(SITE, file), item);
      if (target !== null) {
        loads.push({where: `${file}:${item.line}`, target: target});
      }
    }
  }
  // site.js imports nokey/nokey.js, so finding nothing means the scan missed it.
  assert.ok(loads.length > 0, "found no import of NoKey in the Demo_Site");
  const internal = loads.filter((load) => !PUBLIC.includes(load.target));
  assert.deepEqual(internal.map((load) => `${load.where} loads nokey/${load.target}`), []);
});

test("no NoKey module has a settle hook", async () => {
  const hooks = [];
  for (const file of await nokeyCode()) {
    for (const hook of SourceScan.settleHooks(await readFile(path.join(NOKEY, file), "utf8"))) {
      hooks.push(`${file}:${hook.line} ${hook.text}`);
    }
  }
  assert.deepEqual(hooks, []);
});

test("no NoKey module holds a table of question wording", async () => {
  const tables = [];
  for (const file of await nokeyCode()) {
    for (const table of SourceScan.questionTables(await readFile(path.join(NOKEY, file), "utf8"))) {
      tables.push(`${file}:${table.line} ${table.words.join(" | ")}`);
    }
  }
  assert.deepEqual(tables, []);
});

test("every model NoKey offers is a download under 1,000 MB", () => {
  const models = Object.entries(MODELS);
  assert.ok(models.length > 0, "MODELS is empty");
  for (const [id, model] of models) {
    assert.ok(Number.isFinite(model.sizeMB) && model.sizeMB > 0 && model.sizeMB < 1000, `${id}: sizeMB is ${model.sizeMB}`);
  }
});

test("com-tam_agentified/runtime/ holds the agentify-website skill's runtime, unchanged", {
  skip: !existsSync(SKILL_RUNTIME) && "agentic-web/ is not here, so there is no skill runtime to compare with",
}, async () => {
  const theirs = await filesIn(SKILL_RUNTIME);
  const ours = await filesIn(path.join(SITE, "runtime"));
  const different = [];
  for (const file of theirs.filter((name) => ours.includes(name))) {
    // Only line endings may differ: git can check either folder out with CRLF.
    if (await lfText(path.join(SKILL_RUNTIME, file)) !== await lfText(path.join(SITE, "runtime", file))) {
      different.push(file);
    }
  }
  assert.deepEqual({
    missing: theirs.filter((name) => !ours.includes(name)),
    extra: ours.filter((name) => !theirs.includes(name)),
    different: different,
  }, {missing: [], extra: [], different: []});
});
