// NoKey's own time budget for a visitor's message.
//
// The Runtime gives each visitor message 90 seconds, for every request its agents send
// for it, and then shows the visitor its own English warning in place of a reply. So
// NoKey keeps the time the message's turn started and settles each request's answer
// before the budget runs out: a guard asks the model again only while a generation fits,
// and a request that starts late must reply at once, in the visitor's language, under
// the reply grammar, since a call of a site tool would need another request.

/**
 * The time a turn started, and how many generations still fit in its budget.
 */
export class TurnClock {
  /**
   * The Runtime's limit for one visitor message, in milliseconds.
   */
  static LIMIT_MS = 90000;

  /**
   * When NoKey's reply should be out, from the turn's start: before the Runtime's limit,
   * with time to type the reply out and for the Runtime's own steps.
   */
  static BUDGET_MS = 80000;

  /**
   * What one generation usually takes, at most, once the conversation is in the cache:
   * reading a tool result and writing an answer (2 to 17 s on the Reference_Laptop).
   */
  static GENERATION_MS = 15000;

  /**
   * :param startedAt: When the turn started, on the clock's time, or null when unknown:
   *   then every generation fits.
   * :param now: The clock: a function that gives the time in milliseconds, as
   *   performance.now() does, unless a test gives another.
   */
  constructor(startedAt = null, now = () => performance.now()) {
    this.startedAt = startedAt;
    this.now = now;
  }

  /**
   * Count the generations that still fit before the budget's end.
   *
   * :return: The number, 0 or more, or Infinity when the turn's start is unknown.
   */
  fits() {
    if (this.startedAt === null || !Number.isFinite(this.startedAt)) {
      return Infinity;
    }
    const left = this.startedAt + TurnClock.BUDGET_MS - this.now();
    return Math.max(0, Math.floor(left / TurnClock.GENERATION_MS));
  }

  /**
   * Tell whether a request that starts now must end the turn: one generation fits at
   * most, so no other request could follow it in time.
   *
   * :return: True when it is late.
   */
  late() {
    return this.fits() < 2;
  }
}
