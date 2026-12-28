// NoKey's state, and how the page hears of it: the "nokey:state" window event when the
// state changes, the "nokey:progress" event while the model answers, and the
// "nokey-busy" class on the page while the model works.
//
// It imports nothing from NoKey. NoKey gives it the model in use through Status.model,
// and the panel gives it the status line's elements when it mounts.

/**
 * Keeps where the model is, shows it in the panel's status line, and tells the page.
 */
export class Status {
  /**
   * Where the model is: idle, unsupported, offer, declined, loading, warming, ready,
   * thinking or error.
   */
  static state = "idle";

  /**
   * The panel's elements, from Panel.mount(), or null while there is no panel.
   */
  static ui = null;

  /**
   * The status line's seconds counter while the model works.
   */
  static ticker = null;

  /**
   * Gives the id of the model in use, which each "nokey:state" event names. NoKey sets
   * it when its module loads, so every event reads the model at the moment it is sent.
   */
  static model = () => null;

  /**
   * Show a state in the status line and tell the page.
   *
   * :param state: The state.
   * :param text: The status line.
   * :param percent: The progress bar, or undefined to hide it.
   */
  static setState(state, text, percent) {
    Status.state = state;
    if (Status.ui) {
      Status.ui.root.dataset.state = state;
      Status.ui.line.textContent = text;
      Status.ui.bar.parentElement.hidden = percent === undefined || state !== "loading";
      Status.ui.bar.style.width = `${percent || 0}%`;
    }
    window.dispatchEvent(new CustomEvent("nokey:state", {
      detail: {
        state: state,
        text: text,
        percent: percent,
        model: Status.model(),
      },
    }));
  }

  /**
   * Mark the page busy while the model works, and count the seconds.
   *
   * The page's CSS animations share the GPU with the model, and on a laptop GPU they
   * halved its speed in our measurements, so they pause while the model works. An
   * element with the class "nokey-live", and everything in it, keeps moving: use it for
   * a small "thinking" indicator. One small spinner cost about 8% of the speed.
   *
   * When the model ends, the counter stops and the status line stays as it is: NoKey
   * then shows how long the answer took, if the model is still loaded.
   *
   * :param on: True when the model starts, false when it ends.
   * :param started: performance.now() at the start, when on is true.
   */
  static busy(on, started) {
    document.documentElement.classList.toggle("nokey-busy", on);
    clearInterval(Status.ticker);
    if (on) {
      const tick = () => Status.setState("thinking", `Thinking on your device… ${Math.round((performance.now() - started) / 1000)}s`);
      tick();
      Status.ticker = setInterval(tick, 1000);
    }
  }

  /**
   * Tell the page what the model is doing now, with a "nokey:progress" window event.
   *
   * :param detail: phase, one of "reading" (with afterTool, true when it reads a tool's
   *   result), "planning", "tool" (with tool, the tool's name, nokey_lookup included,
   *   while the model calls it and while NoKey runs a lookup), "writing" (while the model
   *   writes a reply), "checking" (while NoKey checks a reply, before the reply's first
   *   piece goes out) or "done"; and plan, the model's plan as far as it is written. No
   *   event carries the reply's text: the reply reaches the page only once it is checked.
   */
  static progress(detail) {
    try {
      window.dispatchEvent(new CustomEvent("nokey:progress", {detail: detail}));
    } catch {
      // A listener's error must not stop the answer.
    }
  }
}
