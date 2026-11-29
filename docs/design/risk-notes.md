# Risk notes — spec vs installed contract (DSH 0.2.2-rc.1)

Read with: [`plugin-contract.md`](plugin-contract.md), [`test-plan.md`](test-plan.md),
[`spec/INT-001.md`](../../spec/INT-001.md), [`plans/INT-001.md`](../../plans/INT-001.md).

Path notation: `<install>` = installed `@deepseek-ai/dsh` package root; `<home>` = `$DSH_HOME`.
Evidence paths are package-relative or repository-relative (never machine-absolute).

Severity: **B** = blocks implementation as written; **C** = must be corrected before release;
**I** = informational / confirm via recon; **D** = design choice to confirm with the Lead.

## 1. Corrections that change code or manifest

### C1 (B) Node engine requirement is wrong
- Spec/intent: “Node >= 22.19 for the provider runtime (DSH requirement)”.
- Installed contract: the installed `@deepseek-ai/dsh` `package.json` declares
  `"engines": { "node": ">=24.9.0" }` (observed runtime v26.13.1).
- Corrected field: `engines.node: ">=24.9.0"` in this package's `package.json`.
- Evidence: `<install>/package.json` (`engines.node`).

### C2 (B) Plugin module exports are underspecified
- Spec R1: “The package's plugin exports `apply(ctx, config)` and registers
  `ctx.subagents.registerProvider(...)`”.
- Corrected module contract: also export `name = 'subagent-agy'` and
  `inject = ['subagents', 'subprocess']`, plus the schemastery `Config`. Without `inject` the
  Loader may mount `apply` before `ctx.subagents`/`ctx.subprocess` exist; without
  `Config` the loader cannot validate/fill row defaults.
- Evidence: `<home>/profiles/web/node_modules/@deepseek-ai/dsh-subagent-codex/lib/index.js`
  (tail exports) and `.../dsh-subagent-claude-code/lib/index.js`; Cordis plugin metadata in
  `<install>/node_modules/@deepseek-ai/cordis/lib/types/registry.d.ts` (`Plugin.Base`:
  `name`, `Config`, `inject`).

### C3 (B) Run id contract missing
- Spec never states the run identity.
- Corrected: `id = brandString(randomUUID())`, a string in the shared Session-id namespace,
  **unique across all parents/providers**; a collision rejects startup with `DUPLICATE_CHILD`
  and disposes the new handle. `brandString` is a runtime identity, so the plain-JS value is the
  UUID string; the brand is a type contract (`SessionId`).
- Evidence: reference `.../dsh-subagent-codex/lib/index.js`
  (`id: brandString(randomUUID())`); `<install>/node_modules/@deepseek-ai/dsh-subagent/lib/types/types.d.ts`
  (`SubagentRun.id: SessionId`, `DUPLICATE_CHILD` note in the package README);
  `<install>/node_modules/@deepseek-ai/dsh-brand/lib/types/index.d.ts`.

### C4 (C) The spec's argv order is valid, but `-p` adjacency is a hard constraint it does not state
- Spec R2: `argv = [agy, -p, prompt, --output-format, stream-json, --model, …, --mode, …,
  --dangerously-skip-permissions …, --log-file, …]`. This is exactly the shape the recon runs
  used and is correct **because** the prompt sits immediately after `-p`.
- The constraint: `-p`/`--print`/`--prompt` is a **string flag that consumes the next argv
  token** as its value, regardless of a leading dash. Putting any flag between `-p` and the
  prompt makes `-p` swallow that flag as the prompt and the real prompt is ignored. Recon
  error text (exit 2): *“`-p` took “--output-format” as its prompt, so the intended prompt was
  left as an argument and ignored. Attach the prompt to the flag (-p='your prompt') and move
  --output-format elsewhere on the command line.”*
- Corrected contract: keep the spec order, with the explicit invariant “prompt is the token
  immediately after `-p`”; flags after the prompt value are safe. `-p=<prompt>` (one token) is
  an accepted alternative. Exact shape in `plugin-contract.md` §7.1.
- Evidence: `docs/recon/protocol-notes.md` §1, §5; `.scratch/agy-scout/probe/p4-stdin/stderr.txt`;
  successful argv prompt in `.scratch/agy-scout/probe/p5-stdin-argv/stdout.ndjson` (`FROM-ARGV`).

