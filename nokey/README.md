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

A visitor who adds their own key in the runtime's AI model settings uses their provider
instead, as before.

## Options

`NoKey.install(options)` takes these, all optional:

| Option | What it does |
| --- | --- |
| `mount` | An element or selector for NoKey's status line and download offer. A small floating panel when left out. |
| `model` | The model to use when the visitor hasn't chosen one, from `NoKey.MODELS`. |
| `prime` | The URL of the site's prime file: the system prompt and tools the runtime sends with a first message. NoKey has the model read them while the page loads, so the first answer doesn't wait. `com-tam_agentified/tests/nokey-prime.test.mjs` writes and checks Cô Ba's. |
| `readAhead` | An async function that returns facts that don't change during a visit, as `{tool, note, result}`. The model reads them with the instructions, as if it had called that tool. |
| `contextNote` | A function `(message, language)` that returns a short note for each new visitor message: what changes, such as the current order, and the facts that answer the message. |
| `examples` | Examples of good answers for small models, as `[{visitor, note, answer}]`. An example that calls a tool can go on with `result`, the tool's result as the model reads it, and `reply`, the answer after it. |

`NoKey.renderSettings(element)` draws the model choice and the delete button in the site's
own settings. `NoKey.isReady()` tells whether the model can answer now.

The page can follow NoKey with two window events:

- `nokey:state`, with `{state, text, percent}`: idle, offer, loading, warming, ready,
  thinking, declined, error or unsupported.
- `nokey:progress`, while the model answers, with `{phase, plan, tool, text}`: `reading`
  (with `afterTool` when it reads a tool's result), `planning` (the model's plan so far),
  `tool` (the tool it chose, before it has written the call), `writing` (the reply so far)
  and `done`.

The page's CSS animations pause while the model works, because they share the GPU with it.
Give the class `nokey-live` to a small "thinking" indicator that should keep moving. One
small spinner cost about 8% of the model's speed in our measurements.

## What the visitor sees

- The first time, NoKey checks the device and offers a model, with the size of the
  one-time download. Nothing is downloaded before the visitor chooses.
- After that, the model starts from the browser's cache, reads the site's instructions in
  the background, and shows **Ready**.
- If the device turns out slow, NoKey suggests the lighter model.
- A browser without WebGPU gets a plain message that says to use Chrome or Edge on a
  computer, or to add a key.

## How it works

| Part | What it does |
| --- | --- |
| `nokey.js` | Answers `fetch()` calls to `…/nokey/v1/chat/completions` in the page, checks the device, loads the model after the visitor agrees, and streams answers back as server-sent events |
| `worker.js` | Runs [WebLLM](https://github.com/mlc-ai/web-llm) in a Web Worker, so the page stays responsive |
| `translate.js` | Turns the runtime's OpenAI messages and tools into a prompt and a JSON schema, and the model's JSON back into tool calls or text |

**Tool calls a small model can't get wrong.** The model answers in JSON that WebLLM's
grammar engine enforces token by token: `{"plan", "next": "<tool name>", "tool_calls"}` to
call a tool, or `{"plan", "next": "reply", "language", "reply"}` to answer. The schema is
built from the request's own tools, so every call names a real tool with arguments of the
right type and an allowed id. Naming the tool in `next` before writing the call made small
models call tools instead of describing them. One answer can hold up to 8 calls, so a
whole group's order goes in at once.

**Replies in the visitor's language.** `ToolPrompt.detectLanguage` tells a message's
language from its script, or from common words for languages in Latin script. Each visitor
message carries a tag that names it, and the reminder comes back after each tool result,
where small models drift to English.

**Speed.**

- The prime file and `readAhead` let the model read the instructions and the facts before
  the visitor types.
- The model's earlier answers go back to it exactly as it wrote them, so WebLLM reuses its
  cache: the next step reads only what is new.
- Tool results are shortened to what the model needs.
- The reply streams as it is written. The runtime gives each piece to `engine.onAnswerDelta`,
  so a page can show it being typed.

**Guards for small models.**

- A call that repeats one already made since the visitor's message, with the same
  arguments, is replaced by a reply. Without this, a 1.7B model added the same order four
  times.
- A reply cut off before its JSON closes still reaches the visitor as text.
- Emoji are taken out of replies; the prompt asks for none, but small models add some.

**One download for every site.** When the browser has
[Cross-Origin Storage](https://github.com/WICG/cross-origin-storage), NoKey asks WebLLM to
keep the model there, so other NoKey sites use the same copy. Browsers don't ship it yet; without it, each
site keeps its own copy.

## Models

| Model | Download | Use |
| --- | --- | --- |
| Qwen3 1.7B (default) | 968 MB | Better answers; for computers with 8 GB of memory or more |
| Qwen3 0.6B | 335 MB | Lighter, more mistakes; for weaker computers |

[Qwen3](https://qwenlm.github.io/blog/qwen3/) supports 119 languages and dialects. NoKey
uses a context of 8,192 tokens. On a GPU without 16-bit float support, it uses the 32-bit
build of the same model.

## Measurements

On an ASUS TUF F15 with an **NVIDIA RTX 3050 Laptop GPU (4 GB)**, in Chrome, plugged in,
with Qwen3 1.7B, on Cơm Tấm Cô Ba's real agent network and site actions, through the
unchanged runtime:

| Test | Result |
| --- | --- |
| Model speed | 19–23 tokens/s writing, 120–180 tokens/s reading |
| Instructions read ahead at page load | 17–45 s, once per visit, in the background |
| Simple question | first words after 2–3 s, full answer after 5–6 s |
| Group order for 3 people | order filled after 4–5 s, reply complete after about 12 s |
| Page animations paused while the model works | writing speed from 8–14 to 24–27 tokens/s, with an earlier page |
| One small spinner kept moving (`nokey-live`) | about 8% slower writing |
| With a game running on the same GPU | 10–13 tokens/s writing |
| Requests to other hosts during the chat | **None** (the one-time model download comes from Hugging Face) |
| Chrome's built-in model (Prompt API) | Unavailable on this laptop |

## Make a site work well on small models

- **Keep the rules in the site's code.** Prices, totals, fees and opening hours come back
  from site actions, so the model only reports them.
- **Put the facts next to the question.** Lists such as "dishes that aren't spicy", added
  by `contextNote` to the message that asks, beat the same lists read at the start.
  Leave them out of orders: next to an order, they made the model swap dishes.
- **Say what an action did not do.** After adding to the order, Cô Ba's result says
  `placed: false` and what the visitor does next; before that, the model told visitors
  their order was placed.
- **Name what each id means** in the argument's description, such as
  `chay = Cơm tấm chay (Vegetarian broken rice plate)`.
- **Let one call do a group's work.** One `add_to_cart` call with a list of items is
  faster and more reliable than one call per item.
- **Keep the prompt small.** Cô Ba turned off chat widgets (CRUSE), which cut its system
  prompt by about half.

## Limits

- Needs WebGPU: a recent Chrome or Edge on a computer.
- Small models still make mistakes. A site's confirmation dialog for irreversible actions
  shows the real call before anything happens.
- The runtime gives each message 90 seconds. NoKey answers at once with what to do while
  the model is still downloading, instead of making the visitor wait.
- The conformance check can't see a model in the browser, so it tests the page with a
  visitor's key. It still passes, with a warning that says so.

## License

Apache 2.0. `vendor/web-llm.js` is WebLLM 0.2.89 (Apache 2.0), unchanged; see
`vendor/LICENSE-web-llm.txt`.
