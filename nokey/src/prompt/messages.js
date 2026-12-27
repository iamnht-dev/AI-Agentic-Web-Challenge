// The runtime's messages as the model reads them, with no browser dependencies so Node
// tests can run it.
//
// The runtime sends OpenAI messages: tool calls, tool results and content parts. The
// model's chat template takes plain system, user and assistant messages, and its cache
// is reused only when a conversation starts the same as the one it already holds.
import { AnswerMemory } from "../protocol/answer-memory.js";
import { CompactText } from "./compact.js";
import { Language } from "./language.js";
import { ToolPrompt } from "./tool-prompt.js";

/**
 * Turns a request's messages into the model's messages, and compares conversations and
 * tool calls.
 */
export class MessageConverter {
  /**
   * Longest tool result kept in the prompt, in characters. Longer results are cut, with
   * a note, so one large result cannot push the conversation out of the context window.
   */
  static MAX_RESULT_CHARS = 6000;

  /**
   * Read a message's text, whether it is a string or a list of content parts.
   *
   * :param content: The message content.
   * :return: The text.
   */
  static text(content) {
    if (typeof content === "string") {
      return content;
    }
    if (Array.isArray(content)) {
      const parts = [];
      for (const part of content) {
        if (part && typeof part.text === "string") {
          parts.push(part.text);
        }
      }
      return parts.join("\n");
    }
    return content === null || content === undefined ? "" : String(content);
  }

  /**
   * Parse a tool call's arguments for the model to see again, keeping text that is not
   * JSON as it is.
   *
   * :param value: The arguments as the runtime sent them.
   * :return: The arguments as a value.
   */
  static parsedArguments(value) {
    if (typeof value !== "string") {
      return value ?? {};
    }
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  /**
   * Turn the request's messages into plain system, user and assistant messages the
   * model's chat template accepts. The model's earlier tool calls are shown in its own
   * JSON shape, and tool results come back as user messages that name the tool.
   * Consecutive messages with the same role are merged.
   *
   * An earlier answer is sent back exactly as the model wrote it when `memory` has it.
   * The engine then sees the same conversation it already holds and reuses its cache
   * instead of reading the whole prompt again, which makes each step much faster.
   *
   * :param messages: The request's messages.
   * :param tools: The function definitions from ToolPrompt.usableTools().
   * :param memory: A Map of the model's raw answers by AnswerMemory key, or undefined.
   * :param noteFor: A function (visitor message's place, text) that returns a note from
   *   the page to add to that message, or "", or undefined for none.
   * :param examples: The site's examples for the system prompt, or undefined.
   * :return: The messages to send to the model.
   */
  static convert(messages, tools, memory, noteFor, examples) {
    const names = new Map();
    const out = [];
    const push = (role, content) => {
      const last = out[out.length - 1];
      if (last && last.role === role) {
        last.content = `${last.content}\n\n${content}`;
      } else {
        out.push({role: role, content: content});
      }
    };
    const extra = ToolPrompt.instructions(tools, examples);
    let system = false;
    let visitor = "";
    let visitorCount = 0;
    const list = messages || [];
    for (let index = 0; index < list.length; index += 1) {
      const message = list[index];
      const role = message && message.role;
      if (role === "system" && !system && out.length === 0) {
        push("system", `${MessageConverter.text(message.content)}\n\n${extra}`);
        system = true;
      } else if (role === "system") {
        push("user", MessageConverter.text(message.content));
      } else if (role === "assistant") {
        if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
          const calls = [];
          for (const call of message.tool_calls) {
            const fn = call.function || {};
            names.set(call.id, fn.name);
            calls.push({name: fn.name, arguments: MessageConverter.parsedArguments(fn.arguments)});
          }
          const raw = memory?.get(AnswerMemory.callKey(message.tool_calls[0].id));
          push("assistant", raw ?? JSON.stringify({plan: "use a tool", next: calls[0].name, tool_calls: calls}));
        } else {
          const text = MessageConverter.text(message.content);
          const raw = memory?.get(AnswerMemory.replyKey(text));
          push("assistant", raw ?? JSON.stringify({plan: "answer", next: "reply", language: Language.detect(text) || "the visitor's", reply: text}));
        }
      } else if (role === "tool") {
        const name = names.get(message.tool_call_id) || message.name || "a tool";
        const result = ToolPrompt.cut(CompactText.of(MessageConverter.text(message.content)), MessageConverter.MAX_RESULT_CHARS);
        push("user", `Result of ${name}:\n${result}`);
        const next = list[index + 1];
        if (visitor && (!next || next.role !== "tool")) {
          push("user", Language.reminder(visitor, true));
        }
      } else {
        visitor = MessageConverter.text(message.content);
        visitorCount += 1;
        const note = noteFor ? noteFor(visitorCount, visitor) : "";
        const parts = [visitor];
        if (note) {
          parts.push(`[From the page, not from the visitor: ${note}]`);
        }
        parts.push(Language.reminder(visitor, false));
        push("user", parts.join("\n\n"));
      }
    }
    if (!system) {
      out.unshift({role: "system", content: extra});
    }
    return out;
  }

