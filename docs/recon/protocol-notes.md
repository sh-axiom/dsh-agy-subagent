# agy headless protocol notes — Antigravity CLI 1.5.6

Scope: the behavior a DSH subagent backend needs in order to spawn `agy` one-shot
children, parse their output, map failures, and tear them down. All evidence below is
from the local CLI `agy` 1.5.6 (`agy --version` → `1.5.6`, `Language server version:
1.5.6`), authenticated with the user's personal Google account (OAuth, not ADC).

Raw evidence lives under `.scratch/agy-scout/probe/<run>/` (`stdout.ndjson`,
`stderr.txt`, `run.log`) and is indexed in `docs/recon/capability-log.jsonl`.
The repository's own earlier probe is `.scratch/probe1/events.ndjson`.

> Paths inside captured JSON are sanitized for this document: the repository prefix is
> written `<repo>/`, the home directory is written `~`. The real events contain absolute
> paths; the plugin must treat them as untrusted data.

---

## 1. Invocation shape

```
agy -p "<prompt>" --output-format stream-json --model <model-id> [flags] \
    --log-file <repo-relative path>
```

* `--print` / `-p` / `--prompt` take the prompt **as a string flag value** (see §5).
* Under this repository's workspace-write bash sandbox, `--log-file <repo path>` is
  mandatory: without it agy tries to write crash/state files under `~/.gemini` and logs
  `read-only file system` errors (it still starts, but shell tooling is degraded).
* Observed exit codes: `0` success · `1` error (model/run error, interrupt) · `2` flag
  parse error · `3` print-timeout.
* stderr is empty on success; on failure it carries a plain `error: <message>` line and,
  for print timeouts, a machine-readable `AGY_ERROR: {json}` line (§7.3).

---

## 2. NDJSON event stream

`--output-format stream-json` writes **one JSON object per line** to stdout:
`{"event":"<type>", "<type>": {...}}`. Only three event types were observed across all
18 runs: `init`, `step_update`, `result`. A parser must ignore unknown event types and
unknown fields.

Ordering: `init` → `step_update` (`user_input` DONE) → interleaved `agent_response` /
`tool` step updates → `step_update` (`finish`) for structured-output runs → `result`.
`result` is always the last line in a completed run.

### 2.1 `init` (full object, `--dangerously-skip-permissions` run p1)

```json
{"event":"init","conversation_id":"c736c6c7-2ead-4087-add1-97e34408246e","init":{"model":"gemini-3.8-flash-low","cwd":"<repo>/.scratch/agy-scout/probe/p1-skip-perms","tools":["ask_custom_permission","ask_permission","ask_question","browser_click_element","browser_drag_pixel_to_pixel","browser_get_dom","browser_get_network_request","browser_input","browser_list_network_requests","browser_mouse_down","browser_mouse_up","browser_move_mouse","browser_press_key","browser_refresh_page","browser_resize_window","browser_scroll","browser_scroll_dom","browser_select_option","browser_subagent","call_mcp_tool","capture_browser_console_logs","capture_browser_screenshot","click_browser_pixel","command_status","define_subagent","delete_knowledge","execute_browser_javascript","find_by_name","finish","generate_image","grep_search","invoke_subagent","list_browser_pages","list_dir","list_permissions","list_plugin_accounts","list_resources","manage_inbox","manage_subagents","manage_task","multi_replace_file_content","notebook_edit","notebook_execution","open_browser_url","read_browser_page","read_resource","read_url_content","replace_file_content","run_command","run_workflow","schedule","search_marketplace","search_web","sed_file","send_command_input","send_message","view_file","wait","wait_5_seconds","write_to_file"],"permission_mode":"always-proceed"}}
```

`init.init` fields:

| field | type | notes |
|---|---|---|
| `model` | string \| **null** | Echoes `--model`; **null** when no `--model` was passed (p8). Do not assume it identifies the effective model. |
| `cwd` | string | Resolved workspace directory. |
| `tools` | string[] | Tool catalog advertised for this session (stable 60-name list). |
| `permission_mode` | string | `request-review` (default, also with `--mode accept-edits`) or `always-proceed` (`--dangerously-skip-permissions`). |

