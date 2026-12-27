// Prepares the Example_Sites for the Evaluation_Harness: a working copy of each, with
// NoKey added the way a site owner would add it (Requirements 2.4 and 2.5).
//
// Usage:
//   node eval/src/prepare.mjs
//   npm run eval:prepare
//
// eval/sites.json names the sites. For each one whose prepare is "adopt", the script:
//   1. copies the site's source folder, from the challenge repository in agentic-web/, to
//      eval/work/sites/<id>/, replacing the earlier copy of that site and nothing else;
//   2. adds NoKey's runtime files as nokey/: the files scripts/sync-nokey.mjs keeps in the
//      Demo_Site's copy, which are nokey.js, boot.js, worker.js, src/ and vendor/;
//   3. points the manifest's llm_router at NoKey (patchManifest), and loads nokey/boot.js
//      before the page's first module script (patchIndexHtml).
// In the copy, agent-manifest.json and index.html are the only files that differ from the
// source, and nokey/ is new. A site whose prepare is "as-is", the Demo_Site, has NoKey
// already: it is served from its own folder, and nothing is copied.
//
// The script reads the challenge repository and never writes into it. It reads and
// patches every site before it writes any copy, so a missing source or a page it cannot
// patch changes nothing. When the challenge repository is missing, it says how to clone it.
//
// Exit codes: 0 when every site is prepared, 1 when one cannot be, 2 on a bad argument.
import { realpathSync } from "node:fs";
import { cp, lstat, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { NokeySync } from "../../scripts/sync-nokey.mjs";

/**
 * The repository: the folder that holds eval/.
 */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * The folders the script reads and writes, from the repository that holds it, wherever it
 * runs from. Tests name temporary ones.
 *   root       the folder each site's source is named from;
 *   sites      the sites file;
 *   work       the folder for the working copies, one folder per site;
 *   nokey      NoKey's folder, whose runtime files each copy gets;
 *   challenge  the clone of the challenge repository, which holds the Example_Sites.
 */
export const PATHS = Object.freeze({
  root: ROOT,
  sites: path.join(ROOT, "eval", "sites.json"),
  work: path.join(ROOT, "eval", "work", "sites"),
  nokey: path.join(ROOT, "nokey"),
  challenge: path.join(ROOT, "agentic-web"),
});

/**
 * The script tag that loads NoKey's Drop_In_Installer.
 */
export const BOOT_TAG = '<script type="module" src="nokey/boot.js"></script>';

/**
 * The model router keys that make NoKey the site's default router. publisher_funded tells
 * the runtime that the site pays, so it asks the visitor for no key.
 */
export const NOKEY_ROUTER = Object.freeze({base_url: "./nokey/v1", publisher_funded: true, mock: false});

/**
 * Where the challenge repository comes from.
 */
const CHALLENGE_URL = "https://github.com/cognizant-ai-labs/agentic-web.git";

/**
 * The command line, printed for --help and after an argument error.
 */
const USAGE = "Usage: node eval/src/prepare.mjs\n"
  + "  Makes eval/work/sites/<id>/ for each site in eval/sites.json whose prepare is \"adopt\".";

/**
 * A site's id: lower-case words joined by single hyphens, so it is a safe folder name.
 */
const SITE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * How a site gets NoKey: it has it already, or a working copy adds it.
 */
const PREPARE = ["as-is", "adopt"];

/**
 * The elements whose content the HTML parser reads as text, not as tags, while scripting
 * is on, as in Chrome. A "<script" inside one of them starts no script.
 */
const RAW_TEXT = new Set(["iframe", "noembed", "noframes", "noscript", "script", "style", "textarea", "title", "xmp"]);

// ----- The two edits --------------------------------------------------------------------

/**
 * Point a manifest's model router at NoKey, which answers in the visitor's browser.
 *
 * llm_router gets base_url "./nokey/v1", publisher_funded true and mock false, in that
 * order, followed by its other keys as they were, such as byok_router, which a visitor who
 * adds their own key uses. Every other key of the manifest keeps its value and its place.
 * The input is not changed.
 *
 * :param manifest: The parsed agent-manifest.json.
 * :return: A new manifest object. Its values other than llm_router are the input's own.
 * :raises TypeError: When the manifest is not a JSON object, or it has an llm_router that
 *   is neither null nor a JSON object.
 */
export function patchManifest(manifest) {
  if (!isObject(manifest)) {
    throw new TypeError("The manifest must be a JSON object.");
  }
  const router = manifest.llm_router ?? {};
  if (!isObject(router)) {
    throw new TypeError("The manifest's llm_router must be a JSON object.");
  }
  const others = Object.entries(router).filter(([key]) => !Object.hasOwn(NOKEY_ROUTER, key));
  return {...manifest, llm_router: {...NOKEY_ROUTER, ...Object.fromEntries(others)}};
}

/**
 * Load NoKey's Drop_In_Installer before the page's own scripts.
 *
 * It inserts BOOT_TAG immediately before the page's first module script. Module scripts
 * run in page order, so NoKey wraps fetch() before the site's runtime boots. When that
 * script starts its line, the tag gets a line of its own, with the script's indentation
 * and the line ending of the line above; otherwise it goes on the script's line, right
 * before it. The rest of the page is kept exactly.
 *
 * A module script is a script start tag whose type is "module", in any letter case, as
 * the browser reads the page: a script in a comment, or in the text of another script, a
 * style, a textarea or a title, does not count.
 *
 * :param html: The page's HTML.
 * :param page: The page's name in error messages.
 * :return: The page with the tag inserted.
 * :raises Error: When the page has no module script, so nothing marks where the site's
 *   scripts start, or when a module script already loads nokey/boot.js, as on a site that
 *   has NoKey.
 */
export function patchIndexHtml(html, page = "index.html") {
  const scripts = moduleScripts(html);
  if (scripts.length === 0) {
    throw new Error(`${page} has no module script, so there is no place to load nokey/boot.js before the site's own scripts.`);
  }
  if (scripts.some((script) => isBoot(script.src))) {
    throw new Error(`${page} already loads nokey/boot.js. A site that has NoKey needs no preparing: give it "prepare": "as-is" in eval/sites.json.`);
  }
  const {at} = scripts[0];
  return html.slice(0, at) + BOOT_TAG + lineBreak(html, at) + html.slice(at);
}

/**
 * Find a page's module scripts, as the browser's HTML parser does: it skips comments and
 * the text of the RAW_TEXT elements, and reads attributes with or without quotes.
 *
 * :param html: The page's HTML.
 * :return: One {at, src} per module script, in page order: at is the index of its "<",
 *   and src its src attribute, or null for an inline script.
 */
function moduleScripts(html) {
  const scripts = [];
  let at = 0;
  for (;;) {
    at = html.indexOf("<", at);
    if (at === -1) {
      return scripts;
    }
    if (html.startsWith("<!--", at)) {
      // "<!-->" and "<!--->" are whole comments, so the end may overlap the start.
      const end = html.indexOf("-->", at + 2);
      if (end === -1) {
        return scripts;
      }
      at = end + 3;
      continue;
    }
    if ("!?/".includes(html[at + 1] ?? "x")) {
      // A doctype, an end tag or a bogus comment: none can hold a start tag.
      const end = html.indexOf(">", at + 2);
      if (end === -1) {
        return scripts;
      }
      at = end + 1;
      continue;
    }
    const tag = startTag(html, at);
    if (tag === null) {
      // A "<" that starts no tag is text.
      at += 1;
      continue;
    }
    if (tag.end === -1 || tag.name === "plaintext") {
      // A tag cut off by the end of the page, or plaintext, leaves no more tags.
      return scripts;
    }
    if (tag.name === "script" && /^module$/i.test((tag.attributes.get("type") ?? "").replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, ""))) {
      scripts.push({at, src: tag.attributes.get("src") ?? null});
    }
    at = RAW_TEXT.has(tag.name) ? endOfText(html, tag.end, tag.name) : tag.end;
  }
}

