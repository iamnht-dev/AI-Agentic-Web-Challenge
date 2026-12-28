// What a turn's NoKey.steps tell run.mjs: the site's tool calls, the lookups, and the
// inputs that Score.score() needs, its knownAmounts and recordNames.
//
// Usage:
//   import { TurnData } from "./turn-data.mjs";
//   TurnData.knownAmounts(steps), TurnData.recordNames(steps), TurnData.toolCalls(steps),
//   TurnData.lookups(steps)
//
// A step is one generation, as NoKey records it in NoKey.steps. These fields are read:
//   input   what the generation read: its messages, [{role, content}], or {messages}, or a
//           text, which counts as one message that is not the assistant's;
//   answer  {kind: "calls", calls: [{name, arguments}]} or {kind: "reply", text};
//   lookup  for a generation that ran nokey_lookup: {args, names}, or {args, records}.
//           A step without it that calls nokey_lookup gives a lookup with no names.
//
// knownAmounts are the numbers of the conversation's system, tool and user messages, in
// the steps' inputs, never of the assistant's: every number in the JSON they hold, as the
// Runtime sends a tool result; every plain number of a "key: value" field, as NoKey writes
// a tool result for the model; and the value of every Money_Amount in them, as
// Score.amounts() finds it. The records a lookup returned add theirs.
// recordNames are the name, title and label texts of the objects in arrays in that JSON,
// of the records in NoKey's compact text, which also carries the site's read-ahead facts,
// and of the records lookups returned.
//
// The module is pure: it reads only what it is given.
import { Score } from "./score.mjs";

/** NoKey's own tool, which the Runtime never sees. */
const LOOKUP = "nokey_lookup";

/** The fields whose text names a record. */
const NAME_FIELDS = ["name", "title", "label"];

/** A field's value that is a plain number, as in "price: 45000". */
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

/** A "key: value" field. */
const FIELD = /^([\p{L}_][\p{L}\p{N}_.-]*): (.*\S)$/u;

/**
 * Reads a turn's NoKey.steps.
 */
export class TurnData {
  /**
   * The messages the steps read, leaving out the assistant's and the empty ones, each once.
   *
   * :param steps: The turn's NoKey.steps entries.
   * :return: [{role, content}] in the order first read, content as text.
   */
  static messages(steps) {
    const seen = new Set();
    const messages = [];
    for (const step of list(steps)) {
      for (const message of inputMessages(step?.input)) {
        const key = `${message.role}\u0000${message.content}`;
        if (message.role !== "assistant" && message.content.trim() !== "" && !seen.has(key)) {
          seen.add(key);
          messages.push(message);
        }
      }
    }
    return messages;
  }

  /**
   * The numbers the conversation gave, as the header says, for Score.score().
   *
   * :param steps: The turn's NoKey.steps entries.
   * :return: The finite numbers, each once, in the order found.
   */
  static knownAmounts(steps) {
    const numbers = new Set();
    for (const {content} of TurnData.messages(steps)) {
      jsonValues(content).forEach((value) => addNumbers(value, numbers));
      for (const field of compactFields(content)) {
        if (PLAIN_NUMBER.test(field.value)) {
          numbers.add(Number(field.value));
        }
      }
      Score.amounts(content).forEach(({value}) => numbers.add(value));
    }
    for (const lookup of rawLookups(steps)) {
      addNumbers(lookup.records ?? lookup.rows ?? [], numbers);
    }
    return [...numbers].filter(Number.isFinite);
  }

  /**
   * The record names the conversation gave, as the header says, for Score.score().
   *
   * :param steps: The turn's NoKey.steps entries.
   * :return: The names, each once, in the order found.
   */
  static recordNames(steps) {
    const names = new Set();
    for (const {content} of TurnData.messages(steps)) {
      jsonValues(content).forEach((value) => addNames(value, names));
      for (const field of compactFields(content)) {
        if (NAME_FIELDS.includes(field.key)) {
          names.add(field.value);
        }
      }
    }
    TurnData.lookups(steps).forEach((lookup) => lookup.names.forEach((name) => names.add(name)));
    return [...names];
  }

