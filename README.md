# NoKey: open agentic websites that work without an API key

An entry for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/).

**Live demo:** https://iamnht-dev.github.io/AI-Agentic-Web-Challenge/ (open it in Chrome or
Edge on a computer)

Every open agentic website needs a model to run its agents. Today the visitor brings their
own API key, or the site pays for every message. Most visitors have no key, so most agentic
websites only work for developers.

**NoKey** runs a site's agents on an open model inside the visitor's browser, on their GPU,
with WebGPU and [WebLLM](https://github.com/mlc-ai/web-llm). There is no key, no account, no
server and no cost per message, and the conversation stays on the device. The site's agent
network and the challenge's
[agentify-website](https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website)
runtime stay unchanged: to the runtime, NoKey is one more OpenAI-compatible model router.

## The demo: Cơm Tấm Cô Ba

Cơm Tấm Cô Ba is a fictional Saigon broken rice restaurant, agentified with the challenge's
runtime and running on NoKey. All data is synthetic, and orders are simulated: nothing is
paid, cooked or delivered.

- **Ask in any language.** The assistant answers in the language of each message, for
  example Vietnamese, English, French or Japanese.
- **Order for a group in one message:** "A sườn bì chả for Minh, a vegetarian plate for Lan
  and 2 iced teas for Huy". The assistant fills the visible order, one line per person.
- **Split the bill.** "How much does each of us pay?" gets each person's share, worked out
  by the site's code.
- **Place a demo order.** Placing is marked irreversible, so the site shows a dialog with
  every dish, the delivery fee, the total and who pays what. Nothing happens until the
  visitor confirms.
- **Watch it work.** While the model works, the chat shows each step ("Reading your
  message", "Adding to your order", "Checking the result"), the model's own short plan as
  it writes it, then the reply as it is typed.
- **Instant answers with no AI.** The suggested questions about spiciness, vegetarian
  dishes and opening hours are answered at once from the menu, and also work on phones and
  in browsers that can't run the model.

## Add NoKey to a site

1. Copy `nokey/` (`nokey.js`, `translate.js`, `worker.js` and `vendor/`) into the site.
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
3. Install it before the runtime boots:
   ```js
   import { NoKey } from "./nokey/nokey.js";
   NoKey.install();
   ```

[nokey/README.md](nokey/README.md) describes the options, such as reading the site's
instructions ahead and adding the current state to each message.

## What NoKey does

- **Models under 1 GB.** Qwen3 1.7B (968 MB download) by default, or Qwen3 0.6B (335 MB) for
  weaker computers. [Qwen3](https://qwenlm.github.io/blog/qwen3/) supports 119 languages and dialects. NoKey checks the
  device (WebGPU, 16-bit float support, GPU and memory), suggests a model, and downloads
  nothing until the visitor agrees. Settings let the visitor switch models or delete the
  download.
- **Tool calls a small model can't get wrong.** The model answers in JSON that a grammar
  enforces token by token: a short plan, then the name of the tool to call with its
  arguments, or a reply. The grammar is built from the request's own tools, so every call
  names a real tool with valid arguments and ids.
- **Replies in the visitor's language.** NoKey tells each message's language from its
  script and common words, tags the message with it, and repeats the rule after each tool
  result, where small models drift to English.
- **Fast answers.** The model reads the site's instructions while the page loads, from a
  published prime file, so the first message does not wait for them. Facts that don't
  change are read once; what changes (here, the current order) comes with each message.
  Earlier answers go back to the model exactly as it wrote them, so it reuses its cache
  instead of reading the conversation again.
- **Facts next to the question.** A site can add the facts that answer a message to it.
  Cô Ba matches words in a dozen languages, so "Món nào không cay?" arrives with the list
  of dishes that aren't spicy. Small models answer from a list next to the question far
  better than from one read minutes earlier.
- **Progress the page can show.** `nokey:progress` events say whether the model is reading,
  planning (with its plan so far), calling a tool, or writing.
- **Guards for small models.** A repeated tool call becomes a reply, a reply cut off before
  its JSON closes still reaches the visitor, and emoji are taken out of replies.
- **One download for every site**, when the browser supports
  [Cross-Origin Storage](https://github.com/WICG/cross-origin-storage). Without it, each
  site downloads its own copy once.

## Measurements

On an ASUS TUF F15 laptop with an NVIDIA RTX 3050 Laptop GPU (4 GB) and 16 GB of memory,
in Chrome, plugged in, with Qwen3 1.7B and Cô Ba's real agent network:

| Test | Result |
| --- | --- |
| Model speed | 19–23 tokens/s writing, 120–180 tokens/s reading |
| Instructions read ahead at page load | 17–45 s, once per visit, in the background |
| Simple question ("Món nào không cay?") | first words after 2–3 s, full answer after 5–6 s |
| Group order for 3 people | order filled after 4–5 s, reply complete after about 12 s |
| Five-message test: group order, bill split, not spicy (Vietnamese), no fish sauce (French), payment (Japanese) | All five had the right facts. The Japanese answer mixed in a Chinese word and an English one. |
| Requests to other hosts during a chat | None. Only the one-time model download goes out. |
| With a game running on the same GPU | 10–13 tokens/s writing, and the chat's animations stutter |
| On battery | as low as 4–6 tokens/s writing |
| Challenge conformance check | PASS (see Limits) |

## Limits

- The model runs only in browsers with WebGPU: Chrome or Edge on a computer. Phones and
  other browsers get the instant answers, or can use their own key in the settings.
- Without Cross-Origin Storage, which browsers don't ship yet, each site downloads its own
  copy of the model.
- A 1.7B model still makes mistakes. The site works out every price, fee and share, and
  its confirmation dialog shows the real order before anything is placed.
- The conformance check can't see a model in the browser, so it tests the page with a
  visitor's key. It passes, with a warning that says so.
- Agent-to-agent calls between two NoKey sites are not tested yet.

## Repository layout

| Folder | What it is |
| --- | --- |
| `nokey/` | NoKey, the reusable component, with its tests |
| `com-tam_agentified/` | The published demo site, with NoKey in `com-tam_agentified/nokey/` |
| `com-tam/` | The restaurant's plain website, before it had an assistant |

## Run it locally

Needs Node.js 22 or newer. The local server and the build checks come from the
[challenge repository](https://github.com/cognizant-ai-labs/agentic-web), cloned inside this
one (it is git-ignored):

```shell
git clone https://github.com/iamnht-dev/AI-Agentic-Web-Challenge.git
cd AI-Agentic-Web-Challenge
git clone --depth 1 https://github.com/cognizant-ai-labs/agentic-web.git
node agentic-web/skills/agentify-website/scripts/serve_site.mjs com-tam_agentified --port 8080
```

Open http://127.0.0.1:8080/ in Chrome or Edge, open the chat and choose a model.

## Test

```shell
node agentic-web/skills/agentify-website/scripts/build_network.mjs com-tam_agentified/com_tam_co_ba.hocon --manifest com-tam_agentified/agent-manifest.json --check
node --test "com-tam_agentified/tests/*.test.mjs" "nokey/tests/*.test.mjs"
```

The tests use the real runtime and the real page code with a scripted model. They don't
download a model.

## License

Apache License 2.0. `nokey/vendor/web-llm.js` is WebLLM 0.2.89 (Apache 2.0), unchanged. The
browser runtime in `com-tam_agentified/runtime/` comes unchanged from the challenge's
`agentify-website` skill, under its own Apache 2.0 license.