/**
 * Read the start tag at a "<", as the HTML tokenizer does.
 *
 * :param html: The page's HTML.
 * :param at: The index of the "<".
 * :return: {name, attributes, end}: the lower-case name, a Map from each lower-case
 *   attribute name to its first value, and the index after the ">", or -1 when the page
 *   ends inside the tag. null when no letter follows the "<", so it starts no tag.
 */
function startTag(html, at) {
  if (!/[A-Za-z]/.test(html[at + 1] ?? "")) {
    return null;
  }
  let i = at + 1;
  while (i < html.length && !/[\t\n\f\r />]/.test(html[i])) {
    i += 1;
  }
  const name = html.slice(at + 1, i).toLowerCase();
  const attributes = new Map();
  for (;;) {
    while (i < html.length && /[\t\n\f\r /]/.test(html[i])) {
      i += 1;
    }
    if (i >= html.length) {
      return {name, attributes, end: -1};
    }
    if (html[i] === ">") {
      return {name, attributes, end: i + 1};
    }
    // The first character belongs to the name, even "=".
    const nameStart = i;
    i += 1;
    while (i < html.length && !/[\t\n\f\r />=]/.test(html[i])) {
      i += 1;
    }
    const key = html.slice(nameStart, i).toLowerCase();
    while (i < html.length && /[\t\n\f\r ]/.test(html[i])) {
      i += 1;
    }
    let value = "";
    if (html[i] === "=") {
      i += 1;
      while (i < html.length && /[\t\n\f\r ]/.test(html[i])) {
        i += 1;
      }
      if (html[i] === "\"" || html[i] === "'") {
        const close = html.indexOf(html[i], i + 1);
        if (close === -1) {
          return {name, attributes, end: -1};
        }
        value = html.slice(i + 1, close);
        i = close + 1;
      } else {
        const valueStart = i;
        while (i < html.length && !/[\t\n\f\r >]/.test(html[i])) {
          i += 1;
        }
        value = html.slice(valueStart, i);
      }
    }
    if (!attributes.has(key)) {
      attributes.set(key, value);
    }
  }
}

