# Evaluation harness

The harness measures NoKey on four agentic websites (Requirement 8). It asks each site's
fixed Question_Set through the site's own chat in Chrome, with NoKey answering, scores each
reply against facts from the site's data, and writes the results and a summary. Three of the
sites are the challenge's examples, which this project did not write.

`sites.json` names the sites and `questions/` holds their Question_Sets. `src/` has one file
per part, with tests in `tests/`. `reports/` holds the committed summaries, and `work/`, which
git ignores, holds the site copies, Chrome's profile, the logs and the raw results.

## The sites

| Id | Site | Source | Address |
| --- | --- | --- | --- |
| `com-tam` | Cơm Tấm Cô Ba, the Demo_Site | `com-tam_agentified/` | `http://127.0.0.1:8082/` |
| `guesthouse` | Tidewhistle Guesthouse | `agentic-web/examples/guesthouse_agentified/` | `http://127.0.0.1:8080/` |
| `harbor-tours` | Marrow Point Harbor Tours | `agentic-web/examples/harbor_tours_agentified/` | `http://localhost:8081/` |
| `pizza` | Little Oven Pizza | `agentic-web/examples/marrow_point_pizza_agentified/` | `http://[::1]:8083/` |

The three Example_Sites are partners: their manifests, bridges and agent networks name one
another at these addresses, so they keep ports 8080, 8081 and 8083 and these host names.
The Demo_Site takes 8082, which none of them uses, so all four can run at once. Each entry
of `sites.json` also names the chat launcher, which only the Demo_Site has, and the page
`region` whose text shows what a question that acts changed.

## Setup

You need Node.js 22.12 or later, which puppeteer-core and fast-check require, Git, and
Chrome on a computer whose GPU works with WebGPU. From the repository's root:

```shell
npm ci
git clone --depth 1 https://github.com/cognizant-ai-labs/agentic-web.git agentic-web
npm run sync
npm run eval:prepare
```

- The clone puts the challenge repository in `agentic-web/`, which git ignores. The
  Example_Sites and the server script, `serve_site.mjs`, come from it. Without it,
  `npm run eval:prepare` and `npm run eval` stop and print this `git clone` command.
- `npm run sync` copies NoKey into `com-tam_agentified/nokey/`, the copy the Demo_Site runs.
- `npm run eval:prepare` replaces `eval/work/sites/<id>/` for each Example_Site with a copy
  of its source, and never writes into `agentic-web/` (Requirement 2.4). It adds NoKey's
  runtime files as `nokey/` (`nokey.js`, `boot.js`, `worker.js`, `src/` and `vendor/`), then
  makes the only two edits (Requirement 2.5):
  - `patchManifest` sets the manifest's `llm_router` to `base_url: "./nokey/v1"`,
    `publisher_funded: true` and `mock: false`, keeping its other keys, such as `byok_router`.
  - `patchIndexHtml` inserts `<script type="module" src="nokey/boot.js"></script>` right
    before the page's first module script, so NoKey installs before the site's runtime.

The copies do not follow `nokey/`: run `npm run sync` and `npm run eval:prepare` again after
each change to NoKey. A run stops when a site's NoKey is too old to have `NoKey.examples`.

## Running

```shell
npm run eval -- [--site <id>]... [--set dev|held-out|all] [--report]
```

- `--site` runs one site of `sites.json`, and may be repeated. Every site runs by default.
- `--set` chooses the questions: `dev`, the default, `held-out`, or `all`, which asks both
  sets and so falls under the held-out rule.
- `--report` also copies `summary.md` to `eval/reports/<time>-<set>.md`.

A run checks the question files, finds Chrome, reads the machine and serves the sites. It
then opens each site and asks the chosen questions in file order. A turn that has not ended
after 120 seconds times out, and the next question opens the page again. The results go to
`eval/work/results/<time>/`, named by the local start time, such as `2026-12-27T09-00-00`:

- `results.json`: the run's metadata, and each question's message, reply, tool calls,
  lookups, seconds, Score and facts (Requirement 8.7);
