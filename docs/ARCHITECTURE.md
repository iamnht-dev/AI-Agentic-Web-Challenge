# NoKey architecture

NoKey replaces model inference for an existing agentic-web runtime. It does not replace
the site's tools or execute the site's actions itself.

```mermaid
flowchart TD
  U[Visitor message] --> R[Unchanged agentic-web runtime]
  R --> F[NoKey fetch adapter]
  F --> P[Convert messages and tools]
  P --> L[Bounded answer loop]
  L --> W[WebLLM worker / local GPU]
  W --> L
  L --> I[Internal data index and lookup]
  I --> L
  L --> G[Reply and repeated-call guards]
  G -->|Site tool calls| R
  R --> T[Site tool implementation]
  T -->|Tool results| R
  G -->|Checked response| R
  R -->|Displays reply| U
```

## Code boundaries

| Area | Responsibility |
| --- | --- |
| `nokey/nokey.js`, `src/core/` | Public API, fetch routing, sessions and bounded answer recovery |
| `src/protocol/` | OpenAI-compatible event streams and memory of structured responses |
| `src/prompt/` | Message conversion, tool schemas, language hints, response parsing |
| `src/grounding/` | Index JSON records, deterministic lookup, limited reply checks |
| `src/engine/`, `worker.js` | Device/model selection and WebLLM worker lifecycle |
| `src/ui/` | Download consent, model settings, progress and errors |
| `com-tam_agentified/js/` | Deterministic restaurant rules, cart, prices and validation |
| `eval/` | Browser driver, question sets, scorer and reproducible reports |

The site supplies tool definitions and implements their effects. The model proposes tool
calls. The runtime invokes them and sends results back through the router. NoKey's
`nokey_lookup` is different: it only queries the in-memory index and stays internal.

## Recovery and side effects

The answer loop has explicit generation and lookup budgets. Repeated calls since the
latest visitor message are not forwarded again, including a mixed proposal containing
both previous and fresh calls. A mixed proposal gets one retry before an unconfirmed
response. A repeated call whose source supplied indexed records can get one chance to use
the existing lookup grammar. It does not compile a new grammar or expand the budgets.

These are per-message safeguards, not transaction guarantees. A site remains responsible
for validating arguments, inventory and prices, making writes idempotent where applicable,
and obtaining confirmation for irreversible actions. The restaurant's orders are simulated.

## What grounding proves

Lookup filtering and sorting run in JavaScript. Checks can catch certain record-name and
money mismatches. They do not establish that the model understood a request, chose the
right filter, followed every policy, or truthfully described a successful action. A valid
JSON tool call can still have the wrong meaning.

The full multilingual evaluation intentionally includes failures. Keep the distinction
between scripted contract tests, real-model dev results, and the historical held-out
baseline when explaining this project.

## Inference and data flow

Local NoKey inference runs in the browser worker; initial model files come from download
hosts. The adapter passes unrelated fetches through. A host website can still send tool
requests or analytics, and BYOK mode sends inference to the selected provider. Local
inference alone is not a guarantee about all of a host website's network traffic.