The earlier probe with default permissions is identical except
`"permission_mode":"request-review"` and `"model":"gemini-4-hydrogen-xhigh"`
(`.scratch/probe1/events.ndjson`).

### 2.2 `step_update`

Top-level fields of `step_update.step_update`:

| field | type | present on | notes |
|---|---|---|---|
| `conversation_id` | string | always | Same value as `init.conversation_id`. |
| `step_index` | int | always | **Not contiguous** (p1 emitted 0,1,2,3,4,6,8); ACTIVE and DONE of one step share the index. Do not use it for ordering. |
| `state` | `ACTIVE`\|`DONE`\|`ERROR` | always | ACTIVE precedes DONE for a step; ERROR is terminal for a failed tool. |
| `step_type` | `user_input`\|`agent_response`\|`tool`\|`finish` | always | |
| `tool_name` | string | `tool` | e.g. `write_file`, `read_file`, `run_command`. |
| `tool_info` | object | `tool` | `{name, parameters}`; `output` on allowed success; `error{type,message}` on tool failure. |
| `duration_seconds` | number | DONE/ERROR | Wall time of the step. |
| `usage` | object | DONE `agent_response` only | Per-model-request usage (see §3). Missing/null on ACTIVE. |
| `text_delta` | string | some `agent_response` | Streamed visible-answer chunk. ACTIVE events carry usually-tiny chunks (URLs are split mid-token); DONE carries the final chunk. Concatenation of all `text_delta` values equals `result.response` (verified byte-for-byte in p1). `null`/absent on agent turns without visible text (e.g. tool-call turns, p1 steps 1/3/5/7). |

**There are no tool-result content events.** `tool_info.output` is a short summary
(`"1 lines, 9 bytes"`), not file text. A backend cannot stream tool results.

#### Full tool step updates (p1)

`write_file` ACTIVE + DONE (allowed; note DONE has no `output`):

```json
{"event":"step_update","step_update":{"conversation_id":"…","step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"write_file","tool_info":{"name":"write_file","parameters":{"Path":"<repo>/.scratch/agy-scout/probe/p1-skip-perms/note.txt"}}}}
{"event":"step_update","step_update":{"conversation_id":"…","step_index":2,"state":"DONE","step_type":"tool","tool_name":"write_file","duration_seconds":0.302065316,"tool_info":{"name":"write_file","parameters":{"Path":"<repo>/.scratch/agy-scout/probe/p1-skip-perms/note.txt"}}}}
```

`read_file` DONE — the only shape that adds `tool_info.output`:

```json
{"event":"step_update","step_update":{"conversation_id":"…","step_index":4,"state":"DONE","step_type":"tool","tool_name":"read_file","duration_seconds":0.001542376,"tool_info":{"name":"read_file","parameters":{"Path":"<repo>/.scratch/agy-scout/probe/p1-skip-perms/note.txt"},"output":"1 lines, 9 bytes"}}}
```

`run_command` ERROR (tool-level failure; the turn continues and the model retries):

```json
{"event":"step_update","step_update":{"conversation_id":"…","step_index":6,"state":"ERROR","step_type":"tool","tool_name":"run_command","duration_seconds":0.19087262,"tool_info":{"name":"run_command","parameters":{"CommandLine":"node -e \"console.log(require('fs').readFileSync('note.txt','utf8'))\""},"error":{"type":"TOOL_ERROR","message":"run_command: failed to build agentapi shell injection: failed to write agentapi script: open ~/.gemini/antigravity-cli/bin/agentapi: read-only file system"}}}}
```

`agent_response` ACTIVE (streamed delta) and DONE (final delta + usage), p1:

