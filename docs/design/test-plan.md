# Test plan — `agy` subagent plugin (no real agy in unit tests)

From contract: [`plugin-contract.md`](plugin-contract.md). Spec: [`spec/INT-001.md`](../../spec/INT-001.md).
Corrections that affect tests: [`risk-notes.md`](risk-notes.md).

Goal: prove R1/R2 parser and lifecycle behavior **without calling the real `agy` CLI**, and keep
the real-CLI/installation proofs in separate, explicitly-bounded steps.

## 1. Test surface and injection seams

The implementation exposes two pure/injectable seams (contract §9):

| Seam | Unit under test | Injection |
|---|---|---|
| `lib/events.js` | parser: envelope, chunking, malformed/unknown/oversize, terminal capture | none — pure module, **zero imports** |
| `lib/run.js` `agyArgv(spec)` | argv construction | none — pure function |
| `lib/run.js` `startAgyRun(request, spec)` | spawn spec, terminal race, result mapping, settlement, teardown | `spec.spawn` is a fake factory; `spec.logger`, `spec.onError`, `spec.disposeGraceMs` are injected |
| `lib/index.js` `apply` | Config validation + provider registration | a fake `ctx` with `subagents.registerProvider` spy, `subprocess.spawn` spy, `logger` spies |

Production wires `spec.spawn = (spawnSpec) => ctx.subprocess.spawn(spawnSpec)` exactly like the
reference `CodexRunSpec.spawn`; tests replace only that function. No test imports
`@deepseek-ai/dsh-subagent`'s implementation for lifecycle behavior; it is exercised only
through the real package when the resolution hook is active (§4), which is the point of that
proof.

### 1.1 Fake `SubprocessHandle` factory (test support module)

`test/support/fake-subprocess.mjs` exports one factory used by every run test. It must be a
faithful subset of the real contract (`plugin-contract.md` §6.1), not a convenience stub:

```js
createFakeChild({ onTerminate }) => {
  stdin: undefined          // our spawn uses stdin: 'ignore'
  stdout: PassThrough       // caller/parser reads this
  stderr: PassThrough
  collected: {}
  control: undefined
  done: Promise<SubprocessOutcome>       // resolve/reject under test control
  terminate: () => void                 // spy; records call count; may call onTerminate
  waitForExit: (signal) => Promise<boolean>  // spy; default resolves true; can reject or return false
}
```

A `timeline` object returned beside the handle drives the child deterministically:

| Method | Effect |
|---|---|
| `line(object)` | validates JSON and writes `JSON.stringify(object) + '\n'` to `stdout` |
| `raw(text)` | writes arbitrary bytes (malformed/partial-line cases) |
| `flush()` | ends `stdout` (emits `'end'`) |
| `exit({exitCode, signal})` | resolves `done` with Node exit facts (may be called before or after `flush()`, including **before** the last stdout chunk — the race the contract handles) |
| `failDone(error)` | rejects `done` (spawn/provider failure shape) |
| `hang()` | leaves `done` pending forever (abort/teardown tests) |
| `calls()` | `{ terminate, waitForExit }` counters and ordering log |

The fake `spawn` factory passed as `spec.spawn` records every `SubprocessSpawnSpec` and returns
the handle; a throw from the factory models a synchronous spawn failure.

Run tests use `disposeGraceMs: 50–100` (fast real timeouts; the drain bound is
`Math.min(disposeGraceMs, 2000)`), never the 3000 default.

## 2. Parser cases — `test/events.test.js` (`lib/events.js`)

Fixtures live in `test/fixtures/*.ndjson`. They are **synthetic**, derived from the recon
captures in `docs/recon/protocol-notes.md` (§2/§7) and `.scratch/agy-scout/probe/`, with every
absolute path replaced by a placeholder (`/workspace/child`, `gemini-4-argon-high`) and no
prompts, credentials, or real workspace paths. Recorded shapes the fixtures must cover:
`init` (including `model: null` and `permission_mode`), `step_update` for `user_input` /
`agent_response` (with `text_delta` fragments) / `tool` (ACTIVE, DONE, and `state: ERROR`) /
`finish`, terminal `result` for `SUCCESS` (normal, denied, structured) and `ERROR`
(`finished_reason: error|print_timeout|interrupted`), `denied_actions`, `usage`.