/**
 * Find where the text of a RAW_TEXT element ends: at its end tag, in any letter case.
 *
 * :param html: The page's HTML.
 * :param from: The index after the element's start tag.
 * :param name: The element's lower-case name.
 * :return: The index of the end tag's "<", or the page's length when there is none.
 */
function endOfText(html, from, name) {
  const end = new RegExp(`</${name}[\\t\\n\\f\\r />]`, "gi");
  end.lastIndex = from;
  const found = end.exec(html);
  return found ? found.index : html.length;
}

/**
 * Whether a script's src names NoKey's Drop_In_Installer.
 *
 * :param src: The src attribute, or null.
 * :return: True for nokey/boot.js at any path, such as "./nokey/boot.js?v=2".
 */
function isBoot(src) {
  return src !== null && /(?:^|\/)nokey\/boot\.js(?:[?#]|$)/.test(src.trim());
}

/**
 * The text that puts an inserted tag on a line of its own, before a tag that starts its
 * line: the line ending of the line above, then that tag's indentation.
 *
 * :param html: The page's HTML.
 * :param at: The index of the tag's "<".
 * :return: The line ending and indentation, or "" when the tag shares its line with other
 *   text or is on the first line.
 */
function lineBreak(html, at) {
  const start = html.lastIndexOf("\n", at - 1) + 1;
  const indent = html.slice(start, at);
  if (start === 0 || !/^[\t ]*$/.test(indent)) {
    return "";
  }
  return (html[start - 2] === "\r" ? "\r\n" : "\n") + indent;
}

// ----- The sites ------------------------------------------------------------------------

/**
 * Read the sites file, and check each site's fields.
 *
 * Each site has:
 *   id        its name in the results, and in eval/questions/<id>.json;
 *   name      the site's own name, for people;
 *   source    its folder, from the repository's root;
 *   prepare   "as-is" for a site that has NoKey, served from source, or "adopt" for an
 *             Example_Site, served from its copy in eval/work/sites/<id>/;
 *   listen    the address serve_site.mjs listens on (its --host);
 *   host      the host name the browser opens (its --open-as), as the sites' files name it;
 *   port      its port, which no other site has, so all can be served at once;
 *   launcher  the button that opens the chat, or null when the chat is on the page;
 *   region    the elements whose text shows what a question that acts changed.
 * chat holds the selectors that are the same on every site: the runtime's message input,
 * Send and New chat buttons, its replies and its busy flag, the confirm button of the
 * page's confirmation dialog, and NoKey's recommended model in its download offer.
 *
 * :param file: The sites file; eval/sites.json by default.
 * :return: {chat, sites}, as the file holds them.
 * :raises Error: When the file cannot be read or parsed, or a field is wrong.
 */
export async function readSites(file = PATHS.sites) {
  const text = await readFile(file, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${NokeySync.shown(file)} is not valid JSON: ${error.message}`);
  }
  if (!isObject(parsed) || !Array.isArray(parsed.sites)) {
    throw new Error(`${NokeySync.shown(file)} must hold an object with a "sites" list.`);
  }
  if (parsed.chat !== undefined && !(isObject(parsed.chat) && Object.values(parsed.chat).every(isText))) {
    throw new Error(`The chat selectors in ${NokeySync.shown(file)} must be an object of texts.`);
  }
  const ids = new Set();
  const ports = new Set();
  for (const site of parsed.sites) {
    checkSite(site, file);
    if (ids.has(site.id)) {
      throw new Error(`${NokeySync.shown(file)} names the site "${site.id}" twice.`);
    }
    if (ports.has(site.port)) {
      throw new Error(`${NokeySync.shown(file)} gives port ${site.port} to two sites, which could then not be served together.`);
    }
    ids.add(site.id);
    ports.add(site.port);
  }
  return parsed;
}

/**
 * Check one site of the sites file.
 *
 * :param site: The site.
 * :param file: The sites file, to name in errors.
 * :raises Error: Naming the site and each wrong field.
 */
function checkSite(site, file) {
  if (!isObject(site)) {
    throw new Error(`Each site in ${NokeySync.shown(file)} must be an object.`);
  }
  const wrong = [];
  if (typeof site.id !== "string" || !SITE_ID.test(site.id)) {
    wrong.push("id must be lower-case letters and digits, with single hyphens between words, such as \"harbor-tours\"");
  }
  if (!isText(site.source) || path.isAbsolute(site.source)) {
    wrong.push("source must be a folder's path from the repository's root");
  }
  if (!PREPARE.includes(site.prepare)) {
    wrong.push("prepare must be \"as-is\" or \"adopt\"");
  }
  for (const key of ["name", "listen", "host", "region"]) {
    if (!isText(site[key])) {
      wrong.push(`${key} must be a text`);
    }
  }
  if (!Number.isInteger(site.port) || site.port < 1 || site.port > 65535) {
    wrong.push("port must be a whole number from 1 to 65535");
  }
  if (site.launcher !== null && !isText(site.launcher)) {
    wrong.push("launcher must be a selector, or null");
  }
  if (wrong.length > 0) {
    throw new Error(`The site ${JSON.stringify(site.id ?? "without an id")} in ${NokeySync.shown(file)} is wrong: ${wrong.join("; ")}.`);
  }
}

/**
 * The folder a site is served from: its source for "as-is", its copy for "adopt".
 *
 * :param site: A site from the sites file.
 * :param paths: The folders, as in PATHS.
 * :return: The absolute folder.
 */
export function servedFolder(site, paths = PATHS) {
  return site.prepare === "adopt" ? path.join(paths.work, site.id) : path.resolve(paths.root, site.source);
}

// ----- Preparing ------------------------------------------------------------------------

/**
 * Make the working copy of every site whose prepare is "adopt", and nothing else.
 *
 * :param paths: The folders, as in PATHS.
 * :return: One {id, prepare, source, folder} per site, in the file's order, where folder
 *   is the folder it is served from. An adopted site also has nokeyFiles, the number of
 *   NoKey's files its copy got.
 * :raises Error: When a site cannot be prepared. The message says why, and how to clone
 *   the challenge repository when it is missing.
 */
export async function prepare(paths = PATHS) {
  const {sites} = await readSites(paths.sites);
  const plans = [];
  for (const site of sites) {
    if (site.prepare === "adopt") {
      plans.push(await plan(site, paths));
    }
  }
  const added = new Map();
  for (const planned of plans) {
    added.set(planned.site.id, await write(planned, paths));
  }
  return sites.map((site) => {
    const result = {id: site.id, prepare: site.prepare, source: path.resolve(paths.root, site.source), folder: servedFolder(site, paths)};
    return added.has(site.id) ? {...result, nokeyFiles: added.get(site.id)} : result;
  });
}

/**
 * Check one site and patch its two files in memory, writing nothing.
 *
 * :param site: A site whose prepare is "adopt".
 * :param paths: The folders, as in PATHS.
 * :return: {site, source, folder, manifest, page}: the site's folders, and the patched
 *   manifest and page as they will be written.
 * :raises Error: When the source is missing or has a nokey/ folder, when the copy would be
 *   inside the challenge repository or the source, when NoKey's folder lacks a file a site
 *   needs, or when the manifest or the page cannot be patched.
 */
async function plan(site, paths) {
  checkSite(site, paths.sites);
  const source = path.resolve(paths.root, site.source);
  const folder = servedFolder(site, paths);
  await checkSource(site, source, paths);
  for (const [outer, inner] of [[paths.challenge, folder], [source, folder], [folder, source]]) {
    if (NokeySync.contains(outer, inner)) {
      throw new Error(`The copy of the site "${site.id}", ${NokeySync.shown(folder)}, must be outside the challenge repository and outside the site's source, ${NokeySync.shown(source)}.`);
    }
  }
  if (await exists(path.join(source, "nokey"))) {
    throw new Error(`${NokeySync.shown(source)} has a nokey/ folder already, so adding NoKey's files would change the site's own. A site that has NoKey needs no preparing: give it "prepare": "as-is" in ${NokeySync.shown(paths.sites)}.`);
  }
  await NokeySync.checkFolders(paths.nokey, path.join(folder, "nokey"));
  if (!(await NokeySync.isFile(path.join(paths.nokey, "boot.js")))) {
    throw new Error(`${NokeySync.shown(paths.nokey)} has no boot.js, which the prepared page loads.`);
  }
  const manifestFile = path.join(source, "agent-manifest.json");
  const manifestText = await readFile(manifestFile, "utf8");
  let manifest;
  try {
    manifest = patchManifest(JSON.parse(manifestText));
  } catch (error) {
    throw new Error(`${NokeySync.shown(manifestFile)} cannot be patched: ${error.message}`);
  }
  const pageFile = path.join(source, "index.html");
  return {
    site,
    source,
    folder,
    manifest: sameLineEndings(`${JSON.stringify(manifest, null, 2)}\n`, manifestText),
    page: patchIndexHtml(await readFile(pageFile, "utf8"), NokeySync.shown(pageFile)),
  };
}

/**
 * Stop when a site's source folder is missing, and say how to get it.
 *
 * :param site: The site.
 * :param source: Its absolute source folder.
 * :param paths: The folders, as in PATHS.
 * :raises Error: When the folder is missing. When the challenge repository that should
 *   hold it is missing too, the message gives the command that clones it.
 */
async function checkSource(site, source, paths) {
  if (await isFolder(source)) {
    return;
  }
  const inChallenge = NokeySync.contains(paths.challenge, source);
  const challenge = NokeySync.shown(paths.challenge);
  if (inChallenge && !(await isFolder(paths.challenge))) {
    throw new Error([
      `The challenge repository is missing: there is no ${challenge} folder, and the Example_Sites come from it.`,
      "Clone it there, then run this again:",
      `  git clone --depth 1 ${CHALLENGE_URL} ${quoted(challenge)}`,
    ].join("\n"));
  }
  const advice = inChallenge
    ? `The challenge repository may be out of date: git -C ${quoted(challenge)} pull`
    : `Correct its source in ${NokeySync.shown(paths.sites)}.`;
  throw new Error(`${NokeySync.shown(source)}, the source of the site "${site.id}", is missing. ${advice}`);
}

/**
 * Replace a site's copy: the source's files, then NoKey's runtime files in nokey/, then
 * the patched manifest and page.
 *
 * :param planned: What plan() returned.
 * :param paths: The folders, as in PATHS.
 * :return: The number of NoKey's files the copy got.
 */
async function write({source, folder, manifest, page}, paths) {
  await rm(folder, {recursive: true, force: true, maxRetries: 3});
  await mkdir(path.dirname(folder), {recursive: true});
  await cp(source, folder, {recursive: true, errorOnExist: true, force: false});
  const added = await NokeySync.run({from: paths.nokey, to: path.join(folder, "nokey")});
  await writeFile(path.join(folder, "agent-manifest.json"), manifest);
  await writeFile(path.join(folder, "index.html"), page);
  return added.length;
}

// ----- Helpers --------------------------------------------------------------------------

/**
 * Whether a value is a JSON object: not null, not an array.
 *
 * :param value: The value.
 * :return: True for an object.
 */
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Whether a value is a text with something besides white space.
 *
 * :param value: The value.
 * :return: True for such a string.
 */
function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * Give a text written with "\n" the line endings of another text.
 *
 * :param text: The text, with "\n" line endings only.
 * :param original: The text whose line endings to use.
 * :return: The text, with "\r\n" when the original has them.
 */
function sameLineEndings(text, original) {
  return original.includes("\r\n") ? text.replaceAll("\n", "\r\n") : text;
}

/**
 * A path as a command line argument: in double quotes when it has white space.
 *
 * :param text: The path.
 * :return: The argument.
 */
function quoted(text) {
  return /\s/.test(text) ? `"${text}"` : text;
}

/**
 * Whether a path is a folder.
 *
 * :param folder: The absolute path.
 * :return: False when nothing is there, or it is a file.
 */
async function isFolder(folder) {
  try {
    return (await stat(folder)).isDirectory();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      return false;
    }
    throw error;
  }
}

