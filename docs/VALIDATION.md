# Validation notes

## Automatic checks

The full Node suite passes: 353 tests, zero failures, zero skips. This includes scripted
model responses, property-based lookup checks, the restaurant's business rules, protocol
streams, model lifecycle handling, the evaluation harness and sync tooling. It does not
prove that a real model understands a question. Local checks used Node.js 24.17.0 and
npm 11.13.0; the configured Node.js 22 CI job has not run for these unpushed changes.

`npm run sync:check` passes. The generated agent network also passes the challenge builder's
`--check`. CRUSE is not configured in this demo. Existing conformance evidence exercises
the runtime with mocked/BYOK inference; it is not evidence of local-model accuracy.

## Changes with regression coverage

- A repeated tool call cannot escape to the runtime when generation budget is exhausted.
- A mixed batch containing an earlier write and a fresh write is rejected before any
  member runs, with one bounded retry. Repeated or budget-exhausted proposals stop.
- An indexed result has one bounded chance to reach an internal lookup after a repeated
  site call. The recovery reuses the existing schema and retains generation/lookup limits.
- Evaluation source checks detect altered, renamed, stale or missing runtime files.
- Battery and unknown-power measurements are not labeled comparable latency.
- Interrupted runs retain an explicitly incomplete report and a failure exit code.
- Timeout warnings invalidate dependent follow-ups instead of silently clearing context.

The first three describe per-message control flow, not exactly-once transactions or
semantic correctness of a proposed action. Site-side validation remains necessary.

## Real-model development pilots

Both guesthouse pilots used Qwen3 1.7B on the local RTX 3050 laptop, on battery:

| Variant | Correct | Incomplete | Wrong | Off topic | Report |
| --- | ---: | ---: | ---: | ---: | --- |
| Bounded repeated-call recovery | 0 | 0 | 1 | 7 | [Pilot 1](../eval/reports/2026-12-29T17-58-32-dev.md) |
| Added request reminder and tool-input prompt | 0 | 0 | 6 | 2 | [Pilot 2](../eval/reports/2026-12-29T18-03-40-dev.md) |

The prompt variant was removed: it produced no correct answers and did not justify keeping
the extra prompt text. Pilot 2 also encountered an engine/grammar failure. These are small,
uncontrolled development observations, not proof of a causal difference. The pilots
predate runtime source fingerprints; the commit field alone does not identify their
uncommitted changes. Their latency metadata used the old GPU-only rule and is annotated.

## Historical baseline

The [published held-out report](../eval/reports/2026-12-29T12-56-18-held-out.md) belongs to
commit `5d9b9fd`: 11 correct, 5 incomplete, 7 wrong, 11 off topic, across 34 questions.
It is retained unchanged. Those questions have since been inspected; a fresh held-out
claim requires a new independent set. The original quality and 8-second targets remain
unmet. No claim of improved model accuracy is supported by the code fixes alone.


## Interrupted sequential run

The [four-site attempt](../eval/reports/2026-12-29T18-10-12-dev-incomplete.md) recorded
9 of its planned 34 questions before the restaurant chat failed to reopen. Four were
labeled correct, two wrong and three off topic. Two turns reached the runtime timeout;
one reached the driver's 120-second timeout. It ran on battery. The result is incomplete
and does not establish either accuracy or latency improvement. The remaining sites were
checked in isolated browser sessions; their reports remain separate.

Runtime library source SHA-256 for this attempt:
`f87b7caeb3d40e822077554b36e76666848c5b2a72d4e994b33dbbf3f7e40dfc`.
The fingerprint covers 34 runtime JavaScript files, not the question corpus, site content,
model weights or harness. A scorer `Correct` label still needs human review: keyword
matches do not catch every incorrect translation or irrelevant extra claim.


## Site-isolated dev runs

After the interrupted attempt, each remaining website uses its own Chrome session. The
inference library fingerprint is unchanged. These are development observations, not a
fresh held-out benchmark, and should not be merged into a single controlled accuracy run.