```json
{"event":"step_update","step_update":{"conversation_id":"…","step_index":9,"state":"ACTIVE","step_type":"agent_response","text_delta":"I created"}}
{"event":"step_update","step_update":{"conversation_id":"…","step_index":9,"state":"ACTIVE","step_type":"agent_response","text_delta":" [note.txt]("}}
{"event":"step_update","step_update":{"conversation_id":"…","step_index":9,"state":"DONE","step_type":"agent_response","duration_seconds":1.262,"usage":{"input_tokens":5787,"output_tokens":136,"thinking_tokens":0,"cache_read_tokens":12198,"total_tokens":5923},"text_delta":"rms/note.txt) with `hello-agy` …\n"}}
```

`finish` step (only seen with `--json-schema`, p9):

```json
{"event":"step_update","step_update":{"conversation_id":"…","step_index":2,"state":"DONE","step_type":"finish","duration_seconds":0.001329477}}
```

`user_input` (always step 0):

```json
{"event":"step_update","step_update":{"conversation_id":"…","step_index":0,"state":"DONE","step_type":"user_input"}}
```

### 2.3 `result` (terminal)

Fields:

| field | type | notes |
|---|---|---|
| `status` | `SUCCESS`\|`ERROR` | Only two values observed. |
| `response` | string | Final assistant text — authoritative final answer. Empty string on denied/empty/failed runs. |
| `duration_seconds` | number | Turn duration. |
| `num_turns` | int | Observed `0` (pre-model failure) or `1` (one prompt, one turn). |
| `usage` | object | **Sum of all per-step `agent_response` usages** for the turn (verified p1: step sum 40145 == result total 40145; argon-s1: 38329 == 38329). |
| `denied_actions` | array, optional | Present only when actions were denied: `[{"action":"write_file","display_name":"WriteFile"}]`. |
| `structured_output` | object, optional | Parsed value when `--json-schema` was used. |
| `json_schema` | object, optional | Echo of the supplied schema. |
| `error` | string, optional | Present when `status` is `ERROR`. |
| `finished_reason` | string, optional | `error` \| `print_timeout` \| `interrupted`. |

