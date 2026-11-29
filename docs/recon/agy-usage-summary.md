# agy usage and capability summary

Consolidated view of every `agy` call recorded in `capability-log.jsonl` (the authoritative per-run
log) plus the delegated runs described in `lead-delegation-log.md`. Generated from the log, not
from memory.

## Totals

- runs recorded: **22** — outcomes: SUCCESS 13, ERROR 6, exit=2 1, handshake_ok 1, interrupted 1 (several are deliberate probes: a flag error, an ACP handshake, an interrupted run)
- total tokens: **797,995** (input/output/thinking; cache reads excluded by the CLI's own rule)
- runs with a measured duration: 20; mean 27.7 s, max 102.7 s
- success rate over *model turns* is **13/19 ≈ 68%**; the non-success rows are quota rejections, an unknown model, a print timeout, a flag-parse error, an ACP handshake and one interrupted run — see below

## Per model

| model | runs | tokens |
|---|---:|---:|
| `gemini-3.8-flash-low` | 9 | 141,565 |
| `gemini-4-argon-high` | 5 | 92,165 |
| `gemini-4-hydrogen-xhigh` | 3 | 547,111 |
| `gemini-pro-orchestrator-g1-pro` | 1 | 0 |
| `default` | 1 | 17,154 |
| `gemini-4-carbon-high` | 1 | 0 |
| `none (pre-model)` | 1 | 0 |
| `none` | 1 | 0 |

## What the failures were

- **Quota / 429** (2 rows): `Individual quota reached … Resets in …`. The provider surfaces it as
  `stopReason: error` with the CLI's reason in the bounded diagnostic; this is the intended
  parent-facing behaviour, not a plugin defect.
- **Unknown model** (1 row): Gemini 4 Carbon is offered only with ADC sign-in; on this OAuth
  account the CLI rejects it pre-model. This is why Carbon was ruled out for the default.
- **Print timeout** (1 row): `--print-timeout` probing, exit 3, zero usage.
- **Requested-but-rejected invocations** (flag errors, short sha, etc.) are logged as rows too,
  so the denominators above include them; the model-call view excludes them when read literally.

## Task-level results worth remembering

- Protocol recon (7 turns) produced `protocol-notes.md`: the exact `init`/`step_update`/`result`
  shapes, the permission matrix, argv-only prompt transport, and eight failure shapes.
- Benchmark (4 turns) produced `agy-capability-report.md`: argon-high and hydrogen-xhigh both
  passed a hidden acceptance suite 4/4; argon was ~1.8x faster with ~25% fewer tokens.
- One long implementation delegation (hydrogen-xhigh) wrote the whole plugin package in a single
  turn (445,676 tokens, 314 stream events) and its own tests passed.
- Two live end-to-end runs through the plugin (argon-high, 36.2 s / 38.7 s, ~14.4 k tokens each)
  created a file and ran a shell command inside the delegated workspace.

## Reading the numbers honestly

Token totals here are the CLI's own accounting and are dominated by long system prompts and tool
catalogs: a tiny task still costs ~14-18 k input tokens before the model does any work. Coding
tasks cost 38-51 k. The cache-read counter can exceed `total_tokens` in a step because it is
a subset of input accounting, not an addend.
