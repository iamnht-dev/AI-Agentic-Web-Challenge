# NoKey: open agentic websites that work without an API key

An agentic website needs a model to run its agents. NoKey explores browser-local
inference as an alternative to a visitor-supplied provider key or site-funded inference.
It is experimental; the root README records measured quality and latency limits.

NoKey runs the site's agents on an open model **in the visitor's own browser**, on their
GPU with WebGPU. Local inference needs no provider key, account or inference server. Model files are
downloaded first; site tools and BYOK mode can still make network requests. The site's agent network and the
[agentify-website](https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website)
runtime stay exactly as they are: to the runtime, NoKey is one more OpenAI-compatible router.

## Add it to a site

1. Copy this folder's `nokey.js`, `boot.js`, `worker.js`, `src/` and `vendor/` into the
   site, as `nokey/`. The site does not need `tests/` or this README.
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
3. Load the drop-in installer before the page's own scripts, with one line in
   `index.html`:
   ```html
   <script type="module" src="nokey/boot.js"></script>
   ```
   `boot.js` calls `NoKey.install()` with default options. Module scripts run in document
   order, so `window.fetch` is wrapped before the runtime sends its first request. With
   default options, NoKey answers each request from the system prompt, the tools and the
   tool results in it. The site's agents, its runtime and its page code stay as they are.

To give NoKey options, call `NoKey.install(options)` from `nokey.js` instead, before the
runtime boots, as Cơm Tấm Cô Ba's [site.js](../com-tam_agentified/site.js) does. NoKey
installs once, so whichever install runs first sets the options.

A visitor who adds their own key in the runtime's AI model settings uses their provider
instead, as before.

## Options

`NoKey.install(options)` takes these, all optional:

| Option | What it does |
| --- | --- |
| `mount` | An element or selector for NoKey's status line and download offer. A small floating panel when left out. |
| `lookupReplies` | Optional `"records"`: after the front agent chooses to reply from one successful, non-empty lookup, show its exact record names and numeric values instead of generated prose. Default behavior is unchanged. Actions and toolbox replies continue normally; invalid, empty and multiple lookups use normal handling. This does not validate whether the model chose the right filters. |
| `model` | The model to use when the visitor hasn't chosen one, from `NoKey.MODELS`. |
| `prime` | The URL of the site's prime file: the system prompt and tools the runtime sends with a first message. NoKey has the model read them while the page loads, so the first answer doesn't wait. `com-tam_agentified/tests/nokey-prime.test.mjs` writes and checks Cô Ba's. |
| `readAhead` | An async function that returns facts that don't change during a visit, as `{tool, note, result}`. The model reads them with the instructions, as if it had called that tool. |
| `contextNote` | A function `(message, language)` that returns a short note for each new visitor message: what changes during a visit, such as the current order. |
| `examples` | Examples of good answers for small models, as `[{visitor, note, answer}]`. An example that calls a tool can go on with `result`, the tool's result as the model reads it, and `reply`, the answer after it. Cô Ba's examples only show how to call its tools, so no answer to a question is written in advance. |

## Public interface

`nokey.js` and `boot.js` are NoKey's only entry points. A page imports nothing from `src/`.

| Member of `NoKey` | What it does |
| --- | --- |
| `install(options)` | Wraps `window.fetch`: the page's requests to `…/nokey/v1/chat/completions` and `…/nokey/v1/models` on its own origin go to NoKey, and every other request passes on. Call it before the runtime boots. Later calls do nothing. |
| `renderSettings(element)` | Draws the model choice and the delete button in the site's own settings. With no element, it refreshes the last one. |
| `isReady()` | Tells whether the model can answer now. |
| `switchModel(id)` | Switches to another model of `MODELS`, downloading it if needed. |
| `deleteModel()` | Deletes the model from this browser and offers the download again. |
| `MODELS` | The models NoKey offers, best first, with their labels and download sizes. |

Read-only fields, for pages and measurements:

- `state`: idle, unsupported, offer, declined, loading, warming, ready, thinking or error.
- `device`: what NoKey found about the device, or null before it looked.
- `warmSeconds`: how long the model took to read the site's instructions at page load.
- `steps`: one entry per generation in this tab, with what the model read, its raw answer,
  the cache's use, the seconds and token counts, the guard that acted on it, and any
  lookup's arguments and records.
- `session`: the conversation. `NoKey.session.index.summary()` describes the lists NoKey
  found in the site's data.
- `examples`: a copy of the examples the site gave `install()`.

The page can follow NoKey with two window events:

- `nokey:state`, with `{state, text, percent, model}`, whenever NoKey sets its state or
  its status line.