### C5 (C) stdin prompt transport is not available
- Spec says prompt is passed as one argv token (correct) but leaves open a stdin fallback
  (“whether the prompt can be fed via stdin” was a recon question).
- Installed 1.5.6 behavior: `printf … | agy -p --output-format stream-json …` produces empty
  stdout and the `-p` usage error; argv is the only transport. Do not implement a stdin path and
  do not emit `--input-format`.
- Evidence: `.scratch/agy-scout/probe/p4-stdin/stdout.ndjson` (empty), `.../p4-stdin/stderr.txt`,
  and successful `.../p5-stdin-argv/`.

### C6 (B) Terminal status vocabulary is wrong; exit codes carry the failure kind
- Spec R2 mapping: `SUCCESS` / `FAILED` / `CANCELLED`.
- Observed terminal statuses: `SUCCESS` and **`ERROR`** only (with `error` and
  `finished_reason` fields). Cancellation/timeout/unknown-model all arrive as `ERROR` +
  `finished_reason: "interrupted" | "print_timeout" | "error"`. Pre-model failures emit a valid
  `result` line with **no `init`** event and `conversation_id: ""`.
- Process exit codes (recon §1): `0` success, `1` error/interrupt, `2` flag parse error,
  `3` print timeout.
- Corrected mapping: any `status !== 'SUCCESS'` is a product error (including future unknown
  values); use `finished_reason` as the safe reason token and include the exit code; never
  branch on `FAILED`/`CANCELLED`. Do not require an `init` event.
- Evidence: `docs/recon/protocol-notes.md` §1, §2.3, §7; `.scratch/agy-scout/probe/p10-print-timeout/`;
  `.../p13-kill/`; `.../p11-carbon-model/`.

### C7 (B) Partial text is available through `text_delta` — the spec's “partial text?” must be implemented, not dropped
- Spec R2: “process exit without result → `{ output: partial text?, stopReason: 'error', … }`”.
- Recon shows streamed visible text: `step_update.step_update.text_delta` on `agent_response`
  steps; concatenating all deltas equals `result.response` byte-for-byte (verified in p1). A
  failure before a terminal result can therefore surface the accumulated partial answer.
- Corrected contract: the parser accumulates `text_delta` (capped at 1 MiB, truncation marked);
  `collectOutput()` returns the terminal `response` when present, otherwise the accumulated
  text when non-blank, otherwise `[]`. A SIGKILL leaves no `result` line at all, so settlement
  must come from stream end/exit + the abort flag — never from a result event alone.
- Evidence: `docs/recon/protocol-notes.md` §2.2; `.scratch/agy-scout/probe/p1-skip-perms/stdout.ndjson`
  (ACTIVE/DONE `text_delta` chunks); `.../p13-kill/stdout.ndjson` (no `text_delta` before SIGTERM).

### C8 (D) Empty `SUCCESS.response` should be an error, not `completed` with `[]`
- Spec: “`SUCCESS` with empty response → `{ output: [], stopReason: 'completed' }`”; recon
  `docs/recon/protocol-notes.md` §4/§7.5 repeats that reading for denied writes.
- Both installed reference backends treat “completed without an answer” as an error
  (`subagent-codex`: “Codex completed without an answer”; `subagent-claude-code`:
  `invalid-result`). A denied write produces exactly this shape (`SUCCESS`, empty `response`,
  `denied_actions`), and returning `completed` with no text would tell the parent “It left no
  closing message.” instead of surfacing that nothing was written.
- Recommend matching the references: `stopReason: 'error'`, `category: invalid-result`,
  diagnostic naming `denied_actions` when present. This is a deliberate divergence from the
  spec/recon suggestion; if the Lead prefers the spec's benign completion, keep the test and
  change the expected value — the seam permits `output: []` with `completed`.
- Evidence: `.../dsh-subagent-codex/lib/index.js` (`runTurn` empty-output path),
  `.../dsh-subagent-claude-code/lib/index.js` (`successfulResult`),
  `.scratch/probe1/events.ndjson` (denied write → `SUCCESS`, empty `response`, `denied_actions`).

