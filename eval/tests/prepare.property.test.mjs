// Feature: nokey-grounded-answers, Property 2: Preparing a site changes only the router and adds one script tag
// **Validates: Requirements 2.5**
//
// Property 2, for the two pure functions of eval/src/prepare.mjs that make the only edits
// in an Example_Site's working copy:
//   - patchManifest, for any manifest object, returns the manifest with llm_router's
//     base_url set to "./nokey/v1", publisher_funded to true and mock to false, and
//     nothing else changed.
//   - patchIndexHtml, for any page that has a module script, returns the page with one
//     nokey/boot.js module script inserted just before the first module script the
//     browser runs, and nothing else changed.
// The generators build each input from parts, so they know the expected result without
// asking prepare.mjs. Before its first module script, a page has decoys: module scripts in
// comments, in scripts that are not modules, in the elements whose text the browser does
// not read as tags (style, textarea, title, noscript and the like) and in attribute
// values, besides scripts of other types, elements named like script, and "<" signs that
// start no tag. Names and the type are in any letter case, values have double, single or
// no quotes, and pages have LF or CRLF line endings.
// The pages leave out HTML that prepare.mjs does not read as Chrome does, and that no
// Example_Site has: "<!--" inside a script, comments closed by "--!>", character
// references in a type attribute, and template, svg and math elements.
// Run: npm test, or node --test eval/tests/prepare.property.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fc from "fast-check";
import { patchIndexHtml, patchManifest } from "../src/prepare.mjs";

// ----- Manifests ------------------------------------------------------------------------

/**
 * The keys NoKey's router gets, as the design gives them.
 */
const NOKEY_ROUTER = {base_url: "./nokey/v1", publisher_funded: true, mock: false};

/**
 * Keys for a manifest's objects: short texts, among which fast-check puts some that
 * JavaScript treats specially, such as "__proto__", and often the names that matter here.
 */
const KEY = fc.oneof(
  {weight: 3, arbitrary: fc.string({maxLength: 8})},
  {weight: 2, arbitrary: fc.constantFrom(...Object.keys(NOKEY_ROUTER), "byok_router", "llm_router", "brand", "networks", "__proto__", "0", "12")},
);

/**
 * Router addresses, for the values of objects that look like a router.
 */
const ADDRESS = fc.constantFrom("https://api.otari.ai/api/v1", "./nokey/v1", "http://localhost:8080/v1", "");

/**
 * An object with some of a router's keys, which patchManifest leaves alone wherever it is
 * not the manifest's own llm_router.
 */
const ROUTER_LIKE = fc.record(
  {base_url: ADDRESS, publisher_funded: fc.boolean(), mock: fc.boolean(), byok_router: ADDRESS},
  {requiredKeys: []},
);

/**
 * A value in a manifest: any JSON, an object with a router's keys, or an object that holds
 * an llm_router of its own.
 */
const VALUE = fc.oneof(
  {weight: 3, arbitrary: fc.jsonValue({maxDepth: 2})},
  {weight: 1, arbitrary: ROUTER_LIKE},
  {weight: 1, arbitrary: ROUTER_LIKE.map((router) => ({llm_router: router}))},
);

/**
 * An object's entries, each with its own key.
 *
 * :param key: The arbitrary for the keys.
 * :return: An arbitrary of [key, value] lists.
 */
function entries(key) {
  return fc.uniqueArray(fc.tuple(key, VALUE), {selector: ([name]) => name, maxLength: 6});
}

/**
 * The text of an agent-manifest.json: an object with any keys and an llm_router at any
 * place, which is missing, null, or an object with any keys, sometimes with base_url,
 * publisher_funded or mock already set to any value. Reading the text gives the manifest
 * object exactly as prepare.mjs gets it from JSON.parse.
 */
const MANIFEST_TEXT = fc.record({
  others: entries(KEY.filter((key) => key !== "llm_router")),
  router: fc.oneof(
    {weight: 1, arbitrary: fc.constant(undefined)},
    {weight: 1, arbitrary: fc.constant(null)},
    {weight: 4, arbitrary: entries(KEY).map(Object.fromEntries)},
  ),
  place: fc.nat(),
}).map(({others, router, place}) => {
  const all = [...others];
  if (router !== undefined) {
    all.splice(place % (all.length + 1), 0, ["llm_router", router]);
  }
  return JSON.stringify(Object.fromEntries(all));
});

