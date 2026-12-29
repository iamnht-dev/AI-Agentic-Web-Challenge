# Design Document

## Overview

NoKey answers an agentic website's model requests with Qwen3 1.7B in the visitor's browser. This design grounds those answers. The model reads the question and chooses what to look up. NoKey's code filters, ranks and checks the result against the site's own data, then shows the reply. Nothing in it is written for a particular site or question, and a fixed question set measures it on four sites.

Three changes carry the feature:

1. **A lookup tool over the site's data.** NoKey finds lists of records in the site's tool results and offers the model its own tool, `nokey_lookup`, to filter, sort and limit them. The Runtime never sees this tool.
2. **A check before the visitor sees a reply.** Record names after a lookup, and money amounts in any reply, must match the site's data. A failed check leads to one retry, then to an honest "could not confirm".
3. **Generic guards.** A reply identical to the previous turn's reply gets one retry. NoKey's instructions tell the model to state what the site can help with when a question is out of scope, and to say it is not sure instead of guessing.

The feature also reorganizes the code, as Requirement 10 asks.

- **NoKey:** the two large files `nokey.js` (1,421 lines) and `translate.js` (1,080 lines) become small modules in `nokey/src/`, grouped by concern.
- **Demo site:** its page code, `script.js` (1,357 lines), moves into `js/` modules, as the challenge's example sites do.
- **Measurement:** the tools become a committed `eval/` folder.

### Key decisions

| Decision | Chosen | Rejected, and why |
| --- | --- | --- |
| Who filters and compares | Code, through `nokey_lookup`, over records in the site's tool results | Qwen3 thinking mode: 12–64 s per question, the context filled by the 7th question, and 2 of 4 filter or rank questions still wrong. Qwen3 4B: a 2.3 GB download, over the 1 GB limit. Answer code for one site (`answers.js`): rules for particular questions, removed. |
| Where the data comes from | Every JSON tool result in the conversation, plus the site's read-ahead facts when it gives them | A list each site must declare for NoKey: work on every site, against Requirement 2 |
| Text fields such as "Dogs on a lead welcome." or "Adults $38.00, children $22.00" | Few distinct values become choices in the grammar. Money in text becomes number fields `<field>.amount1` to `amount3`. | Asking sites for typed fields: the example sites publish text as their pages show it |
| The prompt and the cache | The system prompt describes `nokey_lookup` in fixed words. List names and fields come in a note next to the data that brought them, and as enums in the grammar. | Naming lists in the system prompt: the prompt would change as data arrives, and WebLLM would read the whole conversation again, about 20 s |
| When the visitor sees a reply | After the check, sent in short pieces so the chat types it out | Streaming while the model writes: a wrong draft would show before the check |
| A wrong amount after one retry | The model writes one sentence saying it could not confirm the answer, in the visitor's language | Code-written sentences per language: text written for particular languages |
| Adding NoKey to a site | One module script, `nokey/boot.js`, before the site's scripts, plus the manifest's router | Editing each site's `site.js` |
| Measuring | `eval/`, with fixed question sets for 4 sites, a dev half and a held-out half | Hand checks in `lab/`: not repeatable, and only on the demo site |

## Architecture

```mermaid
flowchart LR
  V[Visitor] --> UI[Site chat, the Runtime's UI]
  UI --> RT[Runtime agent loop]
  RT -- "fetch ./nokey/v1/chat/completions" --> R[core/router]
  R --> RS[core/responder]
  RS --> S[core/session: cache plan, notes, Data_Index, last reply]
  RS --> P[prompt/*: instructions, grammar, messages, language]
  RS --> G[grounding/*: data index, lookup, reply check]
  RS --> GEN[core/generator]
  GEN --> W[worker.js: WebLLM on the GPU]
  RS -- "checked reply as SSE pieces, or site tool calls" --> RT
  RS -. "nokey:progress" .-> UI
```

The Runtime runs one model request per agent step. NoKey answers each request with either calls to the site's tools, which the Runtime runs, or a checked reply. Inside one request, NoKey may run several model generations: lookups, a retry after a failed check, and a fallback. The Runtime sees none of them.

A question that needs a lookup, on the demo site, whose read-ahead facts already hold the menu:

```mermaid
sequenceDiagram
  participant RT as Runtime
  participant RS as Responder
  participant M as Model
  participant L as Lookup and Reply_Check
  RT->>RS: request (system, tools, "1 món ăn rẻ nhất ko phải nước uống")
  RS->>M: messages + grammar (site tools, nokey_lookup, reply)
  M-->>RS: nokey_lookup {list: menu, filters: [category notEquals drink], sortBy: price, limit: 1}
  RS->>L: run the lookup
  L-->>RS: 1 record: Trứng ốp la, price 8.000 ₫
  RS->>M: result of nokey_lookup + language reminder
  M-->>RS: reply
  RS->>L: check names and amounts
  L-->>RS: passed
  RS-->>RT: reply in short SSE pieces, then stop
```

