// Checks what this device can run before NoKey offers a model: a computer rather than a
// phone, WebGPU, a real GPU, 16-bit floats and enough memory.
import { DEFAULT_MODEL, MODELS } from "./models.js";

/**
 * Checks the device, and names the build of a model it can run.
 */
export class Device {
  /**
   * GPU makers whose GPUs run the recommended model well: discrete NVIDIA and AMD GPUs,
   * and Apple's chips. Others, such as Intel's integrated GPUs, get the lighter model
   * first.
   */
  static STRONG_GPUS = /^(nvidia|amd|apple)$/i;

  /**
   * Look at the device before offering a download. Browsers tell only roughly what a
   * device has, so this leans to the lighter model, and NoKey measures the real speed
   * once a model runs.
   *
   * :return: A promise of {supported, reason, models, recommended, f16, gpu, memoryGB}:
   *   whether a model can run here, why not, the models that fit, the one to suggest,
   *   whether the GPU has 16-bit floats, the GPU's name and the device's memory.
   */
  static async inspect() {
    const result = {
      supported: false,
      reason: "",
      models: [],
      recommended: null,
      f16: true,
      gpu: "",
      memoryGB: typeof navigator.deviceMemory === "number" ? navigator.deviceMemory : null,
    };
    const mobile = navigator.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
    if (mobile) {
      result.reason = "phone";
      return result;
    }
    if (!navigator.gpu) {
      result.reason = "no-webgpu";
      return result;
    }
    let adapter = null;
    try {
      adapter = await navigator.gpu.requestAdapter({powerPreference: "high-performance"});
    } catch {
      adapter = null;
    }
    const info = adapter ? adapter.info || {} : {};
    if (!adapter || info.isFallbackAdapter || adapter.isFallbackAdapter) {
      result.reason = "no-gpu";
      return result;
    }
    result.gpu = [info.vendor, info.architecture].filter(Boolean).join(" ");
    result.f16 = adapter.features.has("shader-f16");
    if (result.memoryGB !== null && result.memoryGB < 4) {
      result.reason = "low-memory";
      return result;
    }
    const fits = (id) => result.memoryGB === null || result.memoryGB >= MODELS[id].minMemoryGB;
    result.models = Object.keys(MODELS).filter(fits);
    if (!result.models.length) {
      result.reason = "low-memory";
      return result;
    }
    result.supported = true;
    const lightest = result.models[result.models.length - 1];
    const strong = Device.STRONG_GPUS.test(String(info.vendor || ""));
    result.recommended = strong && result.models.includes(DEFAULT_MODEL) ? DEFAULT_MODEL : lightest;
    return result;
  }

  /**
   * What the status line says when this device can't run a model.
   *
   * :param reason: The reason from inspect().
   * :return: The text.
   */
  static unsupportedText(reason) {
    const texts = {
      "phone": "On-device AI runs on computers, not phones. The page still works.",
      "no-webgpu": "This browser can't run AI on your device. Use a recent Chrome, Edge, Safari or Firefox on a computer. The page still works.",
      "no-gpu": "This computer's graphics can't run AI on the device. The page still works.",
      "low-memory": "This computer has too little memory to run AI on the device. The page still works.",
    };
    return texts[reason] || "On-device AI can't run here. The page still works.";
  }

  /**
   * The id WebLLM loads for a model: its 32-bit build on a GPU without 16-bit floats.
   *
   * :param id: The model's id in MODELS.
   * :param device: What inspect() found, or null before it ran.
   * :return: The id to load.
   */
  static engineId(id, device) {
    return device && !device.f16 ? id.replace("q4f16_1", "q4f32_1") : id;
  }
}
