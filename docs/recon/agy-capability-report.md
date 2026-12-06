<!-- FOLLOW-UP 2026-12-06: `gemini-4-argon-high` is no longer in the CLI catalog (agy 1.5.25), so
that recommendation cannot run on current installations. `gemini-4-carbon-high` is now exposed on
this account and is the shipped default; its ranking here was not re-benchmarked. -->
# agy model capability report — Gemini 4 Argon vs Hydrogen

Status: evidence-backed recommendation for the plugin's default model (spec R3).
Date: 2026-11-15. Host: local `agy` 1.5.6, personal Google (OAuth) account, no ADC
(`AGY_ADC_AUTH` absent).

Recommendation: **default `gemini-4-argon-high`**. It is the strongest Argon tier this
account exposes, matched `gemini-4-hydrogen-xhigh` on correctness, and was ~1.8x faster
with ~25% fewer billed tokens. Keep the model configurable so `gemini-4-hydrogen-xhigh`
can be selected for deliberation-heavy work.

## Availability first (why Carbon is absent)

`agy models` lists (authenticated account):

```
gemini-4-argon-low / -medium / -high
gemini-4-hydrogen-low / -medium / -high / -xhigh
gemini-pro-orchestrator-g1-pro  (Orchestrator (Argon))
gemini-3.8-flash-low / -medium / -high
claude-opus-5-5-low / -medium / -high
claude-sonnet-5-5-low / -medium / -high
gpt-oss-120b-medium
```

`agy changelog` (1.5.5) states Gemini 4 Carbon was "Added … to `/model` and `--model`
**when you sign in with Application Default Credentials (`AGY_ADC_AUTH`)**". A
`--model gemini-4-carbon-high` run fails pre-model (exit 1) with
`model gemini-4-carbon-high is not recognized as a known model or custom model in
settings` and the available-model list above (`probe/p11-carbon-model/`). Carbon is
therefore unavailable for this account, and Argon is the strongest usable tier by name.

Both benchmarked ids encode their effort tier; `--effort` cannot be combined with them
(see `docs/recon/protocol-notes.md` §6).

## Benchmark task (identical across 4 samples)

One prompt, one cwd per sample, `--dangerously-skip-permissions`, `--output-format
stream-json`, `-p <prompt>`. The model had to create exactly two files:

* `lib.mjs` — ESM exports `chunk(list, size)` (splits into size-length arrays, last may
  be short, `RangeError` unless size is a positive integer) and `unique(list)`
  (first-occurrence order with `Object.is` semantics: `NaN` deduped, `+0`/`-0` distinct);
* `lib.test.mjs` — `node:test` + `node:assert/strict` tests covering empty lists, size 1,
  `RangeError`.

Correctness was measured two ways after each run (the scout ran them; agy itself could
not run commands inside this sandbox — see limitation below):

1. **own tests** — `node --test lib.test.mjs` (tests written by the model);
2. **acceptance tests** — a hidden `accept.test.mjs` written by the scout and copied in
   afterwards, asserting the exact required semantics.

## Results

| model | sample | wall s | turn s (`result.duration_seconds`) | in | out | think | cache read | total | own tests | acceptance |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| gemini-4-argon-high | 1 | 49.75 | 41.14 | 36,409 | 1,920 | 1,066 | 0 | 38,329 | 4/4 pass | **4/4 pass** |
| gemini-4-argon-high | 2 | 64.91 | 51.75 | 36,781 | 2,298 | 1,402 | 0 | 39,079 | 5/5 pass | **4/4 pass** |
| gemini-4-hydrogen-xhigh | 1 | 91.07 | 75.61 | 36,999 | 16,890 | 14,833 | 52,312 | 53,889 | 14/14 pass | **4/4 pass** |
| gemini-4-hydrogen-xhigh | 2 | 102.67 | 90.45 | 34,238 | 13,308 | 11,589 | 47,790 | 47,546 | 11/11 pass | **4/4 pass** |

| aggregate (mean of 2) | argon-high | hydrogen-xhigh | delta |
|---|---:|---:|---:|
| wall seconds | 57.3 | 96.9 | hydrogen 1.69x slower |
| turn seconds | 46.4 | 83.0 | hydrogen 1.79x slower |
| total tokens | 38,704 | 50,718 | hydrogen 1.31x |
| output tokens | 2,109 | 15,099 | hydrogen 7.2x |
| thinking tokens | 1,234 | 13,211 | hydrogen 10.7x |
| cache read tokens | 0 | 50,051 | — |

Token rule: `total = input + output + thinking`; cache reads are informational only
(not added into total). Every run recorded `status: SUCCESS`, `num_turns: 1`, no
`denied_actions`.