### C9 (C) `denied_actions` is real and must be surfaced
- Spec R2/invariants: “denied_actions non-empty on SUCCESS → still completed, diagnostic
  recorded in log only”. This is correct: `result.denied_actions` exists (`[{action,
  display_name}]`) when actions were denied; it is **absent** on runs with no denials.
- Correction needed in the mapping (not the field name): a denied write yields
  `SUCCESS` + empty `response` + `denied_actions`; per C8 that run becomes an `error` whose
  diagnostic names the denied action(s). A partial denial on a run with non-empty `response`
  stays `completed`, with the denial names logged via `ctx.logger.warn` (a completed result
  cannot carry a diagnostic).
- Evidence: `docs/recon/protocol-notes.md` §2.3, §4, §7.5;
  `.scratch/probe1/events.ndjson` (default permissions → `denied_actions: [{"action":
  "write_file","display_name":"WriteFile"}]`).

### C10 (C) `--log-file` path is underspecified
- Spec R2: “`--log-file`, <temp path inside cwd>”.
- Corrected: a **unique** per-run path `<cwd>/.agy-<runUuid>.log`, created by the CLI, removed
  best-effort in teardown (ENOENT ignored). A shared/fixed path races concurrent runs; a path
  outside `cwd` writes state the caller did not ask for. Note the DSH-host process is not
  subject to the bash workspace-write sandbox; the flag is passed for isolation/reproducibility,
  not out of necessity.
- Evidence: `.scratch/agy-scout/probe.sh` (recon runner injects `--log-file <run dir>/run.log`);
  `docs/recon/capability-log.jsonl` rows record the per-run log location.

### C11 (C) Executable resolution mechanism is unspecified
- Spec R2 says “resolved agy executable” without saying how.
- Corrected: call `ctx.subprocess.resolveExecutable(config.command, config.env, request.signal)`
  once in `start()` and use its canonical absolute path as `argv[0]`. Relative paths containing
  separators are rejected by the resolver; a missing executable is a clean startup failure
  (`executable-not-found`), not an ambiguous `spawn ENOENT`.
- Evidence: `<install>/node_modules/@deepseek-ai/dsh-subprocess/lib/types/index.d.ts`
  (`resolveExecutable` JSDoc); `lib/README.md` “An executable that cannot be resolved fails loud
  with a stable error”.

### C12 (B) Dependency layout must be peers-only (spec is silent)
- Spec design only says “peerDependencies (DSH 0.2.2-rc.1)”; it does not say what is a
  dependency vs a peer.
- Corrected manifest: **no `dependencies`**; every runtime import is a peer. Two installed facts
  force this:
  1. `plugin_manager install_bundle` with an absolute package directory records a pnpm `link:`
     dependency; pnpm never installs a linked package's dependencies, so a `dependencies` entry
     would be unresolvable in local verification.
  2. The web profile's pnpm policy is `autoInstallPeers: false`, `nodeLinker: hoisted`
     (`<home>/profiles/web/pnpm-workspace.yaml`), so peers are never auto-installed; they come
     from the launcher runtime table at `<home>/profiles/node_modules` (verified present for
     `schemastery`, `dsh-brand`, `dsh-subagent`, `dsh-subprocess`, `dsh-timeout`,
     `dsh-tool-subagent`, `cordis`, `dsh-llm`, `dsh-session`).
- The official pattern (split dependencies/peers) is valid only for registry/git installs and
  would make local `link:` verification fail with `ERR_MODULE_NOT_FOUND`; documented as the
  alternative in `plugin-contract.md` §1.
- Evidence: `<home>/profiles/web/package.json`, `.../pnpm-workspace.yaml`, `.../node_modules/`
  contents vs `<home>/profiles/web/node_modules/@deepseek-ai/`;
  `<install>/node_modules/@deepseek-ai/dsh-plugin-manager/lib/types/install-spec.d.ts`
  (absolute path is a pnpm path spec); `<install>/node_modules/@deepseek-ai/dsh-app-boot/README.md`
  (“Linked directories”, peer-aware lookup).