- `nokey:progress`, while the model answers, with `{phase, plan, tool, afterTool}`. The
  phases are:
  - `reading`, with `afterTool` true when the model reads a tool's result;
  - `planning`, with the model's plan so far;
  - `tool`, with the tool's name, `nokey_lookup` included, while the model calls it and
    while NoKey runs a lookup;
  - `writing`, while the model writes a reply;
  - `checking`, while NoKey checks the reply, before its first piece goes out;
  - `done`.

  No event carries the reply's text: the reply reaches the page only once it is checked,
  through the runtime, in short pieces.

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

`nokey.js` looks after the model, from the offer to download it to deleting it, and leaves
the rest to the modules in `src/`. `worker.js` runs [WebLLM](https://github.com/mlc-ai/web-llm)
in a Web Worker, so the page stays responsive. The modules in `prompt/`, `grounding/` and
`protocol/` use no browser APIs, so Node tests import them directly.

| Folder | Files | What they do |
| --- | --- | --- |
| `src/core/` | `router.js`, `session.js`, `warmup.js`, `responder.js`, `answer-loop.js`, `guards.js`, `grammars.js`, `generator.js`, `turn-clock.js` | Answer the runtime's requests one at a time: the router and its queue, the conversation and its cache plan, the warmup at page load, the generations of one request and the guards on them, the fixed set of grammars, one WebLLM generation, and the time budget of a visitor message |
| `src/engine/` | `models.js`, `device.js`, `loader.js` | The models and their limits, the device check, and loading, unloading and deleting the model |
| `src/prompt/` | `tool-prompt.js`, `messages.js`, `language.js`, `compact.js`, `answer-reader.js` | NoKey's instructions and the answer grammar, the runtime's messages as the model reads them, the visitor's language, compact tool results, and the model's answers read back |
| `src/grounding/` | `numbers.js`, `data-index.js`, `record-fields.js`, `lookup.js`, `lookup-schema.js`, `reply-check.js`, `given-values.js` | Numbers and money in text, the lists of records in the site's data, `nokey_lookup`, the reply check, and values in tool calls that nobody gave |
| `src/protocol/` | `event-stream.js`, `answer-memory.js` | The answer as OpenAI-compatible server-sent events, sent in pieces, and the model's raw answers kept for cache reuse |
| `src/ui/` | `status.js`, `panel.js`, `settings.js`, `styles.js` | The state and the page's events, the status line and download offer, the settings, and NoKey's CSS |

**Tool calls under a grammar.** The model answers in JSON that WebLLM's grammar engine
enforces token by token: `{"plan", "next": "<tool name>", "tool_calls"}` to call a tool, or
`{"plan", "next": "reply", "language", "reply"}` to answer. For the agent the visitor talks
to, the schema is built from the request's own tools, so every call names a real tool with
arguments of the right type and an allowed id. Naming the tool in `next` before writing the
call made small models call tools instead of describing them. One answer can hold up to 8
calls, so a whole group's order goes in at once.

WebLLM keeps every grammar it compiles, in a WebAssembly memory of at most 2 GB, and a
grammar with a site's tools takes a few hundred megabytes there. So a page uses a fixed
small set (`grammars.js`): the answer grammar of the agent the visitor talks to, which
always offers `nokey_lookup` and which the warmup compiles; one grammar that every other
agent shares, with any tool name, from which NoKey keeps only calls of the request's tools;
a reply alone; and the fallback sentence.

**Replies in the visitor's language.** `Language.detect` tells a message's language from
its script, or from common words for languages in Latin script. Each visitor message
carries a tag that names it, and the reminder comes back after each tool result, where
small models drift to English.

**Speed.**

- The prime file and `readAhead` let the model read the instructions and the facts before
  the visitor types. The warmup ends that opening with a fixed answer,
  `{"warmup": "done"}`, which is no reply, so a new chat has no earlier reply to copy. The
  first visitor message of a chat starts with a fixed note that the exchange above was a
  warm-up, and each visitor message's note gives the visitor's date and time zone.
- The model's earlier answers go back to it exactly as it wrote them, so WebLLM reuses its
  cache: the next step reads only what is new. WebLLM keeps its cache only for a request
  that continues the conversation it holds, so a new chat, apart from the first after the
  warmup, reads the whole prompt again.
- Tool results are written as compact `key: value` lines.
- The reply goes out only once it is checked, in pieces of up to 24 characters, about 400
  characters a second. The runtime gives each piece to `engine.onAnswerDelta`, so a page
  can show it being typed.

**Guards for small models.** Each guard that asks the model again does so once per
request, with a note in fixed words.

- A call that repeats one already made since the visitor's message, with the same
  arguments, gets its earlier result under the reply grammar, in place of a second run.
  Without a guard, a 1.7B model added the same order four times.
- A reply that repeats the last turn's reply for a different message, or only repeats the
  visitor's question, is asked for again. A second repeat goes out as it is. A first line
  that only repeats the question is dropped.
- A site tool call with a short code-like value, such as `TW-1234`, that no visitor
  message, tool result, page note, read-ahead fact or schema value gave, is asked for
  again. A 1.7B model made up booking codes this way, then told the visitor that nothing
  was found.
- NoKey keeps the time each visitor message's turn started. After the first generation, it
  runs another only while one of 15 seconds fits in the first 80 seconds, and a request that
  starts late replies at once, so the reply comes before the runtime's 90-second warning.
- A generation that fails, as when the grammar engine runs out of memory, runs again once
  on a new engine.
- A reply cut off before its JSON closes still reaches the visitor as text.
- Emoji are taken out of replies; the prompt asks for none, but small models add some.

**One download for every site.** When the browser has
[Cross-Origin Storage](https://github.com/WICG/cross-origin-storage), NoKey asks WebLLM to
keep the model there, so other NoKey sites use the same copy. Browsers don't ship it yet; without it, each
site keeps its own copy.

## Grounding

A 1.7B model reads a question well, but filters, compares and ranks records badly. So the
model says what to look up, and code does the filtering, the sorting and the checking.
Nothing here is written for a site or a question: it works on whatever data a site returns.

**The Data_Index** (`data-index.js`, `record-fields.js`). NoKey adds every JSON tool result
of the conversation, and the facts `readAhead` returns, to the session's index.

- Each array of plain objects becomes a list, named by its JSON path without wrapper keys
  such as `result` or `data`: `menu`, `cart.lines` or `rooms`. A newer list with the same
  name replaces the older one.
- Each field gets a kind: boolean, number (every value reads as a number, such as
  "45.000 ₫"), choice (at most 8 distinct values) or text.
- When at least 80 percent of the records hold money in a text field, such as
  "$145.00 a night, $175.00 on Friday and Saturday nights", the list gets the number
  fields `<field>.amount1` to `amount3`.
- A record's name is its `name` field, or its `title`, `label` or `id` when it has none.
- The index holds at most 12 lists, 200 records per list and 40 fields per list. A new chat
  starts it again from the facts read ahead.

**The lookup** (`lookup.js`, `lookup-schema.js`). The answer grammar offers `nokey_lookup`,
NoKey's own tool, which the runtime never sees. A call is
`{list, filters, sortBy, order, limit}`:

- each filter is `{field, op, value}`, with `equals` or `notEquals` for any field,
  `contains` or `notContains` for a text or choice field, and `atLeast` or `atMost` for a
  number field;
- `sortBy` is a number field, or `""` to keep the list's order, and `order` is
  `"smallest first"` or `"largest first"`;
- `limit` is 0 to 30, where 0 keeps every record, and records tied with the last one kept
  come too.

NoKey runs the call in code and gives the model the records in the same turn, at most 2
lookups per request. The grammar of a call is the same text for every index, so WebLLM
compiles it once per page. The lists and their fields reach the model in a note next to
the data that brought them, and while the index holds lists, each visitor message's note
asks the model to call `nokey_lookup` before it picks, filters or ranks records. The system
prompt describes the tool in fixed words, so it does not change as data arrives and the
cache stays valid.

- A list or field the index does not hold gets an error that names the ones it holds.
- A call that matches nothing tells the model to say that none match, and to name no
  record.
- Some mistakes whose meaning is plain are forgiven, with a note in the result: a field
  name written another way, such as `Price`, a `sortBy` that is not a number field, and
  `equals` filters on one field, read as either value.

**The reply check** (`reply-check.js`, `numbers.js`, `guards.js`). Every reply is checked
before the visitor sees it, after a `checking` progress event.

- Record names are found folded for case and accents, at word edges, longest first.
- After a lookup, a reply that names records the lookup did not return is replaced by the
  lookup's records. When it returned none, the model is asked once more to say so.
- A money amount, such as "45.000 ₫", "$12.50" or "20 EUR", is wrong when it is in none of
  the site's data and the visitor's messages, or when its line names exactly one record and
  it is none of that record's values. 100 times an amount also counts, for sites that keep
  prices in cents.
- A reply with a wrong amount is asked for once more, with the site's values for the
  records it names. If it is still wrong, the model writes one sentence in the visitor's
  language, under its own grammar: it could not confirm the answer, and the page shows the
  details. When that sentence has an amount, or no generation is left, NoKey sends
  "I could not confirm this answer. The page shows the details."

**Grounding limits.**

- The check sees only record names and money amounts. A wrong rule, date or yes or no
  passes it.
- Names are checked only after a lookup in the same turn. Records the model picks without
  a lookup go unchecked.
- The model must choose to call the lookup, and write the right filters and order. In the
  held-out run, it called `nokey_lookup` only on Cơm Tấm Cô Ba, which gives NoKey its menu
  to read ahead, and not on the three example sites, whose data comes from tool results.
- Data that is not a JSON array of plain objects, such as prose in the instructions, is
  read by the model alone.

## Models

| Model | Download | Use |
| --- | --- | --- |
| Qwen3 1.7B (default) | 968 MB | Better answers; for computers with 8 GB of memory or more |
| Qwen3 0.6B | 335 MB | Lighter, more mistakes; for weaker computers |

[Qwen3](https://qwenlm.github.io/blog/qwen3/) supports 119 languages and dialects. NoKey
uses a context of 8,192 tokens. On a GPU without 16-bit float support, it uses the 32-bit
build of the same model.

## Measured results

The latest held-out run asked 34 questions, never used to tune NoKey, on four sites, three
of them the challenge's own examples, in Vietnamese, English, French and Japanese. NoKey at
commit `5d9b9fd`, with Qwen3 1.7B in Chrome on an ASUS TUF F15 with an NVIDIA RTX 3050
Laptop GPU (4 GB), plugged in, gave 11 Correct replies (32 percent), 5 Incomplete, 7 Wrong
and 11 Off_Topic. Of the 26 replies to questions that change nothing on the site, first
questions of a visit left out, 1 completed within 8 seconds, and their median was 23.7 s.
The slowest reply took 38.4 s, and the pages sent no request to other hosts. So the run met
the targets of every reply within 90 seconds and no other hosts, and missed those of no
Wrong, no Off_Topic, 70 percent Correct and half within 8 seconds. The
[report](../eval/reports/2026-12-29T12-56-18-held-out.md) has every reply, and
[eval/README.md](../eval/README.md) the scoring rules.

## Make a site work well on small models

- **Keep the rules in the site's code.** Prices, totals, fees and opening hours come back
  from site actions, so the model only reports them.
- **Say what an action did not do.** After adding to the order, Cô Ba's result says
  `placed: false` and what the visitor does next; before that, the model told visitors
  their order was placed.
- **Name what each id means** in the argument's description, such as
  `chay = Cơm tấm chay (Vegetarian broken rice plate)`.
- **Let one call do a group's work.** One `add_to_cart` call with a list of items is
  faster and more reliable than one call per item.
- **Keep the prompt small.** Cô Ba turned off chat widgets (CRUSE), which cut its system
  prompt by about half.
- **Return data as records.** Give tool results and read-ahead facts as JSON arrays of plain
  objects, one record per item, with a `name` and the item's own fields, such as `price`,
  `category` or `spicy`. NoKey can then look the records up and check replies against
  them. A list named after a question, such as the dishes that are not spicy, answers only
  that question.
- **Give facts to read ahead.** `readAhead` puts the site's records in the index before the
  first message, so the model can look them up at once.

## Limits

- Needs WebGPU: a recent Chrome or Edge on a computer.
- Small models still make mistakes: 7 Wrong and 11 Off_Topic replies of 34 in the held-out
  run. The grounding limits above say what the checks cannot catch. A site's confirmation
  dialog for irreversible actions shows the real call before anything happens.
- NoKey offers only models under 1 GB, so a stronger model such as Qwen3 4B, a 2.3 GB
  download, is not an option.
- Most replies take more than 8 seconds. A new chat reads the site's whole prompt again,
  3,100 to 4,800 tokens at 250 to 265 tokens a second on the laptop above, and a site's
  state result of 900 to 2,600 tokens adds 5 to 14 seconds. Rewinding WebLLM's cache to
  the start that every chat shares brought 9 of 26 dev replies within 8 seconds, but it
  moved 3 Scores to worse and needs a patch to WebLLM, so NoKey does not include it.
- Decoding is greedy, but the model's input holds the time and new request ids, so some
  replies change from one run to the next.
- The runtime gives each message 90 seconds. NoKey answers at once with what to do while
  the model is still downloading, instead of making the visitor wait.
- The conformance check can't see a model in the browser, so it tests the page with a
  visitor's key. It still passes, with a warning that says so.

## License

Apache 2.0. `vendor/web-llm.js` is WebLLM 0.2.89 (Apache 2.0), unchanged; see
[vendor/LICENSE-web-llm.txt](vendor/LICENSE-web-llm.txt).


## Development status

This is an experimental router. Structured output and record/money checks do not guarantee
correct understanding or safe business actions. See the root README for measured failures
and [CONTRIBUTING.md](../CONTRIBUTING.md) for regression and real-model evaluation guidance.