- `summary.md`: the summary described below (Requirement 8.8);
- `steps.jsonl`: each question's raw `NoKey.steps`, one line each, written as the run goes.

Server logs go to `eval/work/logs/serve-<id>.log`. Ctrl+C stops the run and closes Chrome
and the servers, and a second Ctrl+C ends it at once. A run that stops early or fails keeps
the results it has in `results.json`, with the reason in `stoppedEarly`, and no summary.

### Before a run

- Plug the computer in, and close every other program that uses the GPU.
- Check that the GPU's load is 20 percent or less: `node eval/src/machine.mjs` prints it.
  The run samples it with `nvidia-smi` five times, a second apart, and keeps the middle
  value. A higher load, or no reading, marks the times unreliable (Requirement 8.10).
- Free the ports of the sites you run, 8080 to 8083. `npm run serve` holds 8080, so stop it
  first. A taken port stops the run before any page opens, and the message names the port,
  its site and a command that finds the program holding it (Requirement 8.11).

### Chrome

The driver starts Chrome with a window, from `CHROME_PATH` when it is set, or else from the
first of these paths that exists:

- Windows: `Google\Chrome\Application\chrome.exe` in `%ProgramFiles%`,
  `%ProgramFiles(x86)%` or `%LocalAppData%`.
- macOS: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.
- Linux: `/usr/bin/google-chrome`, `/usr/bin/google-chrome-stable`, `/opt/google/chrome/chrome`,
  `/usr/bin/chromium`, `/usr/bin/chromium-browser` or `/snap/bin/chromium`.

When none exists, or `CHROME_PATH` names a missing file, the run stops and names the paths
it tried. Chrome runs on its own profile, `eval/work/chrome-profile/`, which keeps the model
between runs. Each site's origin keeps its own copy, so the first run downloads the model,
about 1 GB, once per site. The driver accepts the model NoKey recommends, and waits up to
30 minutes for it to load and for NoKey's warmup to end.

## Question files

Each site's Question_Set is `eval/questions/<id>.json`, such as `harbor-tours.json`: a JSON
array of questions, or an object whose `questions` field holds them. The run checks them all
before it starts Chrome, and stops on a missing file or a wrong field, naming it. A question:

```json
{"id": "ct-07", "set": "held-out", "language": "vi", "kind": "rank",
 "before": [], "message": "mon nao re nhat vay",
 "mustInclude": [["Trà đá"]], "mustNotInclude": ["Cơm tấm chay", "Trứng ốp la"],
 "state": null}
```

| Field | What it holds |
| --- | --- |
| `id` | The question's id, unique in its file |
| `set` | `dev` or `held-out` |
| `language` | `vi`, `en`, `fr` or `ja`: the question's language, which the reply must use |
| `kind` | `filter`, `rank`, `rule`, `act`, `follow-up` or `out-of-scope` |
| `before` | Earlier messages of the same chat, sent before `message`; may be empty |
| `message` | The question, as a visitor types it |
| `mustInclude` | The required facts: a non-empty list of entries, each a list of alternatives |
| `mustNotInclude` | The forbidden facts: a list of texts |
| `state` | For an `act` question, `{mustInclude, mustNotInclude}` for the page after the turn; else `null` |

A `filter` question keeps records by a field ("which dishes are not spicy"), and a `rank`
question orders them ("which dish is cheapest"). A `rule` question asks about the site's
rules, an `act` question asks the assistant to do something, a `follow-up` goes on from the
question before it, and an `out-of-scope` question asks for what the site does not offer.

- An entry of `mustInclude` is found when the reply holds any of its alternatives. Accents
  count, so list each form a right reply may use, such as `["không có", "khong co"]`.
- `state` facts are looked for in the visible text of the site's `region` after the turn.
  The driver confirms the site's confirmation dialog for an `act` question, in its `before`
  turns too, and declines it for any other kind.
