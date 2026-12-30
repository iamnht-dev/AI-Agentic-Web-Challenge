# Implementation Plan: NoKey grounded answers

## Overview

The work implements the design in JavaScript ES modules. Tests run on Node 22 or later with `node:test`, property tests use fast-check, and the Evaluation_Harness uses puppeteer-core.

It runs in five stages, and each stage ends at a checkpoint where `npm test` passes:

1. Repository tooling.
2. A behavior-preserving split of NoKey into `nokey/src/`.
3. The Demo_Site's page code moved into `js/`, with the grounding modules built alongside.
4. The grounding wired into the prompt and the responder, plus the Evaluation_Harness and its question sets.
5. Dev runs with generic fixes, then one held-out run and publishing.

No task may add a rule for a particular question or site (Requirement 1.1).

## Tasks

- [x] 1. Prepare the repository
  - [x] 1.1 Commit the spec and set the lookup prototype aside
    - Commit `.kiro/specs/nokey-grounded-answers/` first, so the next step cannot stash it.
    - Run `git stash push -u -m "lookup prototype" -- nokey com-tam_agentified`, so the code starts again from commit `76b5651`. The prototype covers `nokey/ground.js`, its test, and the lookup wiring in `nokey.js` and `translate.js`.
    - Confirm `git status` is clean, and `node --test "com-tam_agentified/tests/*.test.mjs" "nokey/tests/*.test.mjs"` passes 44 tests.
    - _Requirements: 10.5_
  - [x] 1.2 Add `package.json` and ignore rules
    - The file sets `"type": "module"`, `"private": true` and `engines.node >= 22`. Its dev dependencies are `puppeteer-core` and `fast-check`.
    - Scripts: `test`, `sync`, `sync:check`, `build:network`, `serve`, `eval:prepare` and `eval`. `test` runs `node --test` over `nokey/tests`, `com-tam_agentified/tests` and `eval/tests`.
    - Run `npm install` and commit `package-lock.json`. Add `eval/work/` and `node_modules/` to `.gitignore`.
    - _Requirements: 10.9, 10.10_
  - [x] 1.3 Write `scripts/sync-nokey.mjs`
    - The script copies `nokey.js`, `boot.js`, `worker.js`, `src/` and `vendor/` into `com-tam_agentified/nokey/`, and removes files that are no longer in `nokey/`.
    - With `--check`, it changes nothing, names each missing, extra or different file, and exits 1 when there is any.
    - Add `scripts/tests/sync-nokey.test.mjs`. It uses temporary folders with one changed, one missing and one extra file.
    - _Requirements: 11.2_
  - [x] 1.4 Update the deploy workflow
    - In `.github/workflows/pages.yml`, run `npm ci`, `npm test` and `npm run sync:check` before the deploy job. They replace the `cmp` loop.
    - _Requirements: 11.1, 11.2_