test("patchManifest returns any manifest with NoKey's router keys set and nothing else changed", async () => {
  await fc.assert(fc.property(MANIFEST_TEXT, (text) => {
    const manifest = JSON.parse(text);
    const patched = patchManifest(manifest);
    // The same manifest, read again, with the three keys set on its router, or on a new
    // router where it had none or a null one.
    const expected = JSON.parse(text);
    expected.llm_router = Object.assign(expected.llm_router ?? {}, NOKEY_ROUTER);
    assert.deepEqual(patched, expected);
    // The manifest's keys keep their places, so its file changes only in the router. A new
    // router comes last.
    assert.deepEqual(Object.keys(patched), Object.keys(expected));
    assert.deepEqual(manifest, JSON.parse(text));
  }), {numRuns: 100});
});

// ----- Pages ----------------------------------------------------------------------------

/**
 * The tag a prepared page gets, as the design names it.
 */
const TAG = '<script type="module" src="nokey/boot.js"></script>';

/**
 * The sources of the module scripts a page runs. None is NoKey's boot.js, which a page to
 * prepare does not load yet, but some come close.
 */
const SOURCES = ["js/app.js", "./site.js", "/runtime/index.js", "script.js?v=2", "https://cdn.example.com/lib.mjs", "nokey/boot.jsx", "mynokey/boot.js"];

/**
 * NoKey's boot.js at a few paths, which only the decoys hold, so the browser never loads it.
 */
const BOOT_SOURCES = ["nokey/boot.js", "./nokey/boot.js", "/nokey/boot.js?v=2"];

/**
 * The elements, besides script, whose text the browser reads as text, not as tags.
 */
const RAW_TEXT = ["style", "textarea", "title", "noscript", "xmp", "iframe", "noembed", "noframes"];

/**
 * A word with each letter in either case, as HTML reads tag names, attribute names and
 * the type "module".
 *
 * :param word: The word, in lower case.
 * :return: An arbitrary of the word.
 */
function anyCase(word) {
  return fc.mixedCase(fc.constant(word));
}

/**
 * The start tag of a module script, written in the ways the browser accepts: names and the
 * type in any letter case, values in double, single or no quotes, white space around the
 * type and around "=", src before or after type, other attributes, a second type, which
 * the browser ignores, a "/" after the name, and attributes on several lines.
 *
 * :param sources: The src values to choose from.
 * :return: An arbitrary of the start tag's text.
 */
function moduleStartTag(sources) {
  return fc.record({
    name: anyCase("script"),
    afterName: fc.constantFrom(" ", "\t", "\n  ", "/"),
    typeName: anyCase("type"),
    equals: fc.constantFrom("=", " = "),
    type: anyCase("module"),
    typeQuote: fc.constantFrom('"', "'", ""),
    pad: fc.constantFrom("", " ", "\t "),
    srcName: anyCase("src"),
    src: fc.option(fc.constantFrom(...sources), {nil: null}),
    srcQuote: fc.constantFrom('"', "'", ""),
    srcFirst: fc.boolean(),
    extras: fc.subarray(["defer", "async", 'crossorigin="anonymous"', "data-note='a > b'", "id=main"]),
    secondType: fc.boolean(),
    gap: fc.constantFrom(" ", "  ", "\t", "\n    "),
  }).map((tag) => {
    // Only a quoted value can hold white space, which the browser strips from the type.
    const value = tag.typeQuote === "" ? tag.type : `${tag.pad}${tag.type}${tag.pad}`;
    const type = `${tag.typeName}${tag.equals}${tag.typeQuote}${value}${tag.typeQuote}`;
    const src = tag.src === null ? [] : [`${tag.srcName}=${tag.srcQuote}${tag.src}${tag.srcQuote}`];
    // The browser keeps the first of two attributes with one name.
    const second = tag.secondType ? ['type="text/javascript"'] : [];
    const attributes = [...(tag.srcFirst ? [...src, type] : [type, ...src]), ...tag.extras, ...second];
    return `<${tag.name}${tag.afterName}${attributes.join(tag.gap)}>`;
  });
}