| ID | Case | Input | Expected |
|---|---|---|---|
| P1 | success envelope | `init`, 2 `step_update`, `result SUCCESS` | `terminal.status === 'SUCCESS'`, `response` captured, step count 2, `init.model/cwd` captured |
| P2 | non-SUCCESS terminal | `result` with `status: 'ERROR'`, `finished_reason: 'print_timeout'`, blank `response` | first `result` stored as terminal; `finished_reason` readable; no throw |
| P3 | malformed line | valid lines with `not json`, `{`, `[]`, `null`, `"str"` interleaved | malformed/ignored entries counted, valid events still processed, no throw, terminal still found |
| P4 | chunk split | one result line delivered in 3 `pushChunk` calls at arbitrary offsets | identical outcome to P1 (line buffer reassembled) |
| P5 | missing result | only `init` + steps, then `finish()` | `terminal === undefined`, counters show `partialAtEnd`/EOF, parser never throws |
| P6 | oversized line | one 1 MiB+ line | discarded and counted, following valid result still captured; parser memory bounded (no raw payload retained) |
| P7 | duplicate results | two `result` lines | only the **first** wins; second ignored |
| P8 | unknown event | `{"event":"mystery","mystery":{}}` | ignored, counted, later known events unaffected |
| P9 | missing payload key | `{"event":"result"}` (no `result` object) | treated like missing terminal / invalid payload per parser rule; no throw |
| P10 | envelope shape | `{"event":"result","result":{...}}` with extra top-level fields | payload taken from `value[event]` only; extra fields ignored |
| P11 | usage extraction | terminal + step usage records | numeric usage fields collected for logging (input/output/thinking/cache_read/total) |
| P12 | `AGY_ERROR` facts (optional parser) | `AGY_ERROR: {"status":"DEADLINE_EXCEEDED","reason":"print_timeout",...}` on stderr text | returns `{status:'DEADLINE_EXCEEDED', reason:'print_timeout'}` and **no** `short_error` text |
| P13 | **partial text via `text_delta`** | `agent_response` ACTIVE/DONE steps with `text_delta` fragments, then `finish()` with **no** terminal `result` | parser exposes the concatenated visible text (equals the fragments joined); no assumption that a `result` line exists |
| P14 | step `state: ERROR` is not fatal | tool step `ACTIVE` then `ERROR` with `tool_info.error`, later `result SUCCESS` | parser counts `toolErrors`, does not set a failure flag, terminal still captured |
| P15 | `step_index` gaps / `init.model: null` | steps with indices 0,1,2,3,4,6,8; `init.model: null` | ordering never derived from `step_index`; parsed model is `null` and logged, not treated as the effective model |
| P16 | `denied_actions` | `result SUCCESS`, `response:""`, `denied_actions:[{"action":"write_file","display_name":"WriteFile"}]` | terminal payload exposes the action/display names for diagnostics; no exemption from the empty-response rule |
| P17 | ignored optional result fields | terminal with `structured_output`/`json_schema` | parser ignores them (no `outputSchema` capability in this backend) |