- [x] 2. Split NoKey into `nokey/src/` without changing its behavior
  - [x] 2.1 Move the pure prompt and protocol code out of `translate.js`
    - Create the prompt modules:
      - `src/prompt/tool-prompt.js` (`ToolPrompt`: tools, schemas, instructions)
      - `src/prompt/messages.js` (`MessageConverter`)
      - `src/prompt/language.js` (`Language`)
      - `src/prompt/compact.js` (`CompactText`)
      - `src/prompt/answer-reader.js` (`AnswerReader`)
    - Create the protocol modules: `src/protocol/event-stream.js` and `src/protocol/answer-memory.js`. `ReplyStream` stays in `answer-reader.js` until task 7.6 removes it.
    - Move `nokey/tests/translate.test.mjs` into `nokey/tests/prompt/` and `nokey/tests/protocol/`, keeping every assertion. Delete `translate.js`.
    - _Requirements: 10.2, 10.3, 10.5_
  - [x] 2.2 Move the engine code out of `nokey.js`
    - Create the engine modules:
      - `src/engine/models.js`: `MODELS`, `DEFAULT_MODEL`, `CONTEXT`, the token and speed limits
      - `src/engine/device.js`: `inspectDevice`, `unsupportedText`, `engineId`
      - `src/engine/loader.js`: load, unload, delete, `appConfig`, Cross-Origin Storage, `measure`
    - _Requirements: 10.2, 10.5_
  - [x] 2.3 Move the UI code out of `nokey.js`
    - Create the UI modules:
      - `src/ui/status.js`: `setState`, `busy`, the `nokey:state` and `nokey:progress` events
      - `src/ui/panel.js`: mount, download offer, speed advice
      - `src/ui/settings.js`: `renderSettings`
      - `src/ui/styles.js`: the CSS
    - _Requirements: 10.2, 10.5_
  - [x] 2.4 Move the core code and make `nokey.js` a facade
    - Create the core modules:
      - `src/core/router.js`: `Router`, the endpoints and the queue
      - `src/core/session.js`: memory, notes, transcript, `plan`, `cacheCheck`, `track`
      - `src/core/warmup.js`
      - `src/core/generator.js`
      - `src/core/responder.js`: today's `answer` loop, still streaming
    - `nokey.js` keeps `install`, `renderSettings`, `isReady`, `switchModel`, `deleteModel`, and the read-only `state`, `device`, `warmSeconds` and `steps`.
    - Add `boot.js`, which calls `NoKey.install()`. `worker.js` keeps its path.
    - _Requirements: 2.1, 10.1, 10.2, 10.5_
  - [x] 2.5 Add structure smoke tests in `nokey/tests/structure.test.mjs`
    - Check that every file in `nokey/` except `vendor/` is under 500 lines, and that the six folders under `src/` exist.
    - Check that `src/prompt`, `src/grounding` and `src/protocol` use no `window`, `document` or `navigator`.
    - Check that the Demo_Site imports only `nokey/nokey.js` or `nokey/boot.js`, that no NoKey module has a settle hook or a table of question texts, and that every model in `MODELS` is under 1,000 MB.
    - When `agentic-web/` is present, check that `com-tam_agentified/runtime/` matches the skill's runtime folder.
    - _Requirements: 1.1, 2.3, 9.6, 10.1, 10.2, 10.3, 10.4_
  - [x] 2.6 Sync and confirm the same behavior
    - Run `npm run sync`, `npm test` and the network build check.
    - Run the 8 questions of the last browser check on the Demo_Site in Chrome, and compare them with the last results: same tool calls, replies of the same kind.
    - _Requirements: 10.5_

- [x] 3. Checkpoint: NoKey's new layout
  - Ensure all tests pass and the browser check matches; ask the user if questions arise. Commit the reorganization.

- [x] 4. Move the Demo_Site's page code into `js/`
  - [x] 4.1 Create the data and helper modules
    - Move the static data and helpers out of `script.js`:
      - `js/restaurant-data.js`: menu, categories, hours, zones, limits, page fact ids
      - `js/vietnam-time.js`: `now`, `fixedNow`, `vietnamTime`, `calendar`, `clock`, `minutes`, `checkTime`, `asapWorks`, `earliestToday`
      - `js/prices.js`: `money`, `deliveryFee`
      - `js/checks.js`: `refusal`, `plain`, `cleanPerson`
    - _Requirements: 10.6_
  - [x] 4.2 Create the order and state modules
    - Create `js/cart.js` (lines, add, set, totals, people, `splitBill`, `orderNote`), `js/order-rules.js` (`checkOrder`, `orderFrom`) and `js/page-state.js` (`getState`, `staticFacts`, `menuState`, `hoursState`, `deliveryState`, `factsIn`).
    - Add `category` to each menu record. Remove `menuLists` and `dishLists` from the state, from the read-ahead and from `bridge/bridge-actions.js`.
    - _Requirements: 1.4, 10.6_
  - [x] 4.3 Create the page module and the app entry
    - Create `js/menu-page.js` (`MenuPage`: rendering, cart buttons, form, confirmation, `placeOrder`) and `js/app.js` (`App.page`).
    - Point `index.html` at `js/app.js` and delete `script.js`.
    - Update `site-actions.js`, `bridge/bridge-actions.js`, `site.js` and the tests to import the modules they use.
    - _Requirements: 10.6, 10.7_
  - [x] 4.4 Split the chat into `chat-panel.js` and `chat-live.js`
    - `chat-panel.js` keeps the launcher, header, settings drawer and suggestions. `chat-live.js` gets the live bubble: steps, plan, typing, smooth resize and the hand-over to the answer.
    - Update the wiring in `site.js`.
    - _Requirements: 10.6_
  - [x] 4.5 Keep only tool-call shapes in the Demo_Site's NoKey examples
    - In `site.js`, keep the group `add_to_cart` and the `place_demo_order` examples. Remove the examples whose answer is a reply.
    - Add a test that every example's answer calls a tool.
    - _Requirements: 1.5_
  - [x] 4.6 Test the Demo_Site's behavior and rebuild
    - Add example tests:
      - the chat panel answers no message itself;
      - clicking a suggestion puts its text in the input and clicks send;
      - menu records have their fields and no list named after a question.
    - Rebuild the network, regenerate `nokey-prime.json`, and run `build_network.mjs --check`.
    - _Requirements: 1.2, 1.3, 1.4, 10.7_