Success, plain (benchmark argon-high sample1; note file:// links appear in `response`):

```json
{"event":"result","result":{"conversation_id":"…","status":"SUCCESS","response":"Created [lib.mjs](file://<repo>/.scratch/agy-scout/bench/gemini-4-argon-high/sample1/lib.mjs) implementing the `chunk` and `unique` functions and [lib.test.mjs](file://…/lib.test.mjs) containing unit tests with `node:test` and `node:assert/strict`.\n","duration_seconds":41.135431321,"num_turns":1,"usage":{"input_tokens":36409,"output_tokens":1920,"thinking_tokens":1066,"cache_read_tokens":0,"total_tokens":38329}}}
```

Success, denied action (default permissions, `.scratch/probe1/events.ndjson`):

```json
{"event":"result","result":{"conversation_id":"…","status":"SUCCESS","response":"","duration_seconds":5.936500497,"num_turns":1,"usage":{"input_tokens":17846,"output_tokens":468,"thinking_tokens":411,"cache_read_tokens":0,"total_tokens":18314},"denied_actions":[{"action":"write_file","display_name":"WriteFile"}]}}
```

Success, structured output (`--json-schema`, p9):

```json
{"event":"result","result":{"conversation_id":"…","status":"SUCCESS","response":"{\"ok\":true,\"reason\":\"probe\"}\n","duration_seconds":3.610614008,"num_turns":1,"structured_output":{"ok":true,"reason":"probe"},"json_schema":{"type":"object","properties":{"ok":{"type":"boolean"},"reason":{"type":"string"}},"required":["ok","reason"],"additionalProperties":false},"usage":{"input_tokens":17485,"output_tokens":18,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":17503}}}
```

Error, unknown model (p11):

```json
{"event":"result","result":{"conversation_id":"","status":"ERROR","response":"","error":"invalid model selection (--model \"gemini-4-carbon-high\" --effort \"\"): model gemini-4-carbon-high is not recognized as a known model or custom model in settings\nAvailable models:\n  Gemini 4 Argon (Medium)\n …","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"error"}}
```

On pre-model errors `conversation_id` is `""`, there is **no `init` event**, usage is all
zeros, and stdout still contains a valid `result` line before the process exits `1`.

---

## 3. Usage accounting

`usage` object (identical shape at `step_update.step_update.usage` and
`result.result.usage`):

```json
{"input_tokens":17485,"output_tokens":18,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":17503}
```

* `total_tokens = input_tokens + output_tokens + thinking_tokens` (cache reads are a
  subset of input accounting, **not** added into total: a step can show
  `cache_read_tokens: 12217 > total_tokens: 5417`).
* Per-step `usage` is per model request; `result.usage` is their sum (so a plugin can
  record either, but must not double count).
* `result.usage` is present even on failures, with zeros when no model request happened.
* Observed benchmark totals: 36.4k–37.0k input tokens per coding task (mostly system
  prompt + tool catalog + file reads); output 1.9k (argon-high) vs 13.3k–16.9k
  (hydrogen-xhigh, of which 11.6k–14.8k is thinking).

---

## 4. Permission behavior in `-p` mode

Two orthogonal axes:

1. `--mode` (`accept-edits` \| `auto` \| `plan`) — what the agent may do;
2. permission answer policy — whether headless runs auto-approve prompts.

Observed:

| configuration | `init.permission_mode` | write_file | evidence |
|---|---|---|---|
| defaults (`-p`, no flags) | `request-review` | **denied**; run ends `SUCCESS` with empty `response` + `denied_actions` | `.scratch/probe1/events.ndjson` |
| `--mode accept-edits` | **`request-review`** | **allowed** (write succeeded, no `denied_actions`) | `probe/p2-accept-edits` |
| `--dangerously-skip-permissions` | `always-proceed` | allowed (`write_file` + `read_file` both OK) | `probe/p1-skip-perms` |
| `--sandbox --dangerously-skip-permissions` | `always-proceed` | allowed; log shows `Print mode: enabling terminal sandbox for this session` | `probe/p3-sandbox` |

Consequences for the plugin:

* `--mode accept-edits` **did** let the write through in `-p` mode (p2), while the
  no-flag default (also `permission_mode: request-review`) denied the write (probe1).
  So `--mode accept-edits` is usable for edits, but it does **not** change
  `permission_mode`, and command/question interactions with it were not probed.
  `--dangerously-skip-permissions` is the only flag observed to switch the session to
  `permission_mode: always-proceed` and to auto-approve all tool requests; keep the
  spec's default `skipPermissions: true`.
* Denied writes are **not** an error: `status: SUCCESS`, `response: ""`,
  `denied_actions` populated. The backend can only detect failure by the empty response
  + `denied_actions` (or by re-reading the workspace), so it must surface these in the
  diagnostic while still returning `stopReason: completed` per spec.
* Changelog 1.5.2 states `--dangerously-skip-permissions` still blocks the system command
  denylist and headless runs still deny terminal/file access outside the workspace that
  enterprise admin review requires. On this personal account no such policy was hit, but
  a denied `run_command`/`write_file` can still appear with the flag set.

---

## 5. Prompt transport: argv vs stdin

`-p` / `--print` is a **string flag**, not a boolean. Consequences:

* `agy -p "prompt" …` works (all probes).
* `printf 'prompt' | agy -p --output-format stream-json …` on a **flag** as its value
  fails fast (exit `2`, ~0.08 s, no model call):

  ```
  Error: -p took "--output-format" as its prompt, so the intended prompt was left as an
  argument and ignored.
  Attach the prompt to the flag (-p='your prompt') and move --output-format elsewhere on
  the command line.
  ```

* **stdin is ignored when an argv prompt is present** (p5): piping
  `Reply only with the token FROM-STDIN` while passing `-p "Reply only with the token
  FROM-ARGV"` produced `"FROM-ARGV\n"` (input 17405, output 4 tokens). So prompts travel
  via argv only, unless `--input-format stream-json` is used.
* `--input-format stream-json` is documented in `--help`: "stream-json reads one NDJSON
  message per line from stdin and runs a turn for each; it requires --output-format
  stream-json". Not exercised here (not needed for one-shot argv prompts).
* argv-size behavior was not measured. Linux `ARG_MAX` is ~2 MB including environment
  (DSH's credential-scrubbed env is part of it); keep a prompt-size cap in the provider
  (e.g. reject/truncate above 100 KB) rather than relying on exec failure.

For the plugin: pass the prompt as one argv token exactly as p1–p13 did; there is no
trailing-newline or quoting subtlety beyond normal argv escaping.

---

## 6. Flags behavior matrix

Verified against `agy --help` and the probes:

| flag | observed behavior | evidence |
|---|---|---|
| `--model` | Tiered ids required (`gemini-4-argon-high`, …). Unknown id → pre-model `ERROR` result listing all available models (Carbon is not in the list). Omit → `init.model: null`, model resolved by CLI settings. | p11, p8, `agy models` |
| `--mode accept-edits` | Allows file writes in `-p` mode; `init.permission_mode` stays `request-review`. `auto`/`plan` untested. | p2 |
| `--dangerously-skip-permissions` | Enables writes; `init.permission_mode: always-proceed`. | p1, p12, benchmarks |
| `--sandbox` | Accepted; log: terminal sandbox enabled; writes still allowed with skip-permissions. Adds latency (~20 s more than p1 on a tiny task). | p3 |
| `--effort low\|medium\|high\|xhigh\|max` | **Rejected with every tiered `--model`** because the model id already encodes effort (`--model gemini-3.8-flash-low conflicts with --effort=high`), and unsupported on `gemini-pro-orchestrator-g1-pro`. Works only when no `--model` is passed (p8: `--effort high`, thinking_tokens 22, `init.model: null`). | p6, p7, p8 |
| `--print-timeout <dur>` | `3s` on a long prompt → exit `3`, `finished_reason: "print_timeout"`, zero usage, `AGY_ERROR` line on stderr. `0` (default) waits. | p10 |
| `--json-schema '<json>'` | Accepted with `--output-format stream-json`; result gains `structured_output` + `json_schema`; a `finish` step is emitted. (Binary also contains `--json-schema can only be used when --output-format is 'json' or 'stream-json'`.) | p9 |
| `--add-dir <path>` | Repeatable; grants write access to an extra directory outside cwd (p12 wrote both `local.txt` in cwd and `extra.txt` in the added dir). | p12 |
| `--log-file <path>` | Mandatory under this sandbox; default state paths under `~/.gemini` are read-only. Log grows ~30 KB/run. | all probes |
| `--agent` | `agy agent` subcommand printed nothing (no agents configured). `-p --agent <name>` not tested. | `agy agent` |
| `--settings '<json>'` | Present in help; untested. | — |
| `--conversation`, `--continue`, `-i` | Present; untested; one-shot backend should not use them. | — |

Notes on `--effort`: do **not** pass it with tiered model ids. If callers need effort
control, encode it in the model id (`-low/-medium/-high/-xhigh`) instead.

---

## 7. Failure shapes (verbatim, for parser fixtures)

### 7.1 Unknown/unavailable model (exit 1, no `init`)

See §2.3. `conversation_id: ""`, `num_turns: 0`, `finished_reason: "error"`, usage zeros.
stderr repeats the same text once. This is also how Gemini 4 Carbon fails on this
account (changelog 1.5.5: Carbon is offered only with `AGY_ADC_AUTH`).

### 7.2 Model/effort conflict (exit 1, no `init`)

```
status ERROR, error: "invalid model selection (--model \"gemini-pro-orchestrator-g1-pro\" --effort \"high\"): --effort is not supported for model \"gemini-pro-orchestrator-g1-pro\"", finished_reason: "error"
```

### 7.3 Print timeout (exit 3)

`result`: `status ERROR`, `error: "print timeout after 3s with the turn still in progress;
the response is partial"`, `num_turns: 1`, `finished_reason: "print_timeout"`, usage zeros.
stdout also has `init` + `user_input`. stderr:

```
[agy] print timeout after 3s with turn in progress; returning partial output
error: print timeout after 3s with the turn still in progress; the response is partial
AGY_ERROR: {"short_error":"print timeout after 3s with the turn still in progress; the response is partial","status":"DEADLINE_EXCEEDED","retryable":false,"reason":"print_timeout"}
```

`AGY_ERROR` is a stable machine-readable envelope worth parsing if the backend times out
the child itself.

### 7.4 Interrupted / killed process (SIGTERM to process group, exit 1)

After `kill -TERM -<pgid>` at 7 s (p13): no partial text was streamed; stdout had `init`,
`user_input` DONE, then:

```json
{"event":"result","result":{"conversation_id":"…","status":"ERROR","response":"","error":"interrupted","duration_seconds":0,"num_turns":1,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"interrupted"}}
```

stderr: `error: interrupted`. A `SIGKILL` would leave no `result` line at all, so the
backend must settle from process exit + its own abort flag, not from a result event.

### 7.5 Empty answer (SUCCESS)

Two observed causes with the same shape (`status SUCCESS`, `response: ""`):

* denied write under default permissions → `denied_actions` populated (§2.3, probe1);
* model legitimately produces no visible text (thinking-only turn). Not separately
  probed, but the parser contract is `SUCCESS` + empty `response` ⇒ completed with empty
  output (spec R2).

### 7.6 Tool-level error (turn continues)

`step_update.state: "ERROR"`, `tool_info.error{type:"TOOL_ERROR", message: "..."}`, exit
still `0`, `result.status: SUCCESS`. Seen for `run_command` under the workspace sandbox
(§9). Backends should surface the tool error text in a debug log only.

### 7.7 Quota exhaustion (not triggered)

Not reproduced — exhausting the user's quota was out of scope. Binary strings show the
relevant surfaces (`individual quota reached`, `RESOURCE_EXHAUSTED`,
`MODEL_CAPACITY_EXHAUSTED`, `Use your AI credits to fulfill model requests once you're
out of quota`, and changelog 1.5.3's "retry when the model takes >60s", 1.5.5's swarm
worker "pause instead of retrying when their model runs out of quota"). Expect a
`result.status: ERROR` with `finished_reason: "error"` and a quota message in `error`,
possibly after retries; treat any `ERROR` result uniformly and keep the diagnostic
bounded. Unverified.

### 7.8 Not signed in (not triggered)

Current account is authenticated; `agy models` prints `Please sign in to view available
models. Launch the CLI without arguments to sign in.` when it is not (string present in
the binary). Same uniform `ERROR` result path expected. Unverified.

---

## 8. `agy acp` viability (short note)

`agy acp` speaks ACP over stdio and is viable as a future transport; it is **not**
needed for v0.1.

Handshake observed (`.scratch/agy-scout/acp-probe.mjs`, two runs, no `session/prompt`
sent, so **no quota**):

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{"fs":{"readTextFile":false,"writeTextFile":false},"terminal":false}}}
{"jsonrpc":"2.0","result":{"protocolVersion":1,"agentCapabilities":{"loadSession":true,"load_session":true,"promptCapabilities":{"image":true,"audio":false,"embeddedContext":true},"sessionCapabilities":{"resume":{},"close":{},"load":{},"list":{},"additionalDirectories":{}},"session_capabilities":{…},"auth":{"logout":{}},"_meta":{"antigravity":{"tier":true,"systemPrompt":{"append":true}}}},"agentInfo":{"name":"Antigravity ACP Server","version":"1.5.6"},"authMethods":[…]}}
{"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":"…","mcpServers":[]}}
{"jsonrpc":"2.0","result":{"sessionId":"a692ad77-…","models":{"availableModels":[{"modelId":"gemini-4-argon-medium",…}]}}}
```

Cost: `initialize` was answered ~40 ms after the request; `session/new` took 2.9–4.0 s.
We sent both after an artificial 8 s warm-up, so the server's true cold-start readiness
was not measured, but it accepted stdio traffic immediately. Immediately after
`session/new` the server pushes a `session/update` (`available_commands_update`)
notification. ACP exposes the same model list, plus session modes and permission request
events. Kill it with SIGTERM; it exits 0.

Why not now: `@deepseek-ai/dsh-subagent-acp` couples model/permission selection to ACP
session fields this DSH seam does not expose, stream-json is the direct analogue of the
codex/claude-code backends, and ACP adds a second protocol surface for no proven gain.
Recorded as a possible follow-up.

---

## 9. Environment / sandbox caveats that affect the plugin

1. **`run_command` is unusable from this sandbox**: agy injects a shell wrapper by
   writing `~/.gemini/antigravity-cli/bin/agentapi`; workspace-write blocks that, so
   every `run_command` returns `TOOL_ERROR` (message includes `read-only file system`)
   even with `--log-file`. **The provider plugin runs inside the DSH host process, not
   inside the bash sandbox**, so this may not apply to real calls — but it must be
   verified in the integration probe (`scripts/probe-agy.mjs`) before claiming
   "implementation tasks work end-to-end".
2. Crash reporter always logs `Failed to initialize crash reporter: … read-only file
   system` under the sandbox; benign, stderr stays empty.
3. Changelog 1.5.5: `agy -p` now finishes shutting down within 30 s after printing its
   result; teardown must tolerate up to ~30 s after `result` before force-killing.
4. Changelog 1.5.2: with `--dangerously-skip-permissions`, headless runs no longer wait
   on permission interactions; deny rules and system-command denylist still apply.
5. Each run writes ~30 KB to `--log-file`; the plugin should put it in a per-run temp
   path inside the caller's cwd (spec R2) and remove it on teardown.
6. `result.response` contains Markdown `file://` links with absolute paths (benchmarks,
   p1). The plugin returns text as-is; callers see machine paths. No redaction is
   specified; if that matters, post-process.