/**
 * Whether anything is at a path: a file, a folder or a link.
 *
 * :param file: The absolute path.
 * :return: False when nothing is there.
 */
async function exists(file) {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      return false;
    }
    throw error;
  }
}

// ----- The command ----------------------------------------------------------------------

/**
 * Run the command: prepare every site, then print one line per site and a total.
 *
 * :param argv: The arguments after the script's name.
 * :param paths: The folders, as in PATHS.
 * :param out: Where to print: an object with log and error, such as console.
 * :return: The process exit code.
 */
export async function main(argv, paths = PATHS, out = console) {
  let values;
  try {
    ({values} = parseArgs({args: argv, options: {help: {type: "boolean", short: "h"}}}));
  } catch (error) {
    out.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    out.log(USAGE);
    return 0;
  }
  let results;
  try {
    results = await prepare(paths);
  } catch (error) {
    out.error(`Prepare failed: ${error.message}`);
    return 1;
  }
  for (const {id, prepare: how, source, folder, nokeyFiles} of results) {
    out.log(how === "adopt"
      ? `prepared  ${id.padEnd(13)} ${NokeySync.shown(folder)}, from ${NokeySync.shown(source)}, with ${nokeyFiles} NoKey files`
      : `as-is     ${id.padEnd(13)} ${NokeySync.shown(folder)}, served from its own folder`);
  }
  const count = results.filter((result) => result.prepare === "adopt").length;
  out.log(`OK: ${count === 1 ? "1 site" : `${count} sites`} prepared in ${NokeySync.shown(paths.work)}.`);
  return 0;
}

/**
 * Whether Node runs this file as its main script, rather than a module importing it.
 *
 * :return: True for `node eval/src/prepare.mjs`.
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