  /**
   * Write a value as JSON with its object keys sorted, so equal values compare equal.
   *
   * :param value: The value.
   * :return: The JSON text.
   */
  static canonical(value) {
    if (Array.isArray(value)) {
      return `[${value.map((entry) => MessageConverter.canonical(entry)).join(",")}]`;
    }
    if (value && typeof value === "object") {
      const keys = Object.keys(value).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${MessageConverter.canonical(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
  }

  /**
   * Tell whether a conversation is the start of another, message for message.
   *
   * :param shorter: The messages that may be a prefix.
   * :param longer: The messages to compare with.
   * :return: True when every message of shorter is the same in longer, in place.
   */
  static isPrefix(shorter, longer) {
    if (shorter.length > longer.length) {
      return false;
    }
    for (let index = 0; index < shorter.length; index += 1) {
      if (shorter[index].role !== longer[index].role || shorter[index].content !== longer[index].content) {
        return false;
      }
    }
    return true;
  }

  /**
   * Tell whether a visible history leaves out only tool steps of a full transcript:
   * every visible message is in the transcript, in order, and both end the same.
   * The runtime keeps only the visitor's messages and the final replies between
   * messages, while the model's cache holds every step.
   *
   * :param visible: The history the runtime sent, without its newest message.
   * :param transcript: Every message the model has seen since its cache was reset.
   * :return: True when the transcript can stand in for the visible history.
   */
  static isCondensedFrom(visible, transcript) {
    if (!visible.length || !transcript.length) {
      return false;
    }
    const last = (list) => list[list.length - 1];
    if (last(visible).role !== last(transcript).role || last(visible).content !== last(transcript).content) {
      return false;
    }
    let at = 0;
    for (const message of visible) {
      while (at < transcript.length && (transcript[at].role !== message.role || transcript[at].content !== message.content)) {
        at += 1;
      }
      if (at === transcript.length) {
        return false;
      }
      at += 1;
    }
    return true;
  }

  /**
   * Tell whether every call in an answer repeats a call already made since the
   * visitor's last message, with the same arguments.
   *
   * :param messages: The request's messages.
   * :param calls: The answer's calls, as [{name, arguments}].
   * :return: True when the answer only repeats earlier calls.
   */
  static repeatsEarlierCall(messages, calls) {
    const made = new Set();
    for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role === "user") {
        break;
      }
      if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
        for (const call of message.tool_calls) {
          const fn = call.function || {};
          made.add(`${fn.name}:${MessageConverter.canonical(MessageConverter.parsedArguments(fn.arguments))}`);
        }
      }
    }
    if (made.size === 0) {
      return false;
    }
    for (const call of calls) {
      if (!made.has(`${call.name}:${MessageConverter.canonical(call.arguments)}`)) {
        return false;
      }
    }
    return true;
  }
}