### C13 (C) `engines.dsh` is missing from the spec
- Spec lists only `engines.node >= 22.19`; it does not declare `engines.dsh`.
- Corrected: declare `"engines": { "node": ">=24.9.0", "dsh": "^0.2.2-rc.1" }`. When
  `engines.dsh` is declared it decides compatibility alone and DSH peers are ignored; without
  it every exact `0.2.2-rc.1` peer range would refuse a later rc.2/0.2.2 release.
- Evidence: `<install>/node_modules/@deepseek-ai/dsh-app-boot/README.md` (“Before a profile
  imports a plugin … ranges”), `<install>/node_modules/@deepseek-ai/dsh-package-manifest/lib/types/types.d.ts`
  (`DshEnginesManifest`).

### C14 (C) `mode` legal set confirmed; the spec union is right, but only one value is behavior-tested
- Spec Config: `mode` union(`auto`, `accept-edits`, `plan`) default `accept-edits`.
- Recon confirms the set (`docs/recon/protocol-notes.md` §4, §6: “`--mode` (`accept-edits` |
  `auto` | `plan`)”); only `accept-edits` was behavior-tested — it permitted workspace writes in
  `-p` mode while `init.permission_mode` stayed `request-review`. `auto`/`plan` are accepted by
  the CLI (help) but untested.
- Corrected: no change to the union; keep it in one constant, default `accept-edits`, and do not
  claim `auto`/`plan` behavior in user-facing docs.
- Evidence: `docs/recon/protocol-notes.md` §4, §6; `.scratch/agy-scout/probe/p2-accept-edits/run.log`
  (“applying agent mode accept-edits”), `.scratch/agy-scout/probe/p1-skip-perms/run.log`
  (`toolPermission=request-review`).

### C15 (C) `--print-timeout` takes a Go duration, not milliseconds; `0` must omit the flag
- Spec: “`printTimeoutMs` number default `0` (maps to `--print-timeout`; 0 = wait)”.
- Reality: `--print-timeout` accepts a duration string (`3s` observed); the timeout still emits
  a terminal `result` with `status: 'ERROR'`, `finished_reason: 'print_timeout'` and an
  `AGY_ERROR` stderr line with `status: 'DEADLINE_EXCEEDED'`.
- Corrected: `0` omits the flag; positive values are formatted as a Go duration (`<ms>ms`);
  map the resulting `ERROR`/`print_timeout` to `stopReason: 'error'`, not to an infrastructure
  rejection.
- Evidence: `.scratch/agy-scout/probe/p10-print-timeout/{stdout.ndjson,stderr.txt}`.

### C16 (C) Model availability: the spec's rationale is now confirmed, but its default was a guess
- Spec R3: “benchmark `gemini-4-hydrogen-xhigh` against `gemini-4-argon-high` (both exposed by
  the authenticated account; Carbon requires ADC auth and is unavailable)”.
- Recon confirms the ADC statement: Gemini 4 Carbon is offered only with `AGY_ADC_AUTH`
  (changelog 1.5.5), and the account (OAuth, no ADC) rejects `gemini-4-carbon-*` pre-model with
  “not recognized as a known model” and an available-model listing. No correction to the spec's
  reasoning.
- What the spec leaves open is **which tier becomes the default**. Recon's benchmark
  (`docs/recon/agy-capability-report.md`) answers it: `gemini-4-argon-high` (correctness tied
  with Hydrogen XHigh, ~1.8× faster, ~25% fewer tokens). Pin it in `DEFAULT_AGY_MODEL`; keep
  `gemini-4-hydrogen-xhigh` configurable.
- Evidence: `docs/recon/agy-capability-report.md`; `docs/recon/protocol-notes.md` §1, §6;
  `.scratch/agy-scout/probe/p11-carbon-model/stderr.txt`.

### C17 (I) No `effort` config; `--effort` conflicts with `--model`
- Spec does not expose effort (correct to omit). Adding it would need per-model rules:
  `--effort high` conflicts with `--model <tiered id>` and is unsupported for the orchestrator
  model.
- Evidence: `.scratch/agy-scout/probe/p6-effort-json/stderr.txt`,
  `.scratch/agy-scout/probe/p7-effort-json-orch/stderr.txt`.