- [x] 5. Checkpoint: the Demo_Site's new layout
  - Ensure all tests pass and the Demo_Site works in Chrome: menu, cart, group order, dialog, chat. Ask the user if questions arise. Commit.

- [x] 6. Build the grounding modules in `nokey/src/grounding/`
  - [x] 6.1 Implement `numbers.js`
    - `Numbers.parse` reads dot, comma and space thousands, a decimal comma, and currency signs or codes.
    - `Numbers.moneyAmounts` returns text, value and line. `Numbers.all` returns every number in a text.
    - _Requirements: 3.10, 4.3_
  - [x] 6.2 Write property test for number parsing
    - **Property 7: Numbers survive formatting and parsing**
    - **Validates: Requirements 3.10**
  - [x] 6.3 Write property test for finding amounts
    - **Property 12: Every Money_Amount in a reply is found**
    - **Validates: Requirements 4.3**
  - [x] 6.4 Implement `data-index.js`
    - `DataIndex.add` names lists by their path without wrapper keys, and a newer list replaces an older one of the same name.
    - Field kinds: boolean, number, choice and text, plus derived `<field>.amountN` at the 80 percent threshold.
    - Limits: 12 lists, 200 records, 40 fields.
    - Methods: `isEmpty`, `lists`, `list`, `recordNames`, `recordsNamed`, `knownNumbers`, `listsIn` and `summary`.
    - _Requirements: 3.1, 3.11_
  - [x] 6.5 Write property test for indexing
    - **Property 3: Every list of records in a tool result is indexed**
    - **Validates: Requirements 3.1**
  - [x] 6.6 Write property test for amounts in text
    - **Property 8: Money in text becomes number fields at the 80 percent threshold**
    - **Validates: Requirements 3.11**
  - [x] 6.7 Implement `lookup.js`
    - `Lookup.NAME` and the fixed `Lookup.DESCRIPTION`.
    - `Lookup.schema(index)` has one `anyOf` branch per list, with the operators each field kind allows.
    - `Lookup.run` filters, sorts stably and keeps ties at the limit. It returns the none-match text when nothing matches, and an error naming what exists for an unknown list or field.
    - `Lookup.listsNote` and `Lookup.rowsReply`.
    - _Requirements: 3.6, 3.7, 3.8, 3.9, 3.12, 3.13_
  - [x] 6.8 Write property test for lookups
    - **Property 6: The lookup returns what a reference lookup returns**
    - **Validates: Requirements 3.6, 3.7, 3.8, 3.9, 3.13**
  - [x] 6.9 Write property test for unknown names
    - **Property 9: Unknown names get an error that lists what exists**
    - **Validates: Requirements 3.12**
  - [x] 6.10 Implement `reply-check.js`
    - `ReplyCheck.mentions` matches longest names first, case- and accent-folded, at word edges.
    - `ReplyCheck.check` returns stray names and wrong amounts: the line rule, the existence rule, and cents.
    - `ReplyCheck.correctionNote`.
    - _Requirements: 4.1, 4.4, 4.5_
  - [x] 6.11 Write property test for name mentions
    - **Property 11: Mentioned names are found, each once**
    - **Validates: Requirements 4.1**
  - [x] 6.12 Write property test for the amount verdict
    - **Property 13: The amount verdict follows the two rules**
    - **Validates: Requirements 4.4, 4.5**