On a site with no read-ahead facts, the first step differs. The model first calls the site's read tool, such as `website_get_guesthouse_state`, which goes back to the Runtime. The next request carries that tool's result. NoKey indexes the result's lists, and `nokey_lookup` becomes available.

### Folder layout

```text
nokey/                        the library; a site copies it without tests/ and README.md
  nokey.js                    public facade: install(), renderSettings(), isReady(), switchModel(), deleteModel()
  boot.js                     Drop_In_Installer: NoKey.install() with default options
  worker.js                   the Web Worker that hosts WebLLM
  src/
    core/
      router.js               answers fetch() calls to ./nokey/v1/*, one request at a time
      session.js              one conversation: cache plan, page notes, Data_Index, last reply
      warmup.js               reads the site's instructions and read-ahead facts at page load
      responder.js            one request: generations, lookups, guards, reply check, pieces
      generator.js            one WebLLM generation under a grammar
    engine/
      models.js               the models, their sizes, the context and speed limits
      device.js               WebGPU, 16-bit float, GPU and memory checks
      loader.js               download, load, unload, delete, Cross-Origin Storage, speed
    prompt/
      tool-prompt.js          NoKey's instructions and the answer grammar
      messages.js             Runtime messages to model messages; prefix and repeat tests
      language.js             language detection, the language rule and reminders
      compact.js              compact text for JSON tool results
      answer-reader.js        reads the model's JSON answer, its plan and its next step
    grounding/
      numbers.js              numbers and Money_Amounts in text
      data-index.js           DataIndex: the lists of records found in Site_Data
      lookup.js               nokey_lookup: its fixed description, its grammar, running it
      reply-check.js          record names and amounts in a reply, and the verdict
    protocol/
      event-stream.js         OpenAI-compatible server-sent events, in pieces
      answer-memory.js        the model's raw answers, sent back for cache reuse
    ui/
      status.js               states, nokey:state and nokey:progress events, the busy class
      panel.js                status line, download offer, speed advice
      settings.js             model choice and delete button
      styles.js               NoKey's CSS
  vendor/                     WebLLM 0.2.89, unchanged, with its license
  tests/                      Node tests: core/, grounding/, prompt/, protocol/
  README.md
com-tam_agentified/           the Demo_Site
  index.html, styles.css
  site.js, site-actions.js, bridge/, runtime/, *.hocon, *.network.json, agent-manifest.json
  chat-panel.js               the chat popup: launcher, header, settings drawer, suggestions
  chat-live.js                the live bubble while a turn runs
  js/
    app.js                    App.page, the running page, which the actions share
    restaurant-data.js        menu, categories, hours, delivery zones, limits, page fact ids
    vietnam-time.js           Vietnam's clock, opening hours, order time checks
    prices.js                 đồng formatting and the delivery fee
    checks.js                 the refusal shape and text clean-up the checks share
    cart.js                   order lines by person, totals, bill split, order note
    order-rules.js            checks and builds a demo order
    page-state.js             what get_restaurant_state and the read-ahead return
    menu-page.js              the page's DOM: menu, cart, form, confirmation
  nokey/                      the copy of nokey/, kept in step by scripts/sync-nokey.mjs
  nokey-prime.json, tests/, fonts/, img/, .well-known/
eval/
  README.md                   how to run it, the scoring rules, the held-out rule
  sites.json                  each site: source, how to prepare it, host, port, selectors
  questions/                  com-tam.json, guesthouse.json, harbor-tours.json, pizza.json
  src/
    prepare.mjs               working copies of the Example_Sites with NoKey added
    serve.mjs                 checks a site's port, then serves the site
    chat-driver.mjs           drives a site's chat in Chrome
    run.mjs                   the command: runs Question_Sets, writes results and summary
    score.mjs                 scores one reply
    report.mjs                summary tables by site, language and set
    machine.mjs               GPU load and temperature, power state, git commit
    contamination.mjs         finds question text in a site's NoKey examples
  tests/                      Node tests for score, report, prepare, contamination, question files
  reports/                    committed summaries, one per reported run
  work/                       git-ignored: prepared sites, Chrome profile, raw results
scripts/
  sync-nokey.mjs              copies nokey/ into the Demo_Site; --check fails on any difference
package.json                  npm scripts and dev dependencies (puppeteer-core, fast-check)
```

`lab/` stays git-ignored, for one-off experiments. Nothing the tests or the evaluation need lives there.

## Components and Interfaces

### NoKey's public interface