### C18 (C) Locale schema/name must be exact; `dsh.meta` does not exist
- Spec: “`locale/en.json` display metadata for the plugin page” (no shape).
- Corrected: `{"meta":{"title":"…","description":"…","detail":"README(.zh).md"}}`; files are
  language-id-named, exported via `./locale/*.json`, share `en.json`'s directory; title falls
  back to manifest `name`, description to manifest `description`; `meta.detail` optionally names
  a `.md` document, otherwise the detail page falls back to `README.md`.
  `package.json.dsh` has **no `meta` field** in 0.2.2-rc.1 (only `manifestVersion`, `bundle`,
  `profile`, `client`); `README.i18n.yaml` is monorepo docs tooling and is read by no installed
  package (checked across the installation).
- Evidence: `<install>/node_modules/@deepseek-ai/dsh-app-boot/lib/types/package-meta.d.ts` and
  its implementation (locale/dictionary rules, icon rules);
  `<install>/node_modules/@deepseek-ai/dsh-plugin-detail/README.md` (document order);
  `<install>/node_modules/@deepseek-ai/dsh-package-manifest/lib/types/types.d.ts` (`DshManifest`);
  reference locale `<home>/profiles/web/node_modules/@deepseek-ai/dsh-subagent-codex/locale/en.json`.

### C19 (C) Icon requirements are underspecified
- Spec: “icon.svg original icon (agy “A” mark composition)”.
- Corrected: `package.json.icon` must be a relative path inside the package; SVG/PNG/JPEG/WebP,
  ≤ 256 KiB, embedded as a data URL; geometry follows the references (`width=36 height=36`,
  `viewBox="0 0 36 36"`, self-contained, no external refs/script). Keep it ≤ a few KiB because
  the plugin-market index inline `data:` icon is capped at 32 KiB decoded.
- Evidence: `<install>/node_modules/@deepseek-ai/dsh-app-boot/lib/index.js` (package-meta
  region), `<install>/node_modules/@deepseek-ai/dsh-package-manifest/lib/types/types.d.ts`
  (`DshPackageManifest.icon`), `<install>/node_modules/@deepseek-ai/dsh-plugin-market-index/README.md`
  (`MAX_INLINE_ICON_BYTES`), reference `<home>/profiles/web/node_modules/@deepseek-ai/dsh-subagent-codex/icon.svg`.

### C20 (B) Teardown ladder is stated ambiguously
- Spec R2: “teardown: stdin end → terminate → waitForExit, then `done`, with configurable
  `disposeGraceMs`”.
- Corrected order/requirements: capture the `done` outcome early (`.then` + no-op rejection
  handler); `child.stdin?.end()` only if stdin exists (contract uses `stdin: 'ignore'`); call
  `terminate()`; `await child.waitForExit()` as the **quiescence proof** (not `done`); then
  `await child.done.catch(() => {})`; then unlink the log file. A teardown failure rejects
  `dispose()` and never replaces the captured `result`. `dispose()` is memoized/idempotent.
- Evidence: reference teardown `.../dsh-subagent-codex/lib/index.js` (`disposeCodexChild`);
  `<install>/node_modules/@deepseek-ai/dsh-subagent/lib/types/out-of-process.d.ts`
  (`subprocessRunHandle` JSDoc); `.../dsh-subprocess/lib/types/types.d.ts`
  (`waitForExit`, `done`).