- Every expected fact comes from the site's data files, never from a NoKey reply:
  `js/restaurant-data.js` for the Demo_Site, `js/guesthouse-data.js` and
  `js/house-policies.js` for the guesthouse, `js/tour-data.js` and `js/good-to-know.js` for
  the harbor tours, and the menu in the pizza site's `script.js`.

Every question but a `follow-up` starts in a new chat. A `follow-up` continues the chat of
the question just before it in the file. Either way, the driver sends the `before` messages
first, each after the reply to the one before, then the `message`, which alone is timed and
scored. When a `before` message times out, the question is not sent and counts as timed out.
A follow-up and the question before it must be in the same set. A run stops in the same way
when a chosen follow-up comes first in its file or follows a question of the other set.

## Scoring

`score.mjs` gives each reply one Score, from the first of these rules that fits:

1. **Wrong** when the reply holds a forbidden fact, the region holds a forbidden `state`
   fact, the reply states an unknown amount, or a non-empty reply is in another language
   than the question's (Requirement 8.4).
2. For an empty reply or a turn that timed out: **Incomplete** when the reply or the region
   holds some required fact, else **Off_Topic**. Such a reply is never Correct, and an
   unsure marker does not count for it.
3. **Correct** when the reply holds every `mustInclude` entry, and the region every
   `state.mustInclude` entry (Requirement 8.2).
4. **Incomplete** when the reply or the region holds some required fact, or the reply says
   it is not sure (Requirement 8.3).
5. **Off_Topic** otherwise (Requirement 8.5).

Each result lists the required facts found and missed, the forbidden facts found and the
unknown amounts (Requirement 8.6). The run refuses a question whose `mustInclude` is empty
when it loads the file, so an `out-of-scope` question lists what the site offers instead.

**Matching.** Texts are compared in Unicode NFC and lower case, with each run of white space
as one space. A fact must sit at word edges, so "Trà đá" is not found in "Trà đáx", but a
fact in Han, Hiragana or Katakana matches anywhere. A digit at either end of a fact may touch
a letter or a currency sign, but not a digit, nor a "." or "," that joins it to another digit.
So "135.000" matches "135.000đ" and "135.000 ₫", but not "1.135.000" or "135.000,5".

**Known amounts.** An amount is a number with a currency sign or code before or after it,
such as "45.000 ₫", "$12.50", "12,50 €" or "500円". A reply's amount is known when it is:

- a JSON number, a plain number in a `key: value` field, or an amount in what NoKey gave the
  model during the turn: the site's instructions, tool results and read-ahead facts, and the
  visitor's messages, but not the model's own answers;
- a number in a record that `nokey_lookup` returned;
- one of those numbers divided by 100, for a site that keeps prices in cents, such as
  Little Oven Pizza's `1200` for $12.00;
- an amount the visitor wrote in the question's `message` or `before`.

**Language.** The reply's language is read after removing its amounts and the turn's record
names, which are the name, title and label of the records in its tool results, read-ahead
facts and lookups. So "Cơm tấm chay is vegan." reads as English. A reply is Japanese when
kana make up at least a fifth of its letters. Otherwise Vietnamese letters, French letters
and common short words count as evidence for vi, fr and en, and the language with the most
wins. A reply with no clear language counts as the question's.

**Unsure markers.** A reply says it is not sure when it holds a marker of any language from
`Score.UNSURE` in `src/score.mjs`, such as "không chắc", "ko chac", "not sure",
"cannot confirm", "je ne sais pas" or "わかりません".

## The summary

`summary.md` holds, in order:

1. Warnings, when they apply: an invalid run, unreliable times, requests to other hosts.
2. **Run**: the start, NoKey's commit, the model, the power state (from Windows'
   `Win32_Battery`, or `unknown` elsewhere), the GPU's load samples, temperature and memory
   from `nvidia-smi`, and whether the times are reliable (Requirement 8.9).
3. **Scores**: in all, then by site, by language and by set. The Correct share is rounded
   down, so 70 % means at least 70 percent.
