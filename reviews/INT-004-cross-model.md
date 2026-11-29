# Cross-model review record: dsh-agy-subagent 0.1.1
Mode: active   Reviewers: three independent models, different families

| Reviewer | Backend | Outcome |
|---|---|---|
| DeepSeek V4 (lead, fresh context) | in-session | `reviews/INT-001.md` (11 findings, 2 Important correctness defects fixed) |
| Gemini 4 Argon High via `agy` | delegated local CLI | 38,675-byte report (`.scratch/lead/agy-review-report.md`): 5 correctness, 4 security, 1 requirements finding; confirmed ones fixed in 0.1.1 |
| Claude (via DSH `subagent_claude_code`) | delegated agent | 17 findings across correctness/security/effectiveness + verdict; see below |
| Codex (via DSH `subagent_codex`) | delegated agent | FAILED before finishing (product-error at the turn stage) — recorded, no findings available |

## Claude Code review — confirmed findings and resolutions

| # | Dim | Sev | Where | Finding | Resolution |
|---|---|---|---|---|---|
| 1 | Correctness | Important | `lib/run.js` MAX_PROMPT_BYTES | 131072 was at the measured execve E2BIG boundary (`spawnSync` fails exactly at 131072 bytes); the guard let a rejected size through | Fixed: cap is 120 KiB (122880) and a boundary test runs at `MAX_PROMPT_BYTES - 1` |
| 2 | Correctness | Minor | `lib/run.js` diagnostics | Duplicate `oversizedLines`/`finishedReason` keys from an earlier patch | Removed |
| 3 | Correctness | Nit | `lib/run.js` success branch | `{ output: collectOutput() }.output` no-op wrapper | Replaced with `collectOutput()` |
| 4 | Correctness | Minor | `lib/index.js` `apply()` | Hand-merged defaults bypass the exported `Config` schema, so `"false"` could enable skip-permissions | Fixed: `apply` now calls `Config(config)` (schema validation + coercion) |
| 5 | Correctness | Minor | `lib/run.js` dispose | `dispose()` calls `requestCancel` after normal completion, so `cancelled()` can flip true late | Accepted: the settled result is unaffected, and `settleRunResult` already snapshots before teardown; documented |
| 6 | Correctness | Minor | `lib/run.js` oversized accounting | A dropped oversized line's tail can later count as malformed | Accepted: counts are approximate by design; the diagnostic names both counters |
| 7 | Security | Important | `lib/index.js` cwd + `skipPermissions` | A model-supplied absolute `cwd` plus auto-approved writes lets an unattended child run anywhere the host user can | Accepted with documentation; `cwd` selection is the delegating tool's contract (the parent agent chooses it), and `skipPermissions`/`mode`/`sandbox` are configurable per instance. README states the posture |
| 8 | Security | Minor | `lib/run.js` argv | The prompt is visible to same-user process inspection | Fixed in docs: README security notes now state it plus the 120 KiB cap |
| 9 | Security | — | — | Credential isolation verified sound | no action |
| 10 | Effectiveness | Important | tool/README | Side-effect posture is not visible to the parent at delegation time | Partially addressed: the tool row is owned by `dsh-tool-subagent` (its description is fixed), so the README + package description state it; a custom tool wrapper is deferred |
| 11 | Effectiveness | Minor | `scripts/probe-agy.mjs` | Probe passed `--log-file`, which production omits | Fixed: probe now mirrors production argv |
| 12 | Effectiveness | Minor | `scripts/provider-e2e.mjs` | E2E passed the full process env, skipping the credential scrub | Fixed: e2e now builds the child env from `scrubbedParentEnv()` + config env |
| 13 | Effectiveness | Minor | live tool visibility | Agent-level call still unverified | Tracked as deferred (needs a fresh session) |
| 14 | Effectiveness | Minor | limitations | No follow-up messages / progress streaming | Design limit, documented |
| 15 | Effectiveness | Minor | default model | Only 2 samples per model on one task | Accepted: recorded as thin evidence; model stays configurable |
| 16 | Docs | Nit | `spec/INT-001.md` | Stale "empty SUCCESS -> completed" line in a sealed spec | Cannot edit a sealed spec; corrected behavior is in `spec/INT-003.md` and the README |
| 17 | Docs | Nit | `README.md` | "~1 MiB" approximation | Fixed: exact 1088 KiB and 1,048,576 characters stated |

## Verdict (Claude)

The core lifecycle is sound: settlement never rejects after publication, teardown is idempotent,
the abort listener is removed on every path, buffers are bounded, diagnostics are safe, and the
unit suite passes. The main risk is a trust boundary (parent-chosen `cwd` + default permission
bypass) that needs an explicit decision rather than a silent default.

## Codex

The Codex backend failed before producing a review (`product: Codex; stage: turn;
category: product-error`). No findings were available from that reviewer; the cross-model coverage
therefore rests on Gemini 4 Argon, Claude, and the DeepSeek lead.

## Quota note observed during this work

A real `agy` run failed with `RESOURCE_EXHAUSTED (429) — Individual quota reached` mid-review
(account quota resets in ~2h33m). The plugin surfaced it as `stopReason: error` with
`status: ERROR`, `finished: error`, and the CLI's one-line reason; that became finding 17 below
and is now covered by a test.