- [x] 7. Wire the grounding into the prompt and the responder
  - [x] 7.1 Extend `ToolPrompt`
    - Add `Lookup.DESCRIPTION` and the SCOPE and UNSURE rules to the instructions, in fixed words.
    - Add `answerSchema(tools, lookupSchema)`, `replySchema()` and `fallbackSchema()`.
    - Add example tests for both rules.
    - _Requirements: 3.3, 5.3, 5.4_
  - [x] 7.2 Write property test for offering the lookup
    - **Property 4: The lookup is offered exactly when the index holds a list**
    - **Validates: Requirements 3.3**
  - [x] 7.3 Extend `MessageConverter` and `Language`
    - Put the lists note after a tool result that brings lists, and the correction note in the next Visitor message.
    - Add "report only what the results say happened" to the reminder after tool results.
    - Add example tests for the reminder and for the language note per script.
    - _Requirements: 3.14, 5.5, 5.6_
  - [x] 7.4 Write property test for prompt stability
    - **Property 10: The system prompt does not change as data arrives**
    - **Validates: Requirements 3.14**
  - [x] 7.5 Extend `Session` and the warmup
    - `Session.absorb(request)` indexes every JSON tool result, and `Session.reset()` runs on a new chat.
    - The warmup indexes the read-ahead facts.
    - Add an example test: the read-ahead lists are in the index before the first message.
    - _Requirements: 3.1, 3.2_
  - [x] 7.6 Rebuild the `Responder` loop
    - The generate function is injected. Generations are buffered, with at most 2 internal lookups per request.
    - Guards: the repeated-reply retry (once), the stray-name replacement, the amount retry (once) and the fallback sentence.
    - Keep `lastReply` and `correction`. Send the reply in pieces after a `checking` progress event.
    - Progress events name `nokey_lookup` and send no draft text. Remove `ReplyStream`.
    - Add example tests:
      - default options;
      - a lookup then a reply;
      - stray names replaced;
      - an amount retry, then the fallback;
      - a second repeat sent as it is;
      - the progress events.
    - _Requirements: 2.2, 3.4, 3.5, 4.2, 4.6, 4.7, 4.8, 5.1, 5.2, 6.1, 6.2_
  - [x] 7.7 Add `EventStream.pieces`
    - Use it in the responder, at about 400 characters a second.
    - _Requirements: 6.3_
  - [x] 7.8 Write property test for reply pieces
    - **Property 16: Reply pieces join back to the reply**
    - **Validates: Requirements 6.3**
  - [x] 7.9 Write property test for keeping lookups inside NoKey
    - **Property 5: Lookups stay inside NoKey**
    - **Validates: Requirements 3.5**
  - [x] 7.10 Write property test for checking before sending
    - **Property 14: Nothing reaches the Runtime before the check**
    - **Validates: Requirements 4.8**
  - [x] 7.11 Write property test for the repeated-reply retry
    - **Property 15: A repeated reply gets exactly one retry**
    - **Validates: Requirements 5.1**
  - [x] 7.12 Show the new steps in the Demo_Site's chat
    - Add step names for `checking` and `nokey_lookup` in `chat-live.js`.
    - Add an example test that `STEPS` names every progress phase.
    - _Requirements: 6.4_
  - [x] 7.13 Sync and regenerate
    - Run `npm run sync`, regenerate `nokey-prime.json` and run `npm test`.
    - _Requirements: 10.5, 11.2_

- [x] 8. Checkpoint: grounded answers on the Demo_Site
  - Ensure all tests pass. In Chrome, ask the Demo_Site the 8 questions of the last browser check, as a quick signal only: they will be Dev_Set questions, never held-out.
  - Ask the user if questions arise. Commit.

