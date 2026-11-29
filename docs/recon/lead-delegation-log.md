# Lead-delegated agy runs (appendix to the capability report)

The sealed `INT-001` capability report covers the recon and benchmark delegation done by the
`agy-scout` work. This appendix records the runs the Lead itself delegated to the local `agy`
CLI during implementation and release, so the capability evidence is complete without editing
sealed artifacts. Machine-readable rows are appended to `capability-log.jsonl`.

| # | Task | Model | Mode | Duration | Tokens (total) | Outcome |
|---|---|---|---|---|---|---|
| 1 | Write the whole plugin package (14 files) from a written prompt | gemini-4-hydrogen-xhigh | accept-edits + skip-permissions | ~35 min wall (one turn) | 445,676 (in 356,221 / out 89,455 / think 55,255; cache-read 4.1 M informational) | SUCCESS — files produced, `node --test` 16/16 at that time |
| 2 | Independent contract-conformance code review | gemini-4-argon-high | accept-edits + skip-permissions | ~10 min | 0 reported (turn failed pre-answer) | ERROR — CLI network errors (`aicode fetch_config`, `listExperiments`) ended the turn with no review report |
| 3 | Provider end-to-end run through DSH helpers (`scripts/provider-e2e.mjs`) | gemini-4-argon-high | plugin defaults (accept-edits + skip-permissions) | 38.0 s | 14,757 (in 14,356 / out 401 / think 209; cache-read 15,498) | SUCCESS — `stopReason: completed`, `e2e.txt` verified `E2E_OK` |
| 3b | Same end-to-end run on 0.1.3, repeatedly | gemini-4-argon-high | plugin defaults | 6.6 s | 0 (rejected pre-model) | ERROR — `RESOURCE_EXHAUSTED 429`; the diagnostic carried `cli: Individual quota reached … Resets in 2h10m37s`, which is the intended parent-facing surface |
| 4 | Integration probe (`scripts/probe-agy.mjs`) | gemini-4-argon-high | accept-edits + skip-permissions | 51.2 s | 14,823 (in 14,382 / out 441 / think 264) | SUCCESS — created and `cat`-ed `probe.txt` |

## Observations on agy as a delegated subagent

- **Strength — long autonomous implementation.** Run 1 produced a complete, correct package
  from a single prompt with 124 tool steps, including reading DSH type declarations and the
  reference backends. Its own self-checks (`node --check`, `node --test`) passed, and the unit
  suite it wrote still passes after the Lead's later fixes.
- **Strength — environment discovery.** It found the sandbox constraint itself (the CLI could
  not write its state dir) and adapted with `--log-file`; the Lead later added a `HOME` override
  so `run_command` also worked.
- **Weakness — output volume.** hydrogen-xhigh spent 55k thinking tokens and 89k output tokens
  for the same artifact set; argon-high produced equivalent correct results at ~1/8 the output
  tokens on the benchmark. Long prompts therefore favor argon-high unless deliberation is needed.
- **Weakness — reliability on auxiliary service failures.** Run 2 shows a failure mode that is
  not the model's fault: the CLI's auxiliary services (`aicode`, `listExperiments`) retried and
  the turn ended with no answer. A delegation wrapper must treat "no terminal answer" as an
  error (the plugin does), and a caller should retry rather than assume a silent success.
- **Weakness — no stdin prompt transport.** Prompts travel as argv only, so very large prompts
  are bounded (the plugin rejects >128 KiB) rather than streamed.
- **Model note.** Gemini 4 Carbon was not offered on this account (ADC-only per the CLI
  changelog); Argon (low/medium/high) and Hydrogen (low…xhigh) were. The chosen default,
  `gemini-4-argon-high`, is the strongest usable Argon tier and matched Hydrogen xhigh on
  correctness at roughly half the wall time.
