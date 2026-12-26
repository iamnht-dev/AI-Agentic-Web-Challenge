# NoKey: open agentic websites that work without an API key

Every open agentic website needs a model to run its agents. Today a visitor has to bring
their own API key, or the site has to pay for every message. Most visitors have no key,
so most agentic websites only work for developers.

NoKey runs the site's agents on an open model **in the visitor's own browser**, on their
GPU with WebGPU. No key, no account, no server, no cost, and the conversation never leaves
the device. The site's agent network and the
[agentify-website](https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website)
runtime stay exactly as they are: to the runtime, NoKey is one more OpenAI-compatible router.

## Add it to a site

1. Copy this folder's `nokey.js`, `translate.js`, `worker.js` and `vendor/` into the site,
   as `nokey/`.
2. Point the default router at it in `agent-manifest.json`, and keep a router for
   visitors' own keys:

   ```json
   "llm_router": {
     "base_url": "./nokey/v1",
     "publisher_funded": true,
     "mock": false,
     "byok_router": "https://api.otari.ai/api/v1"
   }
   ```

   `publisher_funded` tells the runtime not to ask for a key. Nothing is paid: the
   visitor's device does the work.
3. Install it before the runtime boots, for example at the top of `site.js`:

   ```js
   import { NoKey } from "./nokey/nokey.js";
   NoKey.install();
   ```

A visitor who adds their own key in **⚙ AI model settings** uses their provider instead,
as before.

## What the visitor sees

- A small **NoKey** panel in the corner. The first time, it offers a choice of model and
  says how big the one-time download is. Nothing is downloaded before the visitor chooses.
- After that, the model starts from the browser's cache in a few seconds, and the panel
  shows **Ready**, then a seconds counter while the model works.
- A browser without WebGPU gets a plain message that says to use Chrome or Edge, or to
  add a key.

## How it works

| Part | What it does |
| --- | --- |
| `nokey.js` | Answers `fetch()` calls to `…/nokey/v1/chat/completions` in the page, runs the queue, shows the panel, and loads the model after the visitor agrees |
| `worker.js` | Runs [WebLLM](https://github.com/mlc-ai/web-llm) in a Web Worker, so the page stays responsive |
| `translate.js` | Turns the runtime's OpenAI messages and tools into a prompt and a JSON schema, and the model's JSON back into streamed tool calls or text |

**Tool calls a small model can't get wrong.** The model answers in one of two JSON
shapes, `{"tool_calls": [...]}` or `{"reply": "..."}`. The JSON schema is built from the
request's own tools, and WebLLM's grammar engine enforces it token by token, so every call
names a real tool with arguments of the right type and an allowed id. One answer can hold
several calls, so a whole group's order goes in at once.

**Guards for small models:**

- A call that repeats one already made since the visitor's message, with the same
  arguments, is replaced by a reply. Without this, a 1.7B model added the same order four times.
- A reply cut off before its JSON closes still reaches the visitor as text.
- The model's earlier answers go back to it exactly as it wrote them, so WebLLM reuses its
  KV cache: the second step of a message read 280 new tokens instead of 2,500.
- The page's CSS animations pause while the model works. On a laptop GPU they share the
  GPU with the model.

## Measurements

On an ASUS TUF F15 with an **NVIDIA RTX 3050 Laptop GPU (4 GB)**, in Chrome 159, on
Cơm Tấm Cô Ba's real agent network and site actions. Each "message" is one visitor
message, end to end, through the unchanged runtime.

| Test | Result |
| --- | --- |
| Group order: "a sườn bì chả for Minh, a vegetarian plate for Lan and two iced teas for me (Huy)" | **Qwen3 4B: right dish, person and quantity for all 3 people**, in 28 s. Qwen3 1.7B: wrong dish for Lan and wrong name for the visitor. |
| "Which dishes are vegetarian or not spicy, and which have fish sauce?" | Qwen3 4B: correct table of all 9 items, in 48 s |
| Delivery order with confirmation | Qwen3 4B: right zone, address and cart version; the site's dialog showed the split bill; 36 s |
| CSS animations paused while the model works | Qwen3 1.7B decode from 8–14 to 24–27 tokens/s; prefill from ~210 to ~330 tokens/s |
| Context window on a 4 GB GPU, Qwen3 4B | 4,096 tokens: 16–18 tokens/s. 6,144 tokens: 5–6 tokens/s (spills out of GPU memory) |
| Requests to other hosts during the chat | **None** (the one-time model download comes from Hugging Face) |
| Chrome's built-in model (Prompt API) | Unavailable on this laptop: it needs more than 4 GB of GPU memory, or 16 GB of RAM |

## Make a site work well on small models

- **Keep the rules in the site's code.** Prices, totals, fees and opening hours come back
  from site actions, so the model only reports them.
- **Keep the prompt small.** Small models get 4,096 tokens on a 4 GB GPU. Cơm Tấm Cô Ba
  turned off chat widgets (CRUSE), which cut its system prompt from 5,801 to 2,749
  characters.
- **Name what each id means** in the argument's description, such as
  `chay = Cơm tấm chay (Vegetarian broken rice)`.
- **Let one call do a group's work.** One `add_to_cart` call with a list of items is
  faster and more reliable than one call per item.

## Limits

- Needs WebGPU: a recent Chrome or Edge on a computer. Phones and Safari get the
  plain message.
- The first download is large: 1.1 GB or 2.4 GB, once per browser.
- Small models still make mistakes. The site's confirmation dialog shows the real order
  before anything irreversible happens.
- The runtime gives each message 90 seconds. NoKey answers at once with what to do while
  the model is still downloading, instead of making the visitor wait.
- The conformance check can't see a model in the browser, so it tests the page with a
  visitor's key. It still passes, with a warning that says so.

## License

Apache 2.0. `vendor/web-llm.js` is WebLLM 0.2.89 (Apache 2.0), unchanged; see
`vendor/LICENSE-web-llm.txt`.