/**
 * A module script the browser runs: its start tag, an inline module or nothing, and its
 * end tag.
 *
 * :param sources: The src values to choose from.
 * :return: An arbitrary of the script's text.
 */
function moduleScript(sources) {
  return fc.tuple(
    moduleStartTag(sources),
    fc.constantFrom("", 'import "./js/app.js";', '\n  import { App } from "./js/app.js";\n  App.start();\n'),
    anyCase("script"),
    fc.constantFrom("", " "),
  ).map(([start, body, name, space]) => `${start}${body}</${name}${space}>`);
}

/**
 * The text of a module script, for a decoy to hold where the browser reads it as text: a
 * start tag, with or without an end tag, or the very tag a prepared page gets.
 */
const SCRIPT_TEXT = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.tuple(moduleStartTag([...SOURCES, ...BOOT_SOURCES]), fc.constantFrom("", "</script>", "</SCRIPT>"))
      .map(([start, end]) => start + end),
  },
  {weight: 1, arbitrary: fc.constant(TAG)},
);

/**
 * Text around SCRIPT_TEXT in a decoy, sometimes with a ">" or another tag, as in a block
 * of markup that a comment turns off.
 */
const AROUND = fc.constantFrom(" ", "\n", " old: ", "\n  off\n  ", " a > b ", '\n  <link rel="stylesheet" href="old.css">\n  ');

/**
 * A comment that holds a module script.
 */
const COMMENT = fc.tuple(AROUND, SCRIPT_TEXT, AROUND).map(([before, text, after]) => `<!--${before}${text}${after}-->`);

/**
 * A script that is not a module, with a module script in its text: a classic script, a
 * data block such as an import map, or a type the browser does not run. Its text writes
 * "</" as "<\/", as scripts do, since "</script" would end it.
 */
const OTHER_SCRIPT = fc.record({
  name: anyCase("script"),
  type: fc.constantFrom(
    "", ' type="text/javascript"', " type=importmap", ' type="application/ld+json"', " TYPE='text/plain'",
    ' type="modules"', ' type="text/module"', ' type="module x"', ' type="\u00a0module"', ' type=""', " type",
    ' type="text/plain" type="module"', ' data-type="module"', ' src="classic.js"',
  ),
  body: fc.oneof(
    fc.constant(""),
    SCRIPT_TEXT.map((text) => `document.write(${JSON.stringify(text)});`),
    SCRIPT_TEXT.map((text) => `{"imports": {"app": ${JSON.stringify(text)}}}`),
  ),
  end: anyCase("script"),
}).map(({name, type, body, end}) => `<${name}${type}>${body.replaceAll("</", "<\\/")}</${end}>`);

/**
 * An element whose text the browser does not read as tags, holding a module script.
 */
const RAW_TEXT_ELEMENT = fc.record({
  name: fc.mixedCase(fc.constantFrom(...RAW_TEXT)),
  before: AROUND,
  text: SCRIPT_TEXT,
  after: AROUND,
  endUpper: fc.boolean(),
  space: fc.constantFrom("", " "),
}).map(({name, before, text, after, endUpper, space}) => {
  const end = endUpper ? name.toUpperCase() : name.toLowerCase();
  return `<${name}>${before}${text}${after}</${end}${space}>`;
});

/**
 * An element with a module script in an attribute value: in single quotes, or in double
 * quotes, with its own written as "&quot;", when it has a single quote.
 */
const IN_ATTRIBUTE = fc.record({
  element: fc.constantFrom("div", "meta", "img", "a"),
  attribute: fc.constantFrom("title", "content", "alt", "data-template"),
  text: SCRIPT_TEXT,
}).map(({element, attribute, text}) => (text.includes("'")
  ? `<${element} ${attribute}="${text.replaceAll('"', "&quot;")}">`
  : `<${element} ${attribute}='${text}'>`));