- [x] 9. Build the Evaluation_Harness in `eval/`
  - [x] 9.1 Write `eval/sites.json` and `eval/src/prepare.mjs`
    - `prepare.mjs` makes working copies in `eval/work/sites/<id>/` and adds NoKey's runtime files. Its pure functions `patchManifest` and `patchIndexHtml` make the only edits.
    - If the challenge repository is missing, it stops and says to clone it.
    - Add an example test that the source folder is unchanged.
    - _Requirements: 2.4, 2.5_
  - [x] 9.2 Write property test for preparing a site
    - **Property 2: Preparing a site changes only the router and adds one script tag**
    - **Validates: Requirements 2.5**
  - [x] 9.3 Write `eval/src/serve.mjs`
    - Check each port first, and stop naming a taken port. Then start `serve_site.mjs` for each site.
    - Add a test that holds a port open and expects the stop.
    - _Requirements: 8.11_
  - [x] 9.4 Write `eval/src/machine.mjs`
    - Read the GPU's load, temperature and memory from `nvidia-smi`, the power state from `Win32_Battery` or `unknown`, and the git commit. A GPU above 20 percent marks times unreliable.
    - Add example tests with stubbed output, at 20 and 21 percent.
    - _Requirements: 8.9, 8.10_
  - [x] 9.5 Write `eval/src/contamination.mjs`
    - `overlaps(examples, questions)` compares after case folding and collapsing white space.
    - _Requirements: 1.5_
  - [x] 9.6 Write property test for overlap detection
    - **Property 1: Overlap detection finds exactly the copied questions**
    - **Validates: Requirements 1.5**
  - [x] 9.7 Write `eval/src/score.mjs`
    - Score each reply on required facts as alternatives, forbidden facts, unknown amounts and the page-region state for act questions.
    - Detect the reply's language with record names removed. Use unsure markers for vi, en, fr and ja. Record the found, missed and forbidden facts.
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.6_
  - [x] 9.8 Write property test for scoring
    - **Property 17: Scores follow the definitions**
    - **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.6**
  - [x] 9.9 Write `eval/src/report.mjs`
    - Write `results.json` with the run's metadata. Write `summary.md` by site, by language and by set, with the first question of each visit reported apart.
    - Add example tests on a fixture.
    - _Requirements: 8.7, 8.8, 8.13_
  - [x] 9.10 Write property test for the summary
    - **Property 18: The summary counts every result once per grouping**
    - **Validates: Requirements 8.8**
  - [x] 9.11 Write `eval/src/chat-driver.mjs` and `eval/src/run.mjs`
    - Use a Chrome profile in `eval/work/`. Open the chat, accept the recommended model and wait for ready.
    - For each question, start a new chat unless it follows another, and send its `before` messages first. Read the reply, `NoKey.steps` and the page region.
    - Record requests to other hosts, and time out a turn at 120 s.
    - The command takes `--site`, `--set` and `--report`, and checks the examples for overlap before it runs.
    - _Requirements: 8.1, 8.12, 9.7_
  - [x] 9.12 Write `eval/README.md`
    - Cover how to prepare and run it, the scoring rules, the held-out rule and the needed Chrome path.
    - _Requirements: 10.8_

- [x] 10. Write the Question_Sets
  - [x] 10.1 Write `eval/questions/com-tam.json`
    - Write at least 10 questions in vi, en, fr and ja, covering every kind and split into dev and held-out halves.
    - Include Vietnamese without diacritics and with "ko". The 8 earlier test questions go in the Dev_Set only.
    - Take every expected fact from the site's data, never from a NoKey reply.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_
  - [x] 10.2 Write `eval/questions/guesthouse.json`
    - Same rules, with facts from `guesthouse-data.js` and `house-policies`. Leave out questions that hand off to a partner.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_
  - [x] 10.3 Write `eval/questions/harbor-tours.json`
    - Same rules, with facts from `tour-data.js` and `good-to-know.js`.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_
  - [x] 10.4 Write `eval/questions/pizza.json`
    - Same rules, with facts from the pizza site's menu.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_
  - [x] 10.5 Add the question-file smoke test
    - Check the schema of every question, at least 10 per site, the four languages per site, every kind per site, halves within one question of each other, and Vietnamese without diacritics and with "ko".
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_

- [x] 11. Checkpoint: the harness end to end
  - Ensure all tests pass. Run `npm run eval:prepare`, then a Dev_Set run on one Example_Site in Chrome, from page load to summary. It confirms the Drop_In_Installer on a site this project did not write (Requirement 2.1).
  - Ask the user if questions arise. Commit.

