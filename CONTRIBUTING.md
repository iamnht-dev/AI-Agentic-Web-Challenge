# Contributing to NoKey

NoKey is an experimental browser-local model router for agentic-web sites. Useful
contributions include reproducible failure cases, better data indexing, bounded tool-call
handling, accessible status UI, and measurements on other hardware. The current model is
not reliable enough for unattended real-world actions.

## Start locally

Use Node.js 22.12 or newer. Follow the root README to clone the challenge repository,
then run:

```sh
npm ci
npm test
npm run sync:check
npm run serve
```

Edit the reusable library in `nokey/`, then run `npm run sync`. Do not edit the copy under
`com-tam_agentified/nokey/` directly. Keep the upstream challenge runtime unchanged.
See [the architecture](docs/ARCHITECTURE.md) for the request path and boundaries.

## Check a change

Run `npm test` and `npm run sync:check`. The Node tests use scripted model responses:
they verify contracts and control flow, not the quality of a real model. Keep retries,
lookups, and schema compilation bounded. Add a regression for a failure that could
repeat a write, invent an identifier, or leak an internal tool into the runtime.

For model or prompt changes, prepare the example sites and evaluate the dev set in Chrome:

```sh
npm run eval:prepare
npm run eval -- --set dev --report
```

This runs one site after another; do not run model evaluations concurrently on a small
GPU. Keep source and served files unchanged during a run. Record the model, source hash,
power state and hardware alongside scores. On battery or with unknown power, latency is
not comparable with the plugged-in reference. Report failed experiments as well as wins.
Do not tune on the old held-out questions or call a dev result a held-out result.

## Report a problem

Include the browser version, GPU/model, site, exact question, expected behavior, actual
reply, and whether it reproduces in a new chat. Use synthetic data. A minimal tool schema
and tool result are especially useful for a library bug. If sharing `NoKey.steps`, inspect
it first: it contains prompts, messages, tool arguments and results. Never post keys or
private conversations.

## Keep reviews focused

Explain the failure, what changed, and the checks performed. Distinguish behavior verified
by scripted tests from behavior observed with the real model. Do not weaken the scorer or
change expected facts just to improve a reported score. Contributions stay under the
repository's Apache 2.0 license.
