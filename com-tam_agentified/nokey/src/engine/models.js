// The models NoKey offers and the limits it runs them with, as plain data with no
// browser dependencies, so Node tests can read them.

/**
 * The models NoKey offers, best first. Both are under 1 GB and speak 119 languages.
 * sizeMB is the download, measured from the model files; vramMB what the GPU needs.
 */
export const MODELS = {
  "Qwen3-1.7B-q4f16_1-MLC": {
    label: "Qwen3 1.7B",
    sizeMB: 968,
    vramMB: 2040,
    minMemoryGB: 8,
    note: "Better answers",
  },
  "Qwen3-0.6B-q4f16_1-MLC": {
    label: "Qwen3 0.6B",
    sizeMB: 335,
    vramMB: 1403,
    minMemoryGB: 4,
    note: "Lighter, more mistakes",
  },
};

/**
 * The model used when the visitor has not chosen one.
 */
export const DEFAULT_MODEL = "Qwen3-1.7B-q4f16_1-MLC";

/**
 * Context window for the model, in tokens. Both models' cache for 8,192 tokens fits
 * next to their weights on a 4 GB laptop GPU.
 */
export const CONTEXT = 8192;

/**
 * The longest answer, in tokens.
 */
export const MAX_ANSWER_TOKENS = 600;

/**
 * Tokens kept free for the next answer when NoKey decides whether a conversation
 * still fits in the context window.
 */
export const ANSWER_ROOM = 800;

/**
 * Below these speeds, in tokens per second, NoKey suggests a lighter model: reading a
 * site's instructions would take over half a minute, or replies would crawl.
 */
export const SLOW_PREFILL = 60;
export const SLOW_DECODE = 6;