---

## Appendix: evidence map

| probe | dir (repo-relative) | purpose |
|---|---|---|
| p1 | `.scratch/agy-scout/probe/p1-skip-perms/` | skip-permissions write/read/shape, `run_command` sandbox failure |
| p2 | `.scratch/agy-scout/probe/p2-accept-edits/` | `--mode accept-edits` write |
| p3 | `.scratch/agy-scout/probe/p3-sandbox/` | `--sandbox` |
| p4 | `.scratch/agy-scout/probe/p4-stdin/` | `-p` flag-parse failure |
| p5 | `.scratch/agy-scout/probe/p5-stdin-argv/` | stdin ignored with argv prompt |
| p6/p7 | `.scratch/agy-scout/probe/p6-effort-json/`, `p7-effort-json-orch/` | `--effort` conflicts |
| p8 | `.scratch/agy-scout/probe/p8-effort-default/` | `--effort` without `--model`; null `init.model`; `text_delta` |
| p9 | `.scratch/agy-scout/probe/p9-json-schema/` | `--json-schema`, `structured_output`, `finish` step |
| p10 | `.scratch/agy-scout/probe/p10-print-timeout/` | print-timeout failure + `AGY_ERROR` |
| p11 | `.scratch/agy-scout/probe/p11-carbon-model/` | unknown model / Carbon unavailable |
| p12 | `.scratch/agy-scout/probe/p12-add-dir/` + `p12-adddir-extra/` | `--add-dir` |
| p13 | `.scratch/agy-scout/probe/p13-kill/` | SIGTERM interrupt shape |
| bench | `.scratch/agy-scout/bench/<model>/sample<N>/` | argon-high / hydrogen-xhigh coding task |
| acp | `.scratch/agy-scout/acp-probe.mjs`, `probe/acp/` | ACP initialize + session/new |
| earlier | `.scratch/probe1/events.ndjson` | default-permission denial, empty response |

Run counts: 18 capability-log rows; **11 runs reported non-zero usage** (7 protocol
probes + 4 benchmark samples), plus one print-timeout probe (p10) that started a model
turn but reported zero usage before the cutoff, and 6 non-model invocations
(flag/parse/model-rejection/ACP handshakes). Total recorded usage 337,562 tokens
(302,294 input / 35,268 output / 28,912 thinking / 189,653 cache reads). Every run is
recorded in `docs/recon/capability-log.jsonl`.
