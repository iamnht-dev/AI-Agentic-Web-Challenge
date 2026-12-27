// NoKey's settings, drawn in the site's own settings: the model in use and where it is
// stored, the GPU and the measured speed, a choice of model, and a delete button.
//
// It imports nothing from NoKey: NoKey gives it the model, the device and the speed,
// and the visitor's choices go back to NoKey through callbacks.
import { Device } from "../engine/device.js";
import { Loader } from "../engine/loader.js";
import { MODELS } from "../engine/models.js";
import { Panel } from "./panel.js";

/**
 * Draws the model settings in an element the site gives.
 */
export class Settings {
  /**
   * Show the model settings: the model in use, a switch, and a delete button. The
   * element is kept with the panel's elements, so later calls can refresh it.
   *
   * :param container: The element to render into, or undefined to refresh the last one.
   * :param view: What to show, and what the buttons do: model, the id of the model in
   *   use; device, what Device.inspect() found, or null before it ran; speed, the
   *   measured {prefill, decode} in tokens per second, or null; onSwitch, called with a
   *   model's id when the visitor chooses it; onDelete, called when the visitor deletes
   *   the model.
   */
  static render(container, view) {
    const {model, device, speed, onSwitch, onDelete} = view;
    if (container) {
      Panel.ui.settings = container;
    }
    const target = Panel.ui && Panel.ui.settings;
    if (!target) {
      return;
    }
    target.replaceChildren();
    if (device && !device.supported) {
      const none = document.createElement("p");
      none.className = "nokey-settings-current";
      none.textContent = Device.unsupportedText(device.reason);
      target.append(none);
      return;
    }
    const info = MODELS[model];
    const current = document.createElement("p");
    current.className = "nokey-settings-current";
    const where = Loader.sharedStorage()
      ? "stored once for every site that uses NoKey (Cross-Origin Storage)"
      : "stored for this site in this browser";
    current.textContent = `On-device model: ${info.label} (${(info.sizeMB / 1000).toFixed(2)} GB, ${where}). Your messages stay on this device.`;
    const facts = document.createElement("p");
    facts.className = "nokey-settings-facts";
    const parts = [];
    if (device && device.gpu) {
      parts.push(`GPU: ${device.gpu}`);
    }
    if (speed) {
      parts.push(`speed: reads ${speed.prefill} and writes ${speed.decode} tokens per second`);
    }
    facts.textContent = parts.join(" · ");
    const models = document.createElement("div");
    models.className = "nokey-settings-models";
    const ids = device ? device.models : Object.keys(MODELS);
    for (const id of ids) {
      const entry = MODELS[id];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nokey-choice";
      button.setAttribute("aria-pressed", String(id === model));
      const name = document.createElement("strong");
      name.textContent = entry.label;
      const meta = document.createElement("span");
      meta.textContent = `${(entry.sizeMB / 1000).toFixed(2)} GB · ${entry.note}`;
      button.append(name, meta);
      button.addEventListener("click", () => onSwitch(id));
      models.append(button);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "nokey-delete";
    remove.textContent = "Delete the model from this device";
    remove.addEventListener("click", () => onDelete());
    target.append(current, facts, models, remove);
  }
}
