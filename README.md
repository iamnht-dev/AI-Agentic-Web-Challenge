# NoKey: open agentic websites that work without an API key

An entry for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/).

**Live demo:** https://iamnht-dev.github.io/AI-Agentic-Web-Challenge/ (open it in Chrome or
Edge on a computer)

An agentic website needs a model to run its agents. With a hosted model, the visitor
supplies a provider key or the site funds inference. NoKey explores a third option:
using the visitor's GPU for local inference.

**Status: experimental.** The published quality and latency targets remain unmet.
[Validation notes](docs/VALIDATION.md) separate code-level guarantees from model failures.

**NoKey** runs a site's agents on an open model inside the visitor's browser, on their GPU,
with WebGPU and [WebLLM](https://github.com/mlc-ai/web-llm). Local inference needs no provider key, account or inference server. Model files are
downloaded first; site tools and BYOK mode have their own network behavior. The site's agent
network and the challenge's
[agentify-website](https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website)
runtime stay unchanged: to the runtime, NoKey is one more OpenAI-compatible model router.

## The demo: Cơm Tấm Cô Ba

Cơm Tấm Cô Ba is a fictional Saigon broken rice restaurant, agentified with the challenge's
runtime and running on NoKey. All data is synthetic, and orders are simulated: nothing is
paid, cooked or delivered.

- **Try multilingual requests.** Evaluated in Vietnamese, English, French and Japanese;
  language and answer quality vary. See the measured results below.
- **Order for a group in one message:** "A sườn bì chả for Minh, a vegetarian plate for Lan
  and 2 iced teas for Huy". The assistant fills the visible order, one line per person.
- **Split the bill.** "How much does each of us pay?" gets each person's share, worked out
  by the site's code.
- **Place a demo order.** Placing is marked irreversible, so the site shows a dialog with
  every dish, the delivery fee, the total and who pays what. Nothing happens until the
  visitor confirms.
- **Watch it work.** While the model works, the chat shows each step in words ("Reading
  your message", "Looking it up in the menu", "Checking the answer against the menu") and
  the model's own short plan as it writes it. The reply appears once NoKey has checked it,
  typed out in short pieces; lookup record lists appear directly.

## Add NoKey to any agentic site

1. Copy NoKey's runtime files into the site as `nokey/`: `nokey.js`, `boot.js`,
   `worker.js`, `src/` and `vendor/`. The site does not need `tests/` or `README.md`.
2. Point the site's default router at it in `agent-manifest.json`:
   ```json
   "llm_router": {
     "base_url": "./nokey/v1",
     "publisher_funded": true,
     "mock": false,
     "byok_router": "https://api.otari.ai/api/v1"
   }
   ```
   `publisher_funded` tells the runtime not to ask for a key; nobody pays, since the
   visitor's device does the work. `byok_router` keeps the runtime's own settings working
   for a visitor who wants to use their own key.
3. Load NoKey before the page's own scripts, with one line in `index.html`:
   ```html
   <script type="module" src="nokey/boot.js"></script>
   ```
   Module scripts run in document order, so NoKey takes over `window.fetch` before the
   runtime boots. The agents, the runtime and the page code stay as they are.

`boot.js` installs NoKey with default options: it answers each request from the system
prompt, the tools and the tool results the runtime sends. A site can give NoKey more, such
as a prime file and facts to read ahead, by calling `NoKey.install(options)` from
`nokey/nokey.js` instead, as the demo's `site.js` does. [nokey/README.md](nokey/README.md)
describes the options and the events a page can follow.

The evaluation harness adds NoKey in this way to working copies of the challenge's three
example sites: it changes only the manifest's router and adds the one script tag.

## How NoKey works

- **Models under 1 GB.** Qwen3 1.7B (968 MB download) by default, or Qwen3 0.6B (335 MB) for
  weaker computers. [Qwen3](https://qwenlm.github.io/blog/qwen3/) supports 119 languages and dialects. NoKey checks the
  device (WebGPU, 16-bit float support, GPU and memory), suggests a model, and downloads
  nothing until the visitor agrees. Settings let the visitor switch models or delete the
  download.
- **Tool calls under a grammar.** The model answers in JSON that a grammar enforces token
  by token: a short plan, then the name of the tool to call with its arguments, or a
  reply. For the agent the visitor talks to, the grammar is built from the request's own
  tools, to constrain structure and tool names. The site still validates argument values and actions. The site's other
  agents share one fixed grammar, and NoKey keeps only their calls of the request's tools.
- **Replies in the visitor's language.** NoKey tells each message's language from its
  script and common words, tags the message with it, and repeats the rule after each tool
  result, where small models drift to English.
- **A head start.** The model reads the site's instructions while the page loads, from a
  published prime file, so the first message does not wait for them. Facts that don't
  change are read once; what changes (here, the current order) comes with each message.
  Within a chat, earlier answers go back to the model exactly as it wrote them, so it
  reuses its cache instead of reading the conversation again.
- **Progress the page can show.** `nokey:progress` events say whether the model is reading,
  planning (with its plan so far), calling a tool (`nokey_lookup` included) or writing,
  and when NoKey checks the reply. No event carries the reply's text.
- **One download for every site**, when the browser supports
  [Cross-Origin Storage](https://github.com/WICG/cross-origin-storage). Without it, each
  site downloads its own copy once.

## How NoKey grounds its answers

A 1.7B model can misinterpret a question, filter or rank the wrong records, and write
a wrong price. Grounding helps with data operations but does not guarantee understanding. So the model says what to look up, and NoKey's code does
the filtering, the sorting and the checking. Nothing in it is written for a particular site
or question, and the demo site answers no question with code of its own.

- **The data index.** NoKey reads every JSON tool result in the conversation, and the facts
  a site gives it to read ahead. Each array of plain objects in them becomes a list of
  records, named by its path, such as `menu` or `rooms`, with a kind for each field:
  boolean, number, choice or text. Money in a text field, such as "$145.00 a night", also
  becomes number fields when at least 80 percent of the records hold some.
- **The lookup.** While the index holds a list, the model can call NoKey's own tool,
  `nokey_lookup`, with a list, filters (`equals`, `notEquals`, `contains`, `notContains`,
  `atLeast`, `atMost`), a number field to sort by, an order (smallest or largest first)
  and a limit. NoKey runs the call in code and gives the model the records in the same
  turn, with any records tied with the last one. A list or field that does not exist gets
  an error that names the ones that do, and a call that matches nothing tells the model to
  say so. The runtime never sees this tool.
- **The reply check.** Before the visitor sees a reply, NoKey checks it against the site's
  data:
  - After a lookup, a reply that names records the lookup did not return is replaced by
    the records it did return.
  - Every money amount must appear in the site's data or in the visitor's messages, and an
    amount on a line that names exactly one record must be one of that record's values.
  - A reply with a wrong amount gets one retry, with the site's values for the records it
    names. If an amount is still wrong, the model writes one sentence in the visitor's
    language instead: it could not confirm the answer, and the page shows the details.
- **Other guards.** A reply that repeats the previous turn's reply for a new message, or
  only repeats the visitor's question, gets one retry with a note. A tool call that repeats
  one already made for the same message is blocked. Mixed batches of old and new calls are
  rejected before anything in the batch runs. A call with a
  short code, such as a booking code, that nobody gave the conversation gets one retry with
  a note. After the first generation, NoKey runs another only while one of 15 seconds fits
  in the 80 seconds after the visitor's message, to leave room for the runtime's
  90-second limit. This is an estimate for starting retries, not a hard bound on an
  individual generation.
- **Bounded generation.** An 80-second turn budget also limits a stalled generation or
  engine-restart wait. An abandoned worker is retired and a timeout reply asks the visitor
  to check the page state. The next message can reload the cached model; the old request
  is never replayed automatically. Initial model startup is separate from this budget.
- **Exact lookup presentation.** The restaurant opts into `lookupReplies: "records"`.
  When the front agent chooses to reply after one successful non-empty lookup, NoKey shows
  the actual names and numeric values, without generated paraphrases or artificial typing
  delays. Choosing wrong filters can still produce a wrong answer. Site actions remain
  available after a lookup, and toolbox-agent replies are unchanged.
- **Replies in pieces.** Other checked replies go to the runtime in short pieces, about 400
  characters a second, so the chat types it out. Nothing reaches the page before the check.

## Measured results

The latest held-out run, on 29 December 2026
([full report](eval/reports/2026-12-29T12-56-18-held-out.md)):

- NoKey at commit `5d9b9fd`, with Qwen3 1.7B (`Qwen3-1.7B-q4f16_1-MLC`), in Chrome on an
  ASUS TUF F15 laptop with an NVIDIA RTX 3050 Laptop GPU (4 GB) and 16 GB of memory,
  plugged in, with the GPU at 18 percent load at the start. The harness marked the times
  reliable, and the run valid: no NoKey example holds a test question.
- 34 held-out questions on four sites, in Vietnamese, English, French and Japanese. Three
  of the sites are the challenge's own examples, which this project did not write. These
  questions were never used to tune NoKey, and the run was made once.

| Site | Questions | Correct | Incomplete | Wrong | Off_Topic |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cơm Tấm Cô Ba, this demo | 10 | 5 | 1 | 1 | 3 |
| Tidewhistle Guesthouse | 8 | 2 | 1 | 1 | 4 |
| Marrow Point Harbor Tours | 8 | 1 | 2 | 1 | 4 |
| Little Oven Pizza | 8 | 3 | 1 | 4 | 0 |
| All four | 34 | 11 (32 %) | 5 | 7 | 11 |

- **Scores.** A Correct reply holds every expected fact and no forbidden one, in the
  question's language. An Incomplete one holds some expected facts, or says it is not sure.
  A Wrong one holds a forbidden fact, a money amount the site's data does not have, or
  another language. An Off_Topic one holds none of the expected facts and does not say it
  is not sure. Every reply was in the question's language. By language, 2 of 8 Vietnamese,
  4 of 8 English, 4 of 9 French and 1 of 9 Japanese questions were Correct.
  [eval/README.md](eval/README.md) gives the exact rules.
- **Times.** Of the 26 replies to questions that change nothing on the site, leaving out
  the first question of each visit, 1 completed within 8 seconds, and their median was
  23.7 s. The slowest of all 34 replies took 38.4 s, so none reached the runtime's
  90-second limit.
- **Requests.** The pages sent no request to any host but the site's own and the model
  download hosts, Hugging Face and `raw.githubusercontent.com`.

The project's targets for this run were no Wrong and no Off_Topic reply, at least 70
percent Correct, half the information replies within 8 seconds, every reply within 90
seconds, and no request to other hosts. The run met the last two targets and missed the
first four.

The dev reports in `eval/reports/` record runs on the other half of the questions, the half
used to tune NoKey.

## Limits

- **Many answers are still wrong or off the question.** In the held-out run, 7 of 34
  replies were Wrong and 11 Off_Topic. The 1.7B model misreads or invents facts. It listed
  dishes with pork when asked for dishes without, said a baby counts as a guest and then
  quoted the rule that says it does not, said the gluten-free pizza is prepared apart when
  the site says the kitchen is shared, repeated the visitor's question, or answered a
  follow-up with its previous reply. Japanese did worst: 5 of its 9 replies were Off_Topic.
- **The reply check sees only record names and money amounts.** A wrong yes or no about a
  rule passes it. Names are checked only after a lookup in the same turn, so records the
  model picks on its own are not checked.
- **The lookup ran on one site only.** In the held-out run, 8 turns called `nokey_lookup`,
  all on Cơm Tấm Cô Ba, which gives NoKey its menu to read ahead. On the three example
  sites, the model never called it and answered filter and rank questions on its own.
- **Most replies take more than 8 seconds.** WebLLM reuses its cache only for a request that
  continues the conversation it holds. So each new chat, except the first after the page
  loads, reads the site's whole prompt again: 3,100 to 4,800 tokens at 250 to 265 tokens a
  second, or 10.5 to 19.6 s before the first token on the laptop above. A site tool result
  of 900 to 2,600 tokens adds 5 to 14 s. Rewinding WebLLM's cache to the start that every
  chat shares, so that a new chat reads only the new message, brought 9 of 26 dev replies
  within 8 s. It also moved 3 Scores to worse and needs a patch to WebLLM, so NoKey does
  not include it.
- **Runs are not fully repeatable.** Decoding is greedy, but the model's input holds the
  time and new request ids, so some replies change from one run to the next.
- **Power and other programs.** The times above are for a plugged-in laptop with no other
  program using the GPU. On battery, the first three questions of a dev run took 74 to 88
  seconds each. With a game on the same GPU, 10 of 18 dev turns reached the runtime's
  90-second limit.
- The model runs only in browsers with WebGPU: Chrome or Edge on a computer. Phones and
  other browsers can use their own key in the settings.
- Without Cross-Origin Storage, which browsers don't ship yet, each site downloads its own
  copy of the model.
- The site works out every price, fee and share, and its confirmation dialog shows the real
  order before anything is placed.
- The stored conformance evidence uses mocked/BYOK inference rather than the browser's
  local model. It does not validate local-model quality. The updated live deployment has
  not been checked.
- Calls between partner sites, and questions that hand off to a partner, are not tested.

## Repository layout

- `nokey/`: NoKey, the reusable library.
  - `nokey.js` is its public interface, and `boot.js` the one-line installer.
  - `worker.js` runs WebLLM in a Web Worker, and `vendor/` holds WebLLM itself.
  - `src/` holds the modules by concern: `core/`, `engine/`, `prompt/`, `grounding/`,
    `protocol/` and `ui/`. `tests/` holds their Node tests.
- `com-tam_agentified/`: the published demo site.
  - `js/` holds the page code, one concern per module, as the challenge's example sites
    do: `app.js`, `restaurant-data.js`, `vietnam-time.js`, `prices.js`, `checks.js`,
    `cart.js`, `order-rules.js`, `page-state.js` and `menu-page.js`.
  - `chat-panel.js` opens the chat popup, and `chat-live.js` shows each step of a turn.
  - `site.js`, `site-actions.js`, `bridge/`, `runtime/`, the network files and
    `agent-manifest.json` stay at the site's root, as the agentify-website skill expects.
  - `nokey/` is the copy of NoKey the site runs, which `npm run sync` keeps in step.
- `com-tam/`: the restaurant's plain website, before it had an assistant.
- `eval/`: the evaluation harness. `sites.json` names the four sites, `questions/` holds
  their question sets, `src/` the runner and the scorer, and `reports/` the committed
  reports. `work/`, which git ignores, holds the site copies, the Chrome profile and the raw
  results.
- `scripts/`: `sync-nokey.mjs`, which copies NoKey into the demo site, and the repository's
  own tests.
- `.github/workflows/pages.yml`: runs every test and the copy check, then publishes the
  demo site.

## Run it locally

Needs Node.js 22.12 or newer and Git. The local server, the network build and the example
sites come from the [challenge repository](https://github.com/cognizant-ai-labs/agentic-web),
cloned inside this one (git ignores it):

```shell
git clone https://github.com/iamnht-dev/AI-Agentic-Web-Challenge.git
cd AI-Agentic-Web-Challenge
git clone --depth 1 https://github.com/cognizant-ai-labs/agentic-web.git
npm ci
npm run serve
```

Open http://127.0.0.1:8080/ in Chrome or Edge, open the chat and choose a model.

## Commands

| Command | What it does |
| --- | --- |
| `npm test` | Runs the tests of NoKey, the demo site, the harness and the scripts |
| `npm run sync` | Copies NoKey's runtime files from `nokey/` into `com-tam_agentified/nokey/` |
| `npm run sync:check` | Changes nothing, and fails naming each file of the copy that differs |
| `npm run build:network -- --check` | Checks that the demo's network files are up to date with its HOCON file and manifest |
| `npm run serve` | Serves the demo site at http://127.0.0.1:8080/ |
| `npm run eval:prepare` | Makes working copies of the three example sites with NoKey added |
| `npm run demo:rehearse` | Rehearses group ordering, bill splitting, declining and confirming a simulated pickup order in Chrome |
| `npm run test:recovery` | Fault-injects one stuck generation, then verifies that a new request can run on a recovered model |
| `npm run eval` | Asks the question sets through each site's chat in Chrome, and scores the replies |

The tests use the real runtime and the real page code with a scripted model, so they need
no GPU, no model and no Chrome. The deploy workflow runs `npm test` and
`npm run sync:check` before it publishes the site. [eval/README.md](eval/README.md) explains
how to prepare and run the evaluation, and its rules.

## Contributing and portfolio

[CONTRIBUTING.md](CONTRIBUTING.md) explains the development workflow and how to report a
reproducible failure. [Architecture](docs/ARCHITECTURE.md) describes the boundaries between
NoKey, WebLLM, the runtime and site actions. [Portfolio notes in Vietnamese](docs/PORTFOLIO.vi.md)
help explain the project honestly in a CV or interview. [Validation notes](docs/VALIDATION.md)
separate automatic checks, real-model experiments and the historical baseline.
[Demo readiness](docs/DEMO-READINESS.md) gives the rehearsal inputs and recording preparation.

## License

Apache License 2.0. `nokey/vendor/web-llm.js` is WebLLM 0.2.89 (Apache 2.0), unchanged. The
browser runtime in `com-tam_agentified/runtime/` comes unchanged from the challenge's
`agentify-website` skill, under its own Apache 2.0 license.


## Follow-up after the published baseline

The held-out report above remains the historical result for `5d9b9fd`, not a measurement
of subsequent changes. Do not use it to claim the current implementation is more accurate.

- A repeated site call is never forwarded again when its generation budget is exhausted.
  Mixed batches containing an earlier call are rejected before any member runs.
- After a repeated call whose source supplied indexed records, NoKey allows one bounded
  chance to use `nokey_lookup`, provided the lookup and time budgets permit it. A second
  repetition forces a reply. Calls with no indexed source keep the previous reply path.
- Recovery reuses the existing answer grammar rather than compiling a new schema. It does
  not increase the maximum generations or lookups, but may use an additional generation;
  development measurements and their failures are recorded in
  [validation notes](docs/VALIDATION.md). They do not establish a quality or speed gain.

Node regression tests cover these paths using scripted models, without WebGPU. They prove
control flow, not model accuracy. Evaluate changes on the dev set first. The old held-out
set has now been inspected; use a new independently prepared set for a fresh held-out claim.
The original quality and 8-second targets remain unmet; tasks 12.2 and 12.3 are open.