/**
 * Text with a "<" that starts no tag, since no letter follows it.
 */
const STRAY = fc.constantFrom(
  "a < b", "1 <= 2", "<3", "<>", "< /script>", '< script type="module" src="js/app.js">',
  '&lt;script type="module" src="js/app.js"&gt;',
);

/**
 * An element whose name starts or ends like "script", and is another element.
 */
const LOOKALIKE = fc.tuple(fc.mixedCase(fc.constantFrom("script-loader", "scripts", "x-script", "scriptx")), fc.constantFrom(...SOURCES))
  .map(([name, src]) => `<${name} type="module" src="${src}"></${name}>`);

/**
 * Ordinary markup and text, with the comments that end where they start.
 */
const MARKUP = fc.constantFrom(
  "<!doctype html>", "<!DOCTYPE html>", '<html lang="en">', "<head>", '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">', '<link rel="modulepreload" href="js/app.js">',
  '<link rel="stylesheet" href="styles.css">', "<title>Demo Inn</title>", '<img src="room.svg" alt="a > b">',
  "<!---->", "<!-->", "<!--->", '<?xml version="1.0"?>', "</head>", "<body>", '<div id="agent-app"></div>',
  "<p>Rooms &amp; rates -- from 40 EUR</p>", "Book now", "It's --> open",
);

/**
 * A piece of a page. Each one ends where the browser reads tags again, and ends with a
 * character other than white space.
 */
const PIECE = fc.oneof(COMMENT, OTHER_SCRIPT, RAW_TEXT_ELEMENT, IN_ATTRIBUTE, STRAY, LOOKALIKE, MARKUP);

/**
 * What goes between two pieces.
 */
const BETWEEN = fc.constantFrom("\n", "\n  ", "\n    ", "\n\t", " ", "");

/**
 * A page that has a module script, cut where the tag goes, with the text patchIndexHtml
 * must insert there.
 *
 * The page is written with "\n", then given its line endings. Its first module script
 * comes after the decoys, at the start of a line or after other text on its line, with
 * spaces or tabs before it. More pieces and module scripts may follow it, and none of them
 * loads NoKey.
 * :return: An arbitrary of {head, rest, inserted}: the page is head + rest.
 */
const PAGE = fc.record({
  eol: fc.constantFrom("\n", "\r\n"),
  before: fc.array(fc.tuple(BETWEEN, PIECE), {maxLength: 6}),
  ownLine: fc.boolean(),
  indent: fc.constantFrom("", " ", "  ", "    ", "\t", "\t\t", " \t"),
  first: moduleScript(SOURCES),
  after: fc.array(fc.tuple(BETWEEN, fc.oneof(PIECE, moduleScript(SOURCES))), {maxLength: 3}),
  end: fc.constantFrom("", "\n"),
}).map(({eol, before, ownLine, indent, first, after, end}) => {
  const withEol = (text) => text.replaceAll("\n", eol);
  const pieces = before.map(([gap, piece], i) => (i === 0 ? "" : gap) + piece).join("");
  const head = withEol(`${pieces}${ownLine ? "\n" : ""}${indent}`);
  const rest = withEol(first + after.map(([gap, piece]) => gap + piece).join("") + end);
  // A script that starts a line below another gets the tag on a line of its own, with the
  // same indentation and the page's line ending. Otherwise the tag goes just before it:
  // after other text on its line, or on the first line, which has no line ending above.
  return {head, rest, inserted: ownLine ? TAG + eol + indent : TAG};
});

/**
 * Count the times a text holds another, without overlaps.
 *
 * :param text: The text.
 * :param part: The text to count.
 * :return: The count.
 */
function count(text, part) {
  return text.split(part).length - 1;
}

test("patchIndexHtml inserts one boot.js module script just before the first module script the browser runs", async () => {
  await fc.assert(fc.property(PAGE, ({head, rest, inserted}) => {
    const html = head + rest;
    const patched = patchIndexHtml(html);
    assert.equal(patched, head + inserted + rest);
    // One tag more, whatever the decoys hold.
    assert.equal(count(patched, TAG), count(html, TAG) + 1);
  }), {numRuns: 100});
});
