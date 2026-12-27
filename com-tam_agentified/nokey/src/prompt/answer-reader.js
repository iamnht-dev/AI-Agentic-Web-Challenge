// Reads the model's JSON answers, with no browser dependencies so Node tests can run it.
//
// The model answers in the JSON shapes ToolPrompt.answerSchema() allows: a plan, the
// next step, then tool calls or a reply. NoKey reads the finished answer, and the
// plan, the next step and the reply's text while the model is still writing it.
import { ToolPrompt } from "./tool-prompt.js";

/**
 * Reads the model's answer: tool calls or a reply, and what a partly written answer
 * says so far.
 */
export class AnswerReader {
  /**
   * Recover the text of a reply that was cut off before its JSON closed, as when the
   * model runs out of room. A cut-off reply still says something useful; its JSON
   * wrapper never should reach the visitor.
   *
   * :param text: The model's text.
   * :return: The reply's text, or the text as it is when it is not a cut-off reply.
   */
  static partialReply(text) {
    const start = /(^|[^\\])"reply"\s*:\s*"/.exec(text);
    if (!start || !/^\s*\{/.test(text)) {
      return text;
    }
    // Drop a half-written escape at the very end, then close the string and read it.
    const body = text.slice(start.index + start[0].length).replace(/\\u[0-9a-fA-F]{0,3}$|\\$/, "");
    try {
      return `${JSON.parse(`"${body}"`)}…`;
    } catch {
      return `${body.replace(/\\n/g, "\n").replace(/\\"/g, "\"")}…`;
    }
  }

  /**
   * Take emoji out of reply text. The prompt asks for none, but small models still add
   * some, and parts of flags such as a lone "🇻".
   *
   * :param text: Reply text, whole or a piece of it.
   * :return: The text without emoji, with no double spaces left where they were.
   */
  static withoutEmoji(text) {
    return String(text ?? "")
      .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\uFE0F\u20E3\u200D]/gu, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+\n/g, "\n");
  }

  /**
   * Read what a partly written answer says so far, to show the visitor what the model
   * is doing while it writes: its plan, then its next step.
   *
   * :param raw: The answer's text so far.
   * :return: {plan, next}: the plan as far as it is written, or ""; and the name of the
   *   tool to call, or "reply", or null until the model has written it in full.
   */
  static progressOf(raw) {
    const text = String(raw ?? "");
    // The plan is the answer's first key. Inside a reply, its quotes would be escaped.
    const plan = /\{\s*"plan"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text);
    const next = /"next"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text);
    const read = (body) => {
      const whole = body.replace(/\\u[0-9a-fA-F]{0,3}$|\\$/, "");
      try {
        return JSON.parse(`"${whole}"`);
      } catch {
        return whole.replace(/\\(.)/g, "$1");
      }
    };
    return {
      plan: plan ? read(plan[1]) : "",
      next: next ? read(next[1]) : null,
    };
  }

  /**
   * Read the model's answer.
   *
   * :param raw: The model's text.
   * :param tools: The function definitions from ToolPrompt.usableTools().
   * :return: {kind: "calls", calls: [{name, arguments}]} or {kind: "reply", text}.
   */
  static read(raw, tools) {
    // Qwen3 can open its answer with an empty thinking block.
    const text = String(raw || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    let value = null;
    try {
      value = JSON.parse(text);
    } catch {
      return {kind: "reply", text: AnswerReader.partialReply(text)};
    }
    const known = new Set(tools.map((fn) => fn.name));
    if (value && Array.isArray(value.tool_calls) && value.tool_calls.length) {
      const calls = [];
      for (const call of value.tool_calls.slice(0, ToolPrompt.MAX_CALLS)) {
        if (call && known.has(call.name)) {
          calls.push({name: call.name, arguments: call.arguments ?? {}});
        }
      }
      if (calls.length) {
        return {kind: "calls", calls: calls};
      }
    }
    if (value && typeof value.reply === "string") {
      return {kind: "reply", text: value.reply};
    }
    return {kind: "reply", text: text};
  }
}

/**
 * Reads a reply's text while the model is still writing its JSON, so the visitor sees
 * the first words at once instead of after the whole answer.
 */
export class ReplyStream {
  constructor() {
    // null until the answer's shape is known, then "reply", "calls", "other" or "done".
    this.mode = null;
    this.start = 0;
    this.position = 0;
  }

  /**
   * Read what the model has written so far.
   *
   * :param raw: All of the model's text so far.
   * :return: The reply text that is new since the last call; "" when there is none.
   */
  feed(raw) {
    const text = raw.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, "");
    if (/^\s*<think>/.test(text)) {
      return "";
    }
    if (this.mode === null) {
      if (/(^|[^\\])"tool_calls"\s*:/.test(text)) {
        this.mode = "calls";
      } else {
        const reply = /(^|[^\\])"reply"\s*:\s*"/.exec(text);
        if (reply) {
          this.mode = "reply";
          this.start = reply.index + reply[0].length;
          this.position = this.start;
        } else if (text.trim().length > 400) {
          this.mode = "other";
        }
      }
    }
    if (this.mode !== "reply") {
      return "";
    }
    const escapes = {n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", "\"": "\"", "\\": "\\", "/": "/"};
    let out = "";
    let at = this.position;
    while (at < text.length) {
      const char = text[at];
      if (char === "\"") {
        this.mode = "done";
        break;
      }
      if (char !== "\\") {
        out += char;
        at += 1;
        continue;
      }
      // An escape: wait until it is complete.
      const next = text[at + 1];
      if (next === undefined) {
        break;
      }
      if (next === "u") {
        const hex = text.slice(at + 2, at + 6);
        if (hex.length < 4) {
          break;
        }
        out += String.fromCharCode(parseInt(hex, 16));
        at += 6;
      } else {
        out += escapes[next] ?? next;
        at += 2;
      }
    }
    this.position = at;
    return out;
  }
}