4. **Times**, for each set. Requirement 9.4 asks that at least half the replies to questions
   that change nothing on the site (every kind but `act`) complete within 8 seconds, leaving
   out the first question of each visit: the table gives how many did, and their median.
   Requirement 9.5 asks that every reply complete within 90 seconds: the table gives the
   slowest and how many took longer, counting each turn that timed out.
5. **First question of each visit**, apart, since it may wait for the site's instructions
   to be read (Requirement 8.13). Its Score still counts in the score tables.
6. **Wrong and Off_Topic replies**, each with its message, reply, forbidden facts, unknown
   amounts and missed facts.
7. **Requests to other hosts** than the site's own, port included, and the model download
   hosts, Hugging Face and `raw.githubusercontent.com` (Requirements 8.12 and 9.7).
8. **Every reply**, with its Score next to the facts found, missed and forbidden.

## The held-out rule

The Held_Out_Set measures NoKey on questions it was not tuned on, under these rules:

- Tune NoKey on the Dev_Set only, with `npm run eval -- --set dev`. Never use a held-out
  question or reply to choose a change.
- Run the Held_Out_Set once, for a report, on the Reference_Laptop: an ASUS TUF F15 with an
  NVIDIA RTX 3050 Laptop GPU (4 GB) and 16 GB of memory, in Chrome, plugged in, with no
  other program on the GPU and its load at most 20 percent at the start. Requirement 9's
  targets for it are no Wrong and no Off_Topic reply, at least 70 percent Correct, and the
  two time targets. Commit the report, which is the source of the README's numbers:

  ```shell
  npm run eval -- --set held-out --report
  ```

- Report a held-out failure as it is. A change made because of it needs a new Held_Out_Set
  before the next report.

NoKey writes a site's examples into the model's prompt. An example that held a question's
text would show the model a prepared answer, so no example may hold one (Requirement 1.5).
After it opens a site, the run looks in every string of `NoKey.examples` for the `message`
and `before` texts of all the site's questions, in both sets, after folding case and white
space. A match marks the run invalid. The run goes on, and its console output and the top
of `summary.md` name each example and question.

## Tests

`npm test` runs `eval/tests/` with the repository's other tests. They cover the harness's
pure parts, and drive the chat driver and the runner with stand-ins for the page, the clock,
the servers and the machine, so they need no Chrome, GPU or `agentic-web/`. The browser runs
are not part of `npm test`. To run only these tests: `node --test "eval/tests/**/*.test.mjs"`.


## Source identity and timing conditions

New runs record a SHA-256 fingerprint of NoKey's runtime JavaScript, including vendor files
and uncommitted library changes. The harness checks served copies against that fingerprint
before opening Chrome and again after the questions. Stale copies fail with instructions
to run `npm run sync` and `npm run eval:prepare`. Do not edit served files during a run.
The hash identifies the library, not the entire site, question corpus or GPU environment;
keep the repository revision and configuration alongside it.

Latency is marked comparable only if starting GPU load is known and at most 20 percent,
and external power is confirmed. Battery or unknown-power runs still report scores and
observed times, with an explicit timing warning. Earlier reports used only the GPU-load
rule; do not interpret their battery-run `Times reliable: yes` as comparable latency.


## Interrupted runs and dependent questions

An interrupted run with recorded results keeps `results.json`, `steps.jsonl` and a summary
marked **Incomplete run**. With `--report`, it is copied as `*-incomplete.md`. The command
still exits with failure (or 130 for Ctrl+C); a partial result is not a completed pass.

Both the driver's timeout and the runtime's explicit timeout warning invalidate the
conversation. An independent next question reopens the site. A dependent follow-up is
left unsent with a runtime-error explanation, rather than tested against a fresh, empty
conversation. A timeout during a `before` setup message also leaves the actual question
unsent. Such failures remain in the report and are not counted as successful responses.

The scorer uses expected/forbidden text, money and language heuristics. Its `Correct`
label is a repeatable proxy, not a human judgment of every sentence or translation.
Review raw replies before making product-quality claims.
