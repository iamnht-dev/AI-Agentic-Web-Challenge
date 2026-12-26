# Cơm Tấm Cô Ba: an open agentic website for group food orders

An entry for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/).

**Live site:** https://iamnht-dev.github.io/AI-Agentic-Web-Challenge/

Cơm Tấm Cô Ba is a fictional Saigon broken rice (cơm tấm) restaurant. Its website has an
assistant that runs in the visitor's browser, following the
[Worldwide Agentic Web MVP spec](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md).
Visitors can ask about dishes, allergens and opening hours in English or Vietnamese, tell it
what everyone in their group wants, and place a demo order with the bill split by person.

Its assistant needs **no API key**: with [NoKey](nokey/README.md), the agents run on an open
model in the visitor's own browser, on their GPU, after the visitor agrees to a one-time
download. Nothing about the conversation leaves the device. A visitor who has a key can
still use their own provider.

All data is synthetic. Orders are simulated: nothing is paid, cooked or delivered.

## What is in this repository

| Folder | What it is |
| --- | --- |
| `com-tam/` | The restaurant's plain website, before it had an assistant |
| `com-tam_agentified/` | The same site with the assistant. This is the published site. |
| `nokey/` | NoKey, the reusable component that runs any agentic website's agents in the browser with no key |

## How it works

- **The site's rules live in its own code** (`com-tam_agentified/script.js`): opening hours in
  Vietnam time, the kitchen's 20-minute preparation time, delivery areas and fees, free
  delivery from 300.000 ₫, and the bill split. The page's buttons and the assistant call the
  same functions, so the model never works out a price, a fee or a share by itself.
- **Four site actions** (`site-actions.js`) are offered to the model: read the menu and order,
  add to the order (optionally for a named person), change quantities, and place the demo
  order. Placing the order is marked irreversible, so the visitor confirms it in a dialog that
  shows every dish, the fee, the total and who pays what.
- **The agent network** (`com_tam_co_ba.hocon`, built to `com_tam_co_ba.network.json`) is one
  grounded front agent with short instructions.
- **Other agent sites can call it.** The action bridge shares one read (the menu, opening
  hours, delivery rules and page facts) with any site.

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

Open http://127.0.0.1:8080/ in Chrome or Edge and choose a model in the NoKey panel, or open
**⚙ AI model settings** in the assistant section and connect a provider (for example
OpenRouter or Otari).

## Test

```shell
node agentic-web/skills/agentify-website/scripts/build_network.mjs com-tam_agentified/com_tam_co_ba.hocon --manifest com-tam_agentified/agent-manifest.json --check
node --test "com-tam_agentified/tests/*.test.mjs" "nokey/tests/*.test.mjs"
```

## License

Apache License 2.0. The browser runtime in `com-tam_agentified/runtime/` comes unchanged from
the challenge's `agentify-website` skill, under its own Apache 2.0 license.
