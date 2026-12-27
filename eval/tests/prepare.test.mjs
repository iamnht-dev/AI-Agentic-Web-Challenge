// Checks eval/src/prepare.mjs, which makes the Example_Sites' working copies with NoKey
// added (Requirements 2.4 and 2.5), and eval/sites.json, which names the sites. A test
// that prepares a site makes a small site, a small NoKey and a sites file in its own
// temporary folder. None needs the challenge repository, so they also run on CI, where
// agentic-web/ is missing, and none touches the repository's folders.
// Run: npm test, or node --test eval/tests/prepare.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { main, patchIndexHtml, patchManifest, prepare, readSites } from "../src/prepare.mjs";

const SCRIPT = fileURLToPath(new URL("../src/prepare.mjs", import.meta.url));
const TEMP = await mkdtemp(path.join(os.tmpdir(), "nokey-prepare-"));
after(() => rm(TEMP, {recursive: true, force: true}));

/**
 * The tag a prepared page gets, as the design names it.
 */
const TAG = '<script type="module" src="nokey/boot.js"></script>';

/**
 * An Example_Site's manifest, cut down: a hosted router that needs the visitor's key, and
 * other keys that must stay as they are.
 */
const MANIFEST = {
  brand: "Demo Inn Assistant",
  networks: [{name: "demo_inn", front_man: "inn_assistant", hocon: "./demo_inn.network.json"}],
  llm_router: {base_url: "https://api.otari.ai/api/v1", mock: false, byok_router: "https://api.otari.ai/api/v1"},
  allowed_peers: ["http://localhost:8081"],
  actions: {version: 1, module: "./site-actions.js", agentTools: ["get_inn_state"]},
};

/**
 * MANIFEST as a prepared site has it.
 */
const PATCHED_MANIFEST = {
  ...MANIFEST,
  llm_router: {base_url: "./nokey/v1", publisher_funded: true, mock: false, byok_router: "https://api.otari.ai/api/v1"},
};

/**
 * A page whose first module script comes after a comment and a classic script that both
 * hold the text of a module script, which the browser does not run.
 */
const PAGE = [
  "<!doctype html>",
  "<html lang=\"en\">",
  "  <head>",
  "    <meta charset=\"utf-8\">",
  "    <!-- <script type=\"module\" src=\"old.js\"></script> -->",
  "    <script>window.note = \"<script type='module'>\";</script>",
  "    <script type=\"module\" src=\"js/app.js\"></script>",
  "    <script type=\"module\" src=\"site.js\"></script>",
  "  </head>",
  "  <body>",
  "    <div id=\"agent-app\"></div>",
  "  </body>",
  "</html>",
  "",
].join("\n");

/**
 * PAGE as a prepared site has it: the tag on its own line, before js/app.js.
 */
const PATCHED_PAGE = PAGE.replace(
  "    <script type=\"module\" src=\"js/app.js\">",
  `    ${TAG}\n    <script type="module" src="js/app.js">`,
);

/**
 * The Example_Site, from each file's path to its text.
 */
const SITE = {
  "agent-manifest.json": `${JSON.stringify(MANIFEST, null, 2)}\n`,
  "index.html": PAGE,
  "site.js": "const { boot } = await import(\"./runtime/index.js\");\n",
  "js/app.js": "export const App = {};\n",
  "runtime/index.js": "export function boot() {}\n",
  ".well-known/nsdeploy.json": "{}\n",
  "img/room.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>\n",
};

/**
 * A small NoKey. Its README.md and tests/ stay out of a site's copy.
 */
const NOKEY = {
  "nokey.js": "export class NoKey {}\n",
  "boot.js": "import { NoKey } from \"./nokey.js\";\nNoKey.install();\n",
  "worker.js": "// The worker.\n",
  "src/core/router.js": "// The router.\n",
  "vendor/web-llm.js": "// WebLLM.\n",
  "README.md": "# NoKey\n",
  "tests/router.test.mjs": "// A test.\n",
};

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

