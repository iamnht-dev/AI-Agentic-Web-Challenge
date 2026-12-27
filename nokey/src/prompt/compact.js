// Compact text for JSON tool results, with no browser dependencies so Node tests can
// run it.
//
// Tool results come as JSON. Written as indented "key: value" lines, the same facts
// take fewer tokens, so the model reads them faster.

/**
 * Writes a tool result compactly for the model to read.
 */
export class CompactText {
  /**
   * Write a tool result compactly. JSON becomes indented "key: value" lines without
   * quotes and braces, and empty values are left out: the model reads the same facts in
   * fewer tokens, which makes every step faster. Text that is not JSON stays as it is.
   *
   * :param text: The tool result as the runtime sent it.
   * :return: The compact text.
   */
  static of(text) {
    const raw = String(text ?? "");
    const trimmed = raw.trim();
    if (!/^[\[{]/.test(trimmed)) {
      return raw;
    }
    let value = null;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return raw;
    }
    const lines = [];
    CompactText.compactLines(value, "", lines);
    return lines.join("\n");
  }

  /**
   * Tell whether a value carries nothing.
   *
   * :param value: The value.
   * :return: True for null, undefined, "", [] and {}.
   */
  static isEmpty(value) {
    if (value === null || value === undefined || value === "") {
      return true;
    }
    if (Array.isArray(value)) {
      return value.length === 0;
    }
    return typeof value === "object" && Object.keys(value).length === 0;
  }

  /**
   * Tell whether a value fits on one line: a scalar, or a list of scalars.
   *
   * :param value: The value.
   * :return: True when it is inline.
   */
  static isInline(value) {
    if (value === null || typeof value !== "object") {
      return true;
    }
    return Array.isArray(value) && value.every((entry) => entry === null || typeof entry !== "object");
  }

  /**
   * Write a scalar or a list of scalars on one line.
   *
   * :param value: The value.
   * :return: The text.
   */
  static inline(value) {
    return Array.isArray(value) ? value.map((entry) => String(entry)).join(", ") : String(value);
  }

  /**
   * Add a value's lines.
   *
   * :param value: The value.
   * :param indent: The indent for its lines.
   * :param lines: The lines so far.
   */
  static compactLines(value, indent, lines) {
    if (CompactText.isInline(value)) {
      lines.push(`${indent}${CompactText.inline(value)}`);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (CompactText.isInline(entry)) {
          lines.push(`${indent}- ${CompactText.inline(entry)}`);
        } else if (!Array.isArray(entry) && Object.values(entry).every((field) => CompactText.isInline(field))) {
          // A flat record, such as a menu item, on one line.
          const fields = [];
          for (const [key, field] of Object.entries(entry)) {
            if (!CompactText.isEmpty(field)) {
              fields.push(`${key}: ${CompactText.inline(field)}`);
            }
          }
          lines.push(`${indent}- ${fields.join("; ")}`);
        } else {
          lines.push(`${indent}-`);
          CompactText.compactLines(entry, `${indent}  `, lines);
        }
      }
      return;
    }
    for (const [key, field] of Object.entries(value)) {
      if (CompactText.isEmpty(field)) {
        continue;
      }
      if (CompactText.isInline(field)) {
        lines.push(`${indent}${key}: ${CompactText.inline(field)}`);
      } else {
        lines.push(`${indent}${key}:`);
        CompactText.compactLines(field, `${indent}  `, lines);
      }
    }
  }
}