- `nokey/nokey.js` exports `NoKey`.
  - Methods: `install(options)`, `renderSettings(element)`, `isReady()`, `switchModel(id)`, `deleteModel()`.
  - Options keep their current meaning: `mount`, `model`, `prime`, `readAhead`, `contextNote`, `examples`.
  - Window events: `nokey:state` and `nokey:progress`.
- `nokey/boot.js` imports `NoKey` and calls `NoKey.install()`. Module scripts run in document order. When the page lists `<script type="module" src="nokey/boot.js">` before its own scripts, `window.fetch` is wrapped before the Runtime boots.
- Read-only fields the Evaluation_Harness uses:
  - `NoKey.state`, `NoKey.device` and `NoKey.warmSeconds`.
  - `NoKey.steps`: one entry per generation, with its input, raw answer, cache use, seconds, token counts, kind, and any lookup's arguments and records.
  - `NoKey.session.index.summary()`.

### core

- **`Router`** (`router.js`)
  - `new Router({nativeFetch, respond})`.
  - `handles(input)` returns `"chat"`, `"models"` or `null`.
  - `fetch(input, init)` queues chat requests one at a time. It answers the models endpoint with an empty list and passes every other request to `nativeFetch`.
- **`Session`** (`session.js`): the state of one conversation.
  - Fields: `memory`, `notes`, `transcript`, `cachedTokens`, `prime`, `index`, `lastReply` and `correction`.
  - `absorb(request)` adds every JSON tool result in the request to `index`.
  - `reset()` runs when a request holds one Visitor message and no earlier answer, which is the Runtime's new chat. It keeps the prime and the read-ahead lists.
  - `noteFor(place, text)`, `plan(converted)`, `cacheCheck(messages)` and `track(sent, result, cache)` keep their current behavior.
- **`warmup(session, engine, options)`** (`warmup.js`): reads the prime file or this browser's saved prompt, and the read-ahead facts, which `index` absorbs. It then primes the cache with the real answer grammar.
- **`Responder`** (`responder.js`): `respond(request, signal)` returns `{response, done}`. Its steps are below.
- **`generate(engine, messages, schema, onRaw)`** (`generator.js`): one buffered WebLLM generation.
  - Settings: `temperature: 0`, `enable_thinking: false`, and the token limit.
  - Returns `{raw, usage, finishReason, seconds}`.

The responder's steps for one request:

```text
tools    = the request's tools without render_cruse
session.absorb(request); if it is a new chat: session.reset()
messages = session.plan(MessageConverter.convert(request, tools, session, examples))
lookups  = []
repeat at most 5 generations:
  grammar = answerSchema(tools, lookups.length < 2 && !index.isEmpty() ? Lookup.schema(index) : null)
  answer  = generate(messages, grammar)                        progress: planning, tool, writing
  if answer calls site tools:  apply the repeated-call guard; return the calls to the Runtime
  if answer calls nokey_lookup: result = Lookup.run(index, args)   progress: tool nokey_lookup
                                append the answer, the result and the reminder; continue
  progress: checking
  if the reply repeats session.lastReply for a different Visitor message, first time:
                                append a note that the message asks something new; continue
  verdict = ReplyCheck.check(reply, context)
  if verdict.strayNames and a lookup ran:  reply = Lookup.rowsReply(last result), or a
                                "none match" sentence when it returned no records
  else if verdict.wrongAmounts, first time: append ReplyCheck.correctionNote(verdict); continue
  else if verdict.wrongAmounts: reply = the fallback sentence (fallback grammar)
  stop
session.lastReply = {visitor, reply}; when NoKey replaced the reply, session.correction = reply
send the reply as SSE pieces, about 400 characters a second, then stop
```

Each internal generation continues the conversation the model already holds, so WebLLM reuses its cache. When NoKey replaces a reply, the model's own answer stays in the transcript to keep the cache. The next Visitor message's note then says which reply the Visitor saw.

### prompt

- **`ToolPrompt`** (`tool-prompt.js`)
  - `usableTools`, `cleanSchema` and `describeSchema` are unchanged.
  - `instructions(tools, examples)` gains `Lookup.DESCRIPTION` and two fixed rules. SCOPE: say what the site can help with when a question is outside its tools and instructions. UNSURE: say it is not sure when no tool result, note or instruction answers.
  - `answerSchema(tools, lookupSchema)`, `replySchema()` and `fallbackSchema()` build the grammars.
- **`MessageConverter`** (`messages.js`)
  - `convert(...)`, which was `ToolPrompt.messages`, puts `Lookup.listsNote(...)` after each tool result that brings new lists. It puts the session's correction note in the next Visitor message.
  - `isPrefix`, `isCondensedFrom`, `repeatsEarlierCall`, `canonical`, `parsedArguments` and `text` are unchanged.
