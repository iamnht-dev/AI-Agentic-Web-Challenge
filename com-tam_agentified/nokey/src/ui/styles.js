// NoKey's CSS: the panel, the download offer, the settings, and the pause of the page's
// animations while the model works.

/**
 * Adds NoKey's styles to the page.
 */
export class Styles {
  /**
   * The CSS, in one style element marked data-nokey.
   */
  static CSS = `
.nokey { font-size: 13px; line-height: 1.45; }
.nokey-floating { position: fixed; left: 16px; bottom: 16px; z-index: 50; max-width: min(380px, calc(100vw - 32px));
  padding: 10px 14px; border-radius: 14px; background: #1f1a17; color: #f6efe7; box-shadow: 0 10px 30px rgba(0,0,0,.25); }
.nokey-status { display: flex; gap: 8px; align-items: center; }
.nokey-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #9ca3af; }
.nokey[data-state="ready"] .nokey-dot { background: #22c55e; }
.nokey[data-state="loading"] .nokey-dot, .nokey[data-state="warming"] .nokey-dot,
.nokey[data-state="thinking"] .nokey-dot, .nokey[data-state="offer"] .nokey-dot { background: #f59e0b; }
.nokey[data-state="error"] .nokey-dot, .nokey[data-state="unsupported"] .nokey-dot { background: #ef4444; }
.nokey-bar { height: 4px; margin-top: 6px; border-radius: 999px; background: rgba(127,127,127,.25); overflow: hidden; }
.nokey-bar span { display: block; height: 100%; width: 0; background: #22c55e; transition: width .3s; }
.nokey [hidden] { display: none !important; }
.nokey-offer-title { margin: 10px 0 2px; font-weight: 700; font-size: 14px; }
.nokey-offer-text { margin: 0 0 10px; opacity: .8; }
.nokey-choices, .nokey-settings-models { display: grid; gap: 8px; margin-bottom: 8px; }
.nokey-choice { display: grid; gap: 2px; width: 100%; padding: 10px 12px; text-align: left; font: inherit; cursor: pointer;
  border-radius: 12px; border: 1px solid rgba(127,127,127,.35); background: transparent; color: inherit; }
.nokey-choice span { opacity: .75; font-size: 12px; }
.nokey-choice[data-recommended="true"], .nokey-choice[aria-pressed="true"] { border-color: #22c55e; box-shadow: 0 0 0 1px #22c55e inset; }
.nokey-later, .nokey-turn-on, .nokey-delete { font: inherit; cursor: pointer; padding: 6px 2px; border: 0; background: none; color: inherit; text-decoration: underline; }
html.nokey-busy *:not(.nokey-live, .nokey-live *), html.nokey-busy *:not(.nokey-live, .nokey-live *)::before, html.nokey-busy *:not(.nokey-live, .nokey-live *)::after { animation-play-state: paused !important; }
.nokey-advice { margin: 8px 0 0; }
.nokey-advice-switch { font: inherit; font-weight: 700; cursor: pointer; padding: 4px 10px; border-radius: 999px; border: 1px solid currentColor; background: transparent; color: inherit; }
.nokey-settings-facts { opacity: .75; font-size: 12px; margin: 0 0 10px; }
`;

  /**
   * Add NoKey's styles once. Sites can restyle the .nokey classes.
   */
  static add() {
    if (document.querySelector("style[data-nokey]")) {
      return;
    }
    const style = document.createElement("style");
    style.dataset.nokey = "";
    style.textContent = Styles.CSS;
    document.head.append(style);
  }
}
