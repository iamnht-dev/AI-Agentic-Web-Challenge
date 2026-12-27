import { Checks } from "./checks.js";
import { RestaurantData } from "./restaurant-data.js";

/**
 * Vietnam's clock, the opening hours and the checks on a pickup or delivery time.
 *
 * The restaurant is in Vietnam, so opening hours and "today" use Vietnam time
 * (Asia/Ho_Chi_Minh), whatever the visitor's own time zone is. The page's rules read the
 * clock through now(), so tests can pin it by setting VietnamTime.fixedNow.
 */
export class VietnamTime {
  /**
   * The time zone the restaurant runs on.
   */
  static TIME_ZONE = "Asia/Ho_Chi_Minh";

  /**
   * A pickup or delivery time, as the page's time field gives it: HH:MM, 24-hour clock.
   */
  static TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  /**
   * A fixed clock for tests, as an ISO date-time such as "2026-12-26T18:30:00+07:00",
   * or null for the real clock.
   */
  static fixedNow = null;

  /**
   * Return the current time, or the fixed test clock when one is set.
   *
   * :return: The current date and time.
   */
  static now() {
    return VietnamTime.fixedNow === null ? new Date() : new Date(VietnamTime.fixedNow);
  }

  /**
   * Turn HH:MM into minutes after midnight.
   *
   * :param time: A time that matches VietnamTime.TIME.
   * :return: The minutes.
   */
  static minutes(time) {
    const [hours, minutes] = time.split(":");
    return Number(hours) * 60 + Number(minutes);
  }

  /**
   * Turn minutes after midnight into HH:MM.
   *
   * :param total: The minutes.
   * :return: The time as HH:MM.
   */
  static clock(total) {
    const hours = String(Math.floor(total / 60)).padStart(2, "0");
    const minutes = String(total % 60).padStart(2, "0");
    return `${hours}:${minutes}`;
  }

  /**
   * Describe a moment in Vietnam time.
   *
   * :param date: The moment.
   * :return: The date as YYYY-MM-DD, a readable day, the time as HH:MM and the minutes
   *   after midnight.
   */
  static vietnamTime(date) {
    const parts = {};
    const format = new Intl.DateTimeFormat("en-GB", {
      timeZone: VietnamTime.TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    for (const part of format.formatToParts(date)) {
      parts[part.type] = part.value;
    }
    const time = `${parts.hour}:${parts.minute}`;
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      day: new Intl.DateTimeFormat("en-US", {
        timeZone: VietnamTime.TIME_ZONE,
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(date),
      time: time,
      minutes: VietnamTime.minutes(time),
    };
  }

  /**
   * Describe today and tomorrow in Vietnam time, worked out from the clock each time,
   * since the page may stay open past midnight.
   *
   * :return: today and tomorrow, each as vietnamTime() gives it.
   */
  static calendar() {
    const now = VietnamTime.now();
    const later = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    return {
      today: VietnamTime.vietnamTime(now),
      tomorrow: VietnamTime.vietnamTime(later),
    };
  }

  /**
   * Tell whether an order placed at this time can be ready today.
   *
   * :param minutes: Vietnam time now, in minutes after midnight.
   * :return: True when the kitchen is open and the order can be ready by the last time.
   */
  static asapWorks(minutes) {
    return minutes >= RestaurantData.OPEN && minutes + RestaurantData.PREP_MINUTES <= RestaurantData.LAST_ORDER;
  }

  /**
   * Work out the earliest pickup or delivery time today.
   *
   * :param minutes: Vietnam time now, in minutes after midnight.
   * :return: HH:MM, or null when no time is left today.
   */
  static earliestToday(minutes) {
    const earliest = Math.max(RestaurantData.OPEN, minutes + RestaurantData.PREP_MINUTES);
    return earliest <= RestaurantData.LAST_ORDER ? VietnamTime.clock(earliest) : null;
  }

  /**
   * Check a pickup or delivery time against the opening hours and the clock.
   *
   * :param day: "today" or "tomorrow".
   * :param time: HH:MM, or "" for as soon as possible (today only).
   * :param now: Vietnam's time now, in minutes after midnight.
   * :return: A refusal, or {ok: true, when} with the readable time.
   */
  static checkTime(day, time, now) {
    if (day !== "today" && day !== "tomorrow") {
      return Checks.refusal("Please choose today or tomorrow.", "orderDay");
    }
    if (!time) {
      if (day === "tomorrow") {
        return Checks.refusal("For tomorrow, please give a time between "
          + `${VietnamTime.clock(RestaurantData.OPEN)} and ${VietnamTime.clock(RestaurantData.LAST_ORDER)}.`, "orderTime");
      }
      if (now < RestaurantData.OPEN) {
        return Checks.refusal(`The kitchen opens at ${VietnamTime.clock(RestaurantData.OPEN)}. Please give a time today from ${VietnamTime.clock(RestaurantData.OPEN)}.`, "orderTime");
      }
      if (!VietnamTime.asapWorks(now)) {
        return Checks.refusal("The kitchen can't have an order ready today anymore. "
          + `Please order for tomorrow, between ${VietnamTime.clock(RestaurantData.OPEN)} and ${VietnamTime.clock(RestaurantData.LAST_ORDER)}.`, "orderTime");
      }
      return {
        ok: true,
        when: `today, as soon as possible (about ${RestaurantData.PREP_MINUTES} minutes)`,
      };
    }
    if (!VietnamTime.TIME.test(time)) {
      return Checks.refusal("Please give the time as HH:MM on a 24-hour clock, such as 18:30.", "orderTime");
    }
    const asked = VietnamTime.minutes(time);
    if (asked < RestaurantData.OPEN || asked > RestaurantData.LAST_ORDER) {
      return Checks.refusal(`Pickup and delivery times are between ${VietnamTime.clock(RestaurantData.OPEN)} and ${VietnamTime.clock(RestaurantData.LAST_ORDER)}, Vietnam time.`, "orderTime");
    }
    if (day === "today" && asked < now + RestaurantData.PREP_MINUTES) {
      const earliest = VietnamTime.earliestToday(now);
      return Checks.refusal(earliest === null
        ? `There is no time left today. Please order for tomorrow, between ${VietnamTime.clock(RestaurantData.OPEN)} and ${VietnamTime.clock(RestaurantData.LAST_ORDER)}.`
        : `The kitchen needs ${RestaurantData.PREP_MINUTES} minutes. The earliest time today is ${earliest}.`, "orderTime");
    }
    return {
      ok: true,
      when: `${day} at ${time}`,
    };
  }
}