- **`Language`** (`language.js`): `detect(text)`, `RULE`, `reminder(visitor, afterResult)`. The reminder after tool results adds: report only what the results say happened.
- **`CompactText.of(text)`** (`compact.js`) and **`AnswerReader`** (`answer-reader.js`: `read`, `progressOf`, `partialReply`, `withoutEmoji`) move unchanged.

### grounding

- **`Numbers`** (`numbers.js`)
  - `parse(value)` reads `45.000 ₫`, `$12,345.50`, `12,50 €`, `14500` and `1 200`.
  - `moneyAmounts(text)` returns `[{text, value, line}]` for numbers with a currency sign or code before or after them.
  - `all(text)` returns every number in a text.
- **`DataIndex`** (`data-index.js`)
  - `add(source, value)` makes a list from each array of plain objects. The list is named by its JSON path without wrapper keys (`result`, `data`), such as `menu`, `cart.lines` or `rooms`. A newer list with the same name replaces the older one.
  - Field kinds:
    - `boolean`.
    - `number`: every value parses.
    - `choice`: 8 or fewer distinct values, each 60 characters or less.
    - `text`.
    - Derived `<field>.amount1` to `amount3`: the Money_Amounts in a text field, when at least 80 percent of records have one.
  - Other methods: `isEmpty()`, `lists()`, `list(name)`, `recordNames()`, `recordsNamed(name)`, `knownNumbers()`, `listsIn(value)` and `summary()`.
  - Limits: 12 lists, 200 records per list, 40 fields per list.
- **`Lookup`** (`lookup.js`)
  - `NAME` is `"nokey_lookup"`. `DESCRIPTION` is fixed text.
  - `schema(index)` is an `anyOf` with one branch per list, so a call can only name that list's fields:
    - Boolean fields take `equals` or `notEquals` with `"true"` or `"false"`.
    - Choice fields take their values for `equals` and `notEquals`, and any text for `contains` and `notContains`.
    - Number fields take `equals`, `notEquals`, `atLeast` and `atMost` with a number.
    - `sortBy` is one of the list's number fields, or empty. `limit` is 0 to 30.
  - `run(index, args)` returns `{ok, rows, names, text}`. It filters, sorts stably, and applies the limit with ties.
  - `listsNote(lists)` and `rowsReply(result)` write the note and the replacement reply.
- **`ReplyCheck`** (`reply-check.js`)
  - `mentions(text, names)` matches longest names first, folding case and accents, at word edges.
  - `check(reply, {index, lookupNames, knownNumbers, visitorNumbers})` returns `{strayNames, wrongAmounts}`. The rules follow Requirement 4. An amount also counts as known when 100 times it is known, for sites that keep prices in cents.
  - `correctionNote(verdict, index)` lists the site's values for the records the reply named.

### protocol and ui