### C21 (B) `done` may settle before the final stdout line; the attempt must not assume ordering
- Spec: “process exit without result” is treated as immediately terminal, which races
  `SubprocessHandle.done` (resolved on the direct child's `exit`) against stdout delivery.
- Corrected: settle on stdout `'end'` when no terminal result was captured, then wait for exit
  facts with a bounded drain (`Math.min(disposeGraceMs, 2000)` ms) so a survivor holding the pipe
  cannot hang the run; a `done` resolution alone is not “no result”.
- Evidence: `<install>/node_modules/@deepseek-ai/dsh-subprocess-local/lib/runner-launch-B2zsQ1Dz.js`
  (`directChildResult` resolves on `exit`, not `close`); reference codex handles the same race
  with `endedBeforeTerminal()` + `waitForExit(timeout)`.

### C22 (C) Plans proof command `node --test test/` cannot pass in a bare checkout
- Plans/INT-001.md Proof: “Code proof: `node --test test/`”.
- A standalone plugin package has no `node_modules`; `test/run.test.js` and `test/index.test.js`
  import modules that import `@deepseek-ai/*`, which the ESM resolver cannot find. Pure-parser
  tests do pass standalone.
- Corrected proof set: `node --check lib/*.js`; `node --test test/events.test.js`;
  `DSH_PACKAGES="$DSH_HOME/profiles/node_modules" node --import ./test/support/resolve-dsh.mjs --test test/`
  (`NODE_PATH` is not a sound ESM mechanism — Node's ESM resolver ignores it). See `test-plan.md` §4.
- Evidence: Node ESM resolution semantics; profile runtime table
  `<home>/profiles/node_modules/`.

### C23 (C) Prompt size bound is absent from the spec
- Spec passes the prompt as one argv token but sets no size limit.
- The prompt becomes one OS argv token; Linux `ARG_MAX` is ~2 MB including the environment, so a
  very large prompt would fail conversion/exec with an ambiguous error. Recon recommends a
  provider-side cap (`docs/recon/protocol-notes.md` §5: “keep a prompt-size cap in the provider
  (e.g. reject/truncate above 100 KB)”).
- Corrected: reject before spawn when the joined prompt text exceeds `MAX_PROMPT_BYTES`
  (128 KiB) or contains a NUL byte, with a fixed `stage: prompt` diagnostic; do not truncate
  silently.
- Evidence: `docs/recon/protocol-notes.md` §5.

### C24 (C) Settlement must not depend on a `result` event; the CLI may take ~30 s to exit
- Spec treats the terminal `result` as the only completion signal.
- Reality: a SIGKILL leaves **no** `result` line; the CLI may need up to ~30 s to finish its own
  shutdown after printing a result (changelog 1.5.5, `docs/recon/protocol-notes.md` §9.3). A
  backend that waits for the CLI's clean exit would hold the parent turn for half a minute.
- Corrected: settlement comes from the terminal `result` **or** stream end / exit + the abort
  flag (never from a result event alone); `dispose()` starts managed-range termination immediately
  after settlement and proves quiescence with `waitForExit()` bounded by `graceMs`.
- Evidence: `docs/recon/protocol-notes.md` §7.4, §9.3; `.scratch/agy-scout/probe/p13-kill/`.

### C25 (I) `result.response` may contain absolute `file://` links
- The CLI returns Markdown with machine-absolute `file://` links (p1 and both benchmarks).
- The backend returns the text as-is; no redaction is part of this contract. If a deployment
  needs path scrubbing, that is a separate product decision (and must not alter the diagnostic
  rules).
- Evidence: `docs/recon/protocol-notes.md` §9.6; benchmark result lines in
  `docs/recon/capability-log.jsonl`.

## 2. Clarifications the spec leaves implicit (implement as stated here)

| # | Spec gap | Contract decision |
|---|---|---|
| K1 | Provider row shape | `- id: subagent-agy`, `name: '<PACKAGE_NAME>'` (bare npm name), config omitted. Tool row `- id: tool-subagent-agy`, `name: '@deepseek-ai/dsh-tool-subagent'`, config `provider/toolName/maxDepth` (§4). |
| K2 | `maxDepth: provider-managed` validity | Valid literal (`number \| 'provider-managed'`); numeric values require the `depthLimit` capability, which this provider does not advertise, so a numeric row fails to mount. Omission would read the Host setting (default `1`). |
| K3 | `providerName` ↔ tool `provider` | Paired invariant; a user patch that changes one must restate the other (§0, §4). |
| K4 | Prompt joining | Multiple text blocks join with `'\n\n'` into the single argv prompt; reject empty/non-text before spawn. |
| K5 | `assertPositiveFinite` + `MAX_TIMER_DELAY_MS` | Validate `disposeGraceMs` (positive finite, ≤ bound) and `printTimeoutMs` (non-negative finite) in `apply`, before any spawn. |
| K6 | stderr handling | `stdio.stderr: 'pipe'`; raw forward to `process.stderr` in `try/catch`; never parse as NDJSON; optionally extract only `AGY_ERROR.status`/`reason` as fixed facts. Never copy stderr text into diagnostics. |
| K7 | Abort vs product `ERROR/interrupted` | `settleRunResult.cancelled()` wins: a locally cancelled run settles `aborted` even if the CLI printed a terminal `ERROR`/`interrupted` before shutdown. |
| K8 | `printTimeoutMs` default semantics | `0` is the disable sentinel and means “omit the flag”, not “pass 0”. |
| K9 | Bundle row display | Our locale drives the bundle and provider row; the tool row's display text belongs to `@deepseek-ai/dsh-tool-subagent` and cannot be customized here. |
| K10 | Result usage | Usage is logged (`ctx.logger.debug`) and recorded in `docs/recon/capability-log.jsonl`; `SubagentResult` has no usage field, so no seam change. |
| K11 | Tool-level `step_update.state: ERROR` | A tool failure the turn survives (`result.status` may still be `SUCCESS`, exit 0). Count it; never settle the run because of it. |
| K12 | `denied_actions` on a `completed` result | A completed result cannot carry a diagnostic; log denied action names (`ctx.logger.warn`). Only a blank-response denial becomes an `error` diagnostic (C8/C9). |
| K13 | `init.model` is not the effective model | It echoes `--model` and is `null` when omitted; log it, never use it to decide behavior. |
| K14 | `structured_output` / `--json-schema` | Out of scope: the provider advertises `outputSchema: false`, so the service rejects structured requests; ignore `structured_output`/`json_schema` in the parser. |
| K15 | `mode`/`sandbox`/`addDirs` do not change the permission answer policy | Only `--dangerously-skip-permissions` switches `init.permission_mode` to `always-proceed`; `--mode accept-edits` still reports `request-review` while allowing file edits. |

## 3. Behaviors where the spec is right — do not “fix” them

- `NO_START_CAPABILITIES` and `inheritsParentContext = false` are correct and required for an
  external backend (evidence: reference `lib/index.js`; `<install>/node_modules/@deepseek-ai/dsh-subagent/lib/types/out-of-process.d.ts`).
- `maxDepth: provider-managed` is the correct tool-row value (K2).
- The 4096-byte diagnostic limit is real and enforced by the seam — providers must not
  hand-truncate (`.../out-of-process.js` `MAX_SUBAGENT_DIAGNOSTIC_BYTES`).
- `skipPermissions: true` default is correct: the CLI's default headless answer policy is
  `request-review` (p1 log `toolPermission=request-review`), and the default-permission probe
  shows a denied write (`SUCCESS`, empty `response`, `denied_actions`) — this confirms the plan's
  earlier observation; the capture is `.scratch/probe1/events.ndjson`.
- `accept-edits` alone also permitted writes (p2), and `--sandbox` did not prevent workspace
  writes (p3) — the plan's framing “skip-permissions is the only way” is too strong; both
  `skipPermissions: true` and `mode: accept-edits` allow writes. Keep `skipPermissions: true`
  as the default anyway (it is the strongest unattended contract and the only observed
  `always-proceed` policy) and document both knobs.

## 4. Release blockers outside this contract

- **Package name** (`dsh-subagent-agy`) is already published by a third party; the final name
  (scoped or alternative) must be chosen before implementation, because it appears in the patch
  provider row, the market entry, and the README install instructions. `docs/market/` owns the
  decision; this contract uses `<PACKAGE_NAME>`.
- **Recon consolidation is done**: `docs/recon/protocol-notes.md` and
  `docs/recon/agy-capability-report.md` have landed and are the canonical agy-side evidence.
  Their confirmations are already folded into `plugin-contract.md` (argv order/adjacency, statuses
  and exit codes, `text_delta` partial text, `denied_actions`, `print_timeout`, model list,
  shutdown window). Remaining agy-side uncertainty is limited to untested surfaces listed in the
  protocol notes (`--mode auto`/`plan` behavior, quota-exhaustion and not-signed-in shapes,
  `run_command` inside the DSH host); the integration probe (`scripts/probe-agy.mjs`) covers the
  last one.
- **Default model**: pinned to `gemini-4-argon-high` from the benchmark report; changing it is a
  product decision that requires rerunning the benchmark.
