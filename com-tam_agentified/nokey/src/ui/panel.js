// NoKey's panel: the status line, the offer to download a model, and the suggestion to
// switch to a lighter one. It goes in the element the site names, or floats in a corner.
//
// It imports nothing from NoKey: NoKey gives it the device and the model as arguments,
// and the visitor's choices go back to NoKey through callbacks.
import { MODELS } from "../engine/models.js";
import { Status } from "./status.js";
import { Styles } from "./styles.js";

/**
 * Builds NoKey's panel, asks the visitor before a download, and suggests a lighter model.
 */
export class Panel {
  /**
   * The panel's elements, from mount(), with the settings element Settings.render() last
   * drew in, or null before mount() ran.
   */
  static ui = null;

  /**
   * Add NoKey's status line and download offer to the page.
   *
   * :param mount: An element or selector to put them in, or undefined for a floating panel.
   * :param onTurnOn: Called when the visitor turns the on-device AI on again after
   *   declining the download.
   */
  static mount(mount, onTurnOn) {
    const target = typeof mount === "string" ? document.querySelector(mount) : mount;
    const root = document.createElement(target ? "div" : "aside");
    root.className = target ? "nokey" : "nokey nokey-floating";
    root.dataset.state = "idle";
    root.innerHTML = `
      <div class="nokey-status">
        <span class="nokey-dot" aria-hidden="true"></span>
        <span class="nokey-line" role="status" aria-live="polite"></span>
      </div>
      <div class="nokey-bar" hidden><span></span></div>
      <div class="nokey-offer" hidden>
        <p class="nokey-offer-title">Chat with an AI that runs on your device</p>
        <p class="nokey-offer-text">No key, no account, no cost. It downloads once; after that, your messages never leave this device.</p>
        <div class="nokey-choices"></div>
        <button type="button" class="nokey-later">Not now</button>
      </div>
      <button type="button" class="nokey-turn-on" hidden>Turn on on-device AI</button>
      <p class="nokey-advice" hidden><span></span> <button type="button" class="nokey-advice-switch"></button></p>`;
    (target || document.body).append(root);
    Panel.ui = {
      root: root,
      line: root.querySelector(".nokey-line"),
      bar: root.querySelector(".nokey-bar span"),
      offer: root.querySelector(".nokey-offer"),
      turnOn: root.querySelector(".nokey-turn-on"),
      advice: root.querySelector(".nokey-advice"),
      settings: null,
    };
    // The status line shows each state from now on.
    Status.ui = Panel.ui;
    Panel.ui.turnOn.addEventListener("click", () => onTurnOn());
    Status.setState("idle", navigator.gpu ? "On-device AI · getting ready…" : "On-device AI needs WebGPU");
    Styles.add();
  }

  /**
   * Ask the visitor before the first download, with a choice of model.
   *
   * :param device: What Device.inspect() found, or null before it ran.
   * :param model: The id of the model to suggest.
   * :return: A promise of the chosen model's id, or null when the visitor declines.
   */
  static askToDownload(device, model) {
    return new Promise((resolve) => {
      const offer = Panel.ui.offer;
      const choices = offer.querySelector(".nokey-choices");
      choices.replaceChildren();
      const answer = (value) => {
        offer.hidden = true;
        resolve(value);
      };
      const ids = device ? device.models : Object.keys(MODELS);
      for (const id of ids) {
        const info = MODELS[id];
        const button = document.createElement("button");
        button.type = "button";
        button.className = "nokey-choice";
        if (id === model) {
          button.dataset.recommended = "true";
        }
        const name = document.createElement("strong");
        name.textContent = info.label;
        const meta = document.createElement("span");
        meta.textContent = `${(info.sizeMB / 1000).toFixed(2)} GB, once · ${id === model ? "Suggested for this device" : info.note}`;
        button.append(name, meta);
        button.addEventListener("click", () => answer(id));
        choices.append(button);
      }
      offer.querySelector(".nokey-later").onclick = () => answer(null);
      offer.hidden = false;
    });
  }

  /**
   * Show or hide the suggestion to switch to a lighter model.
   *
   * :param id: The lighter model's id, or null to hide it.
   * :param model: The id of the model in use, when id is given.
   * :param onSwitch: Called with id when the visitor takes the suggestion.
   */
  static showAdvice(id, model, onSwitch) {
    const advice = Panel.ui && Panel.ui.advice;
    if (!advice) {
      return;
    }
    advice.hidden = !id;
    Panel.ui.root.classList.toggle("nokey-has-advice", !!id);
    if (!id) {
      return;
    }
    const info = MODELS[id];
    advice.querySelector("span").textContent =
      `${MODELS[model].label} runs slowly on this device. ${info.label} is faster (${(info.sizeMB / 1000).toFixed(2)} GB, once).`;
    const button = advice.querySelector("button");
    button.textContent = `Switch to ${info.label}`;
    button.onclick = () => {
      Panel.showAdvice(null);
      onSwitch(id);
    };
  }
}