- `EventStream` keeps its chunk format and gains `pieces(text, size)`.
- `ReplyStream` is removed: replies are no longer streamed before the check.
- `ui/status.js` sends `nokey:progress` with the phases `reading`, `planning`, `tool` (with the tool's name, including `nokey_lookup`), `writing`, `checking` and `done`. It no longer sends draft text.
- `panel.js`, `settings.js` and `styles.js` hold today's UI code, unchanged.

### Demo_Site

- **Page code in `js/`**, in the way the guesthouse example splits its own:
  - `js/app.js` starts the page and holds `App.page`, the running `MenuPage`.
  - `MenuPage` keeps the operations the actions call: `addItems`, `setQuantities`, `checkOrder`, `placeOrder`, `getState`, `orderNote` and `splitBill`. They delegate to `Cart`, `OrderRules` and `PageState`.
  - `RestaurantData`, `VietnamTime`, `Prices` and `Checks` hold the static data and helpers that are `App.*` today.
- **Callers import what they use.** `site-actions.js`, `bridge/bridge-actions.js`, `site.js` and the tests import those modules directly. `index.html` loads `js/app.js` in place of `script.js`.
- **Menu records** gain their `category`. `menuLists()` and `dishLists` go (Requirement 1.4).
- **`site.js`** keeps `mount`, `prime`, `readAhead` and `contextNote`. Its `examples` keep only tool-call shapes: a group `add_to_cart` and a `place_demo_order`. They hold no reply to a question.
- **The chat** is split in two files:
  - `chat-panel.js`: launcher, header, settings drawer and suggestions.
  - `chat-live.js`: the live bubble, with step names for `checking` and `nokey_lookup`.

### Evaluation_Harness

- **`sites.json`** names each site. Each entry gives:
  - its source folder, and `prepare` (`as-is` for the Demo_Site, `adopt` for an Example_Site);
  - its host and port: the Example_Sites keep 8080, 8081 and 8083, the addresses their files name;
  - the chat launcher to click, if any;
  - the page region to read for questions that act.
- **`prepare.mjs`** copies each `adopt` site to `eval/work/sites/<id>/` and adds NoKey's runtime files as `nokey/`. Two pure functions make the only edits, and unit tests cover both:
  - `patchManifest(json)` sets `llm_router` to `{base_url: "./nokey/v1", publisher_funded: true, mock: false}`, keeps `byok_router`, and leaves every other key as it was.
  - `patchIndexHtml(html)` inserts one `<script type="module" src="nokey/boot.js"></script>` before the page's first module script.
- **`serve.mjs`** tries to listen on each port first. It stops with the port's number when the port is taken, then starts `serve_site.mjs` from the challenge repository.
- **`chat-driver.mjs`** uses puppeteer-core with a dedicated Chrome profile in `eval/work/`.
  - It opens the chat and accepts NoKey's recommended model, then waits for `ready`.
  - For each question, it starts a new chat unless the question follows another. It sends the `before` messages first, then the question.
  - When the turn ends, it reads the last reply and the new `NoKey.steps`, and records every request to another host.
- **`run.mjs`**: `node eval/src/run.mjs [--site id] [--set dev|held-out|all] [--report]`.
  - It records the machine first, then checks the examples for overlap.
  - It runs the questions, scores them, and writes `eval/work/results/<time>/results.json` and `summary.md`.
  - With `--report`, it also copies the summary to `eval/reports/`.
- **`score.mjs`**, **`report.mjs`** and **`contamination.mjs`** are pure. `machine.mjs` reads:
  - `nvidia-smi` for the GPU's load, temperature and memory;
  - `Win32_Battery` on Windows for the power state, or `unknown`;
  - `git rev-parse HEAD` for the NoKey version.

### Repository tooling

- **`package.json`** has `"type": "module"`, Node 22 or later, and the dev dependencies `puppeteer-core` and `fast-check`. Its scripts:
  - `test` runs `node --test` over `nokey/tests`, `com-tam_agentified/tests` and `eval/tests`;
  - `sync` and `sync:check`;
  - `build:network`, `serve`, `eval:prepare` and `eval`.
- **`scripts/sync-nokey.mjs`** copies `nokey.js`, `boot.js`, `worker.js`, `src/` and `vendor/` into `com-tam_agentified/nokey/`. With `--check`, it exits with an error and names each file that is missing, extra or different.
- **`.github/workflows/pages.yml`** runs `npm test` and `npm run sync:check` before it publishes the site (Requirement 11).
- **`.gitignore`** adds `eval/work/` and `node_modules/`.

## Data Models

A Data_Index list, as `DataIndex.list("menu")` returns it:

```js
{
  name: "menu",
  source: "website_get_restaurant_state",
  records: [{id: "tra-da", name: "Trà đá", price: "3.000 ₫", category: "drink", spicy: false}],
  fields: [
    {name: "price", kind: "number"},
    {name: "category", kind: "choice", values: ["rice", "side", "drink"]},
    {name: "spicy", kind: "boolean"},
    {name: "rates.amount1", kind: "number", from: "rates", position: 1},
  ],
}
```

A lookup call, as the model writes it, and the result it reads back:

```json
{"list": "menu", "filters": [{"field": "category", "op": "notEquals", "value": "drink"}],
 "sortBy": "price", "descending": false, "limit": 1}
```

```text
Result of nokey_lookup (menu: category notEquals drink; by price, smallest first; limit 1):
1 record:
- Trứng ốp la; price: 8.000 ₫; category: side; spicy: false
Reply from these records only, and name each of them.
```

A Reply_Check verdict: `{strayNames: ["Cơm tấm chay"], wrongAmounts: [{text: "45.000 ₫", value: 45000, record: "Cơm tấm chay", expected: [40000]}]}`.

A question in `eval/questions/<site>.json`:

```json
{"id": "ct-07", "set": "held-out", "language": "vi", "kind": "rank",
 "before": [], "message": "mon nao re nhat vay",
 "mustInclude": [["Trà đá"]], "mustNotInclude": ["Cơm tấm chay", "Trứng ốp la"],
 "state": null}
```

- Each entry of `mustInclude` is a list of alternatives. A reply has that fact when it contains any of them.
- `kind` is one of `filter`, `rank`, `rule`, `act`, `follow-up` and `out-of-scope`.
- `before` holds the earlier messages of the same chat.
- `state` is for `act` questions: `{mustInclude, mustNotInclude}` checked against the page region that `sites.json` names.

One result in `results.json`, under the run's metadata:

```json
{"run": {"startedAt": "2026-12-27T09:00:00+07:00", "commit": "76b5651", "model": "Qwen3-1.7B-q4f16_1-MLC",
         "power": "plugged in", "gpu": {"loadPercent": 3, "temperatureC": 58, "memoryMB": 717},
         "timesReliable": true, "examplesOverlap": [], "outsideRequests": []},
 "results": [{"id": "ct-07", "site": "com-tam", "set": "held-out", "language": "vi", "kind": "rank",
   "reply": "…", "replyLanguage": "vi", "toolCalls": [], "lookups": [{"args": {}, "names": ["Trà đá"]}],
   "seconds": 6.2, "firstOfVisit": false, "runtimeError": null, "score": "Correct",
   "found": ["Trà đá"], "missed": [], "forbiddenFound": [], "unknownAmounts": []}]}
```

## Error Handling

| Situation | What happens |
| --- | --- |
| A tool result is not JSON | It adds no lists. The model reads it as text, as today. |
| A lookup names a list or field the index lacks | The result names the lists or fields it holds (Requirement 3.12). The error counts as one of the request's two lookups. |
| A lookup returns no records | The result tells the model to say none match. If the reply still names records, the model writes a "none match" sentence under the reply grammar. |
| The lookup grammar fails to compile | NoKey answers that request without the lookup branch and records the error in `NoKey.steps`. |
| A reply repeats the last one again after its retry | It is sent as it is (Requirement 5.2). |
| A wrong amount survives its retry | The model writes the fallback sentence, which has no amounts (Requirement 4.7). |
| The fallback generation fails | NoKey sends "I could not confirm this answer. The page shows the details." |
| The engine fails during a request | NoKey sends "The on-device model failed: …" and clears the cache plan, as today. |
| The Visitor starts a new chat during a turn | NoKey interrupts the generation and sends nothing more. |
| The conversation nears the 8,192-token context | `Session.plan` sends the Runtime's visible history in place of the full transcript, as today. |
| An Example_Site's source is missing | `prepare.mjs` stops and says to clone the challenge repository. |
| A site's port is taken | `serve.mjs` stops before any page opens and names the port (Requirement 8.11). |
| Chrome is not found | `run.mjs` stops and names the paths it tried. Set `CHROME_PATH` to use another. |
| The model is not in the Chrome profile yet | The driver accepts the download. The results record it, and the first question's time is reported apart. |
| A turn has no reply after 120 seconds | The result records a timeout. The scoring rules then grade it, so a timeout cannot count as Correct. |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system: a formal statement about what the system should do. Properties bridge human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Overlap detection finds exactly the copied questions

*For any* set of site examples and Question_Set questions, `overlaps` returns exactly the examples whose text contains a question's text, after case folding and collapsing white space.

**Validates: Requirements 1.5**

### Property 2: Preparing a site changes only the router and adds one script tag

*For any* manifest object, `patchManifest` returns an object equal to the input except that `llm_router.base_url` is `./nokey/v1`, `publisher_funded` is true and `mock` is false. *For any* HTML that has a module script, `patchIndexHtml` returns the input with exactly one `nokey/boot.js` module script inserted immediately before the first module script.

**Validates: Requirements 2.5**

### Property 3: Every list of records in a tool result is indexed

*For any* JSON value with arrays of plain objects at any depth, after `DataIndex.add` the index holds one list per such array, within the limits, named by its path without wrapper keys and holding every record of the array.

**Validates: Requirements 3.1**

### Property 4: The lookup is offered exactly when the index holds a list

*For any* site tools and any index, `answerSchema` has a `nokey_lookup` branch if and only if the index is not empty.

**Validates: Requirements 3.3**

### Property 5: Lookups stay inside NoKey

*For any* scripted sequence of model answers that contains lookup calls and ends in a reply or in site tool calls, the events the responder writes for the Runtime contain no `nokey_lookup` call and no lookup result.

**Validates: Requirements 3.5**

### Property 6: The lookup returns what a reference lookup returns

*For any* list of records and any valid lookup call, including calls that match nothing, `Lookup.run` returns the same records in the same order as a reference lookup:

1. Keep the records that pass every filter.
2. Sort them stably by the sort field, in the chosen direction.
3. Take the first `limit` records, and add every later record tied with the last one taken.

When no record passes, it returns no records and the none-match instruction.

**Validates: Requirements 3.6, 3.7, 3.8, 3.9, 3.13**

### Property 7: Numbers survive formatting and parsing

*For any* non-negative number with at most two decimals, written in any supported style, `Numbers.parse` returns the number. The styles are Vietnamese dots with ₫, US commas with $, a euro decimal comma, space grouping and plain digits.

**Validates: Requirements 3.10**

### Property 8: Money in text becomes number fields at the 80 percent threshold

*For any* list whose text field holds Money_Amounts, the list gets `<field>.amount1` to `amountN` fields, N at most 3, with the amounts' values in order, if and only if at least 80 percent of its records hold an amount.

**Validates: Requirements 3.11**

### Property 9: Unknown names get an error that lists what exists

*For any* index and any list or field name it does not hold, `Lookup.run` returns `ok: false` with a text that names every list, or every field of the named list.

**Validates: Requirements 3.12**

### Property 10: The system prompt does not change as data arrives

*For any* sequence of tool results added to a conversation, the system message that `MessageConverter.convert` produces is the same text at every step.

**Validates: Requirements 3.14**

### Property 11: Mentioned names are found, each once

*For any* set of record names and any reply that joins some of them with filler text containing no record name, `ReplyCheck.mentions` returns exactly the joined names. A name found only inside a longer joined name is not returned.

**Validates: Requirements 4.1**

### Property 12: Every Money_Amount in a reply is found

*For any* amounts written in the supported styles and embedded in filler text, `Numbers.moneyAmounts` returns their values in order, each with the line it sits on.

**Validates: Requirements 4.3**

### Property 13: The amount verdict follows the two rules

*For any* records, known numbers and reply lines, `ReplyCheck.check` marks an amount wrong in exactly two cases:

- It sits on a line with exactly one record name and matches none of that name's record values, directly or as cents.
- Neither it nor 100 times it is among the known numbers.

**Validates: Requirements 4.4, 4.5**

### Property 14: Nothing reaches the Runtime before the check

*For any* scripted run that ends in a reply, every text event written for the Runtime comes after the `checking` progress event, and the text written equals the checked reply.

**Validates: Requirements 4.8**

### Property 15: A repeated reply gets exactly one retry

*For any* previous reply and any new reply equal to it after collapsing white space, the responder runs exactly one more generation with the "asks something new" note, provided the Visitor's new message differs from the previous one.

**Validates: Requirements 5.1**

### Property 16: Reply pieces join back to the reply

*For any* text and piece size, `EventStream.pieces` returns pieces no longer than the size, which join back to the text.

**Validates: Requirements 6.3**

### Property 17: Scores follow the definitions

*For any* question facts and any reply built from required facts, forbidden facts, unknown amounts, a language and an unsure marker, `score` returns exactly one Score, as the four definitions give it. Its found and missed facts together are the required facts, with none in both.

**Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.6**

### Property 18: The summary counts every result once per grouping

*For any* list of results, the summary's counts by site, by language and by set each add up to the number of results, and each group's Score counts add up to the group's size.

**Validates: Requirements 8.8**

## Testing Strategy

**Property-based tests** use [fast-check](https://fast-check.dev/) with Node's built-in `node:test`.

- Each of Properties 1 to 18 has one property test, run with at least 100 cases (`{numRuns: 100}`).
- Each test starts with a tag comment, such as `// Feature: nokey-grounded-answers, Property 6: The lookup returns what a reference lookup returns`.
- The generators build:
  - records with boolean, number, choice and text fields, including prices as text in each supported style;
  - lookup calls, including ones that match nothing, ties at the limit, and unknown names;
  - replies made of record names, filler text and amounts;
  - question facts with replies built from them.
- Properties 5, 14 and 15 drive the `Responder` with an injected `generate` function that plays back a scripted model. No WebGPU is needed in Node.

**Example and edge-case tests** cover the EXAMPLE and EDGE_CASE criteria:

- Demo_Site:
  - the chat panel answers nothing itself;
  - a suggestion is sent as a message;
  - menu records carry no question-named lists.
- Responder:
  - read-ahead lists are indexed before the first message;
  - one amount retry, then the fallback sentence;
  - a second repeat is sent as it is;
  - the progress events for the lookup and for checking.
- Prompt:
  - the scope and unsure rules;
  - the reminder after tool results;
  - the language note for each script.
- Evaluation_Harness and tooling:
  - the results file and the separate first-question report;
  - `machine.mjs` with stubbed command output;
  - the 20 and 21 percent GPU boundary;
  - `sync-nokey.mjs --check` with a changed, a missing and an extra file.

**Smoke tests** run in `npm test` and check the structure:

- files under 500 lines;
- the concern folders;
- no `window`, `document` or `navigator` in the pure modules;
- the Demo_Site imports only `nokey.js` and `boot.js` from NoKey;
- the package scripts, the ignored paths, the model sizes and the workflow's steps;
- the question files: at least 10 questions per site, the four languages, every kind, about equal halves, and Vietnamese without diacritics.

**Integration tests** run in Chrome on the Reference_Laptop through the Evaluation_Harness:

- the Drop_In_Installer on a prepared Example_Site;
- questions asked through each site's chat;
- the list of requests to other hosts;
- a taken port stopping a run;
- the Conformance_Check on the published Demo_Site.

These need a GPU and the downloaded model, so they are not part of `npm test`.

**Reorganization safety**

- The code moves in small steps. `npm test` passes after each step.
- Old tests keep their meaning when moved to new paths.
- After the move, the 8 questions from the last browser check run again in Chrome. The run confirms the same behavior before any grounding code is added.

**Measurement protocol**

- While improving NoKey, run only the Dev_Set: `npm run eval -- --set dev`.
- When the work is done, run the Held_Out_Set once on the Reference_Laptop: plugged in, no other GPU program, the GPU under 20 percent at the start. Use `npm run eval -- --set held-out --report`.
- The committed report in `eval/reports/` is the source of the README's numbers.
- A held-out failure is reported as it is. A change made because of it needs a new held-out set before the next report.

UI rendering (the live bubble), WebLLM loading and browser script order are not property-tested. Example tests and the browser runs above cover them.

## Changes made during implementation

The Dev_Set runs of tasks 12.2 and 12.3 changed the design in these places. The sections above stay as written; where they differ, these lines and the code hold.

- **One fixed lookup grammar** (`30b6711`): `Lookup.grammar()` is one flat schema for every index (`list`, `field` and `sortBy` any text, `op` one of six, `value` a text or a number), not one `anyOf` branch per list, since each new grammar text took up to 21 s to compile; `LookupSchema.read()` checks each call against the index.
- **The `order` key** (`4c82a81`, `cef8a82`): a call is `{list, filters, sortBy, order, limit}`, with `order` "smallest first" or "largest first" in place of `descending`, which the model set to true for "the cheapest"; the old `descending: true` still reads as largest first.
- **The answer grammar always offers `nokey_lookup`** (`7c9d421`): the warmup compiles it on every site, code decides whether a lookup may run, and a lookup on an empty index gets an error; Property 4 holds for `ToolPrompt.answerSchema`, but the responder no longer drops the branch.
- **Lookup forgiveness** (`ccc56a1`): a field name written another way, a `sortBy` that is not a number field, equals filters on one field (read as either value) and equals on a text that holds the value are read for their plain meaning, with a note; Properties 6 and 9 follow.
- **The rows rule** (`ccc56a1`, `4c82a81`): the count line states the order ("1 record, sorted by price, smallest first:"), and the last line is "Reply from these records only: name the ones that answer the visitor's question, and no record that is not listed here."
- **The lists rule** (`7c9d421`, `c55acbf`): while the index holds lists, each visitor message's note and the reminder after results that bring lists ask the model to call `nokey_lookup` before it picks, filters or ranks records.
- **Echo guards** (`ccc56a1`, `4c82a81`): a reply that only repeats the visitor's question gets one retry with `ECHO_NOTE`, and a first line that only repeats it is dropped before the check (`Guards.withoutEcho`).
- **Made-up values** (`4c82a81`): `grounding/given-values.js` finds short code-like values in site tool calls that no visitor message, tool result, page note, read-ahead fact or schema value gave, and such calls get one retry with a note.
- **Shared grammars for sub-agents** (`8d5a04d`): `core/grammars.js` gives a page a fixed set of grammars, with one `ToolPrompt.agentSchema()` for every agent but the chat agent, since a sub-agent's own tools grammar filled WebLLM's 2 GB WebAssembly heap and aborted.
- **Repeated calls** (`8d5a04d`, `5d9b9fd`): a call that repeats one made since the visitor's message gets its earlier result under the reply grammar at once (`Guards.repeatedResult`), and `REPEATED_CALL_NOTE` at a second repeat; the no-tools guard grammar is gone.
- **A time budget per visitor message** (`8d5a04d`): `core/turn-clock.js` lets a generation after the first run only while 15 s fit before 80 s from the turn's start, and a late request starts under the reply grammar, so replies beat the Runtime's 90 s.
- **The warm-up answer** (`0eeb1ad`): the opening says it is a warm-up no visitor wrote and is answered with `{"warmup": "done"}` under `PRIME_SCHEMA`, after a one-token generation that compiles the real answer grammar; with "Ready." there, new chats copied it.
- **New-chat and date notes** (`0eeb1ad`): a chat's first visitor message after the primed opening starts with `Session.NEW_CHAT_NOTE`, and each visitor note starts with the visitor's date and time zone (`Session.dateNote()`), outside the part the reply check reads.
- **Grammar bounds and restarts** (`7c9d421`): `plan` and `language` have no `maxLength`, which cut the demo's answer grammar compile from 14.7 s to 1.6 s, and a failed generation runs again once on a new engine (`Loader.retry`).
- **More files than the layout shows**: `core/` also holds `answer-loop.js`, `guards.js`, `grammars.js` and `turn-clock.js`; `grounding/` holds `lookup-schema.js`, `record-fields.js` and `given-values.js`; `eval/src/` holds `turn-data.mjs`.