/**
 * Make a repository whose challenge clone holds SITE, with NOKEY and a sites file that
 * adopts SITE and serves the Demo_Site as it is.
 *
 * :param name: The test's own folder in the temporary folder.
 * :return: {paths, source}: the folders to give prepare(), as in PATHS, and SITE's folder.
 */
async function repository(name) {
  const root = path.join(TEMP, name);
  const source = path.join(root, "challenge", "examples", "inn_agentified");
  await write(source, SITE);
  await write(path.join(root, "home_agentified"), {"index.html": PAGE});
  await write(path.join(root, "nokey"), NOKEY);
  const sites = [
    {id: "home", name: "Home", source: "home_agentified", prepare: "as-is", listen: "127.0.0.1", host: "127.0.0.1", port: 8082, launcher: "#chat-launcher", region: "#cart"},
    {id: "inn", name: "Demo Inn", source: "challenge/examples/inn_agentified", prepare: "adopt", listen: "127.0.0.1", host: "localhost", port: 8081, launcher: null, region: "#booking"},
  ];
  await write(root, {"sites.json": JSON.stringify({sites}, null, 2)});
  const paths = {
    root,
    sites: path.join(root, "sites.json"),
    work: path.join(root, "work", "sites"),
    nokey: path.join(root, "nokey"),
    challenge: path.join(root, "challenge"),
  };
  return {paths, source};
}

test("patchManifest points llm_router at NoKey, keeps the router's other keys and changes nothing else", () => {
  const manifest = {...MANIFEST, llm_router: {...MANIFEST.llm_router, note: "Hosted."}};
  const before = structuredClone(manifest);
  const patched = patchManifest(manifest);
  assert.deepEqual(patched, {...PATCHED_MANIFEST, llm_router: {...PATCHED_MANIFEST.llm_router, note: "Hosted."}});
  // NoKey's keys come first, as in the Demo_Site's manifest, and the others keep their places.
  assert.deepEqual(Object.keys(patched.llm_router), ["base_url", "publisher_funded", "mock", "byok_router", "note"]);
  assert.deepEqual(Object.keys(patched), Object.keys(manifest));
  assert.deepEqual(manifest, before);
  // A manifest without a router gets NoKey's. A router that is not an object is refused.
  const bare = {...MANIFEST};
  delete bare.llm_router;
  assert.deepEqual(patchManifest(bare).llm_router, {base_url: "./nokey/v1", publisher_funded: true, mock: false});
  assert.throws(() => patchManifest({...MANIFEST, llm_router: "https://api.otari.ai/api/v1"}), TypeError);
  assert.throws(() => patchManifest([MANIFEST]), TypeError);
});

test("patchIndexHtml puts boot.js on a line of its own, before the first module script the browser runs", () => {
  assert.equal(patchIndexHtml(PAGE), PATCHED_PAGE);
  // Windows line endings stay, and so does every other byte.
  assert.equal(patchIndexHtml(PAGE.replaceAll("\n", "\r\n")), PATCHED_PAGE.replaceAll("\n", "\r\n"));
  // A script that shares its line gets the tag on that line. Names and types are read in
  // any letter case, with or without quotes.
  assert.equal(
    patchIndexHtml("<head><SCRIPT TYPE=Module src=a.js></SCRIPT></head>"),
    `<head>${TAG}<SCRIPT TYPE=Module src=a.js></SCRIPT></head>`,
  );
});

test("patchIndexHtml refuses a page without a module script, and a page that loads boot.js already", () => {
  const classic = "<script src=\"classic.js\"></script>\n<!-- <script type=\"module\" src=\"site.js\"></script> -->\n";
  assert.throws(() => patchIndexHtml(classic, "plain/index.html"), /^Error: plain\/index\.html has no module script/);
  assert.throws(() => patchIndexHtml(PATCHED_PAGE, "inn/index.html"), /^Error: inn\/index\.html already loads nokey\/boot\.js/);
});