| Run | Recorded | Correct | Incomplete | Wrong | Off topic |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Guesthouse](../eval/reports/2026-12-29T18-21-45-dev.md) | 8 | 0 | 0 | 1 | 7 |
| [Harbor tours](../eval/reports/2026-12-29T18-26-39-dev.md) | 8 | 0 | 4 | 1 | 3 |
| [Pizza](../eval/reports/2026-12-29T18-32-51-dev.md) | 8 | 2 | 0 | 4 | 2 |

Guesthouse and harbor runs started on external power but with GPU load above the reference
limit (40% and 30%). The pizza run also started on external power, with GPU load at 35%. None of
these three runs reached the driver's timeout. Their latency warnings must be retained. Harbor follow-up `ht-02` used the internal lookup over the example site's own
data, but still scored incomplete; lookup availability does not guarantee good answers.


The [remaining restaurant question](../eval/reports/2026-12-29T18-38-01-dev.md), `ct-10`,
was run alone using an unchanged copy of that original question and the same scorer. It
scored off topic. This finishes coverage of all 34 unique dev questions across the
interrupted attempt and separate sessions: 6 scorer-correct, 4 incomplete, 8 wrong,
16 off topic. These counts describe the recorded attempts, not a single controlled run
or an improvement over the historical baseline. The library hash is the same in all five
reports. The restaurant's visible prototype notice was updated before the last question;
that notice is outside the facts read into the model.

At the end of local validation, the changes had not yet been pushed. The pull-request
check workflow had been added but not executed remotely. Deployment, new live conformance
and a new held-out run were not part of that validation.
Quality and performance targets remain open. The strongest current portfolio claims are
browser inference integration, deterministic data operations, guarded tool-call control
flow, and transparent evaluation of a constrained local model.


## Demo hardening on 30 December

New regression coverage includes hung generations, hung restarts, AbortSignal and stream
cancellation, pre-aborted requests, late tool-call results, shutdown exceptions, exact
lookup-record presentation, and preservation of action and toolbox-agent behavior.

Focused dev checks use the unchanged questions `ct-01`, `ct-03`, `ct-06`, `ct-07`, `ct-08`:

| Variant | Correct | Incomplete | Wrong | Off topic | Report |
| --- | ---: | ---: | ---: | ---: | --- |
| Generation deadline | 3 | 0 | 2 | 0 | [Before](../eval/reports/2026-12-30T07-00-08-dev.md) |
| Added generic filter-before-ranking example | 2 | 1 | 1 | 1 | [Rejected prompt](../eval/reports/2026-12-30T07-04-22-dev.md) |
| Prompt reverted, exact record presentation | 3 | 0 | 2 | 0 | [Record presentation](../eval/reports/2026-12-30T07-11-08-dev.md) |

The extra prompt example was removed. Exact presentation gives a code-level guarantee
about the returned list and values; it has not fixed the two ranking questions. These
small dev runs do not establish general accuracy improvement. GPU conditions did not
meet the reference timing rules, so observed latencies are not a controlled speed comparison.

A browser fault-injection probe deliberately replaces one generation with a promise that
never resolves and shortens that request's deadline to one second. It verifies that the
request settles and a subsequent request performs real inference on a recovered engine.
It does not grade the semantic quality of that subsequent response. Production's budget
remains 80 seconds. `npm run test:recovery` reproduces the probe; `npm run demo:rehearse`
checks the simulated order workflow. Both require a desktop Chrome/WebGPU environment.


The [isolated-chat rehearsal](../eval/reports/2026-12-30-demo-rehearsal-isolated-chats.json)
and [continuous-chat rehearsal](../eval/reports/2026-12-30-demo-rehearsal-continuous.json)
both passed cart, split, decline and confirmation checks. Saved replies were also checked
for the correct person/amount association, not just presence of three names and numbers.
The continuous run observed 20.99, 6.73, 12.19 and 26.06 seconds for its four stages.
Its source hash is recorded in the artifact. A subsequent deadline-completion edge-case
fix was covered by a regression test, bringing the full suite to 353 passing tests.

The [final recovery probe](../eval/reports/2026-12-30-recovery-probe.json) passed on the
current runtime hash. The injected one-second deadline produced its fallback in 1.29 s;
the next request completed real inference after recovery in 47.3 s. This proves recovery
for the injected failure, not correctness of arbitrary model replies or a universal time
bound. The probe uses a shortened test deadline only; the normal turn budget stays 80 s.
