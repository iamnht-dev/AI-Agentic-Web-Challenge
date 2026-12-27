// Checks scripts/sync-nokey.mjs, which keeps the Demo_Site's copy of NoKey in step with
// nokey/. Each test makes a small NoKey and a copy that has drifted from it, in its own
// temporary folder, and never touches the repository's folders.
// Run: npm test, or node --test scripts/tests/sync-nokey.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { NokeySync } from "../sync-nokey.mjs";

const SCRIPT = fileURLToPath(new URL("../sync-nokey.mjs", import.meta.url));
const TEMP = await mkdtemp(path.join(os.tmpdir(), "nokey-sync-"));
after(() => rm(TEMP, {recursive: true, force: true}));

/**
 * A small NoKey, from each file's path to its text. It has no boot.js yet, so neither
 * has the copy. README.md and tests/ stay out of the copy.
 */
const SOURCE = {
  "nokey.js": "export class NoKey {}\n",
  "worker.js": "// The worker.\n",
  "src/core/router.js": "// The router.\n",
  "src/prompt/language.js": "// The language rule.\n",
  "vendor/web-llm.js": "// WebLLM.\n",
  "README.md": "# NoKey\n",
  "tests/router.test.mjs": "// A test.\n",
};

/**
 * The copy a sync makes of SOURCE.
 */
const SYNCED = Object.fromEntries(Object.entries(SOURCE).filter(([file]) => file !== "README.md" && !file.startsWith("tests/")));

/**
 * How the drifted copy differs from SOURCE, in the order NokeySync.run() returns them.
 */
const DIFFERENCES = [
  {file: "src/old/translate.js", kind: "extra"},
  {file: "src/prompt/language.js", kind: "missing"},
  {file: "vendor/web-llm.js", kind: "different"},
];

/**
 * Write files into a folder, with the folders they need.
 *
 * :param folder: The folder.
 * :param files: An object from each file's path, with forward slashes, to its text.
 */
async function write(folder, files) {
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(folder, file);
    await mkdir(path.dirname(target), {recursive: true});
    await writeFile(target, text);
  }
}

/**
 * Make SOURCE and a copy of it with one file missing, one different and one extra.
 *
 * :param name: The test's own folder in the temporary folder.
 * :return: {from, to}: the source folder and the copy's folder.
 */
async function drifted(name) {
  const from = path.join(TEMP, name, "nokey");
  const to = path.join(TEMP, name, "copy");
  await write(from, SOURCE);
  const copy = {...SYNCED};
  delete copy["src/prompt/language.js"];
  // Only the line ending differs: the copy must match byte for byte, as with cmp.
  copy["vendor/web-llm.js"] = "// WebLLM.\r\n";
  // The only file in its folder, so a sync removes the folder too.
  copy["src/old/translate.js"] = "// No longer in nokey/.\n";
  await write(to, copy);
  return {from, to};
}

/**
 * Read every file in a folder.
 *
 * :param folder: The folder.
 * :return: An object from each file's path, with forward slashes, to its text.
 */
async function contents(folder) {
  const files = {};
  for (const name of await readdir(folder, {recursive: true})) {
    const file = path.join(folder, name);
    if ((await stat(file)).isFile()) {
      files[name.split(path.sep).join("/")] = await readFile(file, "utf8");
    }
  }
  return files;
}

test("a check names each missing, different and extra file, and changes nothing", async () => {
  const {from, to} = await drifted("check");
  const before = await contents(to);
  assert.deepEqual(await NokeySync.run({from, to, check: true}), DIFFERENCES);
  assert.deepEqual(await contents(to), before);
});

test("a sync copies the missing and different files, and removes the extra one and its empty folder", async () => {
  const {from, to} = await drifted("sync");
  assert.deepEqual(await NokeySync.run({from, to}), DIFFERENCES);
  assert.deepEqual(await contents(to), SYNCED);
  await assert.rejects(stat(path.join(to, "src", "old")), {code: "ENOENT"});
  assert.deepEqual(await NokeySync.run({from, to, check: true}), []);
});

test("the command exits with 1 while the copy differs, and with 0 once a sync has made it match", async () => {
  const {from, to} = await drifted("command");
  const command = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, "--from", from, "--to", to], {encoding: "utf8"});
  const check = command("--check");
  assert.equal(check.status, 1, check.stderr);
  assert.match(check.stdout, /^missing\s+src\/prompt\/language\.js$/m);
  assert.match(check.stdout, /^different\s+vendor\/web-llm\.js$/m);
  assert.match(check.stdout, /^extra\s+src\/old\/translate\.js$/m);
  const sync = command();
  assert.equal(sync.status, 0, sync.stderr);
  assert.match(sync.stdout, /^copied\s+src\/prompt\/language\.js$/m);
  assert.match(sync.stdout, /^removed\s+src\/old\/translate\.js$/m);
  const again = command("--check");
  assert.equal(again.status, 0, again.stdout + again.stderr);
});

test("a wrong folder is refused before anything changes", async () => {
  const {from, to} = await drifted("refused");
  const before = await contents(to);
  // A source without worker.js is not NoKey's: a sync from it would empty the copy.
  await rm(path.join(from, "worker.js"));
  await assert.rejects(NokeySync.run({from, to}), /has no worker\.js/);
  assert.deepEqual(await contents(to), before);
  await write(from, {"worker.js": SOURCE["worker.js"]});
  // A folder with other files and no nokey.js, such as the site's own, named as the copy.
  const site = path.join(TEMP, "refused", "site");
  await write(site, {"index.html": "<!doctype html>\n"});
  await assert.rejects(NokeySync.run({from, to: site}), /has no nokey\.js/);
  assert.deepEqual(await contents(site), {"index.html": "<!doctype html>\n"});
  // The source named as its own copy: its README.md and tests/ would be extra.
  await assert.rejects(NokeySync.run({from, to: from}), /separate folders/);
  assert.deepEqual(await contents(from), SOURCE);
});