test("prepare copies an adopted site, adds NoKey, changes only its manifest and page, and leaves the source as it was", async () => {
  const {paths, source} = await repository("prepare");
  const before = await contents(source);
  const results = await prepare(paths);
  assert.deepEqual(await contents(source), before);
  const copy = path.join(paths.work, "inn");
  const home = path.join(paths.root, "home_agentified");
  assert.deepEqual(results, [
    {id: "home", prepare: "as-is", source: home, folder: home},
    {id: "inn", prepare: "adopt", source, folder: copy, nokeyFiles: 5},
  ]);
  const copied = await contents(copy);
  const changed = Object.keys(before).filter((file) => copied[file] !== before[file]).sort();
  assert.deepEqual(changed, ["agent-manifest.json", "index.html"]);
  const nokey = Object.entries(NOKEY).filter(([file]) => file !== "README.md" && !file.startsWith("tests/"));
  assert.deepEqual(copied, {
    ...before,
    ...Object.fromEntries(nokey.map(([file, text]) => [`nokey/${file}`, text])),
    "agent-manifest.json": `${JSON.stringify(PATCHED_MANIFEST, null, 2)}\n`,
    "index.html": PATCHED_PAGE,
  });
  // The site served as it is gets no copy.
  await assert.rejects(stat(path.join(paths.work, "home")), {code: "ENOENT"});
});

test("a second prepare replaces the site's copy, and leaves the rest of the work folder alone", async () => {
  const {paths} = await repository("again");
  await prepare(paths);
  const copy = path.join(paths.work, "inn");
  const first = await contents(copy);
  await write(copy, {"stale.txt": "From an earlier run.\n"});
  await write(path.join(paths.work, "other"), {"keep.txt": "Another site's copy.\n"});
  await write(path.dirname(paths.work), {"chrome-profile/Local State": "{}\n"});
  await prepare(paths);
  assert.deepEqual(await contents(copy), first);
  assert.deepEqual(await contents(path.join(paths.work, "other")), {"keep.txt": "Another site's copy.\n"});
  assert.deepEqual(await contents(path.join(path.dirname(paths.work), "chrome-profile")), {"Local State": "{}\n"});
});

test("without the challenge repository, the command says how to clone it, exits with 1 and writes nothing", async () => {
  const {paths} = await repository("missing");
  await rm(paths.challenge, {recursive: true});
  const printed = [];
  const out = {log: (text) => printed.push(text), error: (text) => printed.push(text)};
  assert.equal(await main([], paths, out), 1);
  const text = printed.join("\n");
  assert.match(text, /^Prepare failed: The challenge repository is missing/);
  assert.match(text, /^ {2}git clone --depth 1 https:\/\/github\.com\/cognizant-ai-labs\/agentic-web\.git /m);
  await assert.rejects(stat(path.dirname(paths.work)), {code: "ENOENT"});
});

test("the command refuses an unknown argument, with its usage and exit code 2", () => {
  const result = spawnSync(process.execPath, [SCRIPT, "--bogus"], {encoding: "utf8"});
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /^Usage: node eval\/src\/prepare\.mjs$/m);
});

test("eval/sites.json names the four sites, with the Example_Sites at the addresses their manifests give one another", async () => {
  const {chat, sites} = await readSites();
  assert.deepEqual(sites.map((site) => [site.id, site.prepare]), [
    ["com-tam", "as-is"],
    ["guesthouse", "adopt"],
    ["harbor-tours", "adopt"],
    ["pizza", "adopt"],
  ]);
  const origins = Object.fromEntries(sites.map((site) => [site.id, `http://${site.host}:${site.port}`]));
  assert.equal(origins.guesthouse, "http://127.0.0.1:8080");
  assert.equal(origins["harbor-tours"], "http://localhost:8081");
  assert.equal(origins.pizza, "http://[::1]:8083");
  for (const key of ["input", "send", "newChat", "replies", "busy", "confirm", "recommendedModel"]) {
    assert.equal(typeof chat[key], "string", `sites.json has no chat.${key} selector`);
  }
});
