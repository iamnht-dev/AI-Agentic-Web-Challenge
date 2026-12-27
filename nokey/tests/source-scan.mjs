// Reads JavaScript and HTML source for NoKey's structure tests. It tells code apart from
// comments, strings, template text and regular expressions, so a check can match what
// the code does without tripping on a word in a comment or in a prompt's text.
// It is a small lexer, not a parser: enough for the source in this repository.

/**
 * Words after which a "/" starts a regular expression rather than a division.
 */
const BEFORE_EXPRESSION = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await", "extends"]);

/**
 * A name, a keyword or a number, read from the position of lastIndex.
 */
const WORD = /[#$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*|\.?\d[\w.]*/uy;

/**
 * Splits source into code and literals, and finds what the structure tests look for.
 */
export class SourceScan {
  /**
   * The size of a table of question wording: the words or short phrases it lists, how
   * many of them have two or more words, and how many use letters beyond ASCII. The
   * answer code that commit 76b5651 removed had 14 such lists, the shortest with 6
   * phrases. NoKey's longest list today, 12 JSON schema keywords in tool-prompt.js,
   * has only ASCII words.
   */
  static MIN_WORDS = 6;
  static MIN_PHRASES = 2;
  static MIN_NON_ASCII = 2;

  /**
   * Split JavaScript source into its code and its literals.
   *
   * :param source: The source text.
   * :return: {code, strings, regexes}. code has the source's length and lines, with
   *   comments, the text of strings and templates, and the bodies of regular
   *   expressions blanked out; quotes, slashes and the code inside ${...} stay.
   *   strings holds each string literal and each piece of template text as
   *   {value, index}, and regexes each regular expression as {body, flags, index}.
   */
  static split(source) {
    const src = String(source);
    const out = [];
    const strings = [];
    const regexes = [];
    const keep = (from, to) => out.push(src.slice(from, to));
    const blank = (from, to) => out.push(src.slice(from, to).replace(/[^\n]/g, " "));
    // For each open ${ of a template, the brace depth at which its } returns to the text.
    const open = [];
    let depth = 0;
    let regexAllowed = true;
    // Template text from `from`, just after a ` or a }, to the closing ` or the next ${.
    const templateText = (from) => {
      let end = from;
      while (end < src.length && src[end] !== "`" && !(src[end] === "$" && src[end + 1] === "{")) {
        end += src[end] === "\\" ? 2 : 1;
      }
      end = Math.min(end, src.length);
      strings.push({value: src.slice(from, end), index: from});
      blank(from, end);
      if (src[end] === "`") {
        keep(end, end + 1);
        regexAllowed = false;
        return end + 1;
      }
      if (end < src.length) {
        keep(end, end + 2);
        open.push(depth);
        regexAllowed = true;
        return end + 2;
      }
      return end;
    };
    let i = src.startsWith("#!") ? SourceScan.lineEnd(src, 0) : 0;
    blank(0, i);
    while (i < src.length) {
      const ch = src[i];
      const next = src[i + 1];
      let end = i + 1;
      if (ch === "/" && next === "/") {
        end = SourceScan.lineEnd(src, i);
        blank(i, end);
      } else if (ch === "/" && next === "*") {
        const close = src.indexOf("*/", i + 2);
        end = close < 0 ? src.length : close + 2;
        blank(i, end);
      } else if (ch === "'" || ch === "\"") {
        end = SourceScan.stringEnd(src, i);
        strings.push({value: src.slice(i + 1, end - 1), index: i + 1});
        keep(i, i + 1);
        blank(i + 1, end - 1);
        keep(end - 1, end);
        regexAllowed = false;
      } else if (ch === "`") {
        keep(i, i + 1);
        end = templateText(i + 1);
      } else if (ch === "}" && open.length && open[open.length - 1] === depth) {
        open.pop();
        keep(i, i + 1);
        end = templateText(i + 1);
      } else if (ch === "/" && regexAllowed && SourceScan.regexEnd(src, i) > 0) {
        const close = SourceScan.regexEnd(src, i);
        const flags = /[a-z]*/y;
        flags.lastIndex = close + 1;
        end = close + 1 + flags.exec(src)[0].length;
        regexes.push({body: src.slice(i + 1, close), flags: src.slice(close + 1, end), index: i});
        keep(i, i + 1);
        blank(i + 1, close);
        keep(close, end);
        regexAllowed = false;
      } else {
        WORD.lastIndex = i;
        const found = WORD.exec(src);
        if (found) {
          end = i + found[0].length;
          regexAllowed = BEFORE_EXPRESSION.has(found[0]);
        } else if (!/\s/.test(ch)) {
          depth += ch === "{" ? 1 : ch === "}" ? -1 : 0;
          regexAllowed = !")]}".includes(ch);
        }
        keep(i, end);
      }
      i = end;
    }
    return {code: out.join(""), strings: strings, regexes: regexes};
  }

  /**
   * The end of the line that holds an index.
   *
   * :param src: The source text.
   * :param index: An index in it.
   * :return: The index of the next newline, or the text's length.
   */
  static lineEnd(src, index) {
    const end = src.indexOf("\n", index);
    return end < 0 ? src.length : end;
  }

  /**
   * The end of a string literal.
   *
   * :param src: The source text.
   * :param start: The index of the opening quote.
   * :return: The index just after the closing quote, or after the line for an
   *   unterminated string.
   */
  static stringEnd(src, start) {
    for (let j = start + 1; j < src.length; j++) {
      if (src[j] === "\\") {
        j++;
      } else if (src[j] === src[start] || src[j] === "\n") {
        return j + 1;
      }
    }
    return src.length;
  }

  /**
   * The closing slash of a regular expression.
   *
   * :param src: The source text.
   * :param start: The index of the opening slash.
   * :return: The index of the closing slash, or -1 when the line has none, so the
   *   slash is a division after all.
   */
  static regexEnd(src, start) {
    let inClass = false;
    for (let j = start + 1; j < src.length && src[j] !== "\n"; j++) {
      if (src[j] === "\\") {
        j++;
      } else if (inClass) {
        inClass = src[j] !== "]";
      } else if (src[j] === "[") {
        inClass = true;
      } else if (src[j] === "/") {
        return j;
      }
    }
    return -1;
  }

  /**
   * The line number of an index.
   *
   * :param src: The source text.
   * :param index: An index in it.
   * :return: The line, from 1.
   */
  static lineOf(src, index) {
    return src.slice(0, index).split("\n").length;
  }

  /**
   * Every use of window, document or navigator in the code, outside comments and
   * literals; the code inside ${...} counts.
   *
   * :param source: JavaScript source.
   * :return: [{name, line}], once for each name on a line.
   */
  static browserGlobals(source) {
    const {code} = SourceScan.split(source);
    const uses = [...code.matchAll(/(?<![\w$])(window|document|navigator)(?![\w$])/g)]
      .map((found) => `${SourceScan.lineOf(code, found.index)} ${found[1]}`);
    return [...new Set(uses)].map((use) => ({name: use.split(" ")[1], line: Number(use.split(" ")[0])}));
  }

  /**
   * Every line that holds a settle hook: the name settle in the code, as a variable, a
   * property or an option, or as a string such as options["settle"]. Comments, such
   * as "a promise that settles", do not count.
   *
   * :param source: JavaScript source.
   * :return: [{line, text}], text being the line of source.
   */
  static settleHooks(source) {
    const src = String(source);
    const {code, strings} = SourceScan.split(src);
    const places = [...code.matchAll(/(?<![\w$])settle(?![\w$])/g)].map((found) => found.index);
    places.push(...strings.filter((literal) => literal.value === "settle").map((literal) => literal.index));
    const lines = [...new Set(places.map((index) => SourceScan.lineOf(src, index)))].sort((a, b) => a - b);
    return lines.map((line) => ({line: line, text: src.split("\n")[line - 1].trim()}));
  }

  /**
   * Every list literal in the source with the words or short phrases it holds: the
   * alternatives of each regular expression and of each string that joins them with
   * "|" for new RegExp(), and the items of each array of strings.
   *
   * :param source: JavaScript source.
   * :return: [{line, words}], in the order of the source.
   */
  static lists(source) {
    const src = String(source);
    const {code, strings, regexes} = SourceScan.split(src);
    const lists = regexes.map((regex) => ({index: regex.index, items: SourceScan.alternatives(regex.body)}));
    for (const literal of strings.filter((item) => item.value.includes("|"))) {
      lists.push({index: literal.index, items: SourceScan.alternatives(literal.value)});
    }
    // An array whose items are all strings: [ "…", '…', `…` ] in the blanked code.
    for (const found of code.matchAll(/\[(?:\s*(["'`])[^"'`]*\1\s*,)*\s*(["'`])[^"'`]*\2\s*,?\s*\]/g)) {
      const end = found.index + found[0].length;
      const items = strings.filter((item) => item.index > found.index && item.index < end).map((item) => item.value);
      lists.push({index: found.index, items: items});
    }
    return lists
      .sort((a, b) => a.index - b.index)
      .map((list) => ({line: SourceScan.lineOf(src, list.index), words: list.items.filter((item) => SourceScan.isWording(item))}));
  }

  /**
   * Every table of question wording: a list of at least MIN_WORDS words or short
   * phrases, of which at least MIN_PHRASES have two or more words and at least
   * MIN_NON_ASCII use letters beyond ASCII. That is how the answer code removed in
   * commit 76b5651 recognized a question in the languages visitors write:
   * /rẻ nhất|re nhat|least expensive|moins cher|安い|가장 싼/ and, for a topic,
   * ["fish sauce", "nước mắm", "hải sản", "fruits de mer", "ナンプラー"]. Lists that
   * read data, such as currency codes or the letters of a script, have no phrases.
   *
   * :param source: JavaScript source.
   * :return: [{line, words}]: where each table starts, and its first words.
   */
  static questionTables(source) {
    return SourceScan.lists(source)
      .filter((list) => list.words.length >= SourceScan.MIN_WORDS
        && list.words.filter((word) => word.includes(" ")).length >= SourceScan.MIN_PHRASES
        && list.words.filter((word) => /[^\0-\x7f]/u.test(word)).length >= SourceScan.MIN_NON_ASCII)
      .map((list) => ({line: list.line, words: list.words.slice(0, 6)}));
  }

  /**
   * The alternatives of a regular expression, at every level of grouping, without
   * character classes, so /(?:canh|soups?)|スープ/ gives "canh", "soups?" and "スープ".
   *
   * :param body: The regular expression's body.
   * :return: The alternatives, as written.
   */
  static alternatives(body) {
    const items = [];
    const stack = [[""]];
    let inClass = false;
    for (let j = 0; j < body.length; j++) {
      const ch = body[j];
      const current = stack[stack.length - 1];
      if (ch === "\\") {
        current[current.length - 1] += body.slice(j, j + 2);
        j++;
      } else if (inClass || ch === "[") {
        inClass = ch === "[" || (inClass && ch !== "]");
        current[current.length - 1] += ch;
      } else if (ch === "(") {
        stack.push([""]);
        // Skip the group's prefix, such as ?: or ?<!.
        const prefix = /\?(?:<?[=!]|:|<[\w$]+>)?/y;
        prefix.lastIndex = j + 1;
        j += (prefix.exec(body)?.[0] || "").length;
      } else if (ch === ")" && stack.length > 1) {
        items.push(...stack.pop());
        stack[stack.length - 1][stack[stack.length - 1].length - 1] += "(…)";
      } else if (ch === "|") {
        current.push("");
      } else {
        current[current.length - 1] += ch;
      }
    }
    const top = stack[0];
    return top.length > 1 ? [...items, ...top] : items;
  }

  /**
   * Tell whether a regex alternative or a string reads as a visitor's word or short
   * phrase: up to 4 words of letters, as in "rẻ nhất", "moins cher" or "安い", with no
   * code-like characters.
   *
   * :param text: The alternative or the string.
   * :return: True for wording.
   */
  static isWording(text) {
    const plain = String(text).replace(/\\s[+*?]?/g, " ").replace(/\(…\)|\\[bB]|[?*+]|\^|\$/g, "").trim();
    return /^[\p{L}\p{M}'’-]+(?: [\p{L}\p{M}'’-]+){0,3}$/u.test(plain);
  }

  /**
   * The module specifiers a JavaScript file imports: static imports and exports, bare
   * imports, and dynamic import() of a string, a template or new URL(…).
   *
   * :param source: JavaScript source.
   * :return: [{specifier, partial, line}]. partial is true for a template with ${...}:
   *   specifier is then the text before the first ${.
   */
  static imports(source) {
    const src = String(source);
    const {code} = SourceScan.split(src);
    const patterns = [
      /(?<![\w$.])(?:import|export)(?![\w$])[^;"'`()]*?(?<![\w$.])from\s*(?=["'])/g,
      /(?<![\w$.])import\s*(?=["'])/g,
      /(?<![\w$.])import\s*\(\s*(?:new\s+URL\s*\(\s*)?(?=["'`])/g,
    ];
    const found = [];
    for (const pattern of patterns) {
      for (const match of code.matchAll(pattern)) {
        const start = match.index + match[0].length;
        const literal = src.slice(start + 1, SourceScan.stringEnd(src, start) - 1);
        const cut = src[start] === "`" ? literal.indexOf("${") : -1;
        found.push({
          specifier: cut < 0 ? literal : literal.slice(0, cut),
          partial: cut >= 0,
          line: SourceScan.lineOf(src, start),
        });
      }
    }
    return found.sort((a, b) => a.line - b.line);
  }

  /**
   * What an HTML page loads: each script's src, and the imports of its inline scripts.
   * HTML comments do not count.
   *
   * :param html: The page's HTML.
   * :return: [{url, kind, partial, line}]. kind is "src" for a URL relative to the page,
   *   "import" for a module specifier.
   */
  static htmlScripts(html) {
    const page = String(html).replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, " "));
    const found = [];
    for (const match of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      const line = SourceScan.lineOf(page, match.index);
      const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(match[1]);
      if (src) {
        found.push({url: src[1] ?? src[2] ?? src[3], kind: "src", partial: false, line: line});
      } else {
        for (const item of SourceScan.imports(match[2])) {
          found.push({url: item.specifier, kind: "import", partial: item.partial, line: line + item.line - 1});
        }
      }
    }
    return found;
  }
}