- [ ] 12. Improve NoKey against the Dev_Set
  - [x] 12.1 Run the Dev_Set on all four sites
    - Run on the Reference_Laptop, plugged in, with no other GPU program. Keep the summary in `eval/reports/` as a dev report.
    - _Requirements: 8.1, 8.7, 8.8_
  - [ ] 12.2 Fix every Wrong and Off_Topic reply with a generic change
    - Fix NoKey's code, never with a rule for one question or site. Add a unit or property test for each fix.
    - Run the Dev_Set again until it has no Wrong and no Off_Topic reply.
    - _Requirements: 1.1, 9.1, 9.2, 9.3_
  - [ ] 12.3 Meet the time targets on the Dev_Set
    - Half of the information replies must complete within 8 s, leaving out the first question of each visit, and every reply within 90 s. Profile and fix where they do not.
    - _Requirements: 9.4, 9.5_

- [x] 13. Measure on the Held_Out_Set and publish
  - [x] 13.1 Run the Held_Out_Set once
    - Run `npm run eval -- --set held-out --report` on the Reference_Laptop, with the GPU under 20 percent at the start.
    - Commit the report. Any failure is reported as it is.
    - _Requirements: 8.9, 9.1, 9.2, 9.3, 9.4, 9.5, 9.7_
  - [x] 13.2 Update the READMEs
    - In `README.md` and `nokey/README.md`, give the held-out numbers, the new layout, the one-line Drop_In_Installer, the lookup, the reply check and the limits.
    - _Requirements: 2.1, 11.4_
  - [x] 13.3 Check conformance and publish
    - Run the Conformance_Check on the local Demo_Site. Push, wait for the deploy, then run the check on the live site.
    - _Requirements: 11.1, 11.2, 11.3_

- [ ] 14. Final checkpoint
  - Follow-up changes are local. Automatic tests and generated-file checks pass, but the updated deployment and live conformance have not been revalidated; quality/time targets remain open.
  - Ensure all tests pass, the deploy workflow is green and the live Conformance_Check passes; ask the user if questions arise.

## Notes

- Each property test runs at least 100 cases (`{numRuns: 100}`) and starts with a tag comment, such as `// Feature: nokey-grounded-answers, Property 6: The lookup returns what a reference lookup returns`.
- Tasks 2 and 4 move code without changing behavior. Every test that passed before a move passes after it.
- The Held_Out_Set is run only in task 13.1. A held-out failure is reported as it is. If it leads to a change, a new held-out set replaces the old one before the next report.
- Expected facts come from the sites' data files. NoKey's replies never set what counts as right.
- Before any browser run, check that the GPU is under 20 percent and that ports 8080, 8081 and 8083 are free. Another project may be running on the same machine.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "2.1"] },
    { "id": 3, "tasks": ["1.4", "2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["2.4"] },
    { "id": 6, "tasks": ["2.5"] },
    { "id": 7, "tasks": ["2.6"] },
    { "id": 8, "tasks": ["3"] },
    { "id": 9, "tasks": ["4.1", "6.1", "9.1", "9.3", "9.4", "9.5", "9.9"] },
    { "id": 10, "tasks": ["4.2", "6.2", "6.3", "6.4", "9.2", "9.6", "9.7", "9.10"] },
    { "id": 11, "tasks": ["4.3", "6.5", "6.6", "6.7", "9.8", "9.11"] },
    { "id": 12, "tasks": ["4.4", "6.8", "6.9", "6.10", "9.12"] },
    { "id": 13, "tasks": ["4.5", "6.11", "6.12", "10.1", "10.2", "10.3", "10.4"] },
    { "id": 14, "tasks": ["4.6", "10.5"] },
    { "id": 15, "tasks": ["5"] },
    { "id": 16, "tasks": ["7.1", "7.3", "7.5", "7.7", "7.12"] },
    { "id": 17, "tasks": ["7.2", "7.4", "7.6", "7.8"] },
    { "id": 18, "tasks": ["7.9", "7.10", "7.11"] },
    { "id": 19, "tasks": ["7.13"] },
    { "id": 20, "tasks": ["8"] },
    { "id": 21, "tasks": ["11"] },
    { "id": 22, "tasks": ["12.1"] },
    { "id": 23, "tasks": ["12.2"] },
    { "id": 24, "tasks": ["12.3"] },
    { "id": 25, "tasks": ["13.1"] },
    { "id": 26, "tasks": ["13.2"] },
    { "id": 27, "tasks": ["13.3"] },
    { "id": 28, "tasks": ["14"] }
  ]
}
```