  /**
   * The site's tools the model called, in order: every call of the steps' answers but
   * nokey_lookup's, which stay inside NoKey.
   *
   * :param steps: The turn's NoKey.steps entries.
   * :return: [{name, arguments}].
   */
  static toolCalls(steps) {
    return list(steps)
      .flatMap((step) => (step?.answer?.kind === "calls" ? list(step.answer.calls) : []))
      .filter((call) => isObject(call) && call.name !== LOOKUP)
      .map((call) => ({name: call.name, arguments: call.arguments ?? {}}));
  }

  /**
   * The lookups NoKey ran, in order, as design.md's results show them.
   *
   * :param steps: The turn's NoKey.steps entries.
   * :return: [{args, names}]: the call's arguments, and the names of the records it returned.
   */
  static lookups(steps) {
    return rawLookups(steps).map((lookup) => {
      const names = new Set();
      if (Array.isArray(lookup.names)) {
        lookup.names.filter((name) => typeof name === "string" && name.trim() !== "").forEach((name) => names.add(name));
      } else {
        addNames(list(lookup.records ?? lookup.rows), names);
      }
      return {args: lookup.args ?? lookup.arguments ?? {}, names: [...names]};
    });
  }
}

/** A value as an array: itself when it is one, or else empty. */
function list(value) {
  return Array.isArray(value) ? value : [];
}

/** Whether a value is a JSON object: not null, not an array. */
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The messages of a step's input, as {role, content} with content as text. */
function inputMessages(input) {
  if (typeof input === "string") {
    return [{role: "input", content: input}];
  }
  const messages = Array.isArray(input) ? input : list(input?.messages);
  return messages.filter(isObject).map((message) => ({role: String(message.role ?? ""), content: contentText(message.content)}));
}

/** A message's content as text: a text, or the texts of its parts. */
function contentText(content) {
  if (typeof content === "string") {
    return content;
  }
  return list(content).map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : "")).join("\n");
}

/** The lookups of the steps: each step's lookup, or else its nokey_lookup calls as {args}. */
function rawLookups(steps) {
  return list(steps).flatMap((step) => {
    if (isObject(step?.lookup)) {
      return [step.lookup];
    }
    const calls = step?.answer?.kind === "calls" ? list(step.answer.calls) : [];
    return calls.filter((call) => call?.name === LOOKUP).map((call) => ({args: call.arguments ?? {}}));
  });
}

/** A text's JSON: the text itself, or else the text after its first line, as after "Result of x:". */
function jsonValues(text) {
  const newline = text.indexOf("\n");
  for (const candidate of newline === -1 ? [text] : [text, text.slice(newline + 1)]) {
    const value = parseJson(candidate);
    if (value !== undefined) {
      return [value];
    }
  }
  return [];
}

/** The JSON object or array a text holds, or undefined. */
function parseJson(text) {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

/** Add every number in a value, at any depth, with the amounts in its texts and the JSON they hold. */
function addNumbers(value, numbers) {
  if (typeof value === "number") {
    numbers.add(value);
  } else if (typeof value === "string") {
    Score.amounts(value).forEach((amount) => numbers.add(amount.value));
    const parsed = parseJson(value);
    if (parsed !== undefined) {
      addNumbers(parsed, numbers);
    }
  } else if (value !== null && typeof value === "object") {
    Object.values(value).forEach((field) => addNumbers(field, numbers));
  }
}

/** Add the name, title and label texts of the objects in arrays in a value, at any depth. */
function addNames(value, names) {
  if (Array.isArray(value)) {
    for (const entry of value) {
      for (const key of isObject(entry) ? NAME_FIELDS : []) {
        if (typeof entry[key] === "string" && entry[key].trim() !== "") {
          names.add(entry[key]);
        }
      }
      addNames(entry, names);
    }
  } else if (isObject(value)) {
    Object.values(value).forEach((field) => addNames(field, names));
  } else if (typeof value === "string") {
    const parsed = parseJson(value);
    if (parsed !== undefined) {
      addNames(parsed, names);
    }
  }
}

/**
 * The "key: value" fields of NoKey's compact text: of "key: value" lines, and of each
 * "; "-separated part of "- key: value; key: value" record lines.
 */
function compactFields(text) {
  const fields = [];
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim();
    for (const part of trimmed.startsWith("- ") ? trimmed.slice(2).split("; ") : [trimmed]) {
      const match = FIELD.exec(part);
      if (match) {
        fields.push({key: match[1], value: match[2]});
      }
    }
  }
  return fields;
}