### Correctness detail

All four samples passed both test layers, so on this task both tiers are functionally
correct. Differences in output style:

* **argon-high** produced a compact 20-line module and 4–5 tests. Both samples emitted
  essentially the same minimal `chunk`/`unique` implementation, using
  `result.some((existing) => Object.is(existing, item))` for `Object.is` dedup.
* **hydrogen-xhigh** produced a 45-line module: JSDoc annotations, iterable/array-like
  handling (`Array.from` for non-arrays), and explicit `-0` tracking because "Set uses
  SameValueZero (+0 === -0)" — a deeper edge-case analysis that it then covered with
  11–14 tests. It also read its own files back (`read_file` ×2) to self-review; argon
  wrote both files and stopped (2 `write_file`, no read-back).

Both passed the hidden acceptance suite that checks exactly those edge cases, so
hydrogen's extra deliberation bought thoroughness, not correctness on the specified
behaviour.

## Failure-quota cost of the benchmark

4 model turns, 178,843 total tokens. Protocol recon itself used 7 model turns
(158,719 tokens) spread over cheap `gemini-3.8-flash-low` probes (plus one print-timeout
probe that reported zero usage). Combined: **11 runs with non-zero usage, 337,562
tokens**, all logged in `docs/recon/capability-log.jsonl`. Both models are usable for
real delegation; a small coding task costs roughly 38k tokens (argon-high) to 51k tokens
(hydrogen-xhigh), mostly the ~17k-token system prompt/tool catalog plus tool reads.

## Recommendation and reasoning

1. **Default `gemini-4-argon-high`**:
   * top Argon tier and explicitly named by the user as the intended class of model;
   * correctness equal to hydrogen-xhigh on the specified task (4/4 acceptance both
     samples);
   * ~1.8x lower turn latency (46 s vs 83 s median), which matters because a DSH
     subagent call blocks the parent turn;
   * ~25% fewer total tokens and 7x fewer output tokens (output-heavy runs burn quota
     faster and risk `--print-timeout`-style cutoffs under long outputs);
   * deterministic, clean artifacts (two samples produced nearly identical code).
2. **Configurable alternative `gemini-4-hydrogen-xhigh`**: best for review/analysis work
   where explicit self-checking, edge-case coverage, and long reasoning are wanted; ~1.7x
   slower. Expose it via the provider `model` config (spec R3) rather than as default.
3. Do not default to `gemini-3.8-flash-*`: fast/cheap but a lower tier than the user's
   stated intent and not benchmarked here for correctness. `gemini-pro-orchestrator-g1-pro`
   rejected `--effort` and is an orchestrator preset; not a code-gen default.
4. Because the id encodes effort, the plugin must not send `--effort` alongside
   `--model` (it would fail pre-model). Effort is chosen by picking the id suffix; only
   `-high`/`-xhigh` tiers need a config knob.

## Limitations of this benchmark

* One small task, 2 samples per model — enough to compare latency/token cost and
  correctness on the plugin's typical one-shot coding delegation, not a general
  intelligence ranking. Larger diffs may favour hydrogen's self-review behaviour.
* agy's `run_command` cannot execute under the DSH bash sandbox (it must write
  `~/.gemini/antigravity-cli/bin/agentapi`), so the models could not run `node --test`
  themselves; the scout executed both test layers externally. This measures code
  generation, not the model's ability to iterate on failing tests. The provider plugin
  runs in the unsandboxed DSH host, where `run_command` is expected to work — the
  integration probe must confirm it.
* `--print-timeout` was not used for the benchmark (turn lengths were well within
  bounds); durations above are full-run and include ~8–16 s CLI bootstrap/teardown
  overhead beyond `result.duration_seconds`.

## Reproduce

```
# one sample (costs quota); run from the repository root
agy -p "<benchmark prompt>" --output-format stream-json \
    --model gemini-4-argon-high --dangerously-skip-permissions \
    --log-file .scratch/agy-scout/bench/gemini-4-argon-high/sample1/run.log
node --test .scratch/agy-scout/bench/gemini-4-argon-high/sample1/lib.test.mjs
cp .scratch/agy-scout/accept.test.mjs .scratch/agy-scout/bench/gemini-4-argon-high/sample1/
node --test .scratch/agy-scout/bench/gemini-4-argon-high/sample1/accept.test.mjs
```

Artifacts: `.scratch/agy-scout/bench/<model>/sample<N>/` (`lib.mjs`, `lib.test.mjs`,
`stdout.ndjson`, `stderr.txt`, `run.log`, copied `accept.test.mjs`), hidden suite
`.scratch/agy-scout/accept.test.mjs`, runner `.scratch/agy-scout/probe.sh`.
