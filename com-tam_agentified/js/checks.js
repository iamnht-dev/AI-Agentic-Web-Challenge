import { RestaurantData } from "./restaurant-data.js";

/**
 * What the page's checks share: the refusal they return, and the clean-up of the text
 * they read.
 *
 * A check that refuses changes nothing. Its refusal is {ok: false, reason, field}: the
 * reason tells the visitor what to fix, and field names the input it is about.
 */
export class Checks {
  /**
   * Build a refusal: nothing changed, and the reason says what to fix.
   *
   * :param reason: The message for the visitor.
   * :param field: The input the message is about.
   * :return: The refusal.
   */
  static refusal(reason, field) {
    return {
      ok: false,
      reason: reason,
      field: field,
    };
  }

  /**
   * Collapse the white space in text, as a reader sees it.
   *
   * :param text: The text.
   * :return: The text on one line, trimmed.
   */
  static plain(text) {
    return String(text).replace(/\s+/g, " ").trim();
  }

  /**
   * Clean a person's name for a group order line.
   *
   * :param person: The name as given, or undefined for nobody in particular.
   * :return: The trimmed name, "" for nobody in particular, or null when it is too long
   *   or not text.
   */
  static cleanPerson(person) {
    if (person === undefined || person === null) {
      return "";
    }
    if (typeof person !== "string") {
      return null;
    }
    const name = Checks.plain(person);
    if (name.length > RestaurantData.PERSON_MAX) {
      return null;
    }
    return name;
  }
}