Parser assertions are on state/counters and return values only — never on raw payload retention
(assert `JSON.stringify(state)` does not contain the fixture's prompt/tool parameters).

## 3. Lifecycle cases — `test/run.test.js` (`lib/run.js`)

Request fixture: `{ cwd: '/workspace/child', prompt: [{type:'text',text:'do the task'}], parent:{}, signal: AbortSignal from test }`;
spec fixture: `{ cwd, executable:'/usr/bin/agy', model:'gemini-4-argon-high', mode:'accept-edits',
skipPermissions:true, sandbox:false, addDirs:[], env:{}, disposeGraceMs:50, printTimeoutMs:0,
spawn: fake.spawn, logger, onError }`.

| ID | Case (task-mandated + contract) | Setup | Expected |
|---|---|---|---|
| R1 | **success result** | fake: `init`, steps, `result SUCCESS response:"done"`, `flush()`, `exit 0` | `run.result` resolves `{output:[{type:'text',text:'done'}], stopReason:'completed'}`; no diagnostic; `onError` not called; `dispose()` then tears down once |
| R1b | **partial text on failure** | `agent_response` steps with `text_delta` fragments, no `result`, `flush()`, `exit 1` | `stopReason:'error'`; `output:[{type:'text', text:<concatenated fragments>}]`; diagnostic carries exit code and counters |
| R2 | **non-SUCCESS status (spec: FAILED)** | `result ERROR`, `finished_reason:"print_timeout"`, `flush()`, `exit 0` | `{output:[], stopReason:'error', diagnostic}` containing `stage: result`, `category: product-error`, `status: ERROR`, `reason: print_timeout`; `onError(error,'error')` called once |
| R2b | **exit-code facts** | `result ERROR`, `finished_reason:"print_timeout"`, `flush()`, `exit 3` | diagnostic includes `exit code: 3`; still a resolved `error` result, never a rejection |
| R2c | **denied actions, empty response** | `result SUCCESS`, `response:""`, `denied_actions:[{"action":"write_file","display_name":"WriteFile"}]`, `flush()`, `exit 0` | `stopReason:'error'` with `invalid-result` diagnostic naming `write_file`; `onError` called; not silently completed |
| R3 | **malformed NDJSON line** | garbage lines around valid `result SUCCESS` | resolved `completed`; diagnostic absent; `logger.debug` records malformed count; nothing throws |
| R4 | **missing result event** | `init` + steps, `flush()`, `exit 0` | `stopReason:'error'`, diagnostic has `invalid-result` + exit code 0; `onError` called |
| R5 | **process exit before result** | `exit({exitCode:1})` then partial stdout without result, `flush()` | `error`; diagnostic includes exit code 1; run does not hang |
| R5b | **exit before buffered result line** (race) | `exit({exitCode:0})` first, then `line(result SUCCESS)`, then `flush()` | still `completed` if the terminal line was captured before the drain bound; the attempt must not classify before stdout end |
| R6 | **abort before result** | `init` + steps, then abort the request signal while `done` is `hang()` | `run.result` resolves `{stopReason:'aborted', output:[]}`; `onAbort`/`requestCancel` ran; `dispose()` terminates and waits; no rejection |
| R6b | abort after terminal result | terminal `SUCCESS`, then abort before dispose | `run.result` resolves `aborted` with the captured response text as output (`settleRunResult` cancelled path) |
| R7 | **non-text prompt rejection** | prompt `[{type:'image',...}]` / empty / all-blank text | `startAgyRun` rejects before `spec.spawn`; spawn counts 0; message names “only text blocks” / “must not be empty” |
| R8 | **argv mapping for model/mode/skipPermissions/logFile** | see §3.1 table | exact `argv` deep-equals the expected array; `--log-file` path is `<cwd>/.agy-<uuid>.log` and equals the run's UUID |
| R8b | argv optionals | `skipPermissions:false`, `sandbox:true`, `addDirs:['/a','/b']`, `printTimeoutMs:3000` | no `--dangerously-skip-permissions`; `--sandbox`; two `--add-dir` pairs; `--print-timeout 3000ms`; prompt remains the last token |
| R9 | **teardown idempotency** | two `dispose()` calls concurrently and one after settlement | `terminate` called once, `waitForExit` called once, both calls resolve to the same promise; listeners removed |
| R9b | teardown failure propagates | `waitForExit` rejects | `dispose()` rejects with the teardown diagnostic; `run.result` still holds its captured result |
| R10 | spawn throws synchronously | fake spawn throws | `startAgyRun` rejects; no run handle returned; nothing left running |
| R11 | `done` rejects post-publication | `failDone(err)` after publication | `run.result` resolves `stopReason:'error'` (never rejects); diagnostic `stage: process`; `onError` called |
| R12 | empty/blank response on SUCCESS | `result SUCCESS response:"  "` | `error` with `invalid-result` (contract §7.3 deliberate choice; see risk-notes) |
| R13 | run id namespace | success run | `run.id` equals the UUID used in `--log-file`; UUID v4 shape; two concurrent runs get distinct ids |
| R14 | bounded diagnostic | terminal `ERROR` with a huge `reason`/status text (synthetic > 4 KiB) | diagnostic ≤ 4096 UTF-8 bytes and carries the seam truncation suffix; no raw multiline payload leaks into it |
| R15 | log file cleanup | run to completion in a temp cwd (use `mkdtemp`) | `.agy-<uuid>.log` is unlinked on teardown; ENOENT (never created) is not an error |
| R16 | usage logging | steps/terminal with usage | `logger.debug` called with model/usage/duration; no usage field appears in `SubagentResult` |
| R17 | stdout `'error'` event | fake stdout destroyed with an error before terminal | `run.result` resolves `error` (not rejection) if cancellation not settled; dispose cleans up |
| R18 | concurrent runs isolation | two runs with distinct fake handles, one aborts | only the aborted run settles `aborted`; the other completes; no shared state (parser/counters per run) |
| R19 | **prompt size / NUL guard** | joined prompt > 128 KiB; prompt containing `\0` | `startAgyRun` rejects before `spec.spawn` (spawn count 0); fixed `stage: prompt` message; no partial child |
| R20 | **partial text on local abort** | `text_delta` fragments streamed, then abort while `done` is `hang()` | `stopReason:'aborted'` with the accumulated text as `output` (settle path keeps the partial answer) |
| R21 | **`onError` throw is contained** | `onError` throws inside a failure settlement | `run.result` still resolves `stopReason:'error'` (the seam contains the sink); no rejection |

### 3.1 R8 exact argv assertion

For the request/spec fixture in §3:

```
['/usr/bin/agy',
 '-p','do the task',
 '--output-format','stream-json',
 '--model','gemini-4-argon-high',
 '--mode','accept-edits',
 '--dangerously-skip-permissions',
 '--log-file','/workspace/child/.agy-<runUuid>.log']
```

Assertions: the prompt is the token immediately after `-p` (hard constraint: `-p` consumes its
next token as the prompt value); the remaining flags follow; no `--input-format`, no `--effort`;
`graceMs === disposeGraceMs`; `cwd === spec.cwd`;
`stdio === {stdin:'ignore', stdout:'pipe', stderr:'pipe'}`; `env === spec.env`;
`signal === request.signal`. The log-file basename is recomputed from `run.id` and must match.

### 3.2 `apply` cases — `test/index.test.js`

| ID | Case | Expected |
|---|---|---|
| A1 | valid config | `ctx.subagents.registerProvider` called once with `name:'agy'`; provider has `capabilities === NO_START_CAPABILITIES` (deep-equal frozen), `inheritsParentContext === false`, `start` function |
| A2 | `providerName` override | provider registered under the override; two `apply` calls register distinct names |
| A3 | `disposeGraceMs` invalid | `0`, `-1`, `NaN`, `Infinity` → throws `assertPositiveFinite` message; `MAX_TIMER_DELAY_MS + 1` → throws the bound message; no registration |
| A4 | config default coalescing | `apply(ctx, {})` (direct call bypassing the schema) yields provider name `agy`, mode `accept-edits`, `skipPermissions true`, structured defaults |
| A5 | `printTimeoutMs` invalid | negative/NaN → throws before registration |
| A6 | schema | `Config` is a schemastery schema: `new Config()` yields the documented defaults; rejecting a bad `mode` literal and a non-string `env` value |

`A1`/`A4` use a fake `ctx`; no real DSH services are needed, but the test imports
`lib/index.js`, which imports the three DSH peers — so it runs under the resolution hook (§4),
not standalone.

## 4. Running the suite with no DSH peer dependencies installed

The repository is a standalone plugin package: `@deepseek-ai/*` peers are supplied by the DSH
runtime and there is intentionally no local `node_modules`. Two of the four candidate ways to
run `node --test test/` are sound:

### 4.1 Sound — pure-parser tests standalone (zero dependencies)

```bash
node --test test/events.test.js
```

`lib/events.js` has no imports at all, so this works with a bare clone. This is the mandatory
proof that must always pass in any environment, CI included.

### 4.2 Sound — ESM resolution hook against the installed packages (full suite)

`test/support/resolve-dsh.mjs` registers a Node ESM resolve hook (`module.registerHooks`,
Node ≥ 22.15 / present in the current runtime) that maps every bare `@deepseek-ai/<pkg>` root
specifier to the installed copy under `$DSH_PACKAGES`:

```bash
DSH_PACKAGES="$DSH_HOME/profiles/node_modules" \
  node --import ./test/support/resolve-dsh.mjs --test test/
```

`$DSH_HOME/profiles/node_modules` is the launcher's runtime-resolution directory and contains
an entry for every installation package (verified for `dsh-subagent`, `dsh-subprocess`,
`dsh-timeout`, `dsh-brand`, `dsh-tool-subagent`, `schemastery`, `cordis`, `dsh-llm`,
`dsh-session`), so the hook resolves the exact installed versions with no install step and no
workspace writes. The help text of the hook must fail loudly when `DSH_PACKAGES` is unset or a
package is missing, never fall back silently. A staged variant is equally sound if a hook is
undesired: copy `lib/`, `test/`, `package.json` into an untracked staging directory and symlink
`node_modules -> $DSH_HOME/profiles/node_modules` there, then run `node --test <staging>/test/`.

### 4.3 Unsound — `NODE_PATH`

```bash
NODE_PATH=<installation node_modules> node --test test/   # DO NOT USE
```

Node's **ESM resolver ignores `NODE_PATH`**; bare specifiers in `lib/run.js` are resolved only
through `node_modules` ancestors of the importing file's real path. The command appears to work
only if a `node_modules` happens to exist; it is not a supported ESM mechanism and must not be
the documented proof command.

### 4.4 Unsound — vendored stub packages

Writing tiny `test/node_modules/@deepseek-ai/...` shims for `settleRunResult`,
`subprocessRunHandle`, `brandString` would let tests run, but the suite would then assert the
shims instead of the installed contract, and would hide a real wiring break (wrong import name,
wrong signature). Do not ship stubs. If offline lifecycle coverage is ever mandatory, the honest
alternative is dependency injection: move the four DSH imports out of `lib/run.js` into
`lib/index.js` and pass them through `spec` (`{settleRunResult, subprocessRunHandle, brandString}`),
making `lib/run.js` import only `node:` builtins plus `lib/events.js`. That deviates from the
reference module shape and is a deliberate design change, not a test workaround.

### 4.5 Proof commands to record in the plan/evidence

```bash
node --check lib/index.js lib/events.js lib/run.js      # syntax gate, no dependency resolution
node --test test/events.test.js                          # standalone, zero deps
DSH_PACKAGES="$DSH_HOME/profiles/node_modules" \
  node --import ./test/support/resolve-dsh.mjs --test test/   # full unit suite
```

The current `plans/INT-001.md` proof line `node --test test/` is insufficient for this package
layout: without the hook the two DSH-importing test files fail resolution, not logic. Update the
plan to the three commands above (see `risk-notes.md`, correction C22).

## 5. Integration probe (real agy — separate, quota-costing, never in `node --test`)

`scripts/probe-agy.mjs` is the only file that may invoke the real CLI. Contract:

- Exact opt-in: requires `--yes` (or `DSH_PROBE_AGY=1`); without it, exits nonzero printing the
  command shape and makes **no** CLI call.
- Bounded: default `--runs 1`, hard cap 3 per invocation; prints model, duration, usage tokens,
  and the non-empty answer; appends one JSON row to `docs/recon/capability-log.jsonl` (same
  fields as the recon rows: `ts`, `task`, `model`, `mode`, `duration_seconds`,
  `usage{input_tokens,output_tokens,thinking_tokens,cache_read_tokens,total_tokens}`,
  `outcome`, `notes`).
- Assertions: exit code 0, terminal `status === 'SUCCESS'`, non-blank response, non-negative
  token counts; a failure prints the mapped diagnostic and exits nonzero.
- Sandbox quirk (only for bash-driven runs): when the probe runs under the DSH bash tool it
  must pass `--log-file` inside this repository (the workspace-write sandbox makes the CLI's
  default state directory read-only). The plugin itself runs in the DSH host and is not subject
  to that restriction, but it also passes a cwd-local log file (contract §7.1).
- Not part of CI or `npm test`; run manually, once per release candidate, and record the
  capability-log rows as evidence.

## 6. Out of unit scope (proved elsewhere)

| Behavior | Proof |
|---|---|
| Real CLI flags (`-p`, `--output-format`, `--mode`, `--dangerously-skip-permissions`, `--sandbox`, `--add-dir`, `--print-timeout`, `--log-file`) | integration probe §5 + `docs/recon/protocol-notes.md` |
| Real subprocess managed-range semantics (`terminate`/`waitForExit`/descendant containment) | owned by `@deepseek-ai/dsh-subprocess`; covered by the probe and install smoke |
| Bundle patch mounting, tool visibility, restart semantics | install/verify sequence in `plugin-contract.md` §12 (`plugin_manager` + Host inspector) |
| Plugin-page title/description/icon rendering | file inspection in the install proof (no UI automation); locales/icons are validated by the installer metadata reader |

## 7. Acceptance mapping

| Requirement | Tests |
|---|---|
| R1 provider/tool registration | A1–A6, install/verify (`subagent_agy` in `listTools`) |
| R2 stream parsing + failure mapping + cancellation + teardown | P1–P13, R1–R5b, R6–R7, R9–R18 |
| R2 argv/flag mapping | R8, R8b |
| R3 default model + override | A4 + `test/fixtures/config-default-model.fixture.json` asserting `DEFAULT_AGY_MODEL` equals the constant used by Config; benchmark evidence in `docs/recon/agy-capability-report.md` |
| R4 verification | §4.5 commands + §5 probe + install/verify |
| R6 capability evidence | `scripts/probe-agy.mjs` appends to `docs/recon/capability-log.jsonl` |
